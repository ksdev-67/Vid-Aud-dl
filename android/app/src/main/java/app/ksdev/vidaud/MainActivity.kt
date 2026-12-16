package app.ksdev.vidaud

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject

/** Hosts VidAud's screens (served by the downloader running inside this app) in a full-screen WebView. */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private lateinit var splash: LinearLayout
    private lateinit var status: TextView
    private var pageShown = false
    private var pendingShare: String? = null
    private var pendingDue = false
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        fileCallback = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        readTestOptions(intent)
        pendingShare = sharedText(intent)
        pendingDue = intent?.getBooleanExtra(EXTRA_DUE, false) == true
        buildScreen()

        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)

        Server.ensureStarted(this)
        openWhenReady()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (pageShown && web.canGoBack()) web.goBack() else { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
            }
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(EXTRA_DUE, false)) {
            if (pageShown) web.evaluateJavascript("window.vidaudDue && window.vidaudDue()", null) else pendingDue = true
        }
        val text = sharedText(intent) ?: return
        if (pageShown) web.evaluateJavascript("window.vidaudShared && window.vidaudShared(${JSONObject.quote(text)})", null)
        else pendingShare = text
    }

    override fun onResume() { super.onResume(); visible = true }
    override fun onPause() { visible = false; super.onPause() }

    override fun onDestroy() {
        if (::web.isInitialized) { (web.parent as? ViewGroup)?.removeView(web); web.destroy() }
        super.onDestroy()
    }

    // ------------------------------------------------------------------ screen

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun buildScreen() {
        val bg = getColor(R.color.vidaud_bg)
        val root = FrameLayout(this).apply { setBackgroundColor(bg) }

        web = WebView(this).apply {
            setBackgroundColor(bg)
            visibility = View.INVISIBLE
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mediaPlaybackRequiresUserGesture = true
                setSupportZoom(false)
                mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
            addJavascriptInterface(Bridge(), "VidAudNative")
            webViewClient = screens
            webChromeClient = chooser
        }
        root.addView(web, FrameLayout.LayoutParams(-1, -1))

        status = TextView(this).apply {
            setTextColor(getColor(R.color.vidaud_muted)); textSize = 14f; gravity = Gravity.CENTER
            setPadding(dp(32), dp(20), dp(32), 0)
            text = "Getting things ready…"
        }
        splash = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(bg)
            addView(ImageView(context).apply { setImageResource(R.drawable.splash_logo) }, LinearLayout.LayoutParams(dp(112), dp(112)))
            addView(status, LinearLayout.LayoutParams(-2, -2))
        }
        root.addView(splash, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
    }

    private fun openWhenReady() {
        Thread({
            val ready = Server.waitUntilReady(120_000)
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (ready) {
                    val query = listOfNotNull(
                        pendingShare?.let { "shared=" + Uri.encode(it) },
                        if (pendingDue) "due=1" else null,
                    ).joinToString("&").let { if (it.isEmpty()) "" else "?$it" }
                    pendingShare = null
                    pendingDue = false
                    web.loadUrl(Server.baseUrl + "/" + query)
                } else {
                    showProblem(Server.error ?: "The downloader did not start in time.")
                }
            }
        }, "vidaud-wait").start()
    }

    private fun showProblem(message: String) {
        splash.visibility = View.VISIBLE
        web.visibility = View.INVISIBLE
        status.setTextColor(Color.parseColor("#FF8A8A"))
        status.text = "VidAud could not start.\n\n$message\n\nTap to try again."
        splash.setOnClickListener { recreate() }
    }

    private val screens = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val u = request.url
            if (u.host == "127.0.0.1" && u.port == Server.port) return false
            // Anything outside the app (a GitHub link, say) opens in the browser, never in this window.
            try { startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
            return true
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (pageShown) return
            pageShown = true
            web.visibility = View.VISIBLE
            splash.animate().alpha(0f).setDuration(180).withEndAction { splash.visibility = View.GONE }.start()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showProblem("The app screens could not be opened (${error.description}).")
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            runOnUiThread { recreate() }
            return true
        }
    }

    /** Lets the "URL file" drop zone open the phone's file picker. */
    private val chooser = object : WebChromeClient() {
        override fun onShowFileChooser(
            webView: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try { pickFiles.launch(params.createIntent()); true } catch (_: Exception) { fileCallback = null; false }
        }
    }

    // ------------------------------------------------------------------ helpers

    private fun sharedText(i: Intent?): String? =
        if (i?.action == Intent.ACTION_SEND) i.getStringExtra(Intent.EXTRA_TEXT)?.takeIf { it.isNotBlank() } else null

    /** Test builds only: lets the automatic test choose the port and key. Ignored in the release app. */
    private fun readTestOptions(i: Intent?) {
        if (!BuildConfig.DEBUG || i == null) return
        Server.testPort = i.getIntExtra("vidaud_port", 0)
        Server.testToken = i.getStringExtra("vidaud_token")
    }

    companion object {
        const val EXTRA_DUE = "due"
        /** True while VidAud is on screen. */
        @Volatile var visible = false
    }

    /** What the web page may ask the phone to do. Only files this app saved can be opened or shared. */
    inner class Bridge {
        @JavascriptInterface fun config(): String = Server.configJson()

        @JavascriptInterface fun openFile(uri: String): Boolean {
            val u = ownFile(uri) ?: return false
            val mime = contentResolver.getType(u) ?: "*/*"
            val view = Intent(Intent.ACTION_VIEW).setDataAndType(u, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            return try { startActivity(view); true } catch (_: ActivityNotFoundException) { false }
        }

        @JavascriptInterface fun shareFile(uri: String): Boolean {
            val u = ownFile(uri) ?: return false
            val send = Intent(Intent.ACTION_SEND).setType(contentResolver.getType(u) ?: "*/*")
                .putExtra(Intent.EXTRA_STREAM, u)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri("", u)
            return try { startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }
            catch (_: ActivityNotFoundException) { false }
        }

        /** The page's list of waiting scheduled downloads, so the phone can say "ready" when one is due. */
        @JavascriptInterface fun setSchedule(json: String) { Alarms.set(applicationContext, json) }

        @JavascriptInterface fun paste(): String {
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            return if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(this@MainActivity).toString() else ""
        }

        private fun ownFile(uri: String): Uri? = uri.takeIf { it.startsWith("content://media/") }?.let { Uri.parse(it) }
    }
}
