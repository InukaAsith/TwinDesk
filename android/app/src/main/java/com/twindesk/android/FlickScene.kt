// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's animation for flicked files, on this phone (docs/flick.md): the page the computers draw it with, in a see-through
// web view that reaches nothing but the page's own files. Made for one flick and gone with it: when the page says it's done,
// and at the latest LAST_MS after it began. With no scene: TwinDesk's own light (assets/web/flick.html, the computers' page), which
// glows and bends the screen at the edge, under a plugin's animation or beside the files drawn here. It has a still of the screen
// to bend (FlickStill), which stays in that page and goes with it; a plugin's page never has it.
// The files, what is told and when are FlickIn.kt's (coming in) and Flick.kt's (leaving).
package com.twindesk.android

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlin.math.max
import kotlin.math.min

@SuppressLint("SetJavaScriptEnabled")
class FlickScene(private val ctx: Context, core: Core, val scene: PluginPages.Scene?, private val done: () -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val density = ctx.resources.displayMetrics.density
    private val dir = scene?.let { core.pluginPages.dir(it.page) }
    private val bridge by lazy { ctx.assets.open("web/flick-bridge.js").use { it.readBytes() } }
    private var gone = false
    var dead = false; private set // its page was taken away by the system while it waited
    private var begun = false
    private var ready = false
    var shown by mutableStateOf(false); private set // it draws the files now
    private val early = ArrayList<JSONObject>()
    private val end = Runnable { finish() }

    val view: WebView = WebView(ctx).apply {
        // As tall as its place: without this a page's own height (vh) is 0 in Compose, and all it puts by it is at the top (#872).
        layoutParams = android.view.ViewGroup.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT)
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setGeolocationEnabled(false)
        settings.setSupportZoom(false)
        settings.useWideViewPort = true
        setBackgroundColor(Color.TRANSPARENT)
        isVerticalScrollBarEnabled = false; isHorizontalScrollBarEnabled = false
        isClickable = false; isFocusable = false
        importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        setOnTouchListener { _, _ -> false }
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse =
                if (scene != null) pluginFile(scene.page, dir!!, { bridge }, r.url, VIEWPORT) else own(r.url)
            override fun onPageFinished(v: WebView, url: String?) { ready = true; for (m in early) run(m); early.clear(); main.postDelayed({ shown = true }, 90) }
            override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail): Boolean { dead = true; if (begun) finish(); return true }
        }
        addJavascriptInterface(Bridge(), "TDFlick")
        loadUrl(if (scene != null) "https://${scene.page.id}.plugin.invalid/${scene.page.html}" else "$OWN/flick.html")
    }

    // TwinDesk's own page and its script, and nothing else.
    private fun own(u: Uri): WebResourceResponse {
        val f = u.toString().removePrefix("$OWN/")
        var data = when (f) { "@bridge.js" -> bridge; "flick.html", "flick-page.js" -> ctx.assets.open("web/$f").use { it.readBytes() }; else -> return WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), java.io.ByteArrayInputStream(ByteArray(0))) }
        if (f == "flick.html") data = data.toString(Charsets.UTF_8).replaceFirst("<head>", "<head>$VIEWPORT").replaceFirst("<script src", "<script src=\"@bridge.js\"></script><script src").toByteArray()
        return WebResourceResponse(if (f == "flick.html") "text/html" else "text/javascript", "utf-8", java.io.ByteArrayInputStream(data))
    }

    private inner class Bridge { @JavascriptInterface fun close() { main.post { finish() } } }

    // side, at: where on this screen's edge; w, h: the screen, in pixels.
    private var w = 1f
    private var h = 1f
    fun begin(what: String, side: String, at: Float, w: Int, h: Int, leaving: Boolean, count: Int, files: JSONArray, light: Int? = null) {
        begun = true
        this.w = w / density * SHARP; this.h = h / density * SHARP
        main.removeCallbacks(end); main.postDelayed(end, LAST_MS)
        val across = side == "left" || side == "right"
        val deep = min(520f, (if (across) this.w else this.h) * 0.36f)
        val p = place(side, at)
        val dx = if (side == "left") 1 else if (side == "right") -1 else 0
        val dy = if (side == "top") 1 else if (side == "bottom") -1 else 0
        fun keep(v: Float, m: Float) = v.coerceIn(min(120f, m / 2), max(m - 120, m / 2))
        val land = JSONObject().put("x", (if (across) p.first + dx * deep else keep(p.first, this.w)).toDouble()).put("y", (if (across) keep(p.second, this.h) else p.second + dy * deep).toDouble())
        say(JSONObject().put("do", what).put("data", scene?.data ?: JSONObject.NULL).put("leaving", leaving).put("drag", false).put("flick", true).put("side", side).put("at", at.toDouble())
            .put("x", p.first.toDouble()).put("y", p.second.toDouble()).put("dx", dx).put("dy", dy).put("width", this.w.toInt()).put("height", this.h.toInt()).put("land", land).put("count", count).put("files", if (scene == null) JSONArray() else pics(files))
            .apply { if (scene == null) put("light", "#" + Integer.toHexString((light ?: Color.WHITE) or 0xFF000000.toInt()).takeLast(6)) })
        side0 = side; land0 = land
    }
    private var side0 = "left"
    private var land0 = JSONObject()
    private var at0 = 0.5f
    fun at(at: Float) { at0 = at; val p = place(side0, at); say(JSONObject().put("do", "at").put("at", at.toDouble()).put("x", p.first.toDouble()).put("y", p.second.toDouble())) }
    fun go(at: Float) { val p = place(side0, at); say(JSONObject().put("do", "go").put("drag", false).put("land", land0).put("x", p.first.toDouble()).put("y", p.second.toDouble())) }
    fun off() { say(JSONObject().put("do", "off")); main.removeCallbacks(end); main.postDelayed(end, 1500) }
    fun still(jpeg: String) { if (scene == null) say(JSONObject().put("do", "screen").put("screen", jpeg)) }
    fun pictures(files: JSONArray) = say(JSONObject().put("do", "pics").put("files", pics(files)))

    private fun place(side: String, at: Float) = (when (side) { "left" -> 0f; "right" -> w; else -> at * w }) to (when (side) { "top" -> 0f; "bottom" -> h; else -> at * h })
    private fun pics(l: JSONArray) = JSONArray().also { out ->
        for (i in 0 until min(3, l.length())) l.optJSONObject(i)?.let { f ->
            val t = f.optString("thumb")
            out.put(JSONObject().put("name", f.str("name", 200)).put("dir", f.optBoolean("dir")).put("thumb", if (t.isNotEmpty() && t.length <= 64 * 1024 && t.matches(B64)) "data:image/jpeg;base64,$t" else ""))
        }
    }

    private fun say(m: JSONObject) { if (gone) return; if (ready) run(m) else early.add(m) }
    private fun run(m: JSONObject) { if (!gone) view.evaluateJavascript("window.__flick&&__flick($m)", null) }

    private fun finish() { if (!gone) done() }
    fun destroy() {
        if (gone) return
        gone = true
        main.removeCallbacks(end)
        view.stopLoading()
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
    }

    private companion object {
        const val OWN = "https://flick.twindesk.invalid"
        const val VIEWPORT = "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        const val SHARP = 1.5f // of its pixels to the screen's points: sharp enough, and light
        const val LAST_MS = 16_000L // held ten seconds, then let go
        val B64 = Regex("[A-Za-z0-9+/]+={0,2}")
    }
}

// What this phone's screen shows, for the light to bend: only TwinDesk's own window, while it is in front (Android gives an app no
// other). Taken as a drag begins, kept in memory for it and nowhere else.
object FlickStill {
    @Volatile var window = java.lang.ref.WeakReference<android.app.Activity>(null)
    fun take(then: (String) -> Unit) {
        val act = window.get()?.takeIf { it.hasWindowFocus() && !it.isInMultiWindowMode } ?: return
        val v = act.window.decorView
        val k = min(1f, 1100f / max(v.width, v.height).coerceAtLeast(1))
        if (v.width < 8 || v.height < 8) return
        val main = Handler(Looper.getMainLooper())
        runCatching {
            val b = android.graphics.Bitmap.createBitmap((v.width * k).toInt(), (v.height * k).toInt(), android.graphics.Bitmap.Config.ARGB_8888)
            android.view.PixelCopy.request(act.window, b, { r ->
                if (r == android.view.PixelCopy.SUCCESS) kotlin.concurrent.thread(name = "flick-still") {
                    val out = java.io.ByteArrayOutputStream()
                    b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, out)
                    b.recycle()
                    val s = "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
                    main.post { then(s) }
                }
            }, main)
        }
    }
}
