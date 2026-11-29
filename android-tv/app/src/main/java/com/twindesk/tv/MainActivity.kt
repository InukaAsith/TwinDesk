// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TV's one screen, plain Views for the remote's D-pad: the computers on this network (paired ones
// connect, others pair: the code shows here and on the computer), then, connected, Show screen, Send
// files, the cursor and keyboard (Accessibility), the computer's sound here and Disconnect.
// Another app's Share to TwinDesk TV lands here too and goes to the connected computer.
package com.twindesk.tv

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var tv: Tv
    private lateinit var status: TextView
    private lateinit var body: LinearLayout
    private var drawn = ""
    private val redraw: () -> Unit = { render() }
    private var pendingShare: List<Uri> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tv = Tv.get(this)
        val d = resources.displayMetrics.density
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF111114.toInt())
            setPadding((48 * d).toInt(), (32 * d).toInt(), (48 * d).toInt(), (24 * d).toInt())
        }
        root.addView(TextView(this).apply { text = "TwinDesk TV"; textSize = 30f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD })
        status = TextView(this).apply { textSize = 16f; setTextColor(0xFFB0B0B8.toInt()); setPadding(0, (6 * d).toInt(), 0, (18 * d).toInt()) }
        root.addView(status)
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(ScrollView(this).apply { addView(body); isFillViewport = true }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        // Android 8 and 9 save received files straight into Downloads: that needs the storage permission.
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2)
        }
        shared(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        shared(intent)
    }

    // Share to TwinDesk TV from another app: to the connected computer, or once one connects.
    @Suppress("DEPRECATION")
    private fun shared(i: Intent?) {
        val uris = when (i?.action) {
            Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> emptyList()
        }
        if (uris.isEmpty()) return
        if (tv.link.connected) tv.files.send(uris) else { pendingShare = uris; Toast.makeText(this, "Connect to a computer to send", Toast.LENGTH_LONG).show() }
    }

    override fun onStart() {
        super.onStart()
        tv.watch(redraw)
        tv.shown(true)
        drawn = ""
        render()
    }

    override fun onStop() {
        tv.unwatch(redraw)
        tv.shown(false)
        super.onStop()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 1 || resultCode != RESULT_OK || data == null) return
        val uris = data.clipData?.let { c -> (0 until c.itemCount).map { c.getItemAt(it).uri } } ?: listOfNotNull(data.data)
        tv.files.send(uris)
    }

    private fun openWebViewStore() {
        val pkg = "com.google.android.webview"
        val ok = runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg"))) }.isSuccess
        if (!ok) Toast.makeText(this, "Find Android System WebView in your TV’s app store and update it.", Toast.LENGTH_LONG).show()
    }

    private fun pickFiles() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        val ok = runCatching { startActivityForResult(i, 1) }.isSuccess
        if (!ok) Toast.makeText(this, "This TV has no file picker. Use Share in another app and pick TwinDesk TV.", Toast.LENGTH_LONG).show()
    }

    // ---- what's shown ----

    private fun render() {
        val link = tv.link
        val p = link.pair
        val h = link.host
        // Rebuilt only when something on it changed, so the focus stays where it was.
        val key = listOf(link.state, p?.phase, p?.code, p?.error, h?.id, h?.name, tv.files.line, InputService.running != null, tv.inputAsked,
            tv.store.sound, tv.screen.sharing, tv.discovery.list().joinToString { it.id + it.name + it.invited }, tv.store.hosts().joinToString { it.id + it.name }).joinToString("|")
        status.text = when {
            p != null -> "Pairing with ${p.name}"
            link.connected -> "Connected to ${h?.name}" + (link.rttMs?.let { ", $it ms" } ?: "")
            link.state == "connecting" -> "Connecting to ${h?.name}…"
            link.message.isNotEmpty() -> link.message
            tv.discovery.error.isNotEmpty() -> tv.discovery.error
            else -> "Open TwinDesk on your computer, on the same network as this TV."
        }
        if (key == drawn) return
        drawn = key
        val focus = currentFocus?.tag
        body.removeAllViews()
        when {
            p != null -> pairing(p)
            link.connected && h != null -> connected(h)
            else -> computers()
        }
        if (link.connected && pendingShare.isNotEmpty()) { tv.files.send(pendingShare); pendingShare = emptyList() }
        // Back on the same button after a rebuild, else the first one.
        (0 until body.childCount).map { body.getChildAt(it) }.flatMap { if (it is ViewGroup) (0 until it.childCount).map(it::getChildAt) else listOf(it) }
            .let { all -> (all.firstOrNull { focus != null && it.tag == focus } ?: all.firstOrNull { it.isFocusable })?.requestFocus() }
    }

    private fun pairing(p: PairState) {
        when (p.phase) {
            "code" -> {
                text("Check that ${p.name} shows the same code:", 18f)
                body.addView(TextView(this).apply { text = p.code.chunked(3).joinToString(" "); textSize = 64f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.MONOSPACE; setPadding(0, 12, 0, 24) })
                row(button("The codes match", "match") { tv.link.confirmCode() }, button("Cancel", "cancel") { tv.link.cancelPairing() })
            }
            "failed" -> { text(p.error, 18f); row(button("Back", "back") { tv.link.cancelPairing() }) }
            "waiting" -> { text("Waiting for ${p.name} to confirm…", 18f); row(button("Cancel", "cancel") { tv.link.cancelPairing() }) }
            else -> { text("Connecting to ${p.name}…", 18f); row(button("Cancel", "cancel") { tv.link.cancelPairing() }) }
        }
    }

    private fun connected(h: Host) {
        if (tv.webViewOk) row(
            button("Show ${h.name}’s screen", "show") { startActivity(Intent(this, ViewerActivity::class.java)) },
            button("Send files", "send") { pickFiles() },
            button("Disconnect", "disconnect") { tv.disconnect() },
        ) else {
            text("This TV’s Android System WebView (version ${tv.webView}) is too old for ${h.name}’s screen and sound. Update Android System WebView in the Play Store, then open TwinDesk TV again. Files and the cursor work now.", 16f)
            row(button("Open the Play Store", "webview") { openWebViewStore() }, button("Send files", "send") { pickFiles() }, button("Disconnect", "disconnect") { tv.disconnect() })
        }
        if (tv.files.line.isNotEmpty()) text(tv.files.line, 16f)
        heading("Cursor and keyboard")
        if (InputService.running != null) text("On. Move the pointer past the edge of ${h.name}’s screen towards this TV, as you place it on ${h.name}.", 16f)
        else {
            text((if (tv.inputAsked) "${h.name}’s cursor came over. " else "") + "To use ${h.name}’s mouse and keyboard here, switch on TwinDesk TV in Accessibility.", 16f)
            row(button("Open Accessibility settings", "a11y") { tv.openInputSettings() })
        }
        heading("Sound")
        row(button(if (tv.store.sound) "Play ${h.name}’s sound here: On" else "Play ${h.name}’s sound here: Off", "sound") { tv.store.sound = !tv.store.sound; tv.sound.sendPolicy(); tv.changed() })
    }

    private fun computers() {
        val paired = tv.store.hosts()
        val found = tv.discovery.list()
        val link = tv.link
        if (paired.isNotEmpty()) {
            heading("Your computers")
            for (h in paired) {
                val here = found.any { it.id == h.id }
                row(
                    button("Connect to ${h.name}" + if (here) "" else " (not seen)", "c:${h.id}") { tv.connect(h) },
                    button("Forget", "f:${h.id}") { tv.forget(h.id) },
                )
            }
            if (link.state == "failed") text(link.message, 16f)
        }
        val others = found.filter { f -> paired.none { it.id == f.id } }
        heading(if (others.isEmpty()) "Looking for computers…" else "Pair with a computer")
        for (f in others) row(button((if (f.invited) "Pair: ${f.name} asked" else "Pair with ${f.name}") + " (${osName(f.os)})", "p:${f.id}") { tv.pair(f) })
        if (others.isEmpty()) text("Computers with TwinDesk open on this network show here.", 16f)
        heading("Settings")
        row(button(if (tv.store.autoConnect) "Connect when this app opens: On" else "Connect when this app opens: Off", "auto") { tv.store.autoConnect = !tv.store.autoConnect; tv.changed() })
    }

    private fun osName(os: String) = when (os) { "mac" -> "Mac"; "linux" -> "Linux"; else -> "PC" }

    // ---- views ----

    private fun heading(s: String) = body.addView(TextView(this).apply {
        text = s; textSize = 20f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, (24 * resources.displayMetrics.density).toInt(), 0, 8)
    })

    private fun text(s: String, size: Float) = body.addView(TextView(this).apply { text = s; textSize = size; setTextColor(0xFFD0D0D8.toInt()); setPadding(0, 6, 0, 10) })

    private fun row(vararg views: View) {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val m = (8 * resources.displayMetrics.density).toInt()
        for (v in views) r.addView(v, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, m / 2, m, m / 2) })
        body.addView(r)
    }

    private fun button(label: String, id: String, click: () -> Unit) = Button(this).apply {
        text = label
        tag = id
        isAllCaps = false
        textSize = 18f
        setTextColor(resources.getColorStateList(R.color.button_text, theme))
        setBackgroundResource(R.drawable.button)
        val d = resources.displayMetrics.density
        setPadding((22 * d).toInt(), (10 * d).toInt(), (22 * d).toInt(), (10 * d).toInt())
        isFocusable = true
        setOnClickListener { click() }
    }
}
