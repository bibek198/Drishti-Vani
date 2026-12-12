package `in`.drishtivani.app.perception

import android.content.Context
import android.util.Log
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * CameraX ImageAnalysis at 1280x720 (back camera), RGBA_8888, latest-frame-only so a slow model
 * never builds a backlog. Every camera frame reaches the pipeline, which decides (adaptive FPS)
 * which ones to analyse. Bound to the service's lifecycle, so it keeps running with the screen
 * off. Requires CAMERA and a foreground service of type camera.
 */
class CameraController(
    private val context: Context,
    private val owner: LifecycleOwner,
    private val pipeline: PerceptionPipeline,
) {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "drishti-analysis") }
    private var provider: ProcessCameraProvider? = null

    fun start() {
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            try {
                val p = future.get()
                provider = p
                val analysis = ImageAnalysis.Builder()
                    .setResolutionSelector(
                        ResolutionSelector.Builder()
                            .setResolutionStrategy(
                                ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
                            )
                            .build(),
                    )
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .build()
                analysis.setAnalyzer(executor) { image ->
                    try {
                        val plane = image.planes[0]
                        pipeline.onFrame(
                            FrameInput(
                                width = image.width,
                                height = image.height,
                                rotationDegrees = image.imageInfo.rotationDegrees,
                                timestampNs = image.imageInfo.timestamp,
                                rgba = plane.buffer,
                                rowStride = plane.rowStride,
                            ),
                        )
                    } catch (e: RuntimeException) {
                        Log.e(TAG, "Perception pipeline failed on a frame", e)
                    } finally {
                        image.close()
                    }
                }
                p.unbindAll()
                p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, analysis)
            } catch (e: Exception) {
                Log.e(TAG, "Camera start failed", e)
            }
        }, ContextCompat.getMainExecutor(context))
    }

    fun stop() {
        provider?.unbindAll()
        provider = null
    }

    fun shutdown() {
        stop()
        executor.shutdown()
    }

    private companion object {
        const val TAG = "CameraController"
    }
}
