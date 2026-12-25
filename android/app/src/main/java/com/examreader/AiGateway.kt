package com.examreader

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.security.KeyStore
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class AiGateway(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val worker = Executors.newSingleThreadExecutor()
    private val papers = File(context.filesDir, "papers").canonicalFile
    private val file = AtomicFile(File(context.filesDir, "ai-settings.json"))
    override fun getName() = "AiGateway"
    override fun invalidate() {
        worker.shutdown()
        super.invalidate()
    }

    private fun task(promise: Promise, action: () -> String) {
        worker.execute {
            try { promise.resolve(action()) }
            catch (e: AiError) { promise.reject("AI",e.message) }
            catch (_: IOException) { promise.reject("AI","Yapay zekâ sunucusuna ulaşılamadı veya dosya okunamadı.") }
            catch (_: Exception) { promise.reject("AI","Yapay zekâ işlemi tamamlanamadı. Ayarları kontrol edin.") }
        }
    }
    private fun saved() = try {
        JSONObject(file.readFully().toString(Charsets.UTF_8))
    } catch (_: java.io.FileNotFoundException) { JSONObject() }
    private fun secret(): SecretKey {
        val alias = "examreader.ai.gateway"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return (store.getKey(alias,null) as? SecretKey)
            ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").run {
                init(KeyGenParameterSpec.Builder(alias,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
                generateKey()
            }
    }
    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes,Base64.NO_WRAP)
    private fun decode(text: String) = Base64.decode(text,Base64.NO_WRAP)
    private fun endpoint(raw: String): URI {
        val uri = try { URI(raw) } catch (_: Exception) { throw AiError("Geçerli bir HTTPS sunucu adresi girin.") }
        val localPilot = uri.scheme == "http" && uri.host == "127.0.0.1" && uri.port == 8090
        if ((!localPilot && uri.scheme != "https") || uri.host == null || uri.userInfo != null || uri.rawQuery != null ||
            uri.rawFragment != null) throw AiError("Geçerli bir HTTPS sunucu adresi girin.")
        return uri
    }

    @ReactMethod fun load(promise: Promise) = task(promise) {
        saved().apply {
            put("hasKey",has("token"))
            remove("token")
            remove("iv")
        }.toString()
    }
    @ReactMethod fun save(raw: String, token: String, clear: Boolean, promise: Promise) = task(promise) {
        val input = JSONObject(raw)
        val url = input.optString("url").trim().trimEnd('/')
        if (url.isNotEmpty()) endpoint(url)
        val next = JSONObject().put("url",url)
        for (stage in listOf("read","grade")) {
            val provider = input.optString(stage+"Provider","responses")
            val model = input.getString(stage+"Model").trim()
            val effort = input.getString(stage+"Effort")
            if (provider !in setOf("gemini","responses","chat") && !(stage=="read" && provider=="antigravity"))
                throw AiError("Bu aşama için geçerli bir sağlayıcı seçin.")
            if (!model.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}")))
                throw AiError("Sağlayıcının model kimliğini girin.")
            require(effort in setOf("default","minimal","low","medium","high","xhigh"))
            next.put(stage+"Provider",provider).put(stage+"Model",model).put(stage+"Effort",effort)
        }
        val old = saved()
        if (token.isNotBlank()) {
            require(url.isNotBlank())
            if (token.length !in 16..256 || token.startsWith("sk-") || token.any { it.code !in 33..126 })
                throw AiError("Sunucunun mobil erişim anahtarını girin.")
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE,secret()) }
            next.put("iv",encode(cipher.iv)).put("token",encode(cipher.doFinal(token.toByteArray())))
        } else if (!clear && old.has("token")) {
            if (old.optString("url") != url) throw AiError("Yeni sunucunun erişim anahtarını girin.")
            next.put("iv",old.getString("iv")).put("token",old.getString("token"))
        }
        val stream = file.startWrite()
        try {
            stream.write(next.toString().toByteArray())
            file.finishWrite(stream)
        } catch(e: Exception) {
            file.failWrite(stream)
            throw e
        }
        "ok"
    }

    @ReactMethod fun request(stage: String, raw: String, path: String, promise: Promise) = task(promise) {
        require(stage in setOf("health","read","grade","rubric"))
        val settings = saved()
        if (!settings.has("token")) throw AiError("Yapay zekâ sunucusunun erişim anahtarı gerekli.")
        val payload = JSONObject(raw)
        val imageStage = stage == "read" || stage == "rubric"
        if (imageStage) {
            val crop = File(path).canonicalFile
            if (!crop.path.startsWith(papers.path+"/") || !crop.name.matches(Regex("aligned-q[1-9][0-9]*\\.(png|jpg)")) ||
                !crop.isFile || crop.length() !in 1..6_000_000)
                throw AiError("Onaylı soru kırpımı bulunamadı veya fazla büyük.")
            payload.put("image",encode(crop.readBytes()))
            payload.put("mime",if (crop.extension == "jpg") "image/jpeg" else "image/png")
        }
        if (stage != "health") {
            val profileStage = if (stage == "rubric") "read" else stage
            payload.put("provider",settings.optString(profileStage+"Provider","responses"))
            payload.put("model",settings.getString(profileStage+"Model"))
            payload.put("effort",settings.getString(profileStage+"Effort"))
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE,secret(),GCMParameterSpec(128,decode(settings.getString("iv"))))
        }
        val token = cipher.doFinal(decode(settings.getString("token"))).toString(Charsets.UTF_8)
        val http = endpoint(settings.getString("url")+"/v1/"+stage).toURL().openConnection() as HttpURLConnection
        try {
            http.instanceFollowRedirects = false
            http.connectTimeout = 15_000
            http.readTimeout = 120_000
            http.setRequestProperty("Authorization","Bearer $token")
            if (stage != "health") {
                http.requestMethod = "POST"
                http.doOutput = true
                http.setRequestProperty("Content-Type","application/json")
                val bytes = payload.toString().toByteArray()
                http.setFixedLengthStreamingMode(bytes.size)
                http.outputStream.use { it.write(bytes) }
            }
            val status = http.responseCode
            if (status != 200) throw AiError(when (status) {
                401,403 -> "Sunucu erişim anahtarını kabul etmedi."
                429 -> "İstek sınırına ulaşıldı."
                else -> "Yapay zekâ işlemi tamamlanamadı (HTTP $status)."
            })
            http.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                val buffer = CharArray(65537)
                var length = 0
                while (length < buffer.size) {
                    val read = reader.read(buffer,length,buffer.size-length)
                    if (read < 0) break
                    length += read
                }
                if (length == buffer.size) throw AiError("Sunucu yanıtı fazla büyük.")
                String(buffer,0,length)
            }
        } finally { http.disconnect() }
    }

    private class AiError(message: String) : Exception(message)
}
