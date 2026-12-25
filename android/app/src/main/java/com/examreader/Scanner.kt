package com.examreader

import android.app.Activity
import android.graphics.BitmapFactory
import android.graphics.Bitmap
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
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject

/**
 * true: Google ML Kit Document Scanner API aktiftir; eski VisionCamera + OpenCV tarayıcı devre dışıdır.
 * false: Geri dönüş (rollback) amacıyla eski VisionCamera + OpenCV tarayıcıya dönülür.
 */
const val USE_MLKIT_DOCUMENT_SCANNER = true

private object Engine {
    init { System.loadLibrary("scanner") }
    external fun frame(plane: ByteBuffer, width: Int, height: Int, stride: Int,
                       stream: String, timestamp: Long, reference: String): String
    external fun check(path: String, blank: String, output: String, starts: DoubleArray): String
    external fun checkScanned(path: String, blank: String, output: String,
                              starts: DoubleArray, otherBlanks: Array<String>): String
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

    private data class ScanTarget(val page: Int, val starts: DoubleArray)

    @ReactMethod
    fun cropQuestions(path: String, starts: ReadableArray, promise: Promise) {
        val rows = DoubleArray(starts.size()) { starts.getDouble(it) }
        task(promise) {
            val source = File(path).canonicalFile
            require(source.path.startsWith(root.canonicalPath + "/"))
            require(rows.isNotEmpty() && rows.all { it >= 0 && it < 1 } &&
                rows.indices.drop(1).all { rows[it] > rows[it - 1] })
            val bitmap = checkNotNull(BitmapFactory.decodeFile(source.path))
            val folder = File(source.parentFile, UUID.randomUUID().toString())
            try {
                check(folder.mkdir())
                val crops = rows.indices.map { i ->
                    val rawTop = ((rows[i] - .02).coerceAtLeast(0.0) * bitmap.height).toInt()
                    val rawBottom = kotlin.math.ceil(((rows.getOrNull(i + 1) ?: 1.0) + .024)
                        .coerceAtMost(1.0) * bitmap.height).toInt()
                    val bottom = rawBottom.coerceIn(1, bitmap.height)
                    val top = rawTop.coerceIn(0, bottom - 1)
                    val crop = Bitmap.createBitmap(bitmap, 0, top, bitmap.width, bottom - top)
                    val file = File(folder, "aligned-q${i + 1}.jpg")
                    try {
                        file.outputStream().use { check(crop.compress(Bitmap.CompressFormat.JPEG, 92, it)) }
                    } finally {
                        if (crop !== bitmap) crop.recycle()
                    }
                    file.path
                }
                JSONArray(crops).toString()
            } catch (e: Exception) {
                folder.deleteRecursively()
                throw e
            } finally {
                bitmap.recycle()
            }
        }
    }

    @ReactMethod
    fun scanDocument(targets: ReadableArray, blanks: ReadableArray, promise: Promise) {
        val references = Array(blanks.size()) { blanks.getString(it).orEmpty() }
        val slots = List(targets.size()) { i ->
            val target = checkNotNull(targets.getMap(i))
            val rows = checkNotNull(target.getArray("starts"))
            ScanTarget(target.getInt("page"), DoubleArray(rows.size()) { rows.getDouble(it) })
        }
        if (slots.isEmpty() || (references.isEmpty() && slots.size != 1) ||
            (references.isNotEmpty() && (references.any { it.isBlank() } || slots.any { it.page !in references.indices })) ||
            slots.zipWithNext().any { (first, second) -> first.page >= second.page }) {
            promise.reject("INVALID_TARGETS", "Tarama sayfaları sınav şablonuyla uyuşmuyor.")
            return
        }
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

        val options = GmsDocumentScannerOptions.Builder()
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .setGalleryImportAllowed(true)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
            .setPageLimit(slots.size)
            .build()

        val scanner = GmsDocumentScanning.getClient(options)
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
                            if (pages.size > slots.size) {
                                scanInProgress.set(false)
                                promise.reject("SCAN_FAILED", "Beklenenden fazla sayfa tarandı. Sayfa sırasını kontrol edin.")
                                return@launchDocumentScanner
                            }

                            worker.execute {
                                val folders = mutableListOf<File>()
                                try {
                                    root.mkdirs()
                                    val savedPages = JSONArray()
                                    for ((i, page) in pages.withIndex()) {
                                        val folder = File(root, UUID.randomUUID().toString())
                                        check(folder.mkdirs())
                                        folders.add(folder)
                                        savedPages.put(persistMlKitPage(page.imageUri, slots[i], references, folder))
                                    }
                                    scanInProgress.set(false)
                                    promise.resolve(JSONObject().put("pages", savedPages).toString())
                                } catch (e: Exception) {
                                    folders.forEach { it.deleteRecursively() }
                                    scanInProgress.set(false)
                                    Log.e("MlKitScanner", "Failed to persist scanned pages", e)
                                    promise.reject("LOCAL_IO", "Taranan sayfalar kaydedilemedi. Depolama alanını kontrol edin.")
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

    private fun persistMlKitPage(
        imageUri: Uri, target: ScanTarget, references: Array<String>, folder: File
    ): JSONObject {
        val started = SystemClock.elapsedRealtime()
        val original = File(folder, "original.jpg")
        val digest = MessageDigest.getInstance("SHA-256")
        context.contentResolver.openInputStream(imageUri)?.use { input ->
            val source = DigestInputStream(input, digest)
            FileOutputStream(original).use { output -> source.copyTo(output) }
        } ?: throw IllegalStateException("Taranan görüntü akışı açılamadı.")

        val result = if (references.isEmpty()) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(original.path, bounds)
            if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                JSONObject().put("status", "ok").put("aligned", original.path)
                    .put("width", bounds.outWidth).put("height", bounds.outHeight)
            } else JSONObject().put("status", "file")
        } else {
            val blank = references[target.page]
            val others = references.filterIndexed { index, _ -> index != target.page }.toTypedArray()
            val aligned = File(folder, "aligned.jpg")
            JSONObject(Engine.checkScanned(original.path, blank, aligned.path, target.starts, others)).apply {
                Log.d("PaperMatch", "mlkit page=${target.page} status=${optString("status")} "
                    + "matches=${optInt("matches")} inliers=${optInt("inliers")} "
                    + "coverage=${optDouble("coverage")} overlap=${optDouble("overlap")} "
                    + "error90=${optDouble("error90")} displacement=${optDouble("displacement")} "
                    + "reason=${optString("reason")}")
                if (optString("status") == "ok") {
                    val adjusted = File(folder, "aligned-reference.jpg")
                    put("aligned", aligned.path)
                    put("reference", if (adjusted.isFile) adjusted.path else blank)
                    put("reading", File(folder, "aligned-read.png").path)
                    put("crops", JSONArray(target.starts.indices.map { File(folder, "aligned-q${it + 1}.png").path }))
                    put("cropStarts", JSONArray(target.starts.toList()))
                }
            }
        }
        result.put("page", target.page)
            .put("original", original.path)
            .put("contentId", android.util.Base64.encodeToString(digest.digest(), android.util.Base64.NO_WRAP))
            .put("ms", SystemClock.elapsedRealtime() - started)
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



