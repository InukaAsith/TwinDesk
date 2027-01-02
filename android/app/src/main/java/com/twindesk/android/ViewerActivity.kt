// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's screen, full screen: Mirror (the Mac's own screen) or Extend (a second screen for the
// Mac, sized to this one). The picture and the touches are viewer.html's; this activity adds a
// small bar (tap the handle at the top): Mirror / Extend, which display, Displays & desktops, previous/next desktop, keyboard,
// Screenshot, Auto-rotate, close. With On-screen gamepad on (the Screen page), the Remote's gamepad
// (remote.html, its layout and keys) lies over the picture, see-through; the bar's Gamepad hides and shows it.
// When this Mac sends a desktop catalog, that sheet is the mirror, display, and desktop control.
// Stop, the keyboard, and Close stay on the bar. An older Mac, or a picture that is not sharing
// or not taking input, keeps Mirror, Extend, the display list, and previous/next.
package com.twindesk.android

import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.delay

class ViewerActivity : ComponentActivity() {
    private var host: WebHost? = null
    private var picture: TdPicture? = null
    private var started by mutableStateOf(false)
    private var attached = false
    private var viewport: Pair<Int, Int>? = null
    private val resize = Runnable { updateViewport() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        val core = Core.get(this)
        val h = WebHost(this, "viewer.html", core) { ev, data ->
            if (ev == "videoState" && data != null) host?.let {
                core.screen.videoState(it, data.optInt("generation"), data.optInt("session"), data.optBoolean("playing"), data.optInt("w"), data.optInt("h"))
            }
            if (ev == "videoDetail" && data != null) host?.let {
                core.screen.videoDetail(it, data.optInt("generation"), data.optInt("session"), data.optInt("height", -1))
            }
            if (ev == "videoMetrics" && data != null) host?.let {
                core.screen.videoMetrics(it, data.optInt("generation"), data.optInt("session"), data.optInt("w"), data.optInt("h"),
                    data.optInt("fps", -1), data.optInt("kbps", -1), data.optLong("dropped", -1))
            }
            if (ev == "sound" && data != null) picture?.sound = data.optBoolean("on")
            if (ev == "place" && data != null) picture?.place(data.optDouble("x"), data.optDouble("y"), data.optDouble("zoom", 1.0))
            if (ev == "playing" && data != null) core.screen.playing(data.optInt("w"), data.optInt("h"))
        }
        host = h
        if (TdNative.there) {
            h.view.setBackgroundColor(android.graphics.Color.TRANSPARENT) // the page is black itself until a picture is under it
            picture = TdPicture(this) { h.post(it) }.also { core.screen.picture = it }
        }
        h.view.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) {
                h.view.removeCallbacks(resize)
                h.view.postDelayed(resize, 250)
            }
        }
        val rail = MirrorRail(this).headless() // Auto-rotate and Screenshot, in the bar below
        setContent { Theme { Viewer(core, h, picture, started, rail) { finish() } } }
        Fold.stand(this, lower = false)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        PadInput.prompt(this)
    }

    // A controller here, while the on-screen gamepad is open: read as its events come (PadInput.kt).
    override fun dispatchKeyEvent(e: android.view.KeyEvent): Boolean = Core.get(this).remote.input.key(e) || super.dispatchKeyEvent(e)
    override fun dispatchGenericMotionEvent(e: android.view.MotionEvent): Boolean = Core.get(this).remote.input.move(e) || super.dispatchGenericMotionEvent(e)

    override fun onStart() {
        super.onStart()
        started = true
        host?.view?.post(resize)
    }

    private fun updateViewport() {
        if (!started) return
        val h = host ?: return
        val w = h.view.width
        val hpx = h.view.height
        if (w <= 0 || hpx <= 0) return
        val core = Core.get(this)
        // The measured WebView follows folds, split windows and cutouts. Mac Extend can use
        // portrait; other hosts keep the landscape policy their virtual monitors already expect.
        val next = if (core.host?.os == "mac") w to hpx else maxOf(w, hpx) to minOf(w, hpx)
        if (viewport == next) return
        viewport = next
        if (attached) core.screen.resize(h, next.first, next.second)
        else { attached = true; core.screen.attach(h, next.first, next.second) }
    }

    override fun onStop() {
        super.onStop()
        started = false
        host?.view?.removeCallbacks(resize)
        Core.get(this).screen.previewSheet(false)
        host?.let { Core.get(this).screen.detach(it) }
        attached = false
        viewport = null
    }

    override fun onDestroy() {
        picture?.let { p ->
            p.leave()
            Core.get(this).screen.let { if (it.picture === p) it.picture = null }
        }
        picture = null
        host?.destroy()
        host = null
        super.onDestroy()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@androidx.compose.runtime.Composable
private fun Viewer(core: Core, host: WebHost, picture: TdPicture?, started: Boolean, rail: MirrorRail, close: () -> Unit) {
    val v by core.version.collectAsState()
    @Suppress("UNUSED_EXPRESSION") v
    var bar by remember { mutableStateOf(true) }
    // The keyboard can also be closed without this button (its own down arrow, Back): follow what is
    // really on screen. Before Android 11 an adjustNothing window can't rely on that, so there the flag stays.
    var keyboardAsked by remember { mutableStateOf(false) }
    val keyboard = if (Build.VERSION.SDK_INT >= 30) WindowInsets.isImeVisible else keyboardAsked
    // The keys a phone's keyboard lacks, over the picture's bottom (viewer.js); above the keyboard while that's up.
    var keysOn by remember { mutableStateOf(core.store.flag("screen.keysBar", false)) }
    var statsOn by remember { mutableStateOf(core.store.flag("screen.stats", false)) }
    LaunchedEffect(keysOn) { host.post(msg("keys", "on" to keysOn)) }
    val density = LocalDensity.current
    val covered = if (keyboard) WindowInsets.ime.getBottom(density) else 0
    LaunchedEffect(covered) { host.post(msg("bottom", "px" to (covered / density.density).toDouble())) }
    // Keyboard for text fields (the Screen page): what came up by itself goes by itself too.
    var broughtUp by remember { mutableStateOf(false) }
    val keyboardNow by rememberUpdatedState(keyboard)
    DisposableEffect(host) {
        core.screen.onField = { text ->
            if (text && !keyboardNow) { broughtUp = true; keyboardAsked = true; core.screen.keyboard(true) }
            else if (!text && keyboardNow && broughtUp) { broughtUp = false; keyboardAsked = false; core.screen.keyboard(false) }
        }
        onDispose { core.screen.onField = null }
    }
    var autoRotate by remember { mutableStateOf(rail.autoOn) }
    var overview by remember(core.host?.id) { mutableStateOf(false) }
    val reduceMotion = android.provider.Settings.Global.getFloat(
        LocalContext.current.contentResolver,
        android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
        1f,
    ) == 0f
    val s = core.screen
    val u = core.unlock
    val canUnlock = u.canUnlockHost()
    // The On-screen gamepad: a page of its own, made only while it shows, and the phone held sideways for it.
    val activity = LocalContext.current as android.app.Activity
    LaunchedEffect(u.pending, v) {
        if (u.pending != null) u.prompt(activity)
    }
    val padSetting = core.remote.overScreen
    var padShown by remember { mutableStateOf(false) } // the bar's Gamepad brings it
    val padOn = padSetting && padShown
    val pad = remember(padOn) {
        if (!padOn) null else WebHost(activity, "remote.html", core, over = true) { ev, _ ->
            when (ev) { "close" -> padShown = false; "padReset" -> core.remote.resetPad() }
        }
    }
    DisposableEffect(pad) {
        if (pad != null) {
            activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            pad.view.requestFocus() // a controller paired to the phone is read by the page in focus
        }
        onDispose { if (pad != null) { pad.destroy(); rail.reapply() } }
    }
    DisposableEffect(pad, started) { // let go before it's destroyed (disposed in reverse)
        if (pad != null && started) core.remote.attach(pad, "gamepad")
        onDispose { pad?.let { core.remote.detach(it) } }
    }
    LaunchedEffect(bar, s.spaceNote, canUnlock) {
        if (bar && s.spaceNote.isEmpty() && !canUnlock) { delay(4000); bar = false }
    }
    LaunchedEffect(s.spaceNote, canUnlock) {
        if (s.spaceNote.isNotEmpty() || canUnlock) bar = true
    }
    val desks = s.desktopCatalog
    // A catalog from this Mac, while it is sharing and taking input, is the new sheet.
    // The bar then drops the controls that sheet already has.
    val sheetReady = desks != null && desks.displays.isNotEmpty() && core.host?.os == "mac" && s.sharing && s.inputOn
    LaunchedEffect(overview) { if (overview) s.refreshDesktops() }
    LaunchedEffect(sheetReady) { if (!sheetReady) overview = false }
    LaunchedEffect(overview, sheetReady, started, s.previewEpoch) {
        s.previewSheet(overview && sheetReady && started)
    }
    val name = core.host?.name ?: "Mac"
    // Opened because the computer started sharing: it closes when the computer stops.
    var seenOn by remember { mutableStateOf(false) }
    LaunchedEffect(s.sharing, v) {
        if (s.sharing) seenOn = true
        else if (seenOn && s.autoOpened && s.state != null) close()
    }

    Box(Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.displayCutout)) {
        if (picture != null) AndroidView(factory = { picture.view.also { (it.parent as? android.view.ViewGroup)?.removeView(it) } }, modifier = Modifier.fillMaxSize())
        AndroidView(factory = { host.view.also { (it.parent as? android.view.ViewGroup)?.removeView(it) } }, modifier = Modifier.fillMaxSize())
        if (pad != null) key(pad) { AndroidView(factory = { pad.view }, modifier = Modifier.fillMaxSize()) }
        // A small handle at the top: tap for the bar (the rest of the screen is the Mac's).
        Box(
            Modifier.align(Alignment.TopCenter).padding(top = 4.dp).width(72.dp).height(18.dp)
                .clip(RoundedCornerShape(9.dp)).background(Color(0x55FFFFFF)).clickable { bar = !bar },
        )
        // What the picture is now, while it's asked for. In a corner: touches go through it to the picture.
        if (statsOn && s.viewing && s.videoPlaying && s.sharing) s.doctorSummary?.let {
            Text(listOfNotNull(if (picture?.on == true) "TdStream" else "WebRTC", it, core.link.rttMs?.let { ms -> "$ms ms" }).joinToString(" · "),
                color = Color(0xFFB9BDC6), fontSize = 11.sp,
                modifier = Modifier.align(Alignment.BottomStart).padding(8.dp).clip(RoundedCornerShape(6.dp)).background(Color(0xB3202124)).padding(horizontal = 8.dp, vertical = 4.dp))
        }
        AnimatedVisibility(bar, enter = fadeIn(), exit = fadeOut(), modifier = Modifier.align(Alignment.TopCenter).padding(top = 28.dp)) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124)).horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(name, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp).widthIn(max = 120.dp))
                    Text(
                        doctorTransport(core), color = Color.White, fontSize = 11.sp,
                        modifier = Modifier.padding(end = 4.dp).clip(RoundedCornerShape(6.dp))
                            .background(if (core.link.wired) Color(0xFF30D158).copy(alpha = 0.35f) else Color(0x33FFFFFF)).padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                    if (canUnlock) BarButton(Ico.unlock, tr("Unlock"), on = true) { u.want(); bar = true }
                    if (s.remote) {
                        if (!sheetReady) {
                            for (mode in listOf("mirror", "extend")) {
                                val on = s.sharing && (s.mode == mode || (mode == "mirror" && s.mode == "custom" && s.displayId.isNotEmpty()))
                                BarButton(if (mode == "mirror") Ico.display else Ico.extend, if (mode == "mirror") tr("Mirror") else tr("Extend"), on) { if (!on) s.pick(mode); bar = true }
                            }
                        }
                        if (s.sharing) BarButton(Ico.stop, tr("Stop")) { s.control(share = false) }
                    }
                    if (sheetReady) BarButton(Ico.desktops, tr("Displays & desktops"), overview) { overview = true; bar = true }
                    // What a finger does on the picture, the Screen page's Touchpad switch: clicks where it is, or moves the pointer.
                    val touchpad = core.store.flag("screen.touchpad", true)
                    BarButton(Ico.touch, tr("Touch"), !touchpad) { s.setOpt("screen.touchpad", false); bar = true }
                    BarButton(Ico.touchpad, tr("Touchpad"), touchpad) { s.setOpt("screen.touchpad", true); bar = true }
                    BarButton(Ico.keyboard, tr("Keyboard"), keyboard) { broughtUp = false; keyboardAsked = !keyboard; s.keyboard(keyboardAsked); bar = true }
                    BarButton(Ico.keys, tr("Keys"), keysOn) { keysOn = !keysOn; core.store.setFlag("screen.keysBar", keysOn); bar = true }
                    if (padSetting) BarButton(Ico.gamepad, tr("Gamepad"), padOn) { padShown = !padOn; bar = !padShown }
                    // The computer's sound here: both sides' switches (the Sound page's) go with it.
                    val sound = core.sync.get("audio", "in")
                    BarButton(Ico.audio, tr("Sound"), sound) { core.sync.set("audio", "in", !sound); bar = true }
                    BarButton(Ico.stats, tr("Statistics"), statsOn) { statsOn = !statsOn; core.store.setFlag("screen.stats", statsOn); bar = true }
                    BarButton(Ico.screenshot, tr("Screenshot")) { rail.screenshot(); bar = true }
                    BarButton(Ico.rotate, if (autoRotate) tr("Auto-rotate on") else tr("Auto-rotate off"), autoRotate) {
                        rail.toggleAuto(); autoRotate = rail.autoOn; bar = true
                        if (padOn) activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    }
                    BarButton(Ico.close, tr("Close")) { s.end(); close() }
                }
                if (!sheetReady && s.remote && s.displays.size > 1) {
                    Row(
                        Modifier.padding(top = 6.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124)).padding(horizontal = 8.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        MacDisplayPick(s.displays, if (s.sharing && s.mode != "extend") s.displayId else "", onDark = true) { s.pickDisplay(it); bar = true }
                    }
                }
                if (!sheetReady && s.spaces && s.sharing && s.inputOn && core.host?.os == "mac") {
                    MacDesktopRow(
                        onPrev = { s.space("prev"); bar = true },
                        onNext = { s.space("next"); bar = true },
                    )
                }
                if (s.spaceNote.isNotEmpty() && !overview) Text(
                    s.spaceNote,
                    color = Color.White,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 6.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124)).padding(horizontal = 12.dp, vertical = 8.dp),
                )
            }
        }
        if (overview && sheetReady) {
            Box(Modifier.fillMaxSize().zIndex(2f)) {
                DesktopOverview(
                    catalog = desks,
                    pendingDisplayId = s.pendingDisplayId,
                    note = s.spaceNote,
                    mode = s.mode,
                    sharing = s.sharing,
                    remote = s.remote,
                    reduceMotion = reduceMotion,
                    previews = s.desktopPreviews,
                    spaceHold = s.state?.optString("spaceHold").orEmpty(),
                    onDone = { overview = false },
                    onDesktop = { displayId, spaceId -> s.selectDesktop(displayId, spaceId) },
                    onDisplay = { id -> if (id != desks.viewing && id != s.pendingDisplayId) s.selectDisplay(id) },
                    onMode = { s.pick(it) },
                )
            }
        }
    }
}

// One of the bar's: its icon, and its name beside it only while it's on, so that all of them fit.
@androidx.compose.runtime.Composable
private fun BarButton(icon: ImageVector, label: String, on: Boolean = false, onClick: () -> Unit) {
    val ink = if (on) Color(0xFF202124) else Color.White
    Row(
        Modifier.heightIn(min = 48.dp).widthIn(min = 44.dp).clip(RoundedCornerShape(24.dp)).background(if (on) Color(0xFFE8EAED) else Color.Transparent)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = label; selected = on }.padding(horizontal = if (on) 14.dp else 11.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(22.dp), tint = ink)
        if (on) Text(label, color = ink, fontSize = 14.sp, maxLines = 1)
    }
}

// Previous and next macOS desktop. Its own composable so the scroll state is not created
// on a condition inside Viewer. Shown only while this Mac is sharing and taking input.
@androidx.compose.runtime.Composable
private fun MacDesktopRow(onPrev: () -> Unit, onNext: () -> Unit) {
    Row(
        Modifier.padding(top = 6.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color(0xE6202124))
            .horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(onClick = onPrev) { Text(tr("Previous desktop"), color = Color.White) }
        TextButton(onClick = onNext) { Text(tr("Next desktop"), color = Color.White) }
    }
}
