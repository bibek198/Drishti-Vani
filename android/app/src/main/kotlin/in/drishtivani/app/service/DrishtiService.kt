package `in`.drishtivani.app.service

import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Log
import android.view.KeyEvent
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleService
import androidx.media.VolumeProviderCompat
import android.os.PowerManager
import android.os.SystemClock
import `in`.drishtivani.app.ask.AskController
import `in`.drishtivani.app.ask.ProxyQueryHandler
import `in`.drishtivani.app.ask.QueryHandler
import `in`.drishtivani.app.feedback.PannedEarcon
import `in`.drishtivani.app.feedback.TriggerFeedback
import `in`.drishtivani.app.hazard.HazardAlert
import `in`.drishtivani.app.hazard.HazardAlertSink
import `in`.drishtivani.app.hazard.HazardCallout
import `in`.drishtivani.app.hazard.HazardEngine
import `in`.drishtivani.app.hazard.HazardTier
import `in`.drishtivani.app.perception.AdaptiveFpsPacer
import `in`.drishtivani.app.perception.CameraController
import `in`.drishtivani.app.perception.FrameGrabber
import `in`.drishtivani.app.perception.HazardPerceptionPipeline
import `in`.drishtivani.app.perception.LiteRtYoloDetector
import `in`.drishtivani.app.perception.NoOpDetector
import `in`.drishtivani.app.sensors.EgoMotionSensor
import `in`.drishtivani.app.settings.AppPermission
import `in`.drishtivani.app.settings.SettingsStore
import `in`.drishtivani.app.sos.SosController
import `in`.drishtivani.app.speech.AudioArbiter
import `in`.drishtivani.app.speech.Priority
import `in`.drishtivani.app.speech.Prompts
import `in`.drishtivani.app.speech.Speaker
import `in`.drishtivani.app.speech.Utterance
import `in`.drishtivani.app.triggers.HandlerScheduler
import `in`.drishtivani.app.triggers.MediaButtonPatternDetector
import `in`.drishtivani.app.triggers.PressPatternDetector
import `in`.drishtivani.app.triggers.TriggerAction
import `in`.drishtivani.app.triggers.TriggerSink
import `in`.drishtivani.app.triggers.TriggerSource
import `in`.drishtivani.app.triggers.VolumeKey
import `in`.drishtivani.app.triggers.VolumeKeyAdapter

/**
 * Foreground service (types camera | microphone | location) that keeps Drishti working with the
 * screen off and locked:
 *  - an active MediaSessionCompat with remote playback through a VolumeProviderCompat, so the
 *    system routes hardware volume keys to us instead of changing a stream;
 *  - the same session's media-button callback for the earbud double-press;
 *  - CameraX analysis -> LiteRT YOLO -> tracker -> hazard engine (with IMU ego-motion) ->
 *    panned earcon + haptics + spoken alert;
 *  - Ask through Wispr Flow (AskActivity) answered by the Drishti proxy with the camera frame;
 *  - the single AudioArbiter that owns speech output.
 *
 * Must be started from the foreground (the settings screen) so camera/mic "while-in-use" access
 * is allowed for the service's lifetime.
 */
class DrishtiService : LifecycleService(), TriggerSink {
    private lateinit var settings: SettingsStore
    private lateinit var feedback: TriggerFeedback
    private lateinit var speaker: Speaker
    private lateinit var arbiter: AudioArbiter
    private lateinit var ask: AskController
    private lateinit var sos: SosController
    private lateinit var session: MediaSessionCompat
    private lateinit var volumeAdapter: VolumeKeyAdapter
    private lateinit var volumeDetector: PressPatternDetector
    private lateinit var mediaButtons: MediaButtonPatternDetector
    private val silentLoop = SilentAudioLoop()
    private var camera: CameraController? = null
    private var pipeline: HazardPerceptionPipeline? = null
    private lateinit var ego: EgoMotionSensor
    private lateinit var earcon: PannedEarcon
    private val grabber = FrameGrabber()
    private lateinit var proxy: ProxyQueryHandler

    /** Answers Wispr Flow questions; the proxy (cloud, with the camera frame) by default. */
    var queryHandler: QueryHandler? = null

    override fun onCreate() {
        super.onCreate()
        settings = SettingsStore(this)
        feedback = TriggerFeedback(this)
        val scheduler = HandlerScheduler()
        speaker = Speaker(this) { id -> arbiter.onDone(id) }
        arbiter = AudioArbiter(scheduler, speaker)
        ego = EgoMotionSensor(this)
        earcon = PannedEarcon()
        proxy = ProxyQueryHandler({ settings.proxyUrl }, { settings.deviceId }, grabber)
        ask = AskController(this, settings, arbiter, queryHandlerProxy(), feedback::error)
        sos = SosController(this, settings, arbiter, scheduler, feedback::error)

        val stepper = VolumeStepper(this)
        volumeDetector = PressPatternDetector(scheduler, scheduler, object : PressPatternDetector.Listener {
            override fun onTrigger(action: TriggerAction) =
                this@DrishtiService.onTrigger(action, TriggerSource.MEDIA_SESSION_VOLUME)
            override fun onPassThrough(key: VolumeKey, presses: Int) {
                // SOS 112 confirmation takes single presses before they change the volume.
                if (presses == 1 && sos.onVolumeKey(key)) return
                stepper.apply(key, presses)
            }
        })
        volumeAdapter = VolumeKeyAdapter(volumeDetector)
        mediaButtons = MediaButtonPatternDetector(scheduler, scheduler, onDoublePress = {
            onTrigger(TriggerAction.ASK, TriggerSource.MEDIA_BUTTON)
        })
        session = createSession()
        // Single volume presses go to the SOS 112 confirmation first (volume-up = call).
        TriggerRouter.attach(this, { key -> sos.onVolumeKey(key) }, ask)
    }

    /** Indirection so a later [queryHandler] assignment takes effect without rebuilding AskController. */
    private fun queryHandlerProxy() =
        QueryHandler { query, reply -> (queryHandler ?: proxy).handle(query, reply) }

    /** Hazard alert from the analysis thread: haptics + panned earcon, then the spoken alert. */
    private val hazardSink = HazardAlertSink { alert: HazardAlert ->
        val main = ContextCompat.getMainExecutor(this)
        main.execute {
            feedback.hazard(alert.vibration)
            earcon.play(alert.tier, alert.pan) {
                main.execute {
                    val priority = if (alert.tier == HazardTier.DANGER) Priority.DANGER else Priority.CAUTION
                    arbiter.submit(Utterance(alert.text, priority, alert.languageTag))
                }
            }
        }
    }

    private fun startPerception() {
        val detector = LiteRtYoloDetector.create(this)
        if (detector == null) Log.w(TAG, Prompts.DETECTOR_MODEL_MISSING + ": hazard alerts are off")
        val power = getSystemService(PowerManager::class.java)
        val p = HazardPerceptionPipeline(
            detector = detector ?: NoOpDetector(),
            callout = HazardCallout(HazardEngine(ego.estimator), { settings.languageTag }, hazardSink),
            pacer = AdaptiveFpsPacer(
                walkingState = { now -> ego.estimator.getWalkingState(now) },
                batteryLow = { power?.isPowerSaveMode == true },
            ),
            grabber = grabber,
            clock = SystemClock::elapsedRealtime,
        )
        pipeline = p
        camera = CameraController(this, this, p).also { it.start() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        if (intent?.action == ACTION_STOP) {
            settings.serviceWanted = false
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_TEST_SOS) {
            feedback.confirm(TriggerAction.SOS)
            ask.cancel()
            sos.start(test = true)
        }
        if (!goForeground()) {
            stopSelf()
            return START_NOT_STICKY
        }
        session.isActive = true
        silentLoop.start()
        ego.start()
        if (settings.cameraPerception && AppPermission.CAMERA.isGranted(this) && camera == null) {
            startPerception()
        }
        return START_STICKY
    }

    /**
     * Android 14+ throws if a foreground type is declared without its runtime permission, so only
     * the types whose permissions are granted are requested.
     */
    private fun goForeground(): Boolean {
        var types = 0
        if (AppPermission.MICROPHONE.isGranted(this)) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        if (AppPermission.CAMERA.isGranted(this) && settings.cameraPerception) {
            types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        }
        if (AppPermission.LOCATION.isGranted(this)) types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        if (types == 0) {
            // The settings screen explains and requests the permissions.
            Log.w(TAG, "No foreground-service permission granted; not starting")
            return false
        }
        return try {
            ServiceCompat.startForeground(this, ServiceNotification.ID, ServiceNotification.build(this), types)
            true
        } catch (e: RuntimeException) {
            // ForegroundServiceStartNotAllowedException / SecurityException.
            Log.e(TAG, "startForeground refused", e)
            false
        }
    }

    private fun createSession(): MediaSessionCompat {
        val s = MediaSessionCompat(this, "DrishtiTriggers")
        s.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setState(PlaybackStateCompat.STATE_PLAYING, 0, 1f)
                .setActions(PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE)
                .build(),
        )
        // Remote playback: volume keys call onAdjustVolume instead of changing a local stream.
        s.setPlaybackToRemote(object : VolumeProviderCompat(VolumeProviderCompat.VOLUME_CONTROL_RELATIVE, 100, 50) {
            override fun onAdjustVolume(direction: Int) {
                volumeAdapter.onAdjustVolume(direction)
                currentVolume = 50 // pattern presses leave the volume where it was
            }
        })
        s.setCallback(object : MediaSessionCompat.Callback() {
            override fun onMediaButtonEvent(mediaButtonEvent: Intent): Boolean {
                val event = mediaButtonEvent.keyEventExtra() ?: return false
                return when (event.keyCode) {
                    KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                    KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE,
                    -> {
                        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) mediaButtons.onPress()
                        true // handled here, so MediaSessionCompat's own double-tap -> skip logic never runs
                    }
                    else -> false
                }
            }
        })
        return s
    }

    @Suppress("DEPRECATION")
    private fun Intent.keyEventExtra(): KeyEvent? =
        if (android.os.Build.VERSION.SDK_INT >= 33) getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
        else getParcelableExtra(Intent.EXTRA_KEY_EVENT)

    override fun onTrigger(action: TriggerAction, source: TriggerSource) {
        Log.i(TAG, "Trigger $action from $source")
        feedback.confirm(action)
        when (action) {
            TriggerAction.ASK -> if (!sos.isActive) ask.ask()
            TriggerAction.REPEAT_LAST -> ask.repeatLast()
            TriggerAction.SOS -> {
                ask.cancel()
                sos.start()
            }
        }
    }

    override fun onDestroy() {
        TriggerRouter.detach(this)
        volumeDetector.reset()
        mediaButtons.reset()
        ask.cancel()
        sos.cancel()
        camera?.shutdown()
        camera = null
        pipeline?.close()
        pipeline = null
        ego.stop()
        earcon.close()
        proxy.close()
        silentLoop.stop()
        session.isActive = false
        session.release()
        arbiter.stopAll()
        speaker.shutdown()
        feedback.release()
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "in.drishtivani.app.action.STOP"
        const val ACTION_TEST_SOS = "in.drishtivani.app.action.TEST_SOS"
        private const val TAG = "DrishtiService"

        fun start(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, DrishtiService::class.java))
        }

        /** Runs the SOS flow in test mode (marked SMS, never dials 112); starts the service if needed. */
        fun testSos(context: Context) {
            ContextCompat.startForegroundService(
                context,
                Intent(context, DrishtiService::class.java).setAction(ACTION_TEST_SOS),
            )
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, DrishtiService::class.java))
        }
    }
}
