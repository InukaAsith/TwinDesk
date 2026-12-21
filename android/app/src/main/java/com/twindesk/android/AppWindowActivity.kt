// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One of the computer's app windows, here in a window of its own (PcApps.kt): its own task, so it
// is in Recents, in split screen and in a desktop window like any app, named and iconed as the app.
// viewer.html plays it (tap to click, as a touch screen); its menus and pop-ups (papp.windows popup)
// play in small viewers over it, where the computer draws them. A thin bar at the top: Keyboard,
// Fit (the computer's window sized to this one) and Close (the window closes on the computer).
// Back only leaves it: the window stays open there, and the Apps page lists it.
package com.twindesk.android

import android.app.ActivityManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.json.JSONObject

class AppWindowActivity : ComponentActivity(), PcApps.View {
    private var wid = -1L
    private var main: WebHost? = null
    private val popups = HashMap<Long, WebHost>()
    private lateinit var root: FrameLayout
    private lateinit var title: TextView
    private var seen = false // the window was in papp.windows once (gone after that: closed there)
    private var info: PcApps.Win? = null
    private var label = ""
    private val core get() = Core.get(this)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        wid = intent.getLongExtra("wid", -1L)
        if (wid < 0 || core.host == null) return finish()
        root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val h = host(wid)
        main = h
        root.addView(h.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(bar(), FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL)
            .apply { topMargin = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 6f, resources.displayMetrics).toInt() })
        h.view.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob -> if (r - l != or - ol || b - t != ob - ot) place() }
        setContentView(root)
        core.pcApps.windows.firstOrNull { it.wid == wid }?.let { describe(it) }
    }

    // A viewer page for one window (this one or a pop-up of it): its input carries that window's wid.
    private fun host(id: Long): WebHost = WebHost(this, "viewer.html", core).also { h ->
        h.outbound = { m -> core.pcApps.fromPage(id, m) }
        h.post(msg("opts", "inputOn" to true, "name" to (core.host?.name ?: tr("the computer")), "touch" to "direct", "tap" to true,
            "sound" to false, "pen" to core.store.flag("screen.pen", true), "touchpadZoom" to false))
    }

    private fun bar(): View {
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        fun button(text: String, onClick: () -> Unit) = TextView(this).apply {
            this.text = text
            setTextColor(Color.WHITE)
            textSize = 13f
            setPadding(dp(10), dp(6), dp(10), dp(6))
            setOnClickListener { onClick() }
        }
        title = TextView(this).apply {
            setTextColor(Color.argb(200, 255, 255, 255)); textSize = 12f; maxLines = 1; maxWidth = dp(180)
            setPadding(dp(10), dp(6), dp(4), dp(6))
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply { setColor(Color.argb(170, 28, 28, 30)); cornerRadius = dp(16).toFloat() }
            alpha = 0.85f
            addView(title)
            addView(button(tr("Keyboard")) { main?.post(msg("keyboard", "on" to true)); main?.keyboard(true) })
            addView(button(tr("Fit")) { fit() })
            addView(button("✕") { core.pcApps.close(wid); finish() })
        }
    }

    // The computer's window resized so it fills this one: about 1.3× this window's size in dp, in its pixels.
    private fun fit() {
        val w = info ?: return
        val v = main?.view ?: return
        val d = resources.displayMetrics.density
        var pw = (v.width / d * 1.3 * w.scale).toInt()
        var ph = (v.height / d * 1.3 * w.scale).toInt()
        if (w.maxW > 0 && pw > w.maxW) { ph = ph * w.maxW / pw; pw = w.maxW }
        if (w.maxH > 0 && ph > w.maxH) { pw = pw * w.maxH / ph; ph = w.maxH }
        core.pcApps.size(wid, pw, ph)
    }

    @Suppress("DEPRECATION")
    private fun describe(w: PcApps.Win) {
        info = w
        val app = core.pcApps.app(w.id)
        val name = app?.name ?: w.title
        val text = if (w.title.isNotBlank() && w.title != name) "$name — ${w.title}" else name
        if (::title.isInitialized) title.text = text
        if (text == label) return
        label = text
        val icon = app?.icon?.let { PcApps.decodeIcon(it) }
        runCatching {
            setTaskDescription(if (Build.VERSION.SDK_INT >= 33) ActivityManager.TaskDescription.Builder().setLabel(text).build()
                else ActivityManager.TaskDescription(text, icon))
        }
    }

    override fun onStart() {
        super.onStart()
        if (wid >= 0) core.pcApps.attach(wid, this)
    }

    override fun onResume() {
        super.onResume()
        if (wid >= 0) core.pcApps.focus(wid)
    }

    override fun onStop() {
        super.onStop()
        if (wid >= 0) core.pcApps.detach(wid, this)
    }

    override fun onDestroy() {
        main?.destroy(); main = null
        for (p in popups.values) p.destroy()
        popups.clear()
        super.onDestroy()
    }

    // ---- PcApps.View (main thread) ----

    override fun deliver(wid: Long, m: JSONObject) = runOnUiThread {
        if (wid == this.wid) main?.post(m)
        else popup(wid).post(m)
    }

    override fun windows(list: List<PcApps.Win>) = runOnUiThread {
        val me = list.firstOrNull { it.wid == wid }
        if (me == null) { if (seen || list.isEmpty()) finish(); return@runOnUiThread }
        seen = true
        describe(me)
        val mine = list.filter { it.popup && it.owner == wid }.map { it.wid }.toSet()
        for (id in popups.keys - mine) popups.remove(id)?.let { root.removeView(it.view); it.destroy() }
        for (id in mine) popup(id)
        place()
    }

    private fun popup(id: Long): WebHost = popups[id] ?: host(id).also { p ->
        popups[id] = p
        p.view.visibility = View.INVISIBLE
        root.addView(p.view, root.childCount - 1, FrameLayout.LayoutParams(1, 1))
    }

    // Pop-ups where the computer draws them over this window: the window's picture is fitted (contain) in the page.
    private fun place() {
        val owner = info ?: return
        val v = main?.view ?: return
        if (v.width <= 0 || owner.w <= 0 || owner.h <= 0) return
        val s = minOf(v.width.toDouble() / owner.w, v.height.toDouble() / owner.h)
        val ox = (v.width - owner.w * s) / 2
        val oy = (v.height - owner.h * s) / 2
        for ((id, p) in popups) {
            val w = core.pcApps.windows.firstOrNull { it.wid == id } ?: continue
            val lp = FrameLayout.LayoutParams(maxOf(1, (w.w * s).toInt()), maxOf(1, (w.h * s).toInt()))
            lp.leftMargin = (ox + w.x * s).toInt()
            lp.topMargin = (oy + w.y * s).toInt()
            p.view.layoutParams = lp
            p.view.visibility = View.VISIBLE
        }
    }
}
