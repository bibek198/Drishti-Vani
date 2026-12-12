package `in`.drishtivani.app.sensors

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Feeds [EgoMotionEstimator] from SensorManager: Sensor.TYPE_STEP_DETECTOR when the phone has one
 * (and, on Android 10+, ACTIVITY_RECOGNITION is granted), otherwise the accelerometer at ~50 Hz.
 *
 * Timestamps: everything uses SystemClock.elapsedRealtime() at delivery, the same clock the
 * perception pipeline stamps frames with, so walking state and frames line up. Delivery latency
 * (a few ms for the accelerometer, up to a few hundred ms for some step detectors) only shifts
 * the cadence window slightly.
 */
class EgoMotionSensor(context: Context, val estimator: EgoMotionEstimator = EgoMotionEstimator()) {
    private val appContext = context.applicationContext
    private val sensors: SensorManager? = appContext.getSystemService(SensorManager::class.java)
    private var registered: Sensor? = null

    private val listener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent) {
            val now = SystemClock.elapsedRealtime().toDouble()
            when (event.sensor.type) {
                Sensor.TYPE_STEP_DETECTOR -> estimator.ingestStep(now)
                Sensor.TYPE_ACCELEROMETER ->
                    estimator.ingestAccel(now, event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble())
            }
        }

        override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit
    }

    /** Which source is active: "step_detector", "accelerometer" or "none". */
    val source: String
        get() = when (registered?.type) {
            Sensor.TYPE_STEP_DETECTOR -> "step_detector"
            Sensor.TYPE_ACCELEROMETER -> "accelerometer"
            else -> "none"
        }

    fun start() {
        val sm = sensors ?: return
        if (registered != null) return
        val step = sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)
        if (step != null && canUseStepDetector() && sm.registerListener(listener, step, SensorManager.SENSOR_DELAY_FASTEST)) {
            registered = step
            estimator.stepSensorActive = true
        } else {
            val accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            if (accel != null && sm.registerListener(listener, accel, ACCEL_PERIOD_US)) registered = accel
        }
        Log.i(TAG, "Ego-motion source: $source")
    }

    fun stop() {
        sensors?.unregisterListener(listener)
        registered = null
        estimator.stepSensorActive = false
        estimator.reset()
    }

    /** Android 10+ gates step sensors behind ACTIVITY_RECOGNITION (a runtime permission). */
    private fun canUseStepDetector(): Boolean =
        Build.VERSION.SDK_INT < 29 ||
            ContextCompat.checkSelfPermission(appContext, android.Manifest.permission.ACTIVITY_RECOGNITION) ==
            PackageManager.PERMISSION_GRANTED

    private companion object {
        const val TAG = "EgoMotionSensor"

        /** 50 Hz: enough for the step filter, which was tuned at 60 Hz. */
        const val ACCEL_PERIOD_US = 20_000
    }
}
