package `in`.drishtivani.app.perception

import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import org.json.JSONArray
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Delegate
import org.tensorflow.lite.Interpreter
import org.tensorflow.lite.gpu.CompatibilityList
import org.tensorflow.lite.gpu.GpuDelegate
import org.tensorflow.lite.nnapi.NnApiDelegate
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.MappedByteBuffer
import java.nio.channels.FileChannel

/**
 * YOLO11n / YOLOv8n (training/export.py) on LiteRT. Delegates are tried in order GPU, NNAPI,
 * CPU (XNNPACK, 4 threads); each candidate must survive a warm-up inference before it is used.
 *
 * Contract (training/README.md): input [1, S, S, 3] NHWC, RGB in [0, 1], letterboxed with grey
 * 114; int8 weights with float32 I/O (quantized I/O is handled too). Output is the raw head
 * [1, 4 + nc, N] without NMS; boxes normalized to [0, 1] (pixel boxes are auto-detected).
 * Labels: assets/labels.txt (one per line, ID order), or classes.json as a fallback.
 */
class LiteRtYoloDetector private constructor(
    private val interpreter: Interpreter,
    private val delegate: Delegate?,
    private val labels: List<String>,
    val backend: String,
) : Detector {
    override val isOperational: Boolean = true

    private val inputTensor = interpreter.getInputTensor(0)
    private val inputSize = inputTensor.shape()[1]
    private val inputType = inputTensor.dataType()
    private val inputScale = inputTensor.quantizationParams().scale
    private val inputZero = inputTensor.quantizationParams().zeroPoint
    private val outputTensor = interpreter.getOutputTensor(0)
    private val outputType = outputTensor.dataType()
    private val outputScale = outputTensor.quantizationParams().scale
    private val outputZero = outputTensor.quantizationParams().zeroPoint
    private val layout = YoloDecoder.resolveOutputLayout(outputTensor.shape(), labels.size)

    private val inputBuffer: ByteBuffer = ByteBuffer.allocateDirect(inputTensor.numBytes()).order(ByteOrder.nativeOrder())
    private val outputBuffer: ByteBuffer = ByteBuffer.allocateDirect(outputTensor.numBytes()).order(ByteOrder.nativeOrder())
    private val outputValues = FloatArray(outputTensor.numElements())
    private val inputBitmap: Bitmap = Bitmap.createBitmap(inputSize, inputSize, Bitmap.Config.ARGB_8888)
    private val pixels = IntArray(inputSize * inputSize)
    private val bitmaps = FrameBitmaps()

    override fun detect(frame: FrameInput): DetectionFrame {
        val w = frame.uprightWidth
        val h = frame.uprightHeight
        val lb = YoloDecoder.computeLetterbox(w, h, inputSize)
        bitmaps.letterbox(frame, lb, inputBitmap)
        fillInput()
        outputBuffer.rewind()
        interpreter.run(inputBuffer, outputBuffer)
        readOutput()
        return DetectionFrame(YoloDecoder.decode(outputValues, layout, labels, lb, w, h), w, h)
    }

    private fun fillInput() {
        inputBitmap.getPixels(pixels, 0, inputSize, 0, 0, inputSize, inputSize)
        inputBuffer.rewind()
        for (p in pixels) {
            val r = (p shr 16) and 0xFF
            val g = (p shr 8) and 0xFF
            val b = p and 0xFF
            when (inputType) {
                DataType.FLOAT32 -> {
                    inputBuffer.putFloat(r / 255f)
                    inputBuffer.putFloat(g / 255f)
                    inputBuffer.putFloat(b / 255f)
                }
                else -> {
                    // Quantized input: q = v / scale + zeroPoint, with v in [0, 1].
                    putQuantized(r / 255f)
                    putQuantized(g / 255f)
                    putQuantized(b / 255f)
                }
            }
        }
        inputBuffer.rewind()
    }

    private fun putQuantized(v: Float) {
        val scale = if (inputScale == 0f) 1f / 255f else inputScale
        val q = Math.round(v / scale) + inputZero
        val clamped = if (inputType == DataType.INT8) q.coerceIn(-128, 127) else q.coerceIn(0, 255)
        inputBuffer.put(clamped.toByte())
    }

    private fun readOutput() {
        outputBuffer.rewind()
        when (outputType) {
            DataType.FLOAT32 -> outputBuffer.asFloatBuffer().get(outputValues)
            DataType.INT8 -> for (i in outputValues.indices) outputValues[i] = (outputBuffer.get().toInt() - outputZero) * outputScale
            DataType.UINT8 -> for (i in outputValues.indices) {
                outputValues[i] = ((outputBuffer.get().toInt() and 0xFF) - outputZero) * outputScale
            }
            else -> error("Unsupported YOLO output type $outputType")
        }
    }

    override fun close() {
        interpreter.close()
        (delegate as? AutoCloseable)?.close()
        inputBitmap.recycle()
    }

    companion object {
        const val MODEL_ASSET = "drishti_yolo_int8.tflite"
        const val LABELS_ASSET = "labels.txt"
        const val CLASSES_JSON_ASSET = "classes.json"
        private const val TAG = "LiteRtYoloDetector"

        fun modelPresent(context: Context): Boolean =
            context.assets.list("")?.contains(MODEL_ASSET) == true

        /** Loads the model and picks a backend; null if the asset is missing or nothing works. */
        fun create(context: Context): LiteRtYoloDetector? {
            if (!modelPresent(context)) {
                Log.w(TAG, "No $MODEL_ASSET in assets")
                return null
            }
            val labels = loadLabels(context) ?: run {
                Log.e(TAG, "No $LABELS_ASSET or $CLASSES_JSON_ASSET next to the model")
                return null
            }
            val model = try {
                mapModel(context)
            } catch (e: Exception) {
                Log.e(TAG, "Cannot map $MODEL_ASSET (is it compressed in the APK?)", e)
                return null
            }
            val attempts: List<Pair<String, () -> Delegate?>> = listOf(
                "gpu" to {
                    val compat = CompatibilityList()
                    try {
                        if (compat.isDelegateSupportedOnThisDevice) GpuDelegate(compat.bestOptionsForThisDevice) else null
                    } finally {
                        compat.close()
                    }
                },
                "nnapi" to { NnApiDelegate() },
                "cpu" to { null },
            )
            for ((name, makeDelegate) in attempts) {
                var delegate: Delegate? = null
                var interpreter: Interpreter? = null
                try {
                    delegate = makeDelegate()
                    if (delegate == null && name != "cpu") continue
                    val options = Interpreter.Options().setNumThreads(4)
                    delegate?.let { options.addDelegate(it) }
                    interpreter = Interpreter(model, options)
                    val detector = LiteRtYoloDetector(interpreter, delegate, labels, name)
                    detector.warmUp()
                    Log.i(TAG, "YOLO on $name: ${labels.size} classes, input ${detector.inputSize}")
                    return detector
                } catch (t: Throwable) {
                    // UnsatisfiedLinkError / IllegalArgumentException from a delegate that cannot run
                    // this graph: fall through to the next backend.
                    Log.w(TAG, "Backend $name unavailable: ${t.message}")
                    interpreter?.close()
                    (delegate as? AutoCloseable)?.close()
                }
            }
            return null
        }

        private fun mapModel(context: Context): MappedByteBuffer =
            context.assets.openFd(MODEL_ASSET).use { fd ->
                FileInputStream(fd.fileDescriptor).use { stream ->
                    stream.channel.map(FileChannel.MapMode.READ_ONLY, fd.startOffset, fd.declaredLength)
                }
            }

        private fun loadLabels(context: Context): List<String>? {
            readAsset(context, LABELS_ASSET)?.let { text ->
                YoloDecoder.parseLabels(text).takeIf { it.isNotEmpty() }?.let { return it }
            }
            readAsset(context, CLASSES_JSON_ASSET)?.let { text ->
                val arr = JSONArray(text)
                return List(arr.length()) { arr.getString(it) }.takeIf { it.isNotEmpty() }
            }
            return null
        }

        private fun readAsset(context: Context, name: String): String? = try {
            context.assets.open(name).bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: java.io.IOException) {
            null
        }
    }

    private fun warmUp() {
        inputBuffer.rewind()
        while (inputBuffer.hasRemaining()) inputBuffer.put(0.toByte())
        inputBuffer.rewind()
        outputBuffer.rewind()
        interpreter.run(inputBuffer, outputBuffer)
    }
}
