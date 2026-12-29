// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's screen and sound on the TV: the phone app's two pages (viewer.html, audio.html, copied in
// at build time) in the system WebView, which answers the computer's WebRTC offers. WebHost carries
// messages between the session and a page; Screen and Sound are the session's side of each.
package com.twindesk.tv

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.media.MediaCodecList
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import com.twindesk.android.msg
import org.json.JSONObject

class WebHost(ctx: Context, page: String, private val tv: Tv) {
    private val main = Handler(Looper.getMainLooper())
    private var ready = false
    private val queue = mutableListOf<JSONObject>()
    private val decoders by lazy {
        runCatching { MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder } }.getOrDefault(emptyList())
    }

    @SuppressLint("SetJavaScriptEnabled")
    val view: WebView = WebView(ctx).apply {
        settings.javaScriptEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = true
        settings.domStorageEnabled = false
        setBackgroundColor(android.graphics.Color.BLACK)
        webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): android.graphics.Bitmap =
                android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.BLACK) }
            override fun onConsoleMessage(m: ConsoleMessage): Boolean { Log.i("TwinDeskTV", "web: ${m.message()}"); return true }
        }
        addJavascriptInterface(Bridge(), "TD")
        loadUrl("file:///android_asset/web/$page")
    }

    // What the pages call (viewer.js, audio.js, camera.js).
    private inner class Bridge {
        @JavascriptInterface fun lang(): String = I18n.lang
        @JavascriptInterface fun tr(text: String, varsJson: String?): String {
            if (varsJson.isNullOrEmpty() || varsJson == "{}") return com.twindesk.tv.tr(text)
            val o = runCatching { JSONObject(varsJson) }.getOrNull() ?: return com.twindesk.tv.tr(text)
            val pairs = mutableListOf<Pair<String, Any?>>()
            for (k in o.keys()) pairs.add(k to o.opt(k))
            return com.twindesk.tv.tr(text, *pairs.toTypedArray())
        }
        @JavascriptInterface fun send(json: String) { runCatching { tv.send(JSONObject(json)) } }
        // A mouse plugged into the TV over the picture: in.mm (kind 2); the others aren't used here.
        @JavascriptInterface fun move(kind: Int, a: Double, b: Double, smooth: Boolean) {
            if (kind == 2 && a.isFinite() && b.isFinite()) tv.send(msg("in.mm", "x" to a, "y" to b))
        }
        @JavascriptInterface fun ready() = main.post { ready = true; for (m in queue) deliver(m); queue.clear() }.let { }
        @JavascriptInterface fun canDecodeVideo(codec: String, width: Int, height: Int, fps: Double): Boolean {
            val mime = when (codec.lowercase()) {
                "video/h264" -> "video/avc"
                "video/h265", "video/hevc" -> "video/hevc"
                "video/vp8" -> "video/x-vnd.on2.vp8"
                "video/vp9" -> "video/x-vnd.on2.vp9"
                "video/av1" -> "video/av01"
                else -> return false
            }
            if (width !in 1..4096 || height !in 1..2160 || !fps.isFinite() || fps !in 1.0..120.0) return false
            return decoders.any { d -> runCatching { d.getCapabilitiesForType(mime).videoCapabilities?.areSizeAndRateSupported(width, height, fps) == true }.getOrDefault(false) }
        }
        @JavascriptInterface fun videoState(generation: Int, session: Int, playing: Boolean, w: Int, h: Int) { tv.screen.playing = playing }
        @JavascriptInterface fun detail(generation: Int, session: Int, height: Int) {
            if (height in 0..2160) tv.send(msg("rtc.detail", "session" to session, "height" to height))
        }
        @JavascriptInterface fun videoMetrics(generation: Int, session: Int, w: Int, h: Int, fps: Int, kbps: Int, dropped: Long) {}
        @JavascriptInterface fun playing(w: Int, h: Int) {}
        @JavascriptInterface fun haptic() {}
    }

    fun post(m: JSONObject) = main.post { if (ready) deliver(m) else queue.add(m) }

    private fun deliver(m: JSONObject) { view.evaluateJavascript("window.tdRecv && window.tdRecv($m);", null) }

    fun destroy() = main.post {
        ready = false
        view.removeJavascriptInterface("TD")
        view.loadUrl("about:blank")
        view.destroy()
    }
}

// The computer's screen: what it shares (screen.state), the viewer while ViewerActivity is open
// (screen.policy: stream to us at the TV's size, the computer sizes Extend to it), and opening the viewer
// when the computer starts sharing to the TV by itself.
class Screen(private val tv: Tv) {
    @Volatile var state: JSONObject? = null; private set
    @Volatile var viewing = false; private set
    @Volatile var playing = false
    private var host: WebHost? = null
    private var lastInfo: JSONObject? = null
    private var startedByUs = false
    private var wantStart = false
    private var generation = 0

    val sharing get() = state?.optBoolean("on") == true
    private val remote get() = state?.optBoolean("remote", true) != false

    private fun opts() = msg("opts", "sound" to true, "pacing" to tv.store.value("pace", "fast"), "inputOn" to false, "name" to (tv.link.host?.name ?: "the computer"),
        "touch" to "pad", "speed" to 1.0, "tap" to true, "pen" to false, "penFast" to false, "ink" to false)

    fun attach(h: WebHost, w: Int, hpx: Int) {
        host = h
        viewing = true
        h.post(opts())
        lastInfo?.let { h.post(it) }
        state?.let { h.post(it) }
        tv.send(msg("screen.policy", "accept" to true, "width" to w, "height" to hpx))
        if (state == null) wantStart = true else startIfNeeded()
        tv.changed()
    }

    fun detach(h: WebHost) {
        if (host !== h) return
        host = null
        viewing = false
        playing = false
        wantStart = false
        if (tv.link.connected) {
            tv.send(msg("screen.policy", "accept" to false))
            if (startedByUs && sharing) tv.send(msg("screen.ctl", "share" to false))
        }
        startedByUs = false
        tv.changed()
    }

    // Mirror to start with (the computer's screen as it is).
    private fun startIfNeeded() {
        wantStart = false
        if (!viewing || sharing || !remote) return
        startedByUs = true
        val want = tv.store.mode
        tv.send(msg("screen.ctl", "share" to true, "mode" to if (want in modes) want else if ("mirror" in modes) "mirror" else modes.firstOrNull() ?: "mirror"))
    }

    // The modes the computer offers (screen.state modes), both when it doesn't say.
    val modes: List<String> get() = state?.optJSONArray("modes")?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it == "mirror" || it == "extend" } }?.ifEmpty { null } ?: listOf("mirror", "extend")
    val mode: String get() = if (sharing) state?.optString("mode").orEmpty().ifEmpty { tv.store.mode } else tv.store.mode

    // Mirror or Extend (the Screen tab, the viewer's bar): kept for next time, and switched now while sharing.
    fun pick(mode: String) {
        tv.store.mode = mode
        if (tv.link.connected && sharing) tv.send(msg("screen.ctl", "share" to true, "mode" to mode))
        tv.changed()
    }

    // Back in the viewer: the computer stops sharing too (close: even when it doesn't let us start it).
    fun end() { if (tv.link.connected && sharing) tv.send(msg("screen.ctl", "share" to false, "close" to true)) }

    fun onClosed() {
        state = null
        lastInfo = null
        startedByUs = false
        host?.post(msg("stream.stop"))
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "screen.state" -> {
                val was = state
                state = m
                host?.post(m)
                if (was != null && !was.optBoolean("on") && m.optBoolean("on") && !viewing && !startedByUs) open()
                if (wantStart) startIfNeeded()
                tv.changed()
            }
            "rtc.offer" -> host?.post(JSONObject(m.toString()).put("viewerGeneration", ++generation))
            "stream.info" -> { lastInfo = m; host?.post(m) }
            "stream.stop" -> { playing = false; host?.post(m); tv.changed() }
            "rtc.ice", "stream.input" -> host?.post(m)
            else -> return false
        }
        return true
    }

    // The computer started sharing by itself (its Share screen, this TV picked): the viewer opens.
    // Android lets an app start an activity from the background only with Display over other apps;
    // without it the picture waits for the TV app to be opened (its Show screen button).
    private fun open() {
        if (!tv.webViewOk || !tv.store.autoShow) return
        val ctx = tv.ctx
        runCatching { ctx.startActivity(Intent(ctx, ViewerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}

// The computer's sound here (audio m2w): audio.html in a WebView with no window answers its offers.
class Sound(private val tv: Tv) {
    private var host: WebHost? = null
    @Volatile var playing = false; private set

    fun sendPolicy() {
        val on = tv.store.sound && tv.webViewOk
        tv.send(msg("audio.policy", "accept" to on))
        if (!on) stop()
    }

    fun volume() { host?.post(msg("volume", "v" to tv.store.volume / 100.0)) }

    fun stop() {
        host?.destroy()
        host = null
        if (playing) { playing = false; tv.changed() }
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("audio.") || m.optString("dir") != "m2w") return false
        when (t) {
            "audio.offer" -> {
                if (!tv.store.sound || !tv.webViewOk) return true
                val h = host ?: WebHost(tv.ctx, "audio.html", tv).also { host = it; it.post(msg("volume", "v" to tv.store.volume / 100.0)) }
                h.post(m)
                playing = true
                tv.changed()
            }
            "audio.stop" -> stop()
            else -> host?.post(m)
        }
        return true
    }
}

// The computer's camera here (cam.* WebRTC, shared/camshare.js): camera.html in a WebView answers its offer.
class Camera(private val tv: Tv) {
    @Volatile var peerShares = false; private set
    @Volatile var viewing = false; private set
    private var host: WebHost? = null

    fun attach(h: WebHost) {
        host = h
        viewing = true
        h.post(msg("cam.opts", "name" to (tv.link.host?.name ?: "the computer")))
        h.post(msg("cam.state", "status" to "starting"))
        if (tv.link.connected) tv.send(msg("cam.open"))
        tv.changed()
    }

    fun detach(h: WebHost) {
        if (host !== h) return
        host = null
        viewing = false
        if (tv.link.connected) tv.send(msg("cam.close"))
        tv.changed()
    }

    fun retry() {
        val h = host ?: return
        h.post(msg("cam.state", "status" to "starting"))
        if (tv.link.connected) tv.send(msg("cam.open"))
    }

    fun rotate() { host?.post(msg("cam.rotate")) }
    fun mirror() { host?.post(msg("cam.mirror")) }

    fun onClosed() {
        peerShares = false
        host?.post(msg("cam.state", "status" to "ended"))
        tv.changed()
    }

    fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "cam.policy" -> {
                peerShares = m.optBoolean("share")
                if (!peerShares) host?.post(msg("cam.state", "status" to "refused"))
                tv.changed()
            }
            "cam.offer", "cam.state", "cam.close" -> host?.post(m)
            "cam.ice" -> if (m.optString("from") == "send") host?.post(m)
            else -> return false
        }
        return true
    }
}
