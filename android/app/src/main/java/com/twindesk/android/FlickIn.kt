// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick, coming in (docs/flick.md): files dragged from a computer over the edge this phone is at, drawn here: light where they
// come through, their small pictures out of it, along with the computer's pointer while they're still held. Only a picture
// (`flick`, shared/flick.js): the files come as ever (Files.kt).
//   A flick has the whole animation: the light bursts and a wave of it runs over the screen. Files only dragged across have a
// small one, at the edge alone. Each has its switch.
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
    private var web: FlickScene? = null // the plugin's animation, in place of ours
    private var under: FlickScene? = null // the light at the edge, under either
    private var box: android.widget.FrameLayout? = null // what the window has in it

    val on: Boolean get() = core.store.flag("flick.in", true)
    val here: Boolean get() = core.store.flag("flick.here", true) // files flicked to this phone are taken; off: refused, and nothing drawn
    val drags: Boolean get() = core.store.flag("flick.drag", true) // files dragged across, not flicked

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
            val small = m.optBoolean("drag") && !m.optBoolean("flick")
            if (!(if (small) drags else on && (here || m.optBoolean("drag")))) return
            // A plugin's animation on the computer: the same one here.
            val at = m.optDouble("at", 0.5).toFloat().let { if (it.isFinite()) it.coerceIn(0f, 1f) else 0.5f }
            val files = m.optJSONArray("files") ?: JSONArray()
            web?.let { w -> if (from == id && what == "go") { w.at(at); w.go(at); under?.at(at); under?.go(at); main.removeCallbacks(gone); main.postDelayed(gone, 6_000); return }; remove() }
            core.pluginPages.again()
            val scene = core.pluginPages.scene
            if (scene != null && !small) {
                val side = m.optString("side").takeIf { it in SIDES } ?: return
                remove()
                val s = runCatching { FlickScene(InputService.running ?: core.ctx, core, scene) { remove() } }.getOrNull()
                if (s != null && add(listOfNotNull(if (scene.light != null) edge(what, side, at) else null, s.view))) {
                    web = s; id = from
                    val b = wm!!.currentBounds()
                    s.begin(what, side, at, b.first, b.second, false, m.optInt("count", 1).coerceIn(1, 99999), files)
                    main.removeCallbacks(gone); main.postDelayed(gone, if (what == "go") 7_000 else HOLD_MS + 1_000)
                    return
                }
                s?.destroy()
            }
            if (from != id && !small) remove()
            val v = view ?: Scene(InputService.running ?: core.ctx).takeIf { v -> add(listOfNotNull(m.optString("side").takeIf { it in SIDES && !small }?.let { edge(what, it, at) }, v)) }?.also { view = it } ?: return
            if (from == id && what == "go") { under?.at(at); under?.go(at) }
            if (from != id) { id = from; v.fresh() }
            // Whatever is or isn't heard after this, and with the screen off too: nothing of it stays.
            main.removeCallbacks(gone)
            main.postDelayed(gone, if (what == "go") 3_000 else HOLD_MS + 1_000)
            val side = m.optString("side").takeIf { it in SIDES } ?: return
            v.side = side
            v.place = m.optDouble("at", 0.5).toFloat().let { if (it.isFinite()) it.coerceIn(0f, 1f) else 0.5f }
            v.count = m.optInt("count", 1).coerceIn(1, 99999)
            v.pics = pics(m.optJSONArray("files"))
            v.held = m.optBoolean("drag")
            v.small = small
            v.tint(core.pluginPages.light ?: Color.WHITE)
            if (what == "go") v.go()
            v.invalidate()
            return
        }
        if (from != id) return
        web?.let { w ->
            when (what) {
                "at" -> m.optDouble("at", 0.5).toFloat().let { if (it.isFinite()) it.coerceIn(0f, 1f) else 0.5f }.let { w.at(it); under?.at(it) }
                "pics" -> w.pictures(m.optJSONArray("files") ?: JSONArray())
                "off" -> { w.off(); under?.off() }
            }
            return
        }
        val v = view ?: return
        when (what) {
            "at" -> { v.place = m.optDouble("at", 0.5).toFloat().let { if (it.isFinite()) it.coerceIn(0f, 1f) else 0.5f }; under?.at(v.place) }
            "pics" -> v.pics = pics(m.optJSONArray("files"))
            "off" -> { v.off(); under?.off() }
        }
        v.invalidate()
    }

    private fun pics(l: JSONArray?): List<Bitmap?> = (0 until min(3, l?.length() ?: 0)).map { i ->
        val s = l!!.optJSONObject(i)?.optString("thumb") ?: ""
        if (s.isEmpty() || s.length > 64 * 1024) l.optJSONObject(i)?.takeIf { !it.optBoolean("dir") }?.optString("name")?.takeIf { it.isNotEmpty() }?.let { n -> Flick.paper(n, 0xFFEEF3FA.toInt()) }
        else runCatching {
            val b = Base64.decode(s, Base64.DEFAULT)
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(b, 0, b.size, o)
            if (max(o.outWidth, o.outHeight) !in 1..1024) null else BitmapFactory.decodeByteArray(b, 0, b.size)
        }.getOrNull()
    }.ifEmpty { listOf(null) }

    private fun WindowManager.currentBounds(): Pair<Int, Int> =
        if (android.os.Build.VERSION.SDK_INT >= 30) currentWindowMetrics.bounds.let { it.width() to it.height() }
        else android.util.DisplayMetrics().also { @Suppress("DEPRECATION") defaultDisplay.getRealMetrics(it) }.let { it.widthPixels to it.heightPixels }

    private var paged = false // the page draws the light, or did
    private fun unlit() {
        val v = view
        if (v != null && v.waiting) paged = false // it can't draw here (no graphics): ours
        under?.destroy(); under = null
        if (web == null && v?.visibility == View.GONE) remove()
    }

    // TwinDesk's own light at that edge, and the screen bent there while TwinDesk itself is in front.
    private fun edge(what: String, side: String, at: Float): View? {
        val u = runCatching { FlickScene(InputService.running ?: core.ctx, core, null) { unlit() } }.getOrNull() ?: return null
        val b = ((InputService.running ?: core.ctx).getSystemService(Context.WINDOW_SERVICE) as WindowManager).currentBounds()
        under = u
        paged = true
        u.begin(what, side, at, b.first, b.second, false, 1, JSONArray(), core.pluginPages.light)
        FlickStill.take { s -> if (under === u) u.still(s) }
        return u.view
    }

    private fun add(views: List<View>): Boolean {
        val service = InputService.running
        if (service == null && !Settings.canDrawOverlays(core.ctx)) { under?.destroy(); under = null; return false }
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
        val v = android.widget.FrameLayout(host).apply { for (x in views) addView(x, android.widget.FrameLayout.LayoutParams(-1, -1)) }
        if (runCatching { m.addView(v, p) }.isFailure) { v.removeAllViews(); under?.destroy(); under = null; return false }
        wm = m; box = v
        return true
    }

    private val gone = Runnable { remove() }

    private fun remove() {
        main.removeCallbacks(gone)
        box?.let { runCatching { wm?.removeViewImmediate(it) }; it.removeAllViews() }
        web?.destroy(); under?.destroy()
        view = null; web = null; under = null; box = null; paged = false; wm = null; id = ""
    }

    private inner class Scene(ctx: Context) : View(ctx) {
        var side = "left"
        var place = 0.5f
        var count = 1
        var pics: List<Bitmap?> = listOf(null)
        var held = false // still dragged: it goes along with the computer's pointer
        var small = false // dragged across, not flicked: at the edge alone, and soon over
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

        // The light's colour: the computer's animation's, white at its heart.
        private var r = 255; private var g = 255; private var b = 255
        fun tint(c: Int) { r = Color.red(c); g = Color.green(c); b = Color.blue(c) }
        private fun lit(a: Int) = Color.argb(a, r, g, b)

        fun fresh() { began = SystemClock.uptimeMillis(); went = 0; left = 0; x = Float.NaN }
        val waiting get() = went == 0L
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
            val out = if (left > 0) 1 - min(1f, (now - left) / 220f) else if (went > 0) 1 - ((since - (if (small) 520 else 1150)) / (if (small) 220f else 300f)).coerceIn(0f, 1f) else 1f
            // Held too long with nothing more said (the computer went): it goes by itself.
            if (out <= 0f || (went == 0L && now - began > HOLD_MS)) { main.post { if (view === this) { if (under != null && left == 0L && went > 0) visibility = GONE else remove() } }; return } // the light's last, without the files

            // The light: breathing while held, a bloom that runs over the screen and fades once let in.
            val up = min(1f, (now - began) / 260f)
            val breath = 1 + 0.05f * kotlin.math.sin((now - began) / 480f)
            val run = min(1f, since / 520f)
            val reach = min(w, h) * (if (small) 0.16f * up else 0.34f * up * breath + 0.5f * run)
            val a = (if (went > 0) (1 - run) else up) * out
            if (a > 0.01f && reach > 1 && !paged) {
                val s = (225 * a).toInt()
                if (!small) { // tall, along the whole edge, as on the screen it comes from
                    val deep = min(w, h) * 0.34f
                    val (x0, y0) = when (side) { "right" -> w to 0f; "bottom" -> 0f to h; else -> 0f to 0f }
                    val (x1, y1) = when (side) { "left" -> deep to 0f; "right" -> w - deep to 0f; "top" -> 0f to deep; else -> 0f to h - deep }
                    light.shader = android.graphics.LinearGradient(x0, y0, x1, y1, intArrayOf(Color.argb((184 * a).toInt(), 255, 255, 255), lit((87 * a).toInt()), Color.TRANSPARENT), floatArrayOf(0f, 0.3f, 1f), Shader.TileMode.CLAMP)
                    c.drawRect(min(x0, x1), min(y0, y1), if (x0 == x1) w else max(x0, x1), if (y0 == y1) h else max(y0, y1), light)
                }
                light.shader = RadialGradient(ex, ey, reach, intArrayOf(Color.argb(s, 255, 255, 255), lit((s * 0.45f).toInt()), Color.TRANSPARENT), floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP)
                c.drawRect(max(0f, ex - reach), max(0f, ey - reach), min(w, ex + reach), min(h, ey + reach), light)
            }
            // The wave: a ring of light that opens from the edge and runs over the whole screen, faster as it goes.
            val t = (since - 150) / 1000f
            if (went > 0 && !small && t > 0 && t < 0.85f && !paged) {
                val far = min(w, h) * (0.2f + 1.5f * t + 1.9f * t * t)
                val k0 = min(1f, t / 0.08f) * (1 - ((t - 0.38f) / 0.45f).coerceIn(0f, 1f)) * out
                val thick = (min(w, h) * 0.11f / far).coerceAtMost(0.9f)
                light.shader = RadialGradient(ex, ey, far, intArrayOf(Color.TRANSPARENT, lit((46 * k0).toInt()), lit((170 * k0).toInt()), Color.TRANSPARENT), floatArrayOf(0f, 1 - thick, 1 - thick * 0.3f, 1f), Shader.TileMode.CLAMP)
                c.drawRect(max(0f, ex - far), max(0f, ey - far), min(w, ex + far), min(h, ey + far), light)
            }

            // The files: half in at the edge, then to their place or the pointer, eased by the time gone, not the frames drawn.
            val inX = when (side) { "left" -> 1f; "right" -> -1f; else -> 0f }
            val inY = when (side) { "top" -> 1f; "bottom" -> -1f; else -> 0f }
            val p = core.pointer
            var tx = ex + inX * (if (small) 44 * d else if (went > 0) w * 0.42f else 6 * d)
            var ty = ey + inY * (if (small) 44 * d else if (went > 0) h * 0.32f else 6 * d)
            if (went > 0 && held && !small && p.shown) { tx = p.x + 34 * d; ty = p.y + 40 * d }
            if (x.isNaN()) { x = ex - inX * 60 * d; y = ey - inY * 60 * d; last = now }
            val k = 1 - exp(-(now - last) / (if (held && since > 250) 40f else 95f))
            last = now
            x += (tx - x) * k
            y += (ty - y) * k
            val side0 = (if (small) 64 else 96) * d * (0.8f + 0.2f * up)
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

    private companion object {
        val SIDES = setOf("left", "right", "top", "bottom")
        const val HOLD_MS = 10_000L // held at the edge: the picture goes, the files are still held
    }
}
