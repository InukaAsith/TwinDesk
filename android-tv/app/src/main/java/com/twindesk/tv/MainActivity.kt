// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TV's app, plain Views for the remote's D-pad, laid out as TV settings are: a rail on the left (the
// logo, then Overview, Connection, Screen, Sound, Files; moving the focus onto one opens it) and that page
// on the right. Connection pairs and connects (the code shows here and on the computer), Screen shows the
// computer's screen (Mirror or Extend, Resolution, Smoothness), Sound plays it here, Files sends and lists.
// Another app's Share to TwinDesk TV lands here too and goes to the connected computer.
package com.twindesk.tv

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var tv: Tv
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var body: LinearLayout
    private lateinit var scroller: ScrollView
    private lateinit var railScroller: ScrollView
    private var inputCarousel: HorizontalScrollView? = null
    private val scrollOrigin = IntArray(2)
    private val pageWheel: (Float, Float, Int, Int, Boolean) -> Boolean = ::scrollPage
    private val rail = LinkedHashMap<String, Button>()
    private var tab = "overview"
    private var controlsSection = "pointer"
    private var drawn = ""
    private var rebuildingPage = false
    private var inputStatusView: TextView? = null
    private val redraw: () -> Unit = { render() }
    private var pendingShare: List<Uri> = emptyList()
    private val dp get() = resources.displayMetrics.density
    private val appName by lazy { applicationInfo.loadLabel(packageManager).toString() }

    private val tabs = listOf("overview" to "Overview", "connection" to "Connection", "screen" to "Screen", "camera" to "Camera", "sound" to "Sound", "files" to "Files",
        "controls" to "Controls", "general" to "General", "input" to "Input test", "about" to "About")
    private val icons = mapOf("overview" to R.drawable.glass_overview, "connection" to R.drawable.glass_link, "screen" to R.drawable.glass_display, "camera" to R.drawable.glass_display, "sound" to R.drawable.glass_audio,
        "files" to R.drawable.glass_files, "controls" to R.drawable.glass_gamepad, "general" to R.drawable.glass_general,
        "input" to R.drawable.glass_cursor, "about" to R.drawable.glass_about) // coloured, as in the other apps
    private lateinit var dot: View
    private lateinit var linkLine: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tv = Tv.get(this)
        val d = dp
        val root = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setBackgroundColor(0xFF111114.toInt()) }

        // The rail: the logo and the tabs.
        val side = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF0A0A0D.toInt())
            setPadding((24 * d).toInt(), (32 * d).toInt(), (24 * d).toInt(), (24 * d).toInt())
        }
        val brand = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        brand.addView(ImageView(this).apply { setImageResource(R.drawable.twindesk_logo) }, LinearLayout.LayoutParams((44 * d).toInt(), (44 * d).toInt()))
        brand.addView(TextView(this).apply { text = appName; textSize = 22f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding((12 * d).toInt(), 0, 0, 0) })
        side.addView(brand)
        // Under the title: a dot (green while connected), the computer and the ping.
        val state = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding((4 * d).toInt(), (10 * d).toInt(), 0, (24 * d).toInt()) }
        dot = View(this)
        state.addView(dot, LinearLayout.LayoutParams((10 * d).toInt(), (10 * d).toInt()))
        linkLine = TextView(this).apply { textSize = 15f; setTextColor(0xFFB0B0B8.toInt()); setPadding((10 * d).toInt(), 0, 0, 0); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }
        state.addView(linkLine)
        side.addView(state)
        for ((id, label) in tabs) {
            // OK on a tab goes into its page; a tap (a phone's trackpad, touch mode) opens it.
            val b = button(label, "tab:$id") { if (tab != id) { tab = id; render() } else firstInBody()?.requestFocus() }
            b.gravity = Gravity.CENTER_VERTICAL or Gravity.START
            b.setCompoundDrawablesRelative(getDrawable(icons.getValue(id))?.apply { setBounds(0, 0, (28 * d).toInt(), (28 * d).toInt()) }, null, null, null)
            b.compoundDrawablePadding = (16 * d).toInt()
            b.setOnFocusChangeListener { _, has -> if (has && !rebuildingPage && tab != id) { tab = id; render() } }
            rail[id] = b
            side.addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, (4 * d).toInt(), 0, (4 * d).toInt()) })
        }
        railScroller = ScrollView(this).apply { addView(side); isFillViewport = true; setBackgroundColor(0xFF0A0A0D.toInt()) }
        root.addView(railScroller, LinearLayout.LayoutParams((280 * d).toInt(), ViewGroup.LayoutParams.MATCH_PARENT))

        // The page.
        val page = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((48 * d).toInt(), (32 * d).toInt(), (48 * d).toInt(), (24 * d).toInt()) }
        title = TextView(this).apply { textSize = 30f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, 0, 0, (14 * d).toInt()) }
        status = TextView(this).apply { textSize = 16f; setTextColor(0xFFB0B0B8.toInt()); setPadding(0, (6 * d).toInt(), 0, (14 * d).toInt()) }
        page.addView(title)
        page.addView(status)
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        // Not focusable itself, so a page without buttons (About) doesn't take the focus and scroll away.
        scroller = ScrollView(this).apply {
            addView(body)
            isFillViewport = true
            isFocusable = false
            isScrollbarFadingEnabled = false
            descendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS
            setOnScrollChangeListener { _, _, y, _, oldY ->
                if (tab == "input" && y != oldY) tv.reportInput("Wheel", if (y > oldY) "Test page moved down" else "Test page moved up")
            }
        }
        page.addView(scroller, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(page, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        setContentView(root)

        // Android 7 to 9 save received files straight into Downloads: that needs the storage permission.
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2)
        }
        shared(intent)
        rail.getValue(tab).requestFocus()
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
        tab = "files"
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

    override fun onResume() { super.onResume(); tv.scrollPage = pageWheel }

    override fun onPause() {
        if (tv.scrollPage === pageWheel) tv.scrollPage = null
        super.onPause()
    }

    private fun containsPointer(pane: View, x: Float, y: Float): Boolean {
        if (!pane.isShown) return false
        pane.getLocationOnScreen(scrollOrigin)
        val left = scrollOrigin[0]
        val top = scrollOrigin[1]
        return x >= left && x < left + pane.width && y >= top && y < top + pane.height
    }

    private fun scrollPage(x: Float, y: Float, dx: Int, dy: Int, wheel: Boolean): Boolean {
        val kind = if (wheel) "Wheel" else "Drag"
        val carousel = inputCarousel
        if (carousel != null && containsPointer(scroller, x, y) && containsPointer(carousel, x, y) &&
            (wheel || kotlin.math.abs(dx) >= kotlin.math.abs(dy))) {
            val delta = if (wheel && kotlin.math.abs(dy) > kotlin.math.abs(dx)) dy else dx
            val previous = carousel.scrollX
            carousel.scrollBy(delta.coerceIn(-carousel.width, carousel.width), 0)
            if (carousel.scrollX != previous) tv.reportInput(kind, "Test row moved sideways")
            return true
        }
        if (dy == 0 || kotlin.math.abs(dx) > kotlin.math.abs(dy)) return false
        for (pane in arrayOf(scroller, railScroller)) {
            if (!containsPointer(pane, x, y)) continue
            val previous = pane.scrollY
            pane.scrollBy(0, dy.coerceIn(-pane.height, pane.height))
            if (pane.scrollY != previous && (!wheel || tab != "input" || pane !== scroller)) tv.reportInput(kind, "App pane scrolled")
            return true
        }
        return false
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
        if (!ok) Toast.makeText(this, "This TV has no file picker. Use Share in another app and pick $appName.", Toast.LENGTH_LONG).show()
    }

    private fun showScreen() = startActivity(Intent(this, ViewerActivity::class.java))
    private fun showCamera() = startActivity(Intent(this, CameraActivity::class.java))

    // ---- what's shown ----

    private fun render() {
        if (rebuildingPage) return
        val link = tv.link
        val p = link.pair
        val h = link.host
        val s = tv.store
        val ph = tv.phones
        val pp = ph.pairing
        status.text = when {
            p != null -> "Pairing with ${p.name}"
            link.connected -> ""
            link.state == "connecting" -> "Connecting to ${h?.name}…"
            link.message.isNotEmpty() -> link.message
            tv.discovery.error.isNotEmpty() -> tv.discovery.error
            else -> "Not connected. Open TwinDesk on your computer, on the same network as this TV."
        }
        status.visibility = if (status.text.isEmpty()) View.GONE else View.VISIBLE
        for ((id, b) in rail) b.isActivated = id == tab
        val color = when { link.connected || ph.connected -> 0xFF34C759; link.state == "connecting" || p != null || pp != null -> 0xFFFFB020; else -> 0xFF6E6E76 }.toInt()
        dot.background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
        linkLine.text = when {
            link.connected -> (h?.name ?: "Connected") + (link.rttMs?.let { ", $it ms" } ?: "")
            ph.connected -> ph.name
            p != null || pp != null -> "Pairing"
            link.state == "connecting" -> "Connecting…"
            else -> "Not connected"
        }
        // Rebuilt only when something on it changed, so the focus stays where it was.
        val pageKey = if (tab == "controls") "$tab:$controlsSection" else tab
        val key = listOf(pageKey, link.state, p?.phase, p?.code, p?.error, h?.id, h?.name, tv.files.line, tv.files.recent.joinToString(), InputService.running != null, tv.inputAsked,
            s.sound, s.volume, s.mode, s.value("res", "1080"), s.value("pace", "fast"), s.autoConnect, s.connectAfterBoot, s.autoShow, s.hoverOutline,
            s.focusFollowsPointer, s.wheelSpeed, s.reverseWheel, s.wheelSideways, s.outlineColor, s.outlineWidth, (1..8).map { s.shortcut(it) }, tv.networkLabel, tv.pcInputLabel,
            storageOk(), tv.screen.sharing, tv.screen.modes, tv.screen.mode, tv.camera.peerShares,
            tv.discovery.list().joinToString { it.id + it.name + it.invited }, s.hosts().joinToString { it.id + it.name },
            ph.connected, ph.name, pp?.name, pp?.code, pp?.allowed, ph.paired().joinToString()).joinToString("|")
        if (key == drawn) { updateInputStatus(); return }
        drawn = key
        val focusedView = currentFocus?.takeIf { isInBody(it) }
        val focus = focusedView?.tag
        val scrollY = if (title.tag == pageKey) scroller.scrollY else 0
        rebuildingPage = true
        try {
            // Park focus on this page's rail button before detaching a focused control. Otherwise
            // Android can focus the first rail button, which is normally a navigation action.
            if (focusedView != null) rail.getValue(tab).requestFocus()
            if (title.tag != pageKey) scroller.scrollTo(0, 0)
            title.tag = pageKey
            inputStatusView = null
            inputCarousel = null
            body.removeAllViews()
            title.text = if (p != null || pp != null) "Pairing" else tabs.first { it.first == tab }.second
            when {
                p != null -> pairing(p)
                pp != null -> phonePairing(pp)
                tab == "connection" -> connection()
                tab == "screen" -> screen()
                tab == "camera" -> camera()
                tab == "sound" -> sound()
                tab == "files" -> files()
                tab == "controls" -> controls()
                tab == "general" -> general()
                tab == "input" -> inputTest()
                tab == "about" -> about()
                else -> overview()
            }
            // Restore the matching control if it is still present on the rebuilt page.
            if (focusedView != null || p?.phase == "code" || pp?.code?.isNotEmpty() == true) {
                (all().firstOrNull { focus != null && it.tag == focus } ?: firstInBody())?.requestFocus()
            }
        } finally {
            rebuildingPage = false
        }
        if (link.connected && pendingShare.isNotEmpty()) { tv.files.send(pendingShare); pendingShare = emptyList() }
        if (scrollY != 0) scroller.post { if (drawn == key) scroller.scrollTo(0, scrollY) }
    }

    private fun all(): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View) { if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i)) else out.add(v) }
        walk(body)
        return out
    }

    private fun firstInBody() = all().firstOrNull { it.isFocusable }

    private fun isInBody(v: View): Boolean {
        var x: View? = v
        while (x != null) { if (x === body) return true; x = x.parent as? View }
        return false
    }

    private fun needsComputer(what: String): Boolean {
        if (tv.link.connected) return false
        text("Connect to a computer to $what.", 18f)
        row(button("Go to Connection", "goconn") { rail.getValue("connection").requestFocus() })
        return true
    }

    private fun camera() {
        if (needsComputer("view its camera")) return
        val name = tv.link.host?.name ?: "the computer"
        if (!tv.webViewOk) {
            text("Android System WebView (${tv.webView}) is too old to show the camera. Update it to version 72 or later.", 18f)
            row(button("Update WebView", "cam:webview") { openWebViewStore() })
            return
        }
        if (tv.camera.peerShares) {
            text("$name is sharing its camera.", 18f)
        } else {
            text("$name is not sharing its camera yet. On $name, open Camera and turn on “Let this TV see this camera”.", 18f)
        }
        row(button("View camera", "cam:view") { showCamera() })
        text("While viewing, press OK on the remote to rotate, mirror, retry, or close.", 15f)
    }

    private fun overview() {
        val h = tv.link.host
        if (!tv.link.connected || h == null) {
            text("$appName shows a computer’s screen and plays its sound, sends files both ways and takes its mouse and keyboard.", 18f)
            val paired = tv.store.hosts()
            if (paired.isNotEmpty()) {
                heading("Your computers")
                for (c in paired) row(button("Connect to ${c.name}", "c:${c.id}") { tv.connect(c) })
            }
            row(button("Pair with a computer", "goconn") { rail.getValue("connection").requestFocus() })
            if (tv.phones.connected) { heading("Phone"); text("${tv.phones.name} is connected. Its trackpad moves a pointer on this TV.", 16f) }
            return
        }
        big(h.name)
        text(osName(h.os), 16f)
        if (tv.webViewOk) row(button("Show ${h.name}’s screen", "show") { showScreen() }, button("Send files", "send") { pickFiles() }, button("Disconnect", "disconnect") { tv.disconnect() })
        else row(button("Send files", "send") { pickFiles() }, button("Disconnect", "disconnect") { tv.disconnect() })
        heading("At a glance")
        fact("Screen", if (!tv.webViewOk) "Needs a newer Android System WebView" else listOf(
            if (tv.screen.sharing) "Showing" else "Not showing",
            if (tv.screen.mode == "extend") "Extend" else "Mirror",
            tv.RES.firstOrNull { it.first.toString() == tv.store.value("res", "1080") }?.second ?: "1080p",
            tv.PACE.firstOrNull { it.first == tv.store.value("pace", "fast") }?.second ?: "Fast",
        ).joinToString(", "))
        fact("Sound", if (tv.store.sound) "On, ${tv.store.volume}%" else "Off")
        fact("Cursor and keyboard", if (InputService.running != null) "On" else "Off, switch on in Connection")
        if (tv.phones.connected) fact("Phone", "${tv.phones.name}, trackpad")
        fact("Files", tv.files.line.ifEmpty { "Downloads › TwinDesk" })
    }

    private fun connection() {
        val h = tv.link.host
        if (tv.link.connected && h != null) {
            big(h.name)
            text(osName(h.os), 16f)
            row(button("Disconnect", "disconnect") { tv.disconnect() })
        }
        if ((tv.link.connected && h != null) || tv.phones.connected) {
            heading("Cursor and keyboard")
            val who = listOfNotNull(h?.takeIf { tv.link.connected }?.let { "${it.name}’s mouse and keyboard" }, tv.phones.takeIf { it.connected }?.let { "${it.name}’s trackpad" }).joinToString(" and ")
            if (InputService.running != null) text(if (tv.link.connected && h != null) "On. Move the pointer past the edge of ${h.name}’s screen towards this TV, as you place it on ${h.name}." else "On. ${tv.phones.name}’s trackpad moves the pointer here.", 16f)
            else {
                text((if (tv.inputAsked && h != null) "${h.name}’s cursor came over. " else "") + "To use $who here, switch on $appName in Accessibility.", 16f)
                row(button("Open Accessibility settings", "a11y") { tv.openInputSettings() })
            }
        }
        phones()
        val paired = tv.store.hosts().filter { it.id != h?.id || !tv.link.connected }
        val found = tv.discovery.list()
        if (paired.isNotEmpty()) {
            heading(if (tv.link.connected) "Your other computers" else "Your computers")
            for (c in paired) {
                val here = found.any { it.id == c.id }
                row(button("Connect to ${c.name}" + if (here) "" else " (not seen)", "c:${c.id}") { tv.connect(c) }, button("Forget", "f:${c.id}") { tv.forget(c.id) })
            }
            if (tv.link.state == "failed") text(tv.link.message, 16f)
        }
        val known = tv.store.hosts()
        val others = found.filter { f -> known.none { it.id == f.id } }
        if (others.isNotEmpty() || !tv.link.connected) {
            heading(if (others.isEmpty()) "Looking for computers…" else "Pair with a computer")
            for (f in others) row(button((if (f.invited) "Pair: ${f.name} asked" else "Pair with ${f.name}") + " (${osName(f.os)})", "p:${f.id}") { tv.pair(f) })
            if (others.isEmpty()) text("Computers with TwinDesk open on this network show here.", 16f)
        }
    }

    private fun storageOk() = Build.VERSION.SDK_INT >= 29 || checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
    }

    private fun general() {
        choices("Connect when this app opens", listOf("on" to "On", "off" to "Off"), if (tv.store.autoConnect) "on" else "off") { tv.store.autoConnect = it == "on"; tv.changed() }
        text("Connects to the computer this TV used last.", 15f)
        choices("Connect after TV restart", listOf("on" to "On", "off" to "Off"), if (tv.store.connectAfterBoot) "on" else "off") {
            tv.store.connectAfterBoot = it == "on"
            tv.changed()
        }
        text("Reconnects to the last paired computer in the background after the TV starts.", 15f)
        choices("Open the screen when a computer shares", listOf("on" to "On", "off" to "Off"), if (tv.store.autoShow) "on" else "off") { tv.store.autoShow = it == "on"; tv.changed() }
        text("When a computer picks this TV in Share screen, its screen opens here. With Off, open it from Screen.", 15f)
        row(button("Pointer, wheel and shortcuts", "gocontrols") { rail.getValue("controls").requestFocus() })
        heading("This TV’s name")
        text("Computers see this TV as ${tv.store.deviceName}. Change it in the TV’s Settings, under Device Preferences › About › Device name.", 16f)
        if (Build.VERSION.SDK_INT < 29) {
            heading("Storage")
            if (storageOk()) text("Allowed. Received files go to Downloads › TwinDesk.", 16f)
            else {
                text("Allow storage so this TV can save files it receives.", 16f)
                row(button("Allow storage", "storage") { requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), 2) })
            }
        }
    }

    private fun controls() {
        if (tv.pcUsesAdb) text("The PC has selected ADB. These controls apply in Accessibility mode.", 15f)
        row(*listOf("pointer" to "Pointer", "wheel" to "Wheel", "shortcuts" to "Shortcuts").map { (id, label) ->
            button(label, "controls:$id") { controlsSection = id; render() }.apply { isActivated = id == controlsSection }
        }.toTypedArray())
        when (controlsSection) {
            "wheel" -> wheelControls()
            "shortcuts" -> shortcutControls()
            else -> pointerControls()
        }
    }

    private fun pointerControls() {
        choices("Hover outline", listOf("on" to "On", "off" to "Off"), if (tv.store.hoverOutline) "on" else "off") {
            tv.store.hoverOutline = it == "on"
            InputService.running?.outlineChanged()
            tv.changed()
        }
        text("Outlines the item under the computer’s cursor when it can be clicked through Accessibility.", 15f)
        choices("Focus follows pointer", listOf("on" to "On", "off" to "Off"), if (tv.store.focusFollowsPointer) "on" else "off") {
            tv.store.focusFollowsPointer = it == "on"
            tv.changed()
        }
        text("Moves keyboard focus to supported items outside scrollable panes. In lists and carousels, Hover outline shows the item without moving focus.", 15f)
        choices("Outline color", listOf("blue" to "Blue", "white" to "White", "yellow" to "Yellow"), tv.store.outlineColor) {
            tv.store.outlineColor = it
            InputService.running?.outlineChanged()
            tv.changed()
        }
        choices("Outline thickness", listOf("normal" to "Normal", "thick" to "Thick"), tv.store.outlineWidth) {
            tv.store.outlineWidth = it
            InputService.running?.outlineChanged()
            tv.changed()
        }
    }

    private fun wheelControls() {
        choices("Wheel speed", listOf("slow" to "Slow", "normal" to "Normal", "fast" to "Fast"), tv.store.wheelSpeed) {
            tv.store.wheelSpeed = it
            tv.changed()
        }
        choices("Reverse wheel direction", listOf("on" to "On", "off" to "Off"), if (tv.store.reverseWheel) "on" else "off") {
            tv.store.reverseWheel = it == "on"
            tv.changed()
        }
        choices("Wheel moves rows sideways", listOf("on" to "On", "off" to "Off"), if (tv.store.wheelSideways) "on" else "off") {
            tv.store.wheelSideways = it == "on"
            tv.changed()
        }
        text("Over a row of apps or films, the wheel moves the row and not the page.", 15f)
    }

    private fun shortcutControls() {
        heading("PC keyboard shortcuts")
        text("Select a function key to cycle its TV action. To return the pointer to the PC, use the cursor-sharing hotkey shown on the PC’s Mouse page.", 15f)
        for (start in listOf(1, 3, 5, 7)) row(*(start..start + 1).map { index ->
            val options = InputService.SHORTCUTS
            val selected = options.indexOfFirst { it.first == tv.store.shortcut(index) }.coerceAtLeast(0)
            button("F$index · ${options[selected].second}", "shortcut:$index") {
                tv.store.setShortcut(index, options[(selected + 1) % options.size].first)
                tv.changed()
            }
        }.toTypedArray())
    }

    private fun inputTest() {
        fact("TV network", tv.networkLabel)
        fact("PC connection", if (tv.link.connected) "Connected" else "Disconnected")
        fact("PC input", tv.pcInputLabel)
        fact("Accessibility", if (InputService.running == null) "Off" else "Running")
        if (InputService.running == null) row(button("Open Accessibility settings", "input:a11y") { tv.openInputSettings() })
        inputStatusView = TextView(this).apply {
            textSize = 17f
            setTextColor(0xFFFFFFFF.toInt())
        }.also { body.addView(it) }
        updateInputStatus()
        heading("Try PC input")
        row(button("Click this target", "input:click") {
            tv.reportInput("Click", "Test button activated")
        }.apply {
            setOnLongClickListener { tv.reportInput("Click", "Test button long-pressed"); true }
        }, button("Reset results", "input:reset") { tv.resetInputReport() })
        body.addView(EditText(this).apply {
            tag = "input:edit"
            hint = "Type here with the PC keyboard"
            isSingleLine = true
        })
        heading("Overlapping click test")
        text("Click either exposed end to activate its button. Over the shared middle, the outline should disappear and the click should be skipped.", 15f)
        val overlap = FrameLayout(this)
        for ((index, label) in listOf("Left target", "Right target").withIndex()) {
            val target = button(label, "input:overlap:$index") { tv.reportInput("Click", "$label activated") }
            overlap.addView(target, FrameLayout.LayoutParams((192 * dp).toInt(), (60 * dp).toInt()).apply {
                marginStart = (128 * dp * index).toInt()
                topMargin = (12 * dp * index).toInt()
            })
        }
        body.addView(overlap, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, (76 * dp).toInt()))
        heading("Horizontal scroll test")
        text("Roll the wheel over the row to scroll sideways, or drag it left and right.", 15f)
        val carousel = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (index in 1..8) carousel.addView(button("Tile $index", "input:tile:$index") {
            tv.reportInput("Click", "Tile $index activated")
        }, LinearLayout.LayoutParams((140 * dp).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT))
        inputCarousel = HorizontalScrollView(this).apply {
            addView(carousel)
            isScrollbarFadingEnabled = false
        }.also { body.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)) }
        text("Roll the wheel or drag up and down to reveal more items. Hold the test button to check long press.", 15f)
        for (index in 1..8) row(button("Scroll test item $index", "input:scroll:$index") {
            tv.reportInput("Click", "List item $index activated")
        })
    }

    private fun updateInputStatus() {
        inputStatusView?.text = listOf("Pointer", "Focus", "Click", "Drag", "Wheel", "Keyboard").joinToString("\n") {
            "$it · ${tv.inputReport[it] ?: "Waiting for input"}"
        }
    }

    private fun about() {
        val version = runCatching { @Suppress("DEPRECATION") packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: ""
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, 0, 0, (12 * dp).toInt()) }
        r.addView(ImageView(this).apply { setImageResource(R.drawable.twindesk_logo) }, LinearLayout.LayoutParams((88 * dp).toInt(), (88 * dp).toInt()))
        val words = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((20 * dp).toInt(), 0, 0, 0) }
        words.addView(TextView(this).apply { text = appName; textSize = 26f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD })
        words.addView(TextView(this).apply { text = "All your computers and phones as one desk"; textSize = 16f; setTextColor(0xFFFFFFFF.toInt()) })
        words.addView(TextView(this).apply { text = "by inukaasith"; textSize = 15f; setTextColor(0xFF6FA8FF.toInt()) })
        words.addView(TextView(this).apply { text = "Version $version"; textSize = 16f; setTextColor(0xFFB0B0B8.toInt()) })
        r.addView(words)
        body.addView(r)
        text("A computer’s screen, sound, files, mouse and keyboard on this TV. Works with TwinDesk on Mac, Windows and Linux.", 16f)
        heading("This TV")
        fact("Name", tv.store.deviceName)
        fact("Model", listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).joinToString(" "))
        fact("Android", "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        fact("System WebView", when { tv.webView == 0 -> "Unknown"; tv.webViewOk -> "${tv.webView}"; else -> "${tv.webView}, needs 72 or later" })
        heading("TwinDesk")
        fact("License", "GPL-3.0")
        fact("Source", "github.com/InukaAsith/TwinDesk")
        text("Copyright © 2026 inukaasith", 15f)
    }

    private fun screen() {
        if (needsComputer("see its screen here")) return
        val h = tv.link.host ?: return
        if (!tv.webViewOk) {
            text("This TV’s Android System WebView (version ${tv.webView}) is too old for ${h.name}’s screen and sound. Update Android System WebView in the Play Store, then open $appName again. Files and the cursor work now.", 16f)
            row(button("Open the Play Store", "webview") { openWebViewStore() })
            return
        }
        if (tv.screen.sharing) row(button("Show ${h.name}’s screen", "show") { showScreen() }, button("Stop sharing", "stop") { tv.screen.end() })
        else row(button("Show ${h.name}’s screen", "show") { showScreen() })
        val modes = listOf("mirror" to "Mirror", "extend" to "Extend").filter { it.first in tv.screen.modes }
        choices("Mode", modes, tv.screen.mode) { tv.screen.pick(it) }
        text(if (tv.screen.mode == "extend") "This TV is a second screen next to ${h.name}’s." else "This TV shows what is on ${h.name}’s screen.", 15f)
        choices("Resolution", tv.RES.map { it.first.toString() to it.second }, tv.store.value("res", "1080")) { tv.setValue("res", it.toInt()) }
        choices("Smoothness", tv.PACE, tv.store.value("pace", "fast")) { tv.setValue("pace", it) }
        text("The same settings as Share screen on ${h.name}: a change on either one changes both.", 15f)
    }

    private fun sound() {
        if (needsComputer("play its sound here")) return
        val h = tv.link.host ?: return
        if (!tv.webViewOk) { text("Sound needs a newer Android System WebView. See Screen.", 16f); return }
        choices("Play ${h.name}’s sound here", listOf("on" to "On", "off" to "Off"), if (tv.store.sound) "on" else "off") { tv.setSound(it == "on") }
        heading("Volume")
        val r = row(
            button("−", "vol-") { tv.setVolume(tv.store.volume - 10) },
            TextView(this).apply { text = "${tv.store.volume}%"; textSize = 22f; setTextColor(0xFFFFFFFF.toInt()); gravity = Gravity.CENTER; minWidth = (90 * dp).toInt() },
            button("+", "vol+") { tv.setVolume(tv.store.volume + 10) },
        )
        r.tag = "volrow"
        text("Over the TV’s own volume. The computer keeps playing on its own speakers too unless you mute it there.", 15f)
    }

    private fun files() {
        if (needsComputer("send and receive files")) return
        val h = tv.link.host ?: return
        row(button("Send files to ${h.name}", "send") { pickFiles() })
        text("Files from ${h.name} go to Downloads › TwinDesk. You can also use Share in another app and pick $appName.", 15f)
        heading("Recent")
        val recent = tv.files.recent.toList()
        if (recent.isEmpty()) text(tv.files.line.ifEmpty { "Nothing yet." }, 16f)
        else {
            if (tv.files.line.endsWith("…")) text(tv.files.line, 16f)
            for (l in recent) text(l, 16f)
        }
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

    // A phone pairing with this TV (Phones.kt): the code shows here and on the phone.
    private fun phonePairing(p: Phones.PairReq) {
        when {
            p.code.isEmpty() -> { text("Pairing with ${p.name}…", 18f); row(button("Cancel", "pcancel") { tv.phones.respondPair(false) }) }
            p.allowed -> { text("Waiting for ${p.name}: tap Pair there when the codes match.", 18f); row(button("Cancel", "pcancel") { tv.phones.respondPair(false) }) }
            else -> {
                text("Check that ${p.name} shows the same code:", 18f)
                body.addView(TextView(this).apply { text = p.code.chunked(3).joinToString(" "); textSize = 64f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.MONOSPACE; setPadding(0, 12, 0, 24) })
                row(button("The codes match", "pmatch") { tv.phones.respondPair(true) }, button("Cancel", "pcancel") { tv.phones.respondPair(false) })
            }
        }
    }

    // Phones: the one connected (its trackpad), the paired ones, how to add one.
    private fun phones() {
        val ph = tv.phones
        heading("Phones")
        if (ph.connected) {
            text("${ph.name} is connected. Its trackpad moves a pointer on this TV.", 16f)
            row(button("Disconnect ${ph.name}", "pdisc") { ph.disconnect() })
        }
        for ((pid, pname) in ph.paired().filter { it.first != ph.id || !ph.connected }) row(button("Forget $pname", "pf:$pid") { ph.forget(pid) })
        text("On a phone, open TwinDesk, then Connection › Connect with Android, and pick this TV.", 15f)
    }

    private fun osName(os: String) = when (os) { "mac" -> "Mac"; "linux" -> "Linux"; else -> "PC" }

    // ---- views ----

    private fun heading(s: String) = body.addView(TextView(this).apply {
        text = s; textSize = 20f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD; setPadding(0, (22 * dp).toInt(), 0, 8)
    })

    private fun big(s: String) = body.addView(TextView(this).apply { text = s; textSize = 26f; setTextColor(0xFFFFFFFF.toInt()); typeface = Typeface.DEFAULT_BOLD })

    private fun text(s: String, size: Float) = body.addView(TextView(this).apply { text = s; textSize = size; setTextColor(0xFFD0D0D8.toInt()); setPadding(0, 6, 0, 10) })

    private fun fact(label: String, value: String) {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, (4 * dp).toInt(), 0, (4 * dp).toInt()) }
        r.addView(TextView(this).apply { text = label; textSize = 17f; setTextColor(0xFFB0B0B8.toInt()) }, LinearLayout.LayoutParams((220 * dp).toInt(), ViewGroup.LayoutParams.WRAP_CONTENT))
        r.addView(TextView(this).apply { text = value; textSize = 17f; setTextColor(0xFFFFFFFF.toInt()) })
        body.addView(r)
    }

    // A heading and its options in a row; the chosen one is blue.
    private fun choices(label: String, options: List<Pair<String, String>>, chosen: String, pick: (String) -> Unit) {
        heading(label)
        row(*options.map { (id, name) -> button(name, "$label:$id") { pick(id) }.apply { isActivated = id == chosen } }.toTypedArray())
    }

    private fun row(vararg views: View): LinearLayout {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val m = (8 * dp).toInt()
        for (v in views) r.addView(v, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { setMargins(0, m / 2, m, m / 2) })
        body.addView(r)
        return r
    }

    private fun button(label: String, id: String, click: () -> Unit) = Button(this).apply {
        text = label
        tag = id
        isAllCaps = false
        textSize = 18f
        setTextColor(resources.getColorStateList(R.color.button_text, theme))
        setBackgroundResource(R.drawable.button)
        setPadding((22 * dp).toInt(), (10 * dp).toInt(), (22 * dp).toInt(), (10 * dp).toInt())
        isFocusable = true
        setOnClickListener { click() }
    }
}
