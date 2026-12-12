package `in`.drishtivani.app.perception

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * RGBA camera frames to Bitmaps: the letterboxed model input and the upright JPEG for the cloud.
 * Reuses its bitmaps; one instance per thread.
 */
class FrameBitmaps {
    private var raw: Bitmap? = null
    private var packed: ByteBuffer? = null
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val matrix = Matrix()

    /** The frame in sensor orientation (not rotated). Valid until the next call. */
    fun rawBitmap(frame: FrameInput): Bitmap {
        val bmp = raw?.takeIf { it.width == frame.width && it.height == frame.height }
            ?: Bitmap.createBitmap(frame.width, frame.height, Bitmap.Config.ARGB_8888).also { raw = it }
        val src = frame.rgba
        src.rewind()
        val rowBytes = frame.width * 4
        if (frame.rowStride == rowBytes) {
            bmp.copyPixelsFromBuffer(src)
        } else {
            // Row padding: pack the rows first.
            val dst = packed?.takeIf { it.capacity() == rowBytes * frame.height }
                ?: ByteBuffer.allocateDirect(rowBytes * frame.height).also { packed = it }
            dst.clear()
            val row = ByteArray(rowBytes)
            for (y in 0 until frame.height) {
                src.position(y * frame.rowStride)
                src.get(row, 0, rowBytes)
                dst.put(row)
            }
            dst.rewind()
            bmp.copyPixelsFromBuffer(dst)
        }
        return bmp
    }

    /** Draws the upright frame into [target], scaled by [scale] and centred in the given rect. */
    fun drawUpright(
        raw: Bitmap,
        rotationDegrees: Int,
        target: Bitmap,
        scale: Float,
        centreX: Float,
        centreY: Float,
        background: Int?,
    ) {
        val canvas = Canvas(target)
        if (background != null) canvas.drawColor(background)
        matrix.reset()
        matrix.postTranslate(-raw.width / 2f, -raw.height / 2f)
        matrix.postRotate(rotationDegrees.toFloat())
        matrix.postScale(scale, scale)
        matrix.postTranslate(centreX, centreY)
        canvas.drawBitmap(raw, matrix, paint)
    }

    /** Letterboxes the upright frame into [input] (inputSize²) with grey 114 padding. */
    fun letterbox(frame: FrameInput, lb: YoloDecoder.Letterbox, input: Bitmap) {
        val raw = rawBitmap(frame)
        val pad = YoloDecoder.PAD_VALUE
        drawUpright(
            raw, frame.rotationDegrees, input, lb.scale.toFloat(),
            lb.padX + lb.newWidth / 2f, lb.padY + lb.newHeight / 2f, Color.rgb(pad, pad, pad),
        )
    }

    /** Upright JPEG with the long edge at most [maxLongEdge] px. */
    fun jpeg(frame: FrameInput, maxLongEdge: Int, quality: Int): ByteArray {
        val raw = rawBitmap(frame)
        val w = frame.uprightWidth
        val h = frame.uprightHeight
        val scale = minOf(1f, maxLongEdge.toFloat() / max(w, h))
        val outW = (w * scale).roundToInt().coerceAtLeast(1)
        val outH = (h * scale).roundToInt().coerceAtLeast(1)
        val out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
        try {
            drawUpright(raw, frame.rotationDegrees, out, scale, outW / 2f, outH / 2f, null)
            val bytes = ByteArrayOutputStream(256 * 1024)
            out.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
            return bytes.toByteArray()
        } finally {
            out.recycle()
        }
    }
}
