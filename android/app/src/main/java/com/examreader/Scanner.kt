package com.examreader

import android.graphics.Matrix
import android.view.View
import android.view.ViewGroup
import androidx.camera.view.PreviewView
import org.json.JSONArray
import android.os.SystemClock
import com.mrousavy.camera.react.CameraDevicesManager
import java.util.concurrent.atomic.AtomicBoolean


import android.util.AtomicFile
import android.util.Log

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import com.mrousavy.camera.frameprocessors.Frame
import com.mrousavy.camera.frameprocessors.FrameProcessorPlugin
import com.mrousavy.camera.frameprocessors.FrameProcessorPluginRegistry
import java.io.File
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

private object Engine {
    init { System.loadLibrary("scanner") }
    external fun frame(plane: ByteBuffer, width: Int, height: Int, stride: Int,
                       stream: String, timestamp: Long, reference: String): String
    external fun check(path: String, blank: String, output: String, starts: DoubleArray): String
}

private val previewWorker = Executors.newSingleThreadExecutor()
@Volatile private var emitter: ReactApplicationContext? = null

private fun findPreview(view: View): PreviewView? {
    if (view is PreviewView) return view
    if (view is ViewGroup) for (i in 0 until view.childCount) {
        findPreview(view.getChildAt(i))?.let { return it }
    }
    return null
}

private fun publish(event: String, result: JSONObject, toSensor: Matrix) {
    val context = emitter ?: return
    context.runOnUiQueueThread {
        val root = context.currentActivity?.window?.decorView ?: return@runOnUiQueueThread
        val preview = findPreview(root) ?: return@runOnUiQueueThread
        val toView = preview.sensorToViewTransform ?: return@runOnUiQueueThread
        if (preview.width == 0 || preview.height == 0) return@runOnUiQueueThread
        // PreviewView can use a rotated intermediate surface. Let CameraX account
        // for that surface, the sensor crop and the current view scale together.
        val raw = result.getJSONArray("corners")
        val xy = FloatArray(raw.length()) { raw.getDouble(it).toFloat() }
        if (xy.isNotEmpty()) {
            toSensor.mapPoints(xy)
            toView.mapPoints(xy)
        }
        result.put("corners", JSONArray(xy.toList())).put("rotation", 0)
            .put("width", preview.width).put("height", preview.height)
        context.emitDeviceEvent(event, result.toString())
    }
}

fun registerPaperPlugin() {
    FrameProcessorPluginRegistry.addFrameProcessorPlugin("paper") { _, options ->
        val event = "paper:" + options?.get("session")
        val reference = options?.get("reference") as? String ?: ""
        object : FrameProcessorPlugin() {
            private val working = AtomicBoolean()
            private var last = 0L
            private var buffer = ByteBuffer.allocateDirect(0)
            override fun callback(frame: Frame, params: Map<String, Any>?): Any? {
                val time = SystemClock.elapsedRealtime()
                if (time-last < 125 || !working.compareAndSet(false,true)) return null
                last = time
                val sent = System.currentTimeMillis()
                val orientation = frame.imageProxy.imageInfo.rotationDegrees
                val stream = "$event/$orientation"
                val plane = frame.imageProxy.planes[0]
                val y = plane.buffer.duplicate()
                val width = frame.width
                val height = frame.height
                val stride = plane.rowStride
                val toSensor = Matrix()
                if (!frame.imageProxy.imageInfo.sensorToBufferTransformMatrix.invert(toSensor)) {
                    working.set(false)
                    return null
                }
                // The camera owns the planes only until this callback returns.
                if (buffer.capacity() < y.remaining()) buffer = ByteBuffer.allocateDirect(y.remaining())
                buffer.clear()
                buffer.put(y)
                buffer.flip()
                previewWorker.execute {
                    try {
                        val result = JSONObject(Engine.frame(buffer, width, height, stride, stream, time, reference))
                            .put("sent", sent).put("sampledAt", time).put("orientation", orientation)
                        publish(event, result, toSensor)
                    } finally {
                        working.set(false)
                    }
                }
                return null
            }
        }
    }
}

private class Scanner(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val worker = Executors.newSingleThreadExecutor()
    private val root = File(context.filesDir, "papers")
    private val index = AtomicFile(File(root, "index.json"))

    override fun getName() = "Scanner"
    override fun getConstants() = mapOf<String, Any>("version" to BuildConfig.VERSION_NAME)
    override fun initialize() {
        super.initialize()
        emitter = context
    }
    override fun invalidate() {
        if (emitter === context) emitter = null
        worker.shutdown()
        super.invalidate()
    }
    @ReactMethod
    fun refreshCameras() {
        (context.getNativeModule("CameraDevices") as? CameraDevicesManager)?.sendAvailableDevicesChangedEvent()
    }

    private fun task(promise: Promise, action: () -> String) {
        worker.execute {
            try { promise.resolve(action()) }
            catch (e: Exception) { promise.reject("LOCAL_IO", "Yerel işlem tamamlanamadı.") }
        }
    }

    @ReactMethod
    fun load(promise: Promise) = task(promise) {
        root.mkdirs()
        if (index.baseFile.exists() || File(root, "index.json.bak").exists())
            index.readFully().toString(Charsets.UTF_8) else ""
    }

    @ReactMethod
    fun save(json: String, promise: Promise) = task(promise) {
        val stream = index.startWrite()
        try {
            stream.write(json.toByteArray())
            index.finishWrite(stream)
        } catch (e: Exception) {
            index.failWrite(stream)
            throw e
        }
        "ok"
    }

    @ReactMethod
    fun process(path: String, blank: String, starts: ReadableArray, promise: Promise) = task(promise) {
        val input = File(path.removePrefix("file://")).canonicalFile
        require(input.path.startsWith(context.cacheDir.canonicalPath + "/"))
        val folder = File(root, UUID.randomUUID().toString())
        check(folder.mkdirs())
        val original = File(folder, "original.jpg")
        input.copyTo(original)
        input.delete()
        val output = File(folder, "aligned.jpg")
        val rows = DoubleArray(starts.size()) { starts.getDouble(it) }
        val result = JSONObject(Engine.check(original.path, blank, output.path, rows))
            .put("original", original.path)
        if (blank.isNotEmpty()) {
            Log.d("PaperMatch", "status=${result.optString("status")} "
                + "matches=${result.optInt("matches")} inliers=${result.optInt("inliers")} "
                + "coverage=${result.optDouble("coverage")} overlap=${result.optDouble("overlap")} "
                + "error90=${result.optDouble("error90")} displacement=${result.optDouble("displacement")} "
                + "reason=${result.optString("reason")}")
            if (result.getString("status") == "ok") {
                // Pre-0.1.4 templates only have the original. Cache the new
                // plane without replacing the old original, index or history.
                val adjusted = File(folder, "aligned-reference.jpg")
                val reference = if (adjusted.isFile) adjusted else File(File(blank).parentFile, "aligned.jpg")
                if (!reference.isFile) {
                    val temp = File(reference.parentFile, "reference-tmp.jpg")
                    val rebuilt = JSONObject(Engine.check(blank, "", temp.path, doubleArrayOf()))
                    if (rebuilt.getString("status") != "ok" || !temp.renameTo(reference))
                        result.put("status", "template")
                }
                if (result.getString("status") == "ok") {
                    result.put("reference", reference.path)
                    result.put("reading", File(folder, "aligned-read.png").path)
                    result.put("crops", JSONArray(rows.indices.map {
                        File(folder, "aligned-q${it+1}.png").path
                    }))
                }
            }
        }
        if (output.isFile && result.getString("status") == "ok") result.put("aligned", output.path)
        File(folder, "result.json").writeText(result.toString())
        result.toString()
    }
}

class ScannerPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext) = listOf<NativeModule>(Scanner(context))
    override fun createViewManagers(context: ReactApplicationContext) = emptyList<ViewManager<*, *>>()
}



