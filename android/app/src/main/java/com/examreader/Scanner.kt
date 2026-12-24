package com.examreader

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.SystemClock
import android.util.AtomicFile
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.camera.view.PreviewView
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.mlkit.common.MlKitException
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import com.mrousavy.camera.frameprocessors.Frame
import com.mrousavy.camera.frameprocessors.FrameProcessorPlugin
import com.mrousavy.camera.frameprocessors.FrameProcessorPluginRegistry
import com.mrousavy.camera.react.CameraDevicesManager
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

/**
 * true: Google ML Kit Document Scanner API aktiftir; eski VisionCamera + OpenCV tarayıcı devre dışıdır.
 * false: Geri dönüş (rollback) amacıyla eski VisionCamera + OpenCV tarayıcıya dönülür.
 */
const val USE_MLKIT_DOCUMENT_SCANNER = true

// Eski OpenCV C++ tarayıcı köprüsü — geri dönüş için korunuyor; Kotlin object olduğu için
// USE_MLKIT_DOCUMENT_SCANNER = true iken çağrılmaz ve libscanner.so yüklenmez.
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

// Eski VisionCamera frame processor eklentisi (USE_MLKIT_DOCUMENT_SCANNER = true iken çağrılmaz).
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
    private val scanInProgress = AtomicBoolean(false)

    override fun getName() = "Scanner"
    override fun getConstants() = mapOf<String, Any>(
        "version" to BuildConfig.VERSION_NAME,
        "scannerEngine" to if (USE_MLKIT_DOCUMENT_SCANNER) "mlkit" else "legacy"
    )
    override fun initialize() {
        super.initialize()
        emitter = context
    }
    override fun invalidate() {
        if (emitter === context) emitter = null
        scanInProgress.set(false)
        worker.shutdown()
        super.invalidate()
    }

    // Eski VisionCamera kamera yenileme çağrısı (geri dönüş için korunuyor).
    @ReactMethod
    fun refreshCameras() {
        if (USE_MLKIT_DOCUMENT_SCANNER) return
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

    /**
     * Google ML Kit Document Scanner API (SCANNER_MODE_FULL + galeri içe aktarma + JPEG)
     * başlatır ve temizlenmiş taranan sayfa URI'lerini ExamReader arşiv akışına bağlar.
     */
    @ReactMethod
    fun scanDocument(blank: String, starts: ReadableArray, pageLimit: Int, promise: Promise) {
        val rows = DoubleArray(starts.size()) { starts.getDouble(it) }
        val activity = context.currentActivity as? MainActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Tarayıcı başlatılamadı. Uygulama ekranı hazır değil.")
            return
        }

        val gmsStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(activity)
        if (gmsStatus != ConnectionResult.SUCCESS) {
            promise.reject(
                "PLAY_SERVICES_UNAVAILABLE",
                "Google Play Hizmetleri bu cihazda kullanılamıyor veya güncel değil. Lütfen Google Play Hizmetleri'ni güncelleyip tekrar deneyin."
            )
            return
        }

        if (!scanInProgress.compareAndSet(false, true)) {
            promise.reject("SCAN_IN_PROGRESS", "Tarama zaten devam ediyor.")
            return
        }

        val optionsBuilder = GmsDocumentScannerOptions.Builder()
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .setGalleryImportAllowed(true)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
        if (pageLimit > 0) {
            optionsBuilder.setPageLimit(pageLimit)
        }

        val scanner = GmsDocumentScanning.getClient(optionsBuilder.build())
        scanner.getStartScanIntent(activity)
            .addOnSuccessListener { intentSender ->
                activity.runOnUiThread {
                    try {
                        activity.launchDocumentScanner(intentSender) { activityResult ->
                            if (activityResult.resultCode == Activity.RESULT_CANCELED) {
                                scanInProgress.set(false)
                                promise.resolve(JSONObject().put("status", "cancelled").put("cancelled", true).toString())
                                return@launchDocumentScanner
                            }
                            if (activityResult.resultCode != Activity.RESULT_OK) {
                                scanInProgress.set(false)
                                promise.reject("SCAN_FAILED", "Tarama tamamlanamadı. Lütfen tekrar deneyin.")
                                return@launchDocumentScanner
                            }

                            val scanResult = GmsDocumentScanningResult.fromActivityResultIntent(activityResult.data)
                            val pages = scanResult?.pages
                            if (pages.isNullOrEmpty()) {
                                scanInProgress.set(false)
                                promise.reject("NO_PAGES", "Taranmış sayfa alınamadı. Lütfen tekrar deneyin.")
                                return@launchDocumentScanner
                            }

                            worker.execute {
                                try {
                                    root.mkdirs()
                                    val savedPages = JSONArray()
                                    for (page in pages) {
                                        savedPages.put(persistMlKitPage(page.imageUri, blank, rows))
                                    }
                                    val primary = JSONObject(savedPages.getJSONObject(0).toString())
                                    primary.put("pages", savedPages)
                                    scanResult.pdf?.let { pdf ->
                                        primary.put("pdfUri", pdf.uri.toString())
                                        primary.put("pdfPageCount", pdf.pageCount)
                                    }
                                    promise.resolve(primary.toString())
                                } catch (e: Exception) {
                                    Log.e("MlKitScanner", "Failed to persist scanned page", e)
                                    promise.reject("LOCAL_IO", "Taranan sayfa kaydedilemedi. Depolama alanını kontrol edin.")
                                } finally {
                                    scanInProgress.set(false)
                                }
                            }
                        }
                    } catch (e: Exception) {
                        scanInProgress.set(false)
                        Log.e("MlKitScanner", "Failed to launch IntentSender", e)
                        promise.reject("SCANNER_START_FAILED", "Belge tarayıcı ekranı açılamadı. Lütfen tekrar deneyin.")
                    }
                }
            }
            .addOnFailureListener { e ->
                scanInProgress.set(false)
                Log.e("MlKitScanner", "getStartScanIntent failed", e)
                val (code, message) = mapMlKitError(e)
                promise.reject(code, message)
            }
    }

    private fun mapMlKitError(e: Exception): Pair<String, String> = when (e) {
        is MlKitException -> when (e.errorCode) {
            MlKitException.UNSUPPORTED ->
                "SCANNER_UNSUPPORTED" to
                    "Bu cihaz Google ML Kit Belge Tarayıcı'yı desteklemiyor (en az 1,7 GB RAM ve güncel Google Play Hizmetleri gereklidir)."
            MlKitException.UNAVAILABLE,
            MlKitException.DEADLINE_EXCEEDED ->
                "SCANNER_UNAVAILABLE" to
                    "Belge tarayıcı modülü indirilemedi veya geçici olarak kullanılamıyor. İlk kullanımda internet bağlantınızı ve Google Play Hizmetleri'ni kontrol edin."
            else ->
                "MLKIT_ERROR" to
                    "Belge tarayıcı başlatılamadı (ML Kit hata kodu: ${e.errorCode}). Lütfen tekrar deneyin."
        }
        is ApiException -> when (e.statusCode) {
            CommonStatusCodes.SERVICE_VERSION_UPDATE_REQUIRED,
            CommonStatusCodes.API_NOT_CONNECTED ->
                "PLAY_SERVICES_UNAVAILABLE" to
                    "Google Play Hizmetleri güncel değil veya bağlanılamadı. Lütfen Google Play Hizmetleri'ni güncelleyin."
            CommonStatusCodes.NETWORK_ERROR ->
                "SCANNER_UNAVAILABLE" to
                    "Tarayıcı modülü için ağ bağlantısı gerekli. İnternet bağlantınızı kontrol edip tekrar deneyin."
            else ->
                "PLAY_SERVICES_ERROR" to
                    "Google Play Hizmetleri hatası (kod: ${e.statusCode}). Lütfen tekrar deneyin."
        }
        else ->
            "SCANNER_START_FAILED" to
                "Belge tarayıcı başlatılamadı: ${e.localizedMessage ?: "Bilinmeyen hata"}"
    }

    private fun persistMlKitPage(imageUri: Uri, blank: String, rows: DoubleArray): JSONObject {
        val folder = File(root, UUID.randomUUID().toString())
        check(folder.mkdirs())
        val original = File(folder, "original.jpg")
        context.contentResolver.openInputStream(imageUri)?.use { input ->
            FileOutputStream(original).use { output -> input.copyTo(output) }
        } ?: throw IllegalStateException("Taranan görüntü akışı açılamadı.")

        // ML Kit SCANNER_MODE_FULL çıktısı zaten köşe düzeltmesi, perspektif hizalama ve
        // gölge/leke temizliği yapılmış temiz JPEG olduğu için doğrudan aligned.jpg olarak kaydedilir.
        val aligned = File(folder, "aligned.jpg")
        original.copyTo(aligned, overwrite = true)

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(aligned.path, bounds)
        val width = max(0, bounds.outWidth)
        val height = max(0, bounds.outHeight)
        val identity = JSONArray(listOf(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0))

        val result = JSONObject()
            .put("status", "ok")
            .put("reason", "")
            .put("sourceUri", imageUri.toString())
            .put("original", original.path)
            .put("aligned", aligned.path)
            .put("width", width)
            .put("height", height)
            .put("imageWidth", width)
            .put("imageHeight", height)
            .put("sharpness", 0.0)
            .put("contrast", 0.0)
            .put("matches", 0)
            .put("inliers", 0)
            .put("coverage", 1.0)
            .put("overlap", 1.0)
            .put("angle", 0.0)
            .put("error90", 0.0)
            .put("displacement", 0.0)
            .put("matrix", identity)
            .put("pageMatrix", identity)
            .put("corners", JSONArray(listOf(0, 0, width, 0, width, height, 0, height)))
            .put("regions", JSONArray())

        if (blank.isNotEmpty()) {
            val blankFile = File(blank)
            val blankAligned = blankFile.parentFile?.let { File(it, "aligned.jpg") }
            val reference = when {
                blankAligned != null && blankAligned.isFile -> blankAligned
                blankFile.isFile -> blankFile
                else -> null
            }
            if (reference == null) {
                result.put("status", "template")
            } else {
                result.put("reference", reference.path)
                val reading = File(folder, "aligned-read.jpg")
                aligned.copyTo(reading, overwrite = true)
                result.put("reading", reading.path)

                val crops = JSONArray()
                val regions = JSONArray()
                if (rows.isNotEmpty()) {
                    val bitmap = BitmapFactory.decodeFile(aligned.path)
                    if (bitmap != null) {
                        try {
                            val sorted = rows.filter { it.isFinite() && it >= 0.0 && it < 1.0 }.sorted()
                            for (i in sorted.indices) {
                                val yStart = sorted[i]
                                val yNext = if (i + 1 < sorted.size) sorted[i + 1] else 1.0
                                val top = max(0, floor(max(0.0, yStart - 0.015) * bitmap.height).toInt())
                                val bottom = min(bitmap.height, ceil(min(1.0, yNext + 0.015) * bitmap.height).toInt())
                                val cropHeight = bottom - top
                                if (cropHeight <= 0) continue
                                val cropBitmap = Bitmap.createBitmap(bitmap, 0, top, bitmap.width, cropHeight)
                                try {
                                    val cropFile = File(folder, "aligned-q${i + 1}.jpg")
                                    FileOutputStream(cropFile).use { out ->
                                        cropBitmap.compress(Bitmap.CompressFormat.JPEG, 95, out)
                                    }
                                    crops.put(cropFile.path)
                                    val regTop = (top.toDouble() / bitmap.height * 2896.0).roundToInt()
                                    val regHeight = (cropHeight.toDouble() / bitmap.height * 2896.0).roundToInt()
                                    regions.put(JSONArray(listOf(0, regTop, 2048, regHeight)))
                                } finally {
                                    cropBitmap.recycle()
                                }
                            }
                        } finally {
                            bitmap.recycle()
                        }
                    }
                }
                result.put("crops", crops)
                result.put("regions", regions)
            }
        }

        File(folder, "result.json").writeText(result.toString())
        return result
    }

    // Eski VisionCamera + OpenCV işleme metodu (geri dönüş için korunuyor;
    // USE_MLKIT_DOCUMENT_SCANNER = true iken kullanılmaz).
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
    override fun createNativeModules(context: ReactApplicationContext) =
        listOf<NativeModule>(Scanner(context), AiGateway(context))
    override fun createViewManagers(context: ReactApplicationContext) = emptyList<ViewManager<*, *>>()
}



