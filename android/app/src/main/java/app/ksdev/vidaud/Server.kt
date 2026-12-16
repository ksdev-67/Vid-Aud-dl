package app.ksdev.vidaud

import android.content.Context
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.URL
import java.security.SecureRandom

/**
 * VidAud's downloader. It is the same Python server the Windows app uses, started inside this app.
 * It listens on 127.0.0.1 only and answers only requests that carry this launch's private key.
 */
object Server {
    @Volatile var port = 0
        private set
    @Volatile var token = ""
        private set
    @Volatile var error: String? = null
        private set
    private var started = false

    /** Used by the test build only: fixed port and key, links to this computer allowed. */
    @Volatile var testPort = 0
    @Volatile var testToken: String? = null

    val baseUrl get() = "http://127.0.0.1:$port"

    /** What the web page reads through `window.VidAudNative.config()`. */
    fun configJson(): String = JSONObject()
        .put("url", baseUrl).put("token", token)
        .put("version", BuildConfig.VERSION_NAME).put("platform", "android").toString()

    @Synchronized
    fun ensureStarted(context: Context) {
        if (started) return
        started = true
        val app = context.applicationContext
        port = if (testPort > 0) testPort else pickPort(app)
        token = testToken ?: randomKey()

        Thread({
            try {
                val web = Assets.sync(app)
                if (!Python.isStarted()) Python.start(AndroidPlatform(app))
                Python.getInstance().getModule("android_main").callAttr(
                    "start", port, token, app.filesDir.absolutePath, web.absolutePath,
                    app.applicationInfo.nativeLibraryDir, BuildConfig.VERSION_NAME, MediaExporter, app, Busy,
                )
            } catch (t: Throwable) {
                error = t.message ?: t.toString()
            }
        }, "vidaud-start").start()
    }

    /** True once the server answers. Gives up after [timeoutMs] or as soon as it failed to start. */
    fun waitUntilReady(timeoutMs: Long): Boolean {
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end && error == null) {
            try {
                val c = URL("$baseUrl/api/health").openConnection() as HttpURLConnection
                c.connectTimeout = 500; c.readTimeout = 1500
                val ok = c.responseCode == 200
                c.disconnect()
                if (ok) return true
            } catch (_: Exception) { /* not up yet */ }
            Thread.sleep(150)
        }
        return false
    }

    // The page keeps its history and settings per address, so the port must stay the same between launches.
    private fun pickPort(app: Context): Int {
        val prefs = app.getSharedPreferences("server", Context.MODE_PRIVATE)
        val saved = prefs.getInt("port", 0)
        if (saved > 0 && isFree(saved)) return saved
        val fresh = ServerSocket(0).use { it.localPort }
        prefs.edit().putInt("port", fresh).apply()
        return fresh
    }

    private fun isFree(port: Int) = try { ServerSocket(port).use { true } } catch (_: Exception) { false }

    private fun randomKey(): String {
        val bytes = ByteArray(24).also { SecureRandom().nextBytes(it) }
        return bytes.joinToString("") { "%02x".format(it) }
    }
}

/** The app's screens ship inside the APK; the server serves them from a plain folder. */
object Assets {
    fun sync(app: Context): File {
        val dir = File(app.filesDir, "web")
        val stamp = File(dir, ".version")
        val wanted = "${BuildConfig.VERSION_CODE}-${BuildConfig.VERSION_NAME}"
        if (stamp.isFile && stamp.readText() == wanted) return dir
        dir.deleteRecursively()
        copy(app, "web", dir)
        stamp.writeText(wanted)
        return dir
    }

    private fun copy(app: Context, assetPath: String, target: File) {
        val children = app.assets.list(assetPath) ?: emptyArray()
        if (children.isEmpty()) {
            target.parentFile?.mkdirs()
            app.assets.open(assetPath).use { input -> target.outputStream().use { input.copyTo(it) } }
        } else {
            target.mkdirs()
            for (name in children) copy(app, "$assetPath/$name", File(target, name))
        }
    }
}
