// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's animation for flicked files, on this phone (docs/flick.md): the page the computers draw it with, in a see-through
// web view that reaches nothing but the page's own files. Made for one flick and gone with it: when the page says it's done,
// and at the latest LAST_MS after it began. The files, what is told and when are FlickIn.kt's (coming in) and Flick.kt's (leaving).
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
class FlickScene(ctx: Context, core: Core, private val scene: PluginPages.Scene, private val done: () -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val density = ctx.resources.displayMetrics.density
    private val dir = core.pluginPages.dir(scene.page)
    private val bridge by lazy { ctx.assets.open("web/flick-bridge.js").use { it.readBytes() } }
    private var gone = false
    private var ready = false
    var shown by mutableStateOf(false); private set // it draws the files now
    private val early = ArrayList<JSONObject>()
    private val end = Runnable { finish() }

    val view: WebView = WebView(ctx).apply {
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
                pluginFile(scene.page, dir, { bridge }, r.url, "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
            override fun onPageFinished(v: WebView, url: String?) { ready = true; for (m in early) run(m); early.clear(); main.postDelayed({ shown = true }, 90) }
            override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail): Boolean { finish(); return true }
        }
        addJavascriptInterface(Bridge(), "TDFlick")
        loadUrl("https://${scene.page.id}.plugin.invalid/${scene.page.html}")
    }

    private inner class Bridge { @JavascriptInterface fun close() { main.post { finish() } } }

    // side, at: where on this screen's edge; w, h: the screen, in pixels.
    private var w = 1f
    private var h = 1f
    fun begin(what: String, side: String, at: Float, w: Int, h: Int, leaving: Boolean, count: Int, files: JSONArray) {
        this.w = w / density * SHARP; this.h = h / density * SHARP
        main.removeCallbacks(end); main.postDelayed(end, LAST_MS)
        val across = side == "left" || side == "right"
        val deep = min(520f, (if (across) this.w else this.h) * 0.36f)
        val p = place(side, at)
        val dx = if (side == "left") 1 else if (side == "right") -1 else 0
        val dy = if (side == "top") 1 else if (side == "bottom") -1 else 0
        fun keep(v: Float, m: Float) = v.coerceIn(min(120f, m / 2), max(m - 120, m / 2))
        val land = JSONObject().put("x", (if (across) p.first + dx * deep else keep(p.first, this.w)).toDouble()).put("y", (if (across) keep(p.second, this.h) else p.second + dy * deep).toDouble())
        say(JSONObject().put("do", what).put("data", scene.data ?: JSONObject.NULL).put("leaving", leaving).put("drag", false).put("flick", true).put("side", side).put("at", at.toDouble())
            .put("x", p.first.toDouble()).put("y", p.second.toDouble()).put("dx", dx).put("dy", dy).put("width", this.w.toInt()).put("height", this.h.toInt()).put("land", land).put("count", count).put("files", pics(files)))
        side0 = side; land0 = land
    }
    private var side0 = "left"
    private var land0 = JSONObject()
    private var at0 = 0.5f
    fun at(at: Float) { at0 = at; val p = place(side0, at); say(JSONObject().put("do", "at").put("at", at.toDouble()).put("x", p.first.toDouble()).put("y", p.second.toDouble())) }
    fun go(at: Float) { val p = place(side0, at); say(JSONObject().put("do", "go").put("drag", false).put("land", land0).put("x", p.first.toDouble()).put("y", p.second.toDouble())) }
    fun off() { say(JSONObject().put("do", "off")); main.removeCallbacks(end); main.postDelayed(end, 1500) }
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
        const val SHARP = 1.5f // of its pixels to the screen's points: sharp enough, and light
        const val LAST_MS = 16_000L // held ten seconds, then let go
        val B64 = Regex("[A-Za-z0-9+/]+={0,2}")
    }
}
