// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's screen through TdStream (docs/tdstream.md): core/screen/android/view.cpp takes it off the network and
// decodes it onto a Surface under viewer.html. The page stays on top, see-through, with all it does: touch, pen,
// zoom, keyboard, the gamepad. With an older computer, on the cable, or in a build without the library, the page
// plays WebRTC itself as before.
package com.twindesk.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.widget.FrameLayout
import org.json.JSONObject
import kotlin.math.min
import kotlin.math.roundToInt

object TdNative {
    // Is it in this build? Said to the computer in hello (Link).
    val there: Boolean by lazy { runCatching { System.loadLibrary("tdview") }.onFailure { Log.i("TwinDesk", "no TdStream here: ${it.message}") }.isSuccess }

    external fun open(key: ByteArray, ip: String, port: Int): Long // 0: it can't
    external fun port(h: Long): Int
    external fun surface(h: Long, s: Surface?)
    external fun stats(h: Long, out: LongArray) // ms since the other side was heard (-1: never), width, height, pictures, refused, bytes, packets of sound, how loud it was since (0..1000), pictures not shown (a newer one was there)
    external fun sound(h: Long, on: Boolean) // the sound that comes with it
    external fun close(h: Long)

    // This phone's own screen (Mirror.kt), core/screen/android/share.cpp.
    external fun shareOpen(key: ByteArray, fps: Int, start: Int, least: Int, most: Int): Long // bits a second; 0: it can't
    external fun sharePort(h: Long): Int
    external fun shareNext(h: Long): Int // 0: no room for a picture now, 1: encode one, 2: a key frame
    external fun sharePush(h: Long, us: Long, key: Boolean, head: ByteArray, data: java.nio.ByteBuffer, from: Int, size: Int) // head: before it, in one
    external fun shareStats(h: Long, out: LongArray) // bits a second, ms since the other side was heard (-1: never)
    external fun shareHeard(h: Long, ms: Int): ByteArray? // the next thing the computer said there, or null after that long
    external fun shareClose(h: Long) // no other call may still be running

    // The sound lane (SoundLane.kt), core/screen/android/lane.cpp.
    external fun laneHear(key: ByteArray, ms: Int, hold: Int): Long // a computer's sound, played here; 0: it can't
    external fun laneSay(key: ByteArray): Long // this phone's, there
    external fun lanePort(h: Long): Int
    external fun laneTo(h: Long, ip: String, port: Int): Boolean
    external fun lanePush(h: Long, data: java.nio.ByteBuffer, bytes: Int) // direct: 48 kHz stereo, 16 bits
    external fun laneStats(h: Long, out: LongArray) // ms since the other side was heard (-1: never), packets that came
    external fun laneClose(h: Long)
}

// Everything here is on the main thread.
class TdPicture(ctx: Context, private val post: (JSONObject) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val picture = SurfaceView(ctx)
    val view: FrameLayout = object : FrameLayout(ctx) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) { super.onSizeChanged(w, h, oldw, oldh); post { fit() } }
    }.apply {
        setBackgroundColor(android.graphics.Color.BLACK)
        addView(picture, FrameLayout.LayoutParams(1, 1, Gravity.CENTER))
    }
    @Volatile private var handle = 0L
    val on get() = handle != 0L
    private var session = 0
    private var failed: ((String) -> Unit)? = null
    private var since = 0L
    private var up = false
    private var w = 0
    private var h = 0
    private val said = LongArray(9)
    private var statsAt = 0L
    private var loudest = 0L
    var loud = 0L // how loud the sound with it was lately, 0..1000
        private set
    // Is it heard? The page's: the setting, and does the computer send any.
    var sound = false
        set(on) { field = on; if (handle != 0L) TdNative.sound(handle, on) }
    private val tick = Runnable { look() }

    init {
        picture.holder.addCallback(object : SurfaceHolder.Callback {
            override fun surfaceCreated(holder: SurfaceHolder) { quick(holder.surface); if (handle != 0L) TdNative.surface(handle, holder.surface) }
            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}
            override fun surfaceDestroyed(holder: SurfaceHolder) { if (handle != 0L) TdNative.surface(handle, null) }
        })
    }

    // The display's highest refresh rate while a screen is on it: each picture waits less for its turn, also at 60 a second.
    private fun quick(s: Surface) {
        if (android.os.Build.VERSION.SDK_INT < 30) return
        runCatching { picture.display?.supportedModes?.maxOfOrNull { it.refreshRate }?.let { s.setFrameRate(it, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT) } }
    }

    // Our port for the computer, or 0. failed(why): the line didn't come up, or broke; it's left by then.
    fun join(session: Int, key: ByteArray, ip: String, port: Int, failed: (String) -> Unit): Int {
        leave()
        handle = TdNative.open(key, ip, port)
        if (handle == 0L) return 0
        TdNative.sound(handle, sound)
        this.session = session
        this.failed = failed
        since = SystemClock.elapsedRealtime()
        up = false
        w = 0; h = 0; statsAt = 0
        picture.holder.surface?.takeIf { it.isValid }?.let { TdNative.surface(handle, it) }
        main.post(tick)
        return TdNative.port(handle)
    }

    fun leave() {
        main.removeCallbacks(tick)
        val h0 = handle
        if (h0 != 0L) {
            TdNative.surface(h0, null) // now: the next one may want it at once
            kotlin.concurrent.thread(name = "tds-close") { TdNative.close(h0) } // the speaker may take seconds to let go
        }
        handle = 0
        failed = null
        place(0.0, 0.0, 1.0)
        w = 0; h = 0
        fit()
    }

    // The page's zoom, in the page's pixels made the screen's.
    fun place(x: Double, y: Double, zoom: Double) {
        picture.translationX = x.toFloat()
        picture.translationY = y.toFloat()
        picture.scaleX = zoom.toFloat()
        picture.scaleY = zoom.toFloat()
    }

    private fun look() {
        if (handle == 0L) return
        TdNative.stats(handle, said)
        if (said[7] > loudest) loudest = said[7]
        val now = SystemClock.elapsedRealtime()
        if (said[0] in 0..999) up = true
        if (if (up) said[0] > 5000 else now - since > 6000) {
            val tell = failed
            val why = if (up) "the other side has gone" else "the line didn’t come up"
            leave()
            tell?.invoke(why)
            return
        }
        if (said[1] > 0 && (w != said[1].toInt() || h != said[2].toInt())) {
            w = said[1].toInt(); h = said[2].toInt()
            fit()
            post(msg("tds.size", "session" to session, "w" to w, "h" to h))
        }
        if (w > 0 && now - statsAt >= 1000) {
            statsAt = now
            loud = loudest; loudest = 0
            post(msg("tds.stats", "session" to session, "at" to now, "pictures" to said[3] - said[8], "refused" to said[4] + said[8], "bytes" to said[5]))
        }
        main.postDelayed(tick, if (w > 0) 250 else 50)
    }

    // The whole picture in the middle, as the page counts it (viewer.js fitRect).
    private fun fit() {
        val p = picture.layoutParams
        val k = if (w > 0 && h > 0) min(view.width / w.toDouble(), view.height / h.toDouble()) else 0.0
        val nw = if (k > 0) (w * k).roundToInt() else view.width
        val nh = if (k > 0) (h * k).roundToInt() else view.height
        if (nw <= 0 || nh <= 0 || (p.width == nw && p.height == nh)) return
        p.width = nw; p.height = nh
        picture.layoutParams = p
    }

    companion object {
        fun key(hex: String): ByteArray? =
            if (hex.length != 64 || hex.any { it !in "0123456789abcdef" }) null else ByteArray(32) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    }
}
