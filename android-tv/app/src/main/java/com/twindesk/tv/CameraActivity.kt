// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's camera on the TV, full screen: camera.html in the WebView (Camera in Web.kt).
// OK on the remote shows a small bar (Rotate, Mirror, Retry, Close); Back hides it, or closes the camera.
package com.twindesk.tv

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout

class CameraActivity : Activity() {
    private var host: WebHost? = null
    private var attached = false
    private lateinit var bar: LinearLayout

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_FULLSCREEN)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        val tv = Tv.get(this)
        val h = WebHost(this, "camera.html", tv)
        host = h
        h.view.isFocusable = false
        val d = resources.displayMetrics.density
        bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setBackgroundColor(0xCC111114.toInt())
            setPadding((16 * d).toInt(), (10 * d).toInt(), (16 * d).toInt(), (10 * d).toInt())
            visibility = View.GONE
        }
        fun btn(label: String, hideAfter: Boolean = true, click: () -> Unit) = Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 18f
            setTextColor(resources.getColorStateList(R.color.button_text, theme))
            setBackgroundResource(R.drawable.button)
            setPadding((20 * d).toInt(), (8 * d).toInt(), (20 * d).toInt(), (8 * d).toInt())
            setOnClickListener { click(); if (hideAfter) bar.visibility = View.GONE }
        }.also { bar.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins((6 * d).toInt(), 0, (6 * d).toInt(), 0) }) }
        btn(tr("Rotate"), hideAfter = false) { tv.camera.rotate() }
        btn(tr("Mirror"), hideAfter = false) { tv.camera.mirror() }
        btn(tr("Retry")) { tv.camera.retry() }
        btn(tr("Close")) { finish() }
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(h.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = (24 * d).toInt() })
        setContentView(root)
    }

    override fun onStart() {
        super.onStart()
        val tv = Tv.get(this)
        tv.shown(true)
        val h = host ?: return
        if (!attached) {
            attached = true
            tv.camera.attach(h)
        }
    }

    override fun onStop() {
        val tv = Tv.get(this)
        host?.let { tv.camera.detach(it) }
        attached = false
        tv.shown(false)
        super.onStop()
    }

    override fun onDestroy() {
        host?.destroy()
        host = null
        super.onDestroy()
    }

    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        val shown = bar.visibility == View.VISIBLE
        if (e.action == KeyEvent.ACTION_DOWN && !shown && e.keyCode in setOf(KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_DPAD_UP)) {
            bar.visibility = View.VISIBLE
            bar.getChildAt(0)?.requestFocus()
            return true
        }
        if (e.action == KeyEvent.ACTION_DOWN && shown && e.keyCode == KeyEvent.KEYCODE_BACK) {
            bar.visibility = View.GONE
            return true
        }
        return super.dispatchKeyEvent(e)
    }
}
