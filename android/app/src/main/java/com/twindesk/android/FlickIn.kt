// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick, coming in (docs/flick.md): files dragged from a computer over the edge this phone is at, drawn here: light where they
// come through, their small pictures out of it, along with the computer's pointer while they're still held. Only a picture
// (`flick`, shared/flick.js): the files come as ever (Files.kt).
//   A window over everything that takes no touches, made at the first message and gone within two seconds of the last: the
// Accessibility service's, else the app's (Draw over other apps, a little see-through: Android stops touches under more).
// With neither, nothing is drawn. Off: Files › From the computer.
package com.twindesk.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.view.WindowManager
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

class FlickIn(core: Core) : Feature(core) {
    private val main = Handler(Looper.getMainLooper())
    private var view: Scene? = null
    private var wm: WindowManager? = null
    private var id = ""

    val on: Boolean get() = core.store.flag("flick.in", true)

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != "flick") return false
        main.post { runCatching { told(m) } }
        return true
    }

    override fun onClosed() { main.post { remove() } }

    private fun told(m: JSONObject) {
        val what = m.optString("do")
        val from = m.optString("id")
        if (what == "hold" || what == "go") {
            if (!on) return
            val v = view ?: add() ?: return
            if (from != id) { id = from; v.fresh() }
            val side = m.optString("side").takeIf { it in SIDES } ?: return
            v.side = side
            v.place = m.optDouble("at", 0.5).toFloat().let { if (it.isFinite()) it.coerceIn(0f, 1f) else 0.5f }
            v.count = m.optInt("count", 1).coerceIn(1, 99999)
            v.pics = pics(m.optJSONArray("files"))
            v.held = m.optBoolean("drag")
            if (what == "go") v.go()
            v.invalidate()
            return
        }
        val v = view ?: return
        if (from != id) return
        when (what) {
            "at" -> v.place = m.optDouble("at", 0.5).toFloat().let { if (it.isFinite()) it.coerceIn(0f, 1f) else 0.5f }
            "pics" -> v.pics = pics(m.optJSONArray("files"))
            "off" -> v.off()
        }
        v.invalidate()
    }

    private fun pics(l: JSONArray?): List<Bitmap?> = (0 until min(3, l?.length() ?: 0)).map { i ->
        val s = l!!.optJSONObject(i)?.optString("thumb") ?: ""
        if (s.isEmpty() || s.length > 64 * 1024) null
        else runCatching {
            val b = Base64.decode(s, Base64.DEFAULT)
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(b, 0, b.size, o)
            if (max(o.outWidth, o.outHeight) !in 1..1024) null else BitmapFactory.decodeByteArray(b, 0, b.size)
        }.getOrNull()
    }.ifEmpty { listOf(null) }

    private fun add(): Scene? {
        val service = InputService.running
        if (service == null && !Settings.canDrawOverlays(core.ctx)) return null
        val host: Context = service ?: core.ctx
        val p = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            if (service != null) WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY else WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT,
        ).apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            title = "TwinDesk flick"
            if (service == null) alpha = 0.79f
        }
        val m = host.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val v = Scene(host)
        if (runCatching { m.addView(v, p) }.isFailure) return null
        wm = m
        view = v
        return v
    }

    private fun remove() {
        view?.let { runCatching { wm?.removeViewImmediate(it) } }
        view = null; wm = null; id = ""
    }

    private inner class Scene(ctx: Context) : View(ctx) {
        var side = "left"
        var place = 0.5f
        var count = 1
        var pics: List<Bitmap?> = listOf(null)
        var held = false // still dragged: it goes along with the computer's pointer
        private var began = SystemClock.uptimeMillis()
        private var went = 0L // let in
        private var left = 0L // taken back
        private var x = Float.NaN
        private var y = 0f
        private var last = 0L
        private val d = resources.displayMetrics.density
        private val light = Paint(Paint.ANTI_ALIAS_FLAG)
        private val pic = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Color.WHITE; strokeWidth = 2 * d }
        private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 13 * d; textAlign = Paint.Align.CENTER; isFakeBoldText = true }
        private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFFF3B4E.toInt() }

        fun fresh() { began = SystemClock.uptimeMillis(); went = 0; left = 0; x = Float.NaN }
        fun go() { if (went == 0L) went = SystemClock.uptimeMillis() }
        fun off() { if (left == 0L) left = SystemClock.uptimeMillis() }

        override fun onDraw(c: Canvas) {
            val now = SystemClock.uptimeMillis()
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0) return invalidate()
            val ex = when (side) { "left" -> 0f; "right" -> w; else -> place * w }
            val ey = when (side) { "top" -> 0f; "bottom" -> h; else -> place * h }
            val since = if (went > 0) now - went else 0L
            val out = if (left > 0) 1 - min(1f, (now - left) / 220f) else if (went > 0) 1 - ((since - 1150) / 300f).coerceIn(0f, 1f) else 1f
            // Held too long with nothing more said (the computer went): it goes by itself.
            if (out <= 0f || (went == 0L && now - began > 60_000)) { main.post { if (view === this) remove() }; return }

            // The light: breathing while held, a bloom that runs over the screen and fades once let in.
            val up = min(1f, (now - began) / 260f)
            val breath = 1 + 0.05f * kotlin.math.sin((now - began) / 480f)
            val run = min(1f, since / 520f)
            val reach = min(w, h) * (0.34f * up * breath + 1.3f * run)
            val a = (if (went > 0) (1 - run) else up) * out
            if (a > 0.01f && reach > 1) {
                val s = (225 * a).toInt()
                light.shader = RadialGradient(ex, ey, reach, intArrayOf(Color.argb(s, 255, 255, 255), Color.argb((s * 0.45f).toInt(), 244, 249, 255), Color.TRANSPARENT), floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP)
                c.drawRect(0f, 0f, w, h, light)
            }

            // The files: half in at the edge, then to their place or the pointer, eased by the time gone, not the frames drawn.
            val inX = when (side) { "left" -> 1f; "right" -> -1f; else -> 0f }
            val inY = when (side) { "top" -> 1f; "bottom" -> -1f; else -> 0f }
            val p = core.pointer
            var tx = ex + inX * (if (went > 0) w * 0.42f else 6 * d)
            var ty = ey + inY * (if (went > 0) h * 0.32f else 6 * d)
            if (went > 0 && held && p.shown) { tx = p.x + 34 * d; ty = p.y + 40 * d }
            if (x.isNaN()) { x = ex - inX * 60 * d; y = ey - inY * 60 * d; last = now }
            val k = 1 - exp(-(now - last) / (if (held && since > 250) 40f else 95f))
            last = now
            x += (tx - x) * k
            y += (ty - y) * k
            val side0 = 96 * d * (0.8f + 0.2f * up)
            pics.forEachIndexed { i, b ->
                c.save()
                c.translate(x, y)
                c.rotate((i - pics.size + 1) * 8f)
                val r = RectF(-side0 / 2, -side0 / 2, side0 / 2, side0 / 2)
                val round = 14 * d
                pic.alpha = (255 * out).toInt()
                rim.alpha = pic.alpha
                if (b != null) {
                    val path = android.graphics.Path().apply { addRoundRect(r, round, round, android.graphics.Path.Direction.CW) }
                    c.save(); c.clipPath(path)
                    val s = max(side0 / b.width, side0 / b.height)
                    c.drawBitmap(b, null, RectF(-b.width * s / 2, -b.height * s / 2, b.width * s / 2, b.height * s / 2), pic)
                    c.restore()
                } else {
                    light.shader = null
                    light.color = Color.argb((235 * out).toInt(), 238, 243, 250)
                    c.drawRoundRect(r, round, round, light)
                }
                c.drawRoundRect(r, round, round, rim)
                c.restore()
            }
            if (count > 1) {
                dot.alpha = (255 * out).toInt()
                text.alpha = dot.alpha
                c.drawCircle(x + side0 / 2, y - side0 / 2, 13 * d, dot)
                c.drawText(if (count > 99) "99+" else "$count", x + side0 / 2, y - side0 / 2 + 4.6f * d, text)
            }
            postInvalidateOnAnimation()
        }
    }

    private companion object { val SIDES = setOf("left", "right", "top", "bottom") }
}
