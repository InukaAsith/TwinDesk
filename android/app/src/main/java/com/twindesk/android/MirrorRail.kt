// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The top bar of a screen shown here full screen (the computer's, ViewerActivity; another phone's,
// PeerViewActivity), with what the computers' phone windows have on their rail (shared/mirror-rail.js):
// Auto-rotate (on: this screen turns with the phone; off: it stays the way it is now) and Screenshot
// (the picture, saved in Pictures › TwinDesk). A small handle at the top edge expands or folds it
// (out of the picture's way); both remembered. Nothing runs until a button is pressed.
package com.twindesk.android

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.provider.MediaStore
import android.view.Gravity
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

class MirrorRail(private val activity: Activity, private val surface: () -> SurfaceView? = { null }) {
    private val prefs = activity.getSharedPreferences("mirror-rail", Context.MODE_PRIVATE)
    private val dp = activity.resources.displayMetrics.density
    private lateinit var rail: LinearLayout
    private lateinit var tab: TextView
    private var rotateBtn: TextView? = null

    // In another bar (the computer's screen: ViewerActivity's, with Mirror, Extend and Stop): no overlay
    // of its own, only the saved Auto-rotate applied; the bar calls toggleAuto() and shot().
    fun headless(): MirrorRail { setAuto(prefs.getBoolean("auto", true), quiet = true); return this }
    val autoOn: Boolean get() = auto
    fun toggleAuto() = setAuto(!auto)
    fun reapply() = setAuto(auto, quiet = true) // after something else held the screen (the On-screen gamepad)
    fun screenshot() = shot()

    // Over the activity's content, at its top edge, centred.
    fun attach() {
        val root = FrameLayout(activity)
        rail = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply { setColor(0xE6202124.toInt()); cornerRadius = 16 * dp }
            setPadding((10 * dp).toInt(), (2 * dp).toInt(), (10 * dp).toInt(), (2 * dp).toInt())
        }
        val rb = button("⟳") { setAuto(!auto) }
        rotateBtn = rb
        rail.addView(rb)
        rail.addView(button("◉") { shot() }.also { it.contentDescription = tr("Screenshot (saved in Pictures › TwinDesk)") })
        // The handle: a short pill at the top edge; the bar opens under it.
        tab = TextView(activity).apply {
            text = "⌄"
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
            includeFontPadding = false
            background = GradientDrawable().apply { setColor(0x66000000); cornerRadii = floatArrayOf(0f, 0f, 0f, 0f, 10 * dp, 10 * dp, 10 * dp, 10 * dp) }
            contentDescription = tr("Top bar: rotation and screenshot")
            setOnClickListener { show(rail.visibility != View.VISIBLE) }
        }
        root.addView(tab, FrameLayout.LayoutParams((64 * dp).toInt(), (20 * dp).toInt(), Gravity.TOP or Gravity.CENTER_HORIZONTAL))
        root.addView(rail, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = (24 * dp).toInt() })
        activity.addContentView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.isClickable = false
        show(prefs.getBoolean("shown", false))
        setAuto(prefs.getBoolean("auto", true))
    }

    private fun button(glyph: String, onClick: () -> Unit) = TextView(activity).apply {
        text = glyph
        setTextColor(Color.WHITE)
        textSize = 22f
        gravity = Gravity.CENTER
        minWidth = (44 * dp).toInt()
        minHeight = (44 * dp).toInt()
        isClickable = true
        setOnClickListener { onClick() }
    }

    private fun show(on: Boolean) {
        rail.visibility = if (on) View.VISIBLE else View.GONE
        tab.text = if (on) "⌃" else "⌄"
        prefs.edit().putBoolean("shown", on).apply()
    }

    private var auto = true
    private fun setAuto(on: Boolean, quiet: Boolean = false) {
        auto = on
        // Off: locked the way it is now (Android keeps the current orientation).
        activity.requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_FULL_USER else ActivityInfo.SCREEN_ORIENTATION_LOCKED
        val label = if (on) tr("Auto-rotate on") else tr("Auto-rotate is off: the screen stays as it is")
        rotateBtn?.let { it.alpha = if (on) 1f else 0.5f; it.text = if (on) "⟳" else "🔒"; it.contentDescription = label }
        if (!quiet && on != prefs.getBoolean("auto", true)) Toast.makeText(activity, label, Toast.LENGTH_SHORT).show()
        prefs.edit().putBoolean("auto", on).apply()
    }

    // The picture as it is on this screen (PixelCopy: the video too), into Pictures › TwinDesk.
    private fun shot() {
        val v = activity.window.decorView
        if (v.width <= 0 || v.height <= 0) return
        val sv = surface()
        val w = sv?.width ?: v.width
        val h = sv?.height ?: v.height
        if (w <= 0 || h <= 0) return
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val t = HandlerThread("td-rail-shot").also { it.start() }
        val done = { r: Int ->
            t.quitSafely()
            if (r == PixelCopy.SUCCESS) save(bmp) else activity.runOnUiThread { Toast.makeText(activity, tr("Couldn’t take the screenshot"), Toast.LENGTH_SHORT).show() }
        }
        if (sv != null) PixelCopy.request(sv, bmp, { done(it) }, Handler(t.looper))
        else PixelCopy.request(activity.window, bmp, { done(it) }, Handler(t.looper))
    }

    private fun save(bmp: Bitmap) {
        val ok = runCatching {
            val name = "TwinDesk ${java.text.SimpleDateFormat("yyyy-MM-dd HH.mm.ss", java.util.Locale.US).format(java.util.Date())}.png"
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/TwinDesk")
            }
            val r = activity.contentResolver
            val uri = r.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: error("no uri")
            r.openOutputStream(uri)!!.use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }.isSuccess
        bmp.recycle()
        activity.runOnUiThread {
            Toast.makeText(activity, if (ok) tr("Screenshot saved in Pictures › TwinDesk") else tr("Couldn’t take the screenshot"), Toast.LENGTH_SHORT).show()
        }
    }

}
