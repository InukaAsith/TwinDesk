// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone's screen on the computer without wireless debugging (its Mirroring › Native; the
// computer's side is shared/nativescreen.js). Android's screen capture, the same grant as the
// sound's (Sound.kt: one Start for both, held by SoundService), drawn into the hardware H.264
// encoder; what it makes goes to the computer over TdStream (docs/tdstream.md), or where that doesn't get
// through or the computer is older, over HTTPS on the session's port (POST /twindesk/mirror, its
// certificate pinned as the session's), in scrcpy's 12-byte packets either way, so the
// computer's phone window decodes it as it does scrcpy's. Touch and keys come back as phone.in
// (Input.kt, Accessibility).
//   phone.mirror.want {on, key, maxSize, bitrate, fps, tds} | {on, sync}   from the computer
//   phone.mirror.state {on, waiting, error, w, h, sw, sh, key, tds: {port, key, hands}}   to it; hands: phone.in may come on
//   TdStream as well as in the session, numbered (InOrder.kt)
// Nothing runs until the computer asks and Start is tapped here; it all stops with the window there.
package com.twindesk.android

import android.content.Context
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.Looper
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import android.view.Surface
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.security.SecureRandom

class PhoneMirror(core: Core) : Feature(core) {
    @Volatile var wanted = false; private set
    @Volatile var key = ""; private set
    @Volatile var maxSize = 0; private set
    @Volatile var bitrate = 8_000_000; private set
    @Volatile var fps = 60; private set
    @Volatile var tds = false; private set // the computer takes it over TdStream
    @Volatile var line: JSONObject? = null // where it takes it, while there is one
    @Volatile var error = ""; private set
    // The picture's size and the screen's (phone.in's pixels), while it runs.
    @Volatile var size = intArrayOf(0, 0, 0, 0)

    val on get() = SoundService.running?.screenOn == true

    override fun onClosed() = want(false, "")

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.PHONE_MIRROR_WANT) return false
        val on = m.optBoolean("on")
        if (on && m.optBoolean("sync")) { SoundService.running?.syncFrame(); return true }
        if (on) {
            maxSize = m.optInt("maxSize", 0).coerceIn(0, 4096)
            bitrate = m.optInt("bitrate", 8_000_000).coerceIn(500_000, 40_000_000)
            tds = m.optBoolean("tds")
            fps = m.optInt("fps", 60).coerceIn(10, if (tds) 120 else 60)
        }
        want(on, m.optString("key").take(64))
        return true
    }

    private fun want(v: Boolean, k: String) {
        if (v && k.isNotEmpty() && k != key && wanted) { key = k; SoundService.running?.restartScreen() } // a new window there
        if (v == wanted) return tell()
        wanted = v
        if (v) key = k
        error = ""
        Capture.changed(core)
        tell()
        core.changed()
    }

    // Near.kt: this phone went away from the computer: its screen stops there.
    fun off() = want(false, "")

    fun failed(why: String) {
        error = why
        tell()
        core.changed()
    }

    // phone.mirror.state
    fun tell() {
        if (!core.link.connected) return
        val s = size
        core.send(msg(
            Proto.T.PHONE_MIRROR_STATE, "on" to on, "waiting" to (wanted && SoundService.running == null), "error" to error,
            "w" to s[0], "h" to s[1], "sw" to s[2], "sh" to s[3], "key" to key, "tds" to line,
        ))
    }
}

// What the capture grant is for now, and asking for it (one Start for the screen and the sound).
object Capture {
    private val main = Handler(Looper.getMainLooper())

    // The computer wants the screen or the sound (or neither any more): the running capture takes the
    // change; else Start, on the screen when Android lets TwinDesk open it, else in a notification.
    fun changed(core: Core) {
        main.removeCallbacksAndMessages(null)
        main.postDelayed({ // the screen and the sound are often asked for together: one Start
            val s = SoundService.running
            val name = core.host?.name ?: tr("your computer")
            val screen = core.mirror.wanted
            val sound = core.sound.wanted
            when {
                s != null -> s.update()
                !screen && !sound -> Notify.cancelSound(core.ctx)
                else -> {
                    Notify.sound(core.ctx, name, screen)
                    if (screen && (android.provider.Settings.canDrawOverlays(core.ctx) || MainActivity.shown)) core.sound.start(core.ctx)
                }
            }
        }, 300)
    }
}

// The screen, encoded and sent while the computer shows it. Lives with the capture (SoundService):
// its virtual display stays (Android 14 lets a grant make only one), and stopping only detaches it.
class ScreenStreamer(private val ctx: Context, private val projection: MediaProjection, private val core: Core) {
    private var display: VirtualDisplay? = null
    private var sender: Thread? = null
    @Volatile private var call: Call? = null
    private val main = Handler(Looper.getMainLooper())
    private val dm = ctx.getSystemService(DisplayManager::class.java)
    private val encoder: ScreenEncoder = ScreenEncoder(object : ScreenEncoder.Of {
        override val maxSize get() = core.mirror.maxSize
        override val bitrate get() = core.mirror.bitrate
        override val fps get() = core.mirror.fps
        override fun size() = screen()
        override fun show(into: Surface, w: Int, h: Int, dpi: Int) {
            val d = display
            if (d == null) display = projection.createVirtualDisplay("TwinDesk", w, h, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, into, null, null)
            else { d.resize(w, h, dpi); d.surface = into }
        }
        override fun hide() { display?.surface = null }
        override fun sized(w: Int, h: Int, sw: Int, sh: Int) { core.mirror.size = intArrayOf(w, h, sw, sh); core.mirror.tell() }
        override fun failed(e: Throwable) { main.post { if (running) fail(e) } }
        override fun told(b: ByteArray) { runCatching { JSONObject(String(b)) }.getOrNull()?.let { core.onPhoneIn(it) } }
    })
    val running: Boolean get() = encoder.running

    private val rotation = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) {}
        override fun onDisplayRemoved(id: Int) {}
        override fun onDisplayChanged(id: Int) {
            if (id != Display.DEFAULT_DISPLAY || !running) return
            val n = screen()
            val s = core.mirror.size
            if (n.w != s[2] || n.h != s[3]) runCatching { encoder.again() }.onFailure { fail(it) }
        }
    }

    fun start() {
        if (running) return
        try {
            encoder.connection = false
            if (core.mirror.tds && TdNative.there) { // a key of its own each time, as no two streams may share one
                val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
                val port = encoder.open(key)
                if (port != 0) core.mirror.line = JSONObject().put("port", port).put("key", key.joinToString("") { "%02x".format(it) }).put("hands", true)
            }
            encoder.start()
            dm.registerDisplayListener(rotation, main)
            if (core.mirror.line == null) send(core.mirror.key) else main.postDelayed(watch, 200)
        } catch (e: Exception) {
            fail(e)
        }
    }

    // Nothing heard from the computer over TdStream: the request, as before.
    private var was = false
    private val watch = object : Runnable {
        override fun run() {
            if (!running) return
            was = was || encoder.heard
            if (encoder.silent() < if (was) 5000 else 2500) { main.postDelayed(this, 200); return }
            Log.i("TwinDesk", "mirror: TdStream doesn’t get through")
            core.mirror.line = null
            try { send(core.mirror.key) } catch (e: Exception) { fail(e) }
        }
    }

    fun stop() {
        main.removeCallbacks(watch)
        runCatching { dm.unregisterDisplayListener(rotation) }
        call?.cancel(); call = null
        encoder.stop()
        was = false
        core.mirror.line = null
        core.mirror.size = intArrayOf(0, 0, 0, 0)
    }

    fun release() {
        stop()
        runCatching { display?.release() }
        display = null
    }

    fun sync() = encoder.sync()

    private fun fail(e: Throwable) {
        Log.w("TwinDesk", "mirror: ${e.message}")
        stop()
        core.mirror.failed(e.message ?: "couldn’t share the screen")
    }

    // The screen's real size now (it turns with the phone), and its density.
    @Suppress("DEPRECATION")
    private fun screen(): ScreenEncoder.Size {
        val m = DisplayMetrics()
        dm.getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(m)
        return ScreenEncoder.Size(m.widthPixels, m.heightPixels, m.densityDpi)
    }

    // The stream: one long POST to the computer, written as the pictures come.
    private fun send(key: String) {
        val client = core.link.https() ?: throw IllegalStateException("not connected")
        val (address, port) = core.link.endpoint() ?: throw IllegalStateException("not connected")
        encoder.connection = true
        val body = object : RequestBody() {
            override fun contentType() = "application/octet-stream".toMediaType()
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                while (running) {
                    sink.write(encoder.next(500) ?: continue)
                    if (!encoder.more()) sink.flush()
                }
            }
        }
        val req = Request.Builder().url("https://$address:$port/twindesk/mirror").header("x-twindesk-mirror", key).post(body).build()
        sender = Thread({
            try {
                val c = client.newCall(req)
                call = c
                core.mirror.tell() // on: the picture is coming
                c.execute().use { r -> if (!r.isSuccessful && running) throw IllegalStateException("The computer refused the picture (${r.code})") }
            } catch (e: Exception) {
                if (running) main.post { fail(e) }
            }
        }, "td-mirror-send").apply { start() }
    }
}
