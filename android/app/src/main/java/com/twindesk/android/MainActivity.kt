// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's window, laid out like TwinDesk on the Mac: a sidebar with the TwinDesk logo and the
// pages in the Mac's groups (Display, Input, Share, More, then General and About), each page a
// heading with its main switch over cards of rows. On a phone held upright the sidebar becomes
// tabs along the bottom (the rest under More). The building blocks are in Ui.kt.
package com.twindesk.android

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.luminance
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.mimeTypes
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// The activity itself (AndroidManifest.xml): .MainActivity is its launcher name (AppIcon.kt).
class HomeActivity : MainActivity()

open class MainActivity : ComponentActivity() {
    private var resumed = mutableStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        TwinService.start(this)
        GlassIcons.warm(this) // on a thread of its own, once
        setContent { Theme { App(Core.get(this), resumed.value) } }
        openTab.value = intent?.getStringExtra("tab")
        if (intent?.getBooleanExtra("update", false) == true) Core.get(this).updates.installNow() // the update notification
    }

    // A notification opened a page (the computer's media: Media).
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.getStringExtra("tab")?.let { openTab.value = it }
        if (intent.getBooleanExtra("update", false)) Core.get(this).updates.installNow()
    }

    override fun onResume() {
        super.onResume()
        FlickStill.window = java.lang.ref.WeakReference(this) // any page of it can be bent by a flick
        shown = true
        resumed.value++ // permissions may have changed in Settings
        Core.get(this).foreground() // a look at the session; one put off by Reconnect in the background
        Core.get(this).notifs.requestRebindSoon() // opened after a restart and still not listening (#759): ask again, the service may already be running
        Core.get(this).adb.check() // back from Settings: is wireless debugging on now?
        Core.get(this).hub.let { if (it.callsOn || it.messagesOn || it.mediaOn || it.filesOn) it.permsChanged() }
        Core.get(this).taskAlerts.linkChanged()
        Core.get(this).share.let { if (it.on && it.serving != it.allowed) it.core.bg.execute { it.sync() } } // All files access just allowed (or taken away)
        Core.get(this).unlock.opened() // opened from "is locked": the Unlock asks at once
    }

    override fun onPause() {
        super.onPause()
        shown = false
        Core.get(this).background()
        Core.get(this).widgets.changed() // a theme or accent chosen here; nothing without a widget
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // In front: Android lets us read the clipboard now.
        if (hasFocus) Core.get(this).let { if (it.sync.get("clipboard", "out")) it.clip.sendCurrent(false); it.peer.clipNow() }
    }

    companion object {
        @Volatile var shown = false // on screen: Android lets us open a prompt (Hub.ask)
        val openTab = mutableStateOf<String?>(null) // a page to open (Tab's name), from a notification
    }
}

private fun grad(a: Long, b: Long) = listOf(Color(a), Color(b))

// The pages, with the Mac's tile colours and groups.
private enum class Tab(val title: String, val icon: ImageVector, val colors: List<Color>, val group: String) {
    // Home (Home.kt): the first page, a deck of cards; while connected, the device's own (what Overview was).
    // Connection: pairing, Nearby, the link. (Its name stays Overview: arrangements and modules keep it.)
    Overview("Home", Ico.overview, grad(0xFFAEAEB2, 0xFF636366), ""),
    Connection("Connection", Ico.link, grad(0xFF5AC8FA, 0xFF0A84FF), ""),
    Flick("Flick", Ico.flick, grad(0xFF64D2FF, 0xFF5E5CE6), "Share"), // recent files and photos, held and flicked to the computer (Flick.kt)
    // On the computer, from this phone (Hub.kt): their settings here.
    Calls("Calls", Ico.call, grad(0xFF5EE07A, 0xFF30B94D), "Phone"),
    Messages("Messages", Ico.message, grad(0xFF5EE07A, 0xFF30B94D), "Phone"),
    Photos("Photos", Ico.photo, grad(0xFFFFD60A, 0xFFFF9F0A), "Phone"),
    FileAccess("File access", Ico.folder, grad(0xFF64D2FF, 0xFF0A84FF), "Phone"),
    Screen("Screen", Ico.display, grad(0xFF5AC8FA, 0xFF0A84FF), "Display"),
    Cursor("Mouse", Ico.cursor, grad(0xFFFFB340, 0xFFFF9500), "Input"),
    Keyboard("Keyboard", Ico.keyboard, grad(0xFFD1D1D6, 0xFF8E8E93), "Input"),
    Remote("Remote", Ico.remote, grad(0xFFBF5AF2, 0xFF8944AB), "Input"),
    Apps("Apps", Ico.apps, grad(0xFF64D2FF, 0xFF5E5CE6), "Display"), // the computer's apps, each window in its own window (PcAppsPage.kt)
    Terminal("Terminal", Ico.terminal, grad(0xFF5A5A62, 0xFF1F1F24), "Input"), // the computer's, only while it has one for phones (Term.kt)
    Deck("Deck", Ico.deck, grad(0xFFBF5AF2, 0xFF5E5CE6), "Input"), // only while the computer offers it (Deck.kt)
    Plugins("Plugins", Ico.plugins, grad(0xFFA48BFF, 0xFF7C5CFF), "More"), // only while a plugin on the computer has a page for the phone (PluginPages.kt)
    Clipboard("Clipboard", Ico.clipboard, grad(0xFF64D2FF, 0xFF30B0C7), "Share"),
    Notifications("Notifications", Ico.bell, grad(0xFFFF6961, 0xFFFF3B30), "Share"),
    Files("Files", Ico.files, grad(0xFF64D2FF, 0xFF0A84FF), "Share"),
    Rezume("ReZume", Ico.rezume, grad(0xFF64D2FF, 0xFF0A84FF), "Share"),
    Drop("Drop", Ico.message, grad(0xFFFFCC00, 0xFFFF9500), "Share"), // one conversation with every device (Drop.kt)
    Activity("Activity", Ico.activity, grad(0xFFBF5AF2, 0xFF5E5CE6), "Share"), // clipboard, notifications, files, newest first (ActivityPage.kt); a module
    Sound("Sound", Ico.audio, grad(0xFFFF6482, 0xFFFF2D55), "More"),
    Media("Media", Ico.media, grad(0xFFFF6482, 0xFFBF5AF2), "More"),
    Camera("Camera", Ico.camera, grad(0xFFBF5AF2, 0xFF8944AB), "More"),
    General("General", Ico.general, grad(0xFFAEAEB2, 0xFF636366), "bottom"),
    About("About", Ico.about, grad(0xFF64D2FF, 0xFF0A84FF), "bottom"),
}

// Another phone holds the session (Peer.kt; one at a time, so no computer): the pages are that
// phone's, and only those both phones can do (its caps in peer.info), as a computer's pages adapt to a phone.
private fun peerMode(core: Core) = core.host == null && core.peer.connected
private fun peerShown(core: Core, t: Tab) = peerHas(t, core.peer.myCaps(), core.peer::can)
private fun peerHas(t: Tab, mine: Set<String>, can: (String) -> Boolean): Boolean {
    return when (t) {
        Tab.Overview, Tab.Connection, Tab.General, Tab.About -> true
        Tab.Screen -> can("screen")
        Tab.Clipboard -> can("clip")
        Tab.Notifications -> can("notifs")
        Tab.Files, Tab.Flick -> can("files")
        Tab.Messages -> can("messages") || "messages" in mine
        Tab.Photos -> can("photos") || "photos" in mine
        Tab.FileAccess -> can("fs") || "fs" in mine
        Tab.Sound -> can("sound")
        Tab.Activity -> can("clip") || can("notifs") || can("files")
        Tab.Remote -> can("trackpad") // a TwinDesk TV: its trackpad (PeerUi TvPad)
        else -> false // Calls, Mouse, Keyboard, Remote, ReZume, Media, Camera: a computer's
    }
}

// What is connected, for the pages' layout (Arrange.kt): each kind has its own, and nothing connected (a device that is away: the computer's).
private fun navKind(core: Core) = when { core.host != null -> "computer"; !core.peer.connected -> if (Focus.away(core) == null) NavOrder.NONE else "computer"; core.peer.isTv -> "tv"; core.peer.peerOs == "ios" -> "ios"; else -> "android" }
// A kind's layout for Arrange: the pages it can have (as connected now, else as such a device usually is), those
// in the bar by default first when there is none yet.
private fun arrangeStart(core: Core, kind: String, default: Boolean, own: Boolean): ArrangeStart {
    val caps = if (kind == "tv") setOf("tv", "trackpad") else core.peer.defaultCaps(kind)
    val has = { t: Tab -> core.moduleOn(t.name.lowercase()) && (kind == "computer" || (if (kind == NavOrder.NONE) t != Tab.Deck && t != Tab.Terminal else if (kind == navKind(core)) peerShown(core, t) else peerHas(t, core.peer.myCaps()) { it in caps })) }
    val saved = if (default) null else NavOrder.load(core.store, kind)
    val first = defaultBar(kind).filter(has).take(4)
    val tabs = (if (saved != null) ordered(core, kind, own) else navs(core, first + (Tab.entries - first.toSet()), own)).filter { it.group != "bottom" && has(it.tab ?: Tab.Plugins) }
    return ArrangeStart(tabs.map { ArrangeItem(it.id, it.title, it.icon, it.colors) }, saved?.bar ?: first.size)
}

// An entry of the bar, More and the sidebar: a page of the app, or a plugin's (own: each plugin in the Plugins page's place).
private class Nav(val id: String, val title: String, val icon: ImageVector, val colors: List<Color>, val group: String, val tab: Tab? = null, val plugin: String = "")
private fun nav(t: Tab) = Nav(t.name.lowercase(), tr(t.title), t.icon, t.colors, t.group, t)
private fun navs(core: Core, tabs: List<Tab>, own: Boolean): List<Nav> = tabs.flatMap { t ->
    if (t == Tab.Plugins && own) core.pluginPages.pages.map { Nav("plugin.${it.id}", it.title, it.icon, listOf(it.color, it.color), t.group, plugin = it.id) } else listOf(nav(t))
}
private fun shown(core: Core, n: Nav) = shown(core, n.tab ?: Tab.Plugins)

// The pages in the person's order (Arrange.kt), General and About last.
private fun ordered(core: Core, kind: String = navKind(core), own: Boolean = core.pluginPages.tabs): List<Nav> =
    NavOrder.sort(core.store, kind, navs(core, Tab.entries.filter { it.group != "bottom" }, own)) { it.id } + Tab.entries.filter { it.group == "bottom" }.map(::nav)

// The bottom bar, four pages and More: Home first, Connection second, the same connected or not.
// Arranged: the first pages shown, as many as chosen.
private fun bottom(core: Core): List<Nav> = NavOrder.load(core.store, navKind(core))?.let { s -> ordered(core).filter { it.group != "bottom" && shown(core, it) }.take(s.bar) }
    ?: defaultBar(navKind(core)).filter { !peerMode(core) || peerShown(core, it) }.take(4).map(::nav)
private fun defaultBar(kind: String) = if (kind == "computer" || kind == NavOrder.NONE) listOf(Tab.Overview, Tab.Connection, Tab.Flick, Tab.Files)
    else listOf(Tab.Overview, Tab.Connection, Tab.Remote, Tab.Screen, Tab.Files)
// Home always; with a phone, only what it can do.
private fun shown(core: Core, t: Tab) = core.moduleOn(t.name.lowercase()) && // General › Modules (Modules.kt)
    (t != Tab.Deck || (core.host != null && core.deck.offered)) && // the computer has the Deck on
    (t != Tab.Terminal || core.term.offered) &&
    (t != Tab.Plugins || core.pluginPages.pages.isNotEmpty()) &&
    (t != Tab.Apps || core.host?.os.let { it == null || it == "mac" || it == "win" || it == "linux" }) && // a computer's apps
    if (peerMode(core)) peerShown(core, t) else true

// The pages as Home sees them (Home.kt): its page shortcuts, settings cards and Explore.
private fun homeTabs(core: Core) = Tab.entries.map { HomeTab(it.name, it.title, it.icon, it.colors, shown(core, it), isOn(core, it)) }

// The sidebar's green dot: the page's feature is on.
private fun isOn(core: Core, t: Tab): Boolean = if (peerMode(core)) when (t) {
    Tab.Connection -> true
    Tab.Clipboard -> core.peer.clipOn
    Tab.Notifications -> core.peer.notifsOn
    Tab.Files -> core.peer.busyLine != null
    Tab.Sound -> core.peer.shareSound || core.peer.screenSound
    else -> false
} else isOnPc(core, t)

private fun isOnPc(core: Core, t: Tab): Boolean = when (t) {
    Tab.Screen -> core.screen.viewing
    Tab.Cursor -> core.kvm.linked && core.sync.get("cursor", "in")
    Tab.Keyboard -> core.sync.value("keyboard") == "true"
    Tab.Remote -> core.remote.active
    Tab.Clipboard -> core.sync.get("clipboard", "in") || core.sync.get("clipboard", "out")
    Tab.Notifications -> core.sync.get("notifs", "in") || core.sync.get("notifs", "out")
    Tab.Sound -> core.sync.get("audio", "in") || core.sync.get("audio", "out")
    Tab.Media -> core.pcMedia.now?.playing == true
    Tab.Camera -> core.adb.camera.on
    Tab.Rezume -> core.rezume.on
    Tab.Drop -> core.drop.on
    Tab.Calls -> core.hub.callsOn
    Tab.Messages -> core.hub.messagesOn
    Tab.Photos -> core.hub.mediaOn
    Tab.FileAccess -> core.hub.filesOn
    else -> false
} && core.host != null

internal fun them(core: Core) = core.host?.name ?: core.hosts().firstOrNull()?.name ?: tr("the computer")

// Pages that can't work over Bluetooth and don't move the session onto Wi-Fi by themselves
// (sound streams over the network; the computer's Photos): shown as they are while the session
// is on Bluetooth, saying so, with Connect with Wi-Fi Direct (WifiGate).
private fun wifiOnly(core: Core, t: Tab) = (t == Tab.Sound || t == Tab.Photos) && core.host != null && core.link.ble

@Composable
fun App(core: Core, resumed: Int) {
    val v by core.version.collectAsState()
    @Suppress("UNUSED_EXPRESSION") v; @Suppress("UNUSED_EXPRESSION") resumed // re-read Core on every bump
    // Connected (to a computer or a phone): its Home (from Connection). General › Startup › Open TwinDesk to:
    // Home, or Connection while nothing is connected.
    val connected = core.host != null || core.peer.connected
    var tab by rememberSaveable { mutableStateOf(if (!connected && core.store.prefsString("home.start", "home") == "connection") Tab.Connection else Tab.Overview) }
    var wasConnected by rememberSaveable { mutableStateOf(false) }
    if (connected && !wasConnected && tab == Tab.Connection) tab = Tab.Overview
    wasConnected = connected
    Focus.record(core) // the device Home leads with once it's away (Home.kt)
    if (!shown(core, tab)) tab = Tab.Overview // a page the other device can't do
    @Suppress("UNUSED_EXPRESSION") NavOrder.version.intValue // redraw when arranged
    val BOTTOM = bottom(core).filter { core.moduleOn((it.tab ?: Tab.Plugins).name.lowercase()) } // General › Modules
    var more by rememberSaveable { mutableStateOf(false) }
    MainActivity.openTab.value?.let { name ->
        Tab.entries.firstOrNull { it.name == name }?.takeIf { shown(core, it) }?.let { tab = it; more = false }
        MainActivity.openTab.value = null
    }
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    // Wireless debugging went off (MIUI / HyperOS): ask once per time it happens. Don't ask again keeps it
    // quiet on this device for good (a work tablet that can't keep it on, #345); Overview still sets it up.
    var adbAsked by rememberSaveable { mutableStateOf(false) }
    if (!core.adb.off) adbAsked = false
    if (core.adb.off && !adbAsked && !core.link.ble && !core.store.flag("adb.noAsk", false)) { // over Bluetooth it can't be used anyway
        val name = them(core)
        AlertDialog(
            onDismissRequest = { adbAsked = true },
            containerColor = pal.card,
            title = { Text(tr("Turn on wireless debugging"), color = pal.text) },
            text = {
                Text(
                    tr("Required by {name} for screen, input and sound. MIUI and HyperOS turn it off on network changes, lock or restart.", "name" to name),
                    color = pal.muted,
                )
            },
            confirmButton = { TextButton(onClick = { adbAsked = true; core.adb.openSettings() }) { Text(tr("Open Settings"), color = pal.accent) } },
            dismissButton = {
                Row {
                    TextButton(onClick = { adbAsked = true; core.store.setFlag("adb.noAsk", true) }) { Text(tr("Don’t ask again"), color = pal.muted) }
                    TextButton(onClick = { adbAsked = true }) { Text(tr("Not now"), color = pal.muted) }
                }
            },
        )
    }

    // Another device rang this phone (its Overview › Ring): Stop over whatever page is open, not
    // only on the notification and the Connection page.
    if (core.dev.ringing) {
        val who = core.host?.name ?: tr("Your computer")
        AlertDialog(
            onDismissRequest = {},
            containerColor = pal.card,
            title = { Text(tr("Ringing"), color = pal.text) },
            text = { Text(tr("{name} is ringing this phone.", "name" to who), color = pal.muted) },
            confirmButton = { TextButton(onClick = { core.dev.stopRing() }) { Text(tr("Stop"), color = pal.bad) } },
        )
    }

    // A computer wants to pair, or its code is up: over whatever page is open, not only the
    // notification and the Overview.
    core.invite?.let { inv ->
        AlertDialog(
            onDismissRequest = {},
            containerColor = pal.card,
            title = { Text(tr("{name} wants to pair", "name" to inv.name), color = pal.text) },
            text = { Text(tr("Both devices show a code to confirm.", "name" to inv.name), color = pal.muted) },
            confirmButton = { TextButton(onClick = { core.pair(inv) }) { Text(tr("Pair"), color = pal.accent) } },
            dismissButton = { TextButton(onClick = { core.dismissInvite() }) { Text(tr("Not now"), color = pal.muted) } },
        )
    }
    core.link.pair?.takeIf { it.phase == "code" && !it.wired && !it.qr }?.let { p ->
        AlertDialog(
            onDismissRequest = {},
            containerColor = pal.card,
            title = { Text(tr("Pair with {name}?", "name" to p.name), color = pal.text) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(tr("Check that {name} shows the same code.", "name" to p.name), color = pal.muted)
                    Text("${p.code.take(3)} ${p.code.drop(3)}", fontSize = 40.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, color = pal.text)
                }
            },
            confirmButton = { TextButton(onClick = { core.link.confirmCode() }) { Text(tr("Codes match"), color = pal.accent) } },
            dismissButton = { TextButton(onClick = { core.link.cancelPairing() }) { Text(tr("Cancel"), color = pal.muted) } },
        )
    }

    PeerDialogs(core, v) // another phone (Connect with Android): asks to connect, or its pairing code

    // The intro (Intro.kt): a first start, or once after an update; again from About.
    var introDue by rememberSaveable { mutableStateOf(Intro.due(core)) }
    if (introDue || Intro.play.value) return IntroScreen(core) { introDue = false; Intro.play.value = false }
    if (Intro.news.value) WhatsNewDialog { Intro.news.value = false }

    // Setup first while something needed isn't allowed (Skip for now remembers what was skipped).
    val ctx = LocalContext.current
    var setupDone by rememberSaveable { mutableStateOf(false) }
    if (!setupDone && SetupCheck.shouldShow(ctx, core)) return SetupScreen(core, ctx, v + resumed) { setupDone = true }
    // The wireless debugging guide when opened from General › Setup / Cursor (Overview has it as a card).
    if (Guide.open.value) return WirelessGuide(core, ctx, v + resumed)

    if (NavOrder.open.value) {
        ArrangeDialog(core.store, navKind(core), core.pluginPages.tabs, core.pluginPages::asTabs, { kind, default, own -> arrangeStart(core, kind, default, own) }) { NavOrder.open.value = false }
    }
    // A history's own view (History.kt): from its page or an Overview shortcut.
    History.view.value?.let { what -> return HistoryScreen(core, v, what) }
    // Search (Search.kt): over everything; a result opens its page.
    if (Search.open.value) return SearchScreen(Tab.entries.filter { shown(core, it) }.map { it.name to it.title }) { name ->
        Tab.entries.firstOrNull { it.name == name }?.takeIf { shown(core, it) }?.let { tab = it; more = false }
    }

    // The phone's page is the whole window (dark: the darker one); the tablet's a sheet beside the sidebar.
    Box(Modifier.fillMaxSize().background(if (wide || pal.text.luminance() > 0.5f) pal.content else pal.sheet)) {
        if (wide) {
            val hinge = Fold.book()?.takeIf { it.from > 0 }
            val part = with(androidx.compose.ui.platform.LocalDensity.current) { hinge?.let { it.from.toDp() to (it.to - it.from).toDp() } } // a phone half open like a book: a half each
            Row(Modifier.safeDrawingPadding()) {
                Sidebar(core, v, tab, part?.first ?: 250.dp) { tab = it }
                if (part != null) Spacer(Modifier.width(part.second))
                // the page in a rounded sheet beside the sidebar, as the phone's under its branding
                Box(Modifier.weight(1f).fillMaxHeight().padding(top = 10.dp, end = 10.dp, bottom = 10.dp).clip(RoundedCornerShape(32.dp)).background(pal.sheet)) {
                    Page(core, v, resumed, tab, Modifier.fillMaxSize())
                }
            }
        } else {
            // Back: through the pages visited, in order (More counts as one); with none left,
            // Android's own Back (leaves the app).
            val history = remember { androidx.compose.runtime.mutableStateListOf<Pair<Tab, Boolean>>() }
            val go = { t: Tab, m: Boolean ->
                if ((tab to more) != (t to m)) {
                    history.add(tab to more)
                    if (history.size > 40) history.removeAt(0)
                    tab = t; more = m
                }
            }
            androidx.activity.compose.BackHandler(enabled = history.isNotEmpty()) {
                var back = history.removeAt(history.lastIndex)
                while (!shown(core, back.first) && history.isNotEmpty()) back = history.removeAt(history.lastIndex) // Overview after a disconnect
                if (shown(core, back.first)) { tab = back.first; more = back.second }
            }
            Column(Modifier.safeDrawingPadding()) {
                Column(Modifier.weight(1f).fillMaxWidth()) {
                if (more) MoreList(core, v, BOTTOM, Modifier.weight(1f)) { go(it, false) }
                else Page(core, v, resumed, tab, Modifier.weight(1f))
                // Line icons; the open page's is a pill in the accent with its name.
                // The bar floats off the edges, rounded (the tablet keeps the sidebar). Search is the
                // round button at the right (Search.kt). Holding the bar opens Arrange.
                // Typing in the terminal: its own keys are there instead.
                if (more || tab != Tab.Terminal || WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) == 0) PhoneBottomChrome(buildList {
                    for (n in BOTTOM) add(BottomDest(
                        if (n.tab == Tab.Connection) tr("Connect") else n.title,
                        n.icon, !more && n.tab == tab, n.tab != null && isOn(core, n.tab),
                    ) { if (n.tab != null) go(n.tab, false) else PluginActivity.open(ctx, n.plugin) })
                    add(BottomDest(tr("More"), Ico.more, more || BOTTOM.none { it.tab == tab }, false) { go(tab, true) })
                }, search = if (NavOrder.searchButton(core.store)) {
                    {
                        Box(
                            Modifier.size(60.dp).shadow(14.dp, RoundedCornerShape(50), ambientColor = Color.Black.copy(alpha = 0.12f), spotColor = Color.Black.copy(alpha = 0.12f))
                                .clip(RoundedCornerShape(50)).background(pal.card).clickable { Search.open.value = true },
                            contentAlignment = Alignment.Center,
                        ) { Icon(Ico.search, tr("Search"), tint = pal.text, modifier = Modifier.size(24.dp)) }
                    }
                } else null)
                }
            }
        }
        if (Flick.pile != null || Flick.hold != null || Flick.under != null || Flick.web != null || tab == Tab.Flick) FlickHand(core) // photos held above the page (Flick.kt)
    }
}

// The top of the sidebar: TwinDesk, what it is connected to and how far away (or that it isn’t), and Search.
@Composable
private fun Identity(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val on = core.host?.name ?: core.peer.takeIf { it.connected }?.peerName
    Row(Modifier.fillMaxWidth().padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Logo(46)
        Column(Modifier.weight(1f).padding(start = 10.dp)) {
            Text("TwinDesk", fontWeight = FontWeight.SemiBold, fontSize = 20.sp, color = pal.text, maxLines = 1)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Dot(if (on != null) pal.good else if (core.link.pair != null || core.link.state == "connecting") pal.warn else pal.faint, 7)
                Text(
                    when { on != null -> listOfNotNull(on, core.link.rttMs?.takeIf { core.host != null }?.let { "$it ms" }).joinToString(" · "); core.link.pair != null -> tr("Pairing…"); core.link.state == "connecting" -> tr("Connecting…"); else -> tr("Not connected") },
                    color = pal.muted, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 6.dp),
                )
            }
        }
        Box(Modifier.size(44.dp).clip(RoundedCornerShape(50)).clickable { Search.open.value = true }, contentAlignment = Alignment.Center) {
            Icon(Ico.search, tr("Search"), tint = pal.muted, modifier = Modifier.size(24.dp))
        }
    }
}

@Composable
private fun Sidebar(core: Core, v: Int, tab: Tab, wide: androidx.compose.ui.unit.Dp, go: (Tab) -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    Column(Modifier.width(wide).fillMaxHeight().background(pal.sidebar).verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 14.dp)) {
        Box(Modifier.padding(top = 18.dp, bottom = 12.dp)) { Identity(core, v) } // clear of the status bar, by the page’s own title
        AwayTile(core, v) // the device last connected, while away (Home.kt)
        Devices(core, v) { go(Tab.Overview) }
        val ctx = LocalContext.current
        var group: String? = null
        val custom = NavOrder.load(core.store, navKind(core)) != null // arranged: no groups' gaps
        for (t in ordered(core).filter { shown(core, it) }) {
            val g = if (custom && t.group != "bottom") "" else t.group
            if (g == "bottom" && group != "bottom") Box(Modifier.padding(horizontal = 8.dp, vertical = 8.dp).fillMaxWidth().height(1.dp).background(pal.line))
            else if (group != null && g != group) Spacer(Modifier.height(14.dp))
            group = g
            NavItem(t.icon, t.colors, t.title, t.tab == tab, t.tab != null && isOn(core, t.tab), isNew = t.tab != null && NewMark.page(core, t.tab.name)) { if (t.tab != null) go(t.tab) else PluginActivity.open(ctx, t.plugin) }
        }
    }
}

// Under the identity, as the computers' sidebars have them: the connected computer or phone, then
// the paired ones nearby. Tap the connected one: Overview; another: connect it (the session moves).
@Composable
private fun Devices(core: Core, v: Int, open: () -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val link = core.link
    val peer = core.peer
    val host = core.host
    val phone = peer.connected && host == null
    class Dev(val id: String, val name: String, val isPhone: Boolean, val connected: Boolean, val sub: String, val busy: Boolean = false, val go: () -> Unit)
    val list = mutableListOf<Dev>()
    if (host != null) list += Dev(host.id, host.name, false, true, tr(core.net.via) + (link.rttMs?.let { " · $it ms" } ?: ""), go = open)
    if (phone) list += Dev(peer.peerId, peer.peerName, true, true, tr("Phone · Connected"), go = open)
    val away = Focus.away(core)?.id // it has its own card, above (AwayTile)
    for (h in core.hosts()) {
        if (h.id == host?.id || h.id == away || !core.isNear(h.id)) continue
        val connecting = link.state == "connecting" && link.host?.id == h.id
        list += Dev(h.id, h.name, false, false, if (connecting) tr("Connecting…") else tr("Nearby · Tap to connect"), connecting) {
            if (peer.connected) peer.disconnect()
            if (host != null) core.switchTo(h) else core.connect(h)
        }
    }
    if (peer.on) for (f in peer.nearby()) {
        if (!peer.isPaired(f.id) || f.id == away || (phone && f.id == peer.peerId)) continue
        list += Dev(f.id, f.name, true, false, if (peer.waitingFor == f.id) tr("Requesting connection…") else tr("Nearby · Tap to connect"), peer.waitingFor == f.id) { peer.connect(f) }
    }
    if (list.isEmpty()) return
    Column(Modifier.padding(bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val one = list.singleOrNull { !it.connected }
        for (d in list) {
            if (d === one) { // the only one nearby: a line with Connect, as the computers' sidebar has it
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(if (pal.text.luminance() > 0.5f) pal.card else pal.sheet).padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(if (d.busy) d.sub else tr("{name} nearby", "name" to d.name), color = pal.muted, fontSize = 13.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    if (!d.busy) Box(Modifier.padding(start = 8.dp).height(36.dp).clip(RoundedCornerShape(50)).background(pal.chip).clickable(onClick = d.go).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text(tr("Connect"), color = pal.text, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    }
                }
                continue
            }
            val shape = RoundedCornerShape(22.dp)
            Row(
                Modifier.fillMaxWidth().clip(shape)
                    .background(if (pal.text.luminance() > 0.5f) pal.card else pal.sheet)
                    .clickable(onClick = d.go).padding(horizontal = 12.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Tile(if (d.isPhone) Ico.phone else Ico.display, emptyList(), 32, alpha = if (d.connected) 1f else 0.6f)
                Column(Modifier.padding(start = 10.dp).weight(1f)) {
                    Text(d.name, color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(d.sub, color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (d.connected) Dot(pal.good, 7)
            }
        }
    }
}

@Composable
private fun MoreList(core: Core, v: Int, BOTTOM: List<Nav>, modifier: Modifier, go: (Tab) -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val ctx = LocalContext.current
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 20.dp)) {
        PageHead(tr("More"), "")
        SearchField() // Search.kt
        MacCard {
            ordered(core).filter { n -> BOTTOM.none { it.id == n.id } && shown(core, n) }.forEachIndexed { i, t ->
                Column {
                    if (i > 0) Box(Modifier.padding(start = 64.dp).fillMaxWidth().height(1.dp).background(pal.line))
                    Row(Modifier.fillMaxWidth().clickable { if (t.tab != null) go(t.tab) else PluginActivity.open(ctx, t.plugin) }.padding(horizontal = 16.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                        Tile(t.icon, t.colors, 34)
                        Text(t.title, color = pal.text, fontSize = 16.sp, modifier = Modifier.padding(start = 14.dp).weight(1f))
                        if (t.tab != null) {
                            if (NewMark.page(core, t.tab.name)) NewPill()
                            if (wifiOnly(core, t.tab)) Text(tr("Wi-Fi Direct"), color = pal.muted, fontSize = 12.sp)
                            if (isOn(core, t.tab)) Dot(pal.good, 7)
                        }
                        Text("›", color = pal.faint, fontSize = 20.sp, modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun Page(core: Core, v: Int, resumed: Int, tab: Tab, modifier: Modifier) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    LaunchedEffect(tab) { NewMark.see(core, tab.name) } // shown: its New pill goes
    // Drop: the conversation fills the page, which doesn't scroll (its messages do).
    if (tab == Tab.Drop && !peerMode(core)) {
        Column(modifier.fillMaxHeight().padding(horizontal = 24.dp, vertical = 20.dp)) { Column(Modifier.widthIn(max = 820.dp).weight(1f).align(Alignment.CenterHorizontally)) { DropPage(core, v) } }
        return
    }
    // Terminal: all of the page.
    if (tab == Tab.Terminal && !peerMode(core)) {
        Box(modifier.fillMaxSize()) { TermPage(core, resumed) }
        return
    }
    // Flick: its list is the height of the screen.
    if (tab == Tab.Flick) {
        var intro by remember { mutableStateOf(Flick.linked(core) && core.store.prefsString("flick.tour", "").isEmpty()) }
        Box(modifier) {
            Column(Modifier.fillMaxSize().flickBlur(core).padding(horizontal = 16.dp).padding(top = 16.dp)) { Column(Modifier.widthIn(max = 1200.dp).weight(1f).align(Alignment.CenterHorizontally)) { FlickPage(core, v) } }
            if (intro) FlickIntro { intro = false; core.store.setPrefsString("flick.tour", "1") }
        }
        return
    }
    Column(modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = if (LocalConfiguration.current.screenWidthDp >= 600) 24.dp else 16.dp, vertical = 20.dp)) {
        Column(Modifier.widthIn(max = if (tab == Tab.Overview || tab == Tab.Activity) 1200.dp else 820.dp).fillMaxWidth().align(Alignment.CenterHorizontally)) { // Home's cards side by side on a tablet
            if (peerMode(core) && tab != Tab.Overview && tab != Tab.Connection && tab != Tab.General && tab != Tab.About) PeerPage(core, v, tab.name)
            else when (tab) {
                Tab.Overview -> HomePage(core, v, homeTabs(core), LocalConfiguration.current.screenWidthDp >= 600)
                Tab.Connection -> OverviewPage(core, v, connection = true)
                Tab.Calls -> CallsPage(core, v)
                Tab.Messages -> MessagesPage(core, v)
                Tab.Photos -> PhotosPage(core, v)
                Tab.FileAccess -> FileAccessPage(core, v)
                Tab.Screen -> ScreenPage(core, v)
                Tab.Cursor -> CursorPage(core, v)
                Tab.Keyboard -> KeyboardPage(core, v)
                Tab.Remote -> RemotePage(core, v)
                Tab.Deck -> DeckPage(core, v)
                Tab.Apps -> PcAppsPage(core, v)
                Tab.Plugins -> PluginsPage(core, v)
                Tab.Clipboard -> ClipboardPage(core, v)
                Tab.Notifications -> NotificationsPage(core, v + resumed)
                Tab.Files -> FilesPage(core, v)
                Tab.Flick -> Unit // above
                Tab.Rezume -> RezumePage(core, v)
                Tab.Drop, Tab.Terminal -> Unit // above
                Tab.Activity -> ActivityPage(core, v)
                Tab.Sound -> SoundPage(core, v)
                Tab.Media -> MediaPage(core, v)
                Tab.Camera -> CameraPage(core, v)
                Tab.General -> GeneralPage(core, v + resumed)
                Tab.About -> AboutPage(core, v)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

// Home's (Home.kt) way to the same buttons (Guide.kt has its own of these names).
@Composable internal fun AppPrimary(label: String, onClick: () -> Unit) = Primary(label, onClick)
@Composable internal fun AppSecondary(label: String, color: Color = pal.text, onClick: () -> Unit) = Secondary(label, color, onClick)

// The buttons in a row: one size everywhere, small enough that two fit beside a row's label
// (larger ones went onto a line of their own under it).
private val ROW_PAD = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 0.dp)

@Composable
private fun Primary(label: String, onClick: () -> Unit) = Button(onClick = onClick, colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = pal.onAccent),
    shape = if (Modern.on) RoundedCornerShape(50) else RoundedCornerShape(8.dp), contentPadding = ROW_PAD, modifier = Modifier.height(if (Modern.on) 40.dp else 36.dp)) { Text(label, fontSize = 14.sp, maxLines = 1, fontWeight = if (Modern.on) FontWeight.SemiBold else null) }

// A row of equal buttons (Ring, Lock, Sleep): tonal pills on the phone, outlined on the tablet.
@Composable
internal fun ChipButton(onClick: () -> Unit, modifier: Modifier, content: @Composable RowScope.() -> Unit) =
    if (Modern.on) Button(onClick = onClick, modifier = modifier.height(44.dp), shape = RoundedCornerShape(50), elevation = null,
        colors = ButtonDefaults.buttonColors(containerColor = pal.chip, contentColor = pal.text), content = content)
    else OutlinedButton(onClick = onClick, modifier = modifier, shape = RoundedCornerShape(50), content = content)

@Composable
private fun Secondary(label: String, color: Color = pal.text, onClick: () -> Unit) =
    // The phone: a tonal pill (the accent's soft tint, no outline); the tablet: outlined, as the Mac's.
    if (Modern.on) Button(onClick = onClick, shape = RoundedCornerShape(50), contentPadding = ROW_PAD, modifier = Modifier.height(40.dp),
        colors = ButtonDefaults.buttonColors(containerColor = pal.chip, contentColor = if (color == pal.text) pal.text else color), elevation = null,
    ) { Text(label, color = if (color == pal.text) pal.text else color, fontSize = 14.sp, maxLines = 1, fontWeight = FontWeight.Medium) }
    else OutlinedButton(onClick = onClick, shape = RoundedCornerShape(50),
        contentPadding = ROW_PAD, modifier = Modifier.height(36.dp)) { Text(label, color = color, fontSize = 14.sp, maxLines = 1) }

@Composable
private fun NotConnected(core: Core, v: Int, scene: String) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    FeatureCard(scene, tr("Not connected"), warn = true) {
        Box(Modifier.padding(top = 16.dp)) { Primary(tr("Connect")) { MainActivity.openTab.value = "Connection" } }
    }
}

// ---- Overview ----

@Composable
// One page, two halves: Connection (pairing, the link, Nearby, Switch to, Bluetooth, Scan QR code)
// and Overview (the link, the computer's controls, every feature's switches; only while connected).
private fun OverviewPage(core: Core, v: Int, connection: Boolean) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val link = core.link
    val host = core.host
    val me = core.store.deviceName
    val ip = remember(v) { core.adb.address() } // this phone's Wi-Fi address, for pairing by address on the computer
    if (!connection && host != null) PageHead(host.name, listOfNotNull(tr("Connected"), tr(core.net.via), link.rttMs?.let { "$it ms" }).joinToString(" · "))
    else if (LocalConfiguration.current.screenWidthDp >= 600) PageHead(tr("Connection"), listOf(me, ip).filter { it.isNotEmpty() }.joinToString(" · "))
    else PageHead(tr("Connection"), listOf(me, ip).filter { it.isNotEmpty() }.joinToString(" · "))

    // The computer rang this phone: Stop here too (and on its notification).
    if (core.dev.ringing) Row(
        Modifier.fillMaxWidth().padding(bottom = 16.dp).clip(RoundedCornerShape(12.dp)).background(pal.bad.copy(alpha = 0.12f)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(tr("{name} is ringing this phone", "name" to (host?.name ?: tr("Your computer"))), color = pal.text, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Button(onClick = { core.dev.stopRing() }, colors = ButtonDefaults.buttonColors(containerColor = pal.bad, contentColor = Color.White), shape = RoundedCornerShape(50)) { Text(tr("Stop")) }
    }
    if (connection) core.invite?.let { inv ->
        Note(tr("{name} wants to pair with this device.", "name" to inv.name))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 16.dp)) {
            Primary(tr("Pair")) { core.pair(inv) }
            Secondary(tr("Not now")) { core.dismissInvite() }
        }
    }
    if (connection) link.pair?.let { p ->
        MacCard(tr("Pairing with {name}", "name" to p.name)) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                when (p.phase) {
                    "code", "waiting" -> if (p.wired || p.qr) {
                        Text(if (p.qr) tr("Click Allow on {name}.", "name" to p.name) else tr("On the USB cable. Click Allow on {name}.", "name" to p.name), color = pal.text)
                        Secondary(tr("Cancel")) { link.cancelPairing() }
                    } else {
                        Text(tr("Check that {name} shows the same code.", "name" to p.name), color = pal.text)
                        Text("${p.code.take(3)} ${p.code.drop(3)}", fontSize = 40.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, color = pal.text)
                        if (p.phase == "code") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Primary(tr("Codes match")) { link.confirmCode() }
                            Secondary(tr("Cancel")) { link.cancelPairing() }
                        } else Text(tr("Waiting for Allow on {name}…", "name" to p.name), color = pal.muted)
                    }
                    "failed" -> {
                        Text(p.error, color = pal.bad)
                        Secondary("OK") { link.cancelPairing() }
                    }
                    else -> {
                        Text(if (p.ble) tr("Connecting over Bluetooth…") else tr("Connecting…"), color = pal.muted)
                        Secondary(tr("Cancel")) { link.cancelPairing() }
                    }
                }
            }
        }
    }

    // The hero: the computer or phone connected.
    val heroAccent = pal.accent
    if (Modern.on) HeroCard {
        if (connection) LinkPicture(core, v, me)
        HeroBody(core, v, me, host, link, heroAccent, picture = !connection)
    } else MacCard { HeroBody(core, v, me, host, link, heroAccent) }


    // A phone pairing, asking or connected (PeerUi.kt).
    if (connection) PhonesNow(core, v)

    // Android blocks TwinDesk from the network (#411): say so and how to allow it, wherever it shows.
    if (core.discovery.lanBlocked) LanBlockedNote()

    if (connection) ConnectionDoctorCard(core, v)

    // The computer's own controls (dev.state, DevCtl.kt): ring, lock, sleep, Bluetooth, Do not disturb, volume.
    if (!connection && host != null) ComputerCard(core, host.name)

    // Biometric unlock (Unlock.kt): the computer is locked, or asks; the fingerprint prompt opens here.
    if (!connection && host != null) UnlockCard(core, host.name)

    // Every computer of its mesh (MeshMgr.kt), read only: connected or not, a laptop's battery.
    if (!connection && host != null) MeshCard(core, v)

    // Shortcuts (Tiles.kt): its screen, voice typing, the touchpad, files… as tiles, edited here.
    if (!connection && host != null) TilesCard(core)

    // The other paired computers, while connected: Switch (Take over when nearby) lets this one go and connects that one.
    if (connection && host != null) {
        val others = core.hosts().filter { it.id != host.id }
        if (others.isNotEmpty()) MacCard(tr("Switch to")) {
            others.forEachIndexed { i, h ->
                val near = core.isNear(h.id)
                MacRow(h.name, if (near && !core.discovery.found.containsKey(h.id)) tr("Paired · Nearby over Bluetooth") else if (near) tr("Paired · Nearby") else tr("Paired · Not nearby"), i == 0, icon = Ico.display) {
                    Secondary(if (near) tr("Take over") else tr("Switch")) { core.switchTo(h) }
                }
            }
        }
        MacCard { BleSwitch(core, tr("Allow Nearby devices permission in General"), first = true, icon = Ico.bluetooth) }
    }

    // What each feature does in each direction is on its own page (the switches are shared with the
    // computer): Overview keeps to the link, the computer's controls and the way to its screen.

    // Refresh: asks every computer on the network to answer now (they also announce themselves every few seconds).
    var looking by remember { mutableStateOf(false) }
    LaunchedEffect(looking) { if (looking) { kotlinx.coroutines.delay(1500); looking = false } }
    if (host == null) MacCard(tr("Nearby"), action = {
        TextButton(onClick = { looking = true; Thread { runCatching { core.discovery.probe() } }.start() }, enabled = !looking) {
            Text(if (looking) tr("Looking…") else tr("Refresh"), color = pal.accent, fontSize = 14.sp)
        }
    }) {
        val hosts = core.hosts()
        // The computer's QR code (Connection there): an extra way, next to these.
        val act = LocalContext.current
        if (core.peer.connected) MacRow(tr("Connected to {name}", "name" to core.peer.peerName), tr("Connecting a computer ends this session", "name" to core.peer.peerName), true)
        MacRow(tr("Scan a QR code"), tr("Computer: Connection › Pair a phone"), !core.peer.connected, icon = Ico.camera) { Secondary(tr("Scan")) { scanQr(act) } }
        var first = false
        for (h in hosts) {
            val near = core.isNear(h.id)
            MacRow(h.name, if (link.state == "connecting" && link.host?.id == h.id) tr("Connecting…") else if (near && !core.discovery.found.containsKey(h.id)) tr("Paired · Nearby over Bluetooth") else if (near) tr("Paired · Nearby") else tr("Paired · Not nearby"), first, icon = Ico.display) {
                Secondary(tr("Forget"), pal.muted) { core.forget(h.id) }
                // Nearby: Take over (a phone's hello takes the computer from whoever has it).
                Primary(if (near) tr("Take over") else tr("Connect")) { core.connect(h) }
            }
            first = false
        }
        for (f in core.nearby().filter { f -> hosts.none { it.id == f.id } }) {
            MacRow(f.name, "${if (f.os == "mac") "Mac" else if (f.os == "linux") "Linux" else "PC"} · ${if (f.address.startsWith("ble:") || f.address.startsWith("blp:")) tr("Bluetooth") else f.address}", first, icon = Ico.display) { Secondary(tr("Pair")) { core.pair(f) } }
            first = false
        }
        // Phones, tablets and TVs beside the computers.
        val phones = if (core.peer.on) core.peer.nearby().filter { !(core.peer.connected && core.peer.peerId == it.id) } else emptyList()
        for (f in phones) PhoneRow(core, f)
        if (phones.isEmpty() && hosts.none { core.isNear(it.id) } && core.nearby().none { f -> hosts.none { it.id == f.id } }) MacRow(tr("Looking for devices…"), if (core.bleOn && core.ble.allowed()) tr("Open TwinDesk on the other device, on this network or in Bluetooth range") else tr("Open TwinDesk on the other device, on this network"))
        BleSwitch(core, tr("Allow Nearby devices permission in General"), icon = Ico.bluetooth)
        var addr by remember { mutableStateOf("") }
        Box(Modifier.padding(start = 16.dp).fillMaxWidth().height(1.dp).background(pal.line))
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("Pair by address"), color = pal.text, fontSize = 15.sp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(addr, { addr = it }, placeholder = { Text("192.168.1.20", color = pal.faint) }, singleLine = true, modifier = Modifier.weight(1f),
                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.sp, color = pal.text), shape = RoundedCornerShape(50),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
                Secondary(tr("Pair")) { if (addr.isNotBlank()) core.pairAddress(addr) }
            }
        }
    }

    // Connect with Android (PeerUi.kt): another phone, beside the computer, at the bottom.
    if (connection) AndroidSection(core, v, nearHere = host != null)
}

// Discovery.lanBlocked: Android refuses TwinDesk's packets to the network. On Android 17 that is local
// network protection, lifted by Nearby devices in TwinDesk's permissions (the app's own page: a
// runtime request can't ask for it while targetSdk is 36).
@Composable
internal fun LanBlockedNote() {
    val ctx = LocalContext.current
    Note(tr("Local network blocked: discoverable over Bluetooth only. Permissions › Nearby devices: Allow."), "warn")
    Row(Modifier.padding(bottom = 14.dp)) {
        Primary(tr("Open permissions")) {
            runCatching {
                ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
    }
}

@Composable
private fun ConnectionDoctorCard(core: Core, version: Int) {
    var expanded by remember { mutableStateOf(false) }
    MacCard {
        MacRow(tr("Connection troubleshooter"), first = true, icon = Ico.shield) {
            Secondary(if (expanded) tr("Hide") else tr("Show")) { expanded = !expanded }
        }
        if (expanded) ConnectionDoctorDetails(core, version)
    }
}

@Composable
private fun ConnectionDoctorDetails(core: Core, version: Int) {
    @Suppress("UNUSED_EXPRESSION") version
    val link = core.link
    val selected = if (link.pair == null) link.host?.let { current -> core.hosts().find { it.id == current.id && it.fp == current.fp } } else null
    val close = selected?.let(link::doctorClose)
    val status = when {
        link.pair != null -> tr("Pairing…")
        link.connected -> tr("Connected")
        link.state == "connecting" -> tr("Connecting…")
        link.state == "failed" -> tr("Connection failed")
        core.returning != null -> tr("Reconnecting…")
        else -> tr("Not connected")
    }
    val reason = when (close?.reason) {
        ConnectionCloseReason.LOCAL -> tr("Disconnected here")
        ConnectionCloseReason.INTERRUPTED -> tr("Connection interrupted")
        ConnectionCloseReason.ASLEEP -> tr("Computer asleep")
        ConnectionCloseReason.REPLACED -> tr("Another device took over")
        ConnectionCloseReason.RELEASED -> tr("Computer ended the connection")
        ConnectionCloseReason.BAD_PAIRING -> tr("Pairing no longer accepted")
        ConnectionCloseReason.IDENTITY -> tr("Identity could not be verified")
        ConnectionCloseReason.VERSION -> tr("Different app version")
        ConnectionCloseReason.PAUSED -> tr("Reconnect paused")
        null -> tr("No connection event recorded")
    }
    MacRow(tr("Pairing"), selected?.let { tr("Paired · {name}", "name" to it.name) } ?: tr("No computer selected"))
    MacRow(tr("Connection"), status)
    if (link.connected) {
        MacRow(tr("Transport"), doctorTransport(core))
        MacRow(tr("Round-trip time"), link.rttMs?.let { "$it ms" } ?: tr("No reply measured yet"))
    }
    if (selected != null) {
        val stamp = close?.let { android.text.format.DateFormat.getTimeFormat(LocalContext.current).format(java.util.Date(it.at)) }
        MacRow(tr("Last connection event"), listOfNotNull(reason, stamp).joinToString(" · "))
    }
    MacRow(if (core.screen.viewing && core.screen.videoPlaying) tr("Stream") else tr("Last stream"),
        core.screen.doctorSummary ?: tr("No stream measured on this connection"))
}

// The connected computer's controls, when it has them (an older TwinDesk says nothing: no card).
@Composable
internal fun ComputerCard(core: Core, name: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val c = core.dev.computer ?: return
    // Which TwinDesk the computer runs (its dev.state's app; none: older than 2.5): red when older than this one.
    val theirs = c.optJSONObject("app")?.optString("v").orEmpty()
    val older = theirs.isEmpty() || Updates.compare(theirs, BuildConfig.VERSION_NAME) < 0
    if (older) Note(if (theirs.isEmpty()) tr("{name} runs an older TwinDesk. Update it.", "name" to name)
        else tr("{name}: TwinDesk {theirs}, this phone: {version}. Update {name}.", "name" to name, "theirs" to theirs, "version" to BuildConfig.VERSION_NAME), "warn")
    val can = c.optJSONObject("can") ?: return
    if (can.length() == 0) return
    // What it can do, as tiles; the ones that are on in the accent. Lock is on the hero.
    val ringing = c.optBoolean("ringing")
    val off = tr("Off"); val onText = tr("On")
    val tiles = buildList<@Composable (Modifier) -> Unit> {
        if (can.optBoolean("bluetooth") && c.has("bluetooth")) c.optBoolean("bluetooth").let { on -> add { ActTile(Ico.bluetooth, tr("Bluetooth"), if (on) onText else off, on, it) { core.dev.ask("bluetooth", "on" to !on) } } }
        if (can.optBoolean("dnd") && c.has("dnd")) c.optBoolean("dnd").let { on -> add { ActTile(Ico.dnd, tr("Do not disturb"), if (on) onText else off, on, it) { core.dev.ask("dnd", "on" to !on) } } }
        if (can.optBoolean("sleep")) add { ActTile(Ico.sleep, tr("Sleep"), name, false, it) { core.dev.ask("sleep") } }
        if (can.optBoolean("ring")) add { ActTile(Ico.bell, if (ringing) tr("Stop") else tr("Ring"), name, ringing, it) { core.dev.ask(if (ringing) "ringStop" else "ring") } }
    }
    MacCard(tr("Quick actions"), plain = true, action = { Text("TwinDesk " + theirs.ifEmpty { tr("Older") }, color = if (older) pal.bad else pal.faint, fontSize = 12.sp, modifier = Modifier.padding(end = 6.dp)) }) {
        androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
            val cols = if (maxWidth >= 640.dp) tiles.size.coerceIn(1, 4) else 2
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (row in tiles.chunked(cols)) Row(Modifier.height(androidx.compose.foundation.layout.IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (t in row) t(Modifier.weight(1f).fillMaxHeight())
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        if (can.optBoolean("volume") && c.has("volume")) {
            Spacer(Modifier.height(10.dp))
            LevelBar(Ico.audio, tr("Volume"), c.optDouble("volume").toFloat()) { core.dev.ask("volume", "level" to it.toDouble()) }
        }
    }
}

// Biometric unlock on Overview: Unlock while the computer is locked, and the prompt for what it asks.
@Composable
internal fun UnlockCard(core: Core, name: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value
    val u = core.unlock
    val act = LocalContext.current as? Activity
    val p = u.pending
    LaunchedEffect(p) { if (p != null && act != null) u.prompt(act) }
    val s = u.state
    // Off on this phone: the computer still says whether it lets phones unlock it; then Turn on is offered here.
    if (!u.on) {
        if (s == null || !s.on || !u.supported()) return
        MacCard(tr("Biometric unlock")) {
            MacRow(name, tr("Unlock {computer} with your fingerprint", "computer" to name), true) {
                ChipButton({ u.on = true }, Modifier) { Text(tr("Turn on"), color = pal.text, maxLines = 1) }
            }
        }
        return
    }
    // Turned on here, connected, and the computer says nothing of it: it isn't TwinDesk Professional.
    if (s == null) {
        if (!u.connected) return
        MacCard(tr("Biometric unlock")) {
            MacRow(name, tr("Requires TwinDesk Professional (free)"), true)
        }
        return
    }
    val line = u.note
    if (!s.set && !s.on && line.isEmpty()) return
    MacCard(tr("Biometric unlock")) {
        // Allowed there but not added yet: where to add it.
        if (!s.set) MacRow(name, tr("Computer: Phone unlock › Add a device"), true)
        // Added: Unlock is always here while the computer allows it (it does nothing while unlocked).
        else MacRow(name, when {
            !s.on -> tr(s.off.ifEmpty { "Not available right now" })
            s.locked -> tr("Locked")
            else -> tr("Unlocked")
        }, true) {
            if (s.on) ChipButton({ u.want() }, Modifier) { Text(tr("Unlock"), color = pal.text, maxLines = 1) }
        }
        if (line.isNotEmpty()) Text(line, color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    }
}

// TwinDesk's own Scan QR code: Google's code scanner where the build and the phone have it (no
// camera permission here, QrScan.kt), else the camera app (it opens twindesk:// links too: QrActivity).
fun scanQr(ctx: android.content.Context) {
    val ok = runCatching<Boolean> {
        QrScan.start(ctx,
            { code -> if (!QrActivity.open(ctx, code)) android.widget.Toast.makeText(ctx, tr("That isn’t a TwinDesk pairing code"), android.widget.Toast.LENGTH_SHORT).show() },
            { openCamera(ctx) })
    }.getOrDefault(false)
    if (!ok) openCamera(ctx)
}

private fun openCamera(ctx: android.content.Context) {
    android.widget.Toast.makeText(ctx, tr("Scan it with the Camera app to open TwinDesk"), android.widget.Toast.LENGTH_LONG).show()
    runCatching { ctx.startActivity(Intent(android.provider.MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

// Bluetooth with computers (Overview and General, as on the computers): for one that isn't on this
// network. Off by itself while the session is on the same Wi-Fi, on again when that drops (Core.bleTick).
@Composable
private fun BleSwitch(core: Core, askHint: String, first: Boolean = false, revision: Int = 0, icon: ImageVector? = null) {
    @Suppress("UNUSED_EXPRESSION") revision // General also refreshes after system Settings
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val ctx = LocalContext.current
    val name = them(core)
    val link = core.link
    val allowed = (Ble.permissions() + BleServe.permissions() + Direct.permission()).all { ctx.checkSelfPermission(it) == android.content.pm.PackageManager.PERMISSION_GRANTED }
    SwitchRow(tr("Bluetooth with computers"), when {
        !core.bleOn -> tr("Off: only computers on this network or on USB")
        !core.ble.radioOn -> tr("Bluetooth is off on this device")
        !allowed -> askHint
        core.bleWifiOff && link.connected && core.net.via == "Wi-Fi" -> tr("Paused on the same Wi-Fi as {name}", "name" to name)
        else -> tr("Off-network fallback. Files and screens use Wi-Fi Direct", "name" to name)
    }, core.bleOn, first = first, icon = icon) { core.store.setFlag("ble", it); core.changed() }
}

@Composable
private fun Device(name: String, phone: Boolean, modifier: Modifier) {
    val k = if (LocalConfiguration.current.screenWidthDp >= 600) 1f else 0.72f // smaller drawings on a phone
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        if (phone) Box(Modifier.width((34 * k).dp).height((60 * k).dp).clip(RoundedCornerShape(8.dp)).border(3.dp, pal.text.copy(alpha = 0.85f), RoundedCornerShape(8.dp)))
        else Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.width((84 * k).dp).height((54 * k).dp).clip(RoundedCornerShape(6.dp)).border(3.dp, pal.text.copy(alpha = 0.85f), RoundedCornerShape(6.dp)))
            Box(Modifier.padding(top = 3.dp).width((104 * k).dp).height(5.dp).clip(RoundedCornerShape(bottomStart = 6.dp, bottomEnd = 6.dp)).background(pal.text.copy(alpha = 0.85f)))
        }
        Text(name, fontWeight = FontWeight.SemiBold, color = pal.text, fontSize = 13.sp, maxLines = 2, lineHeight = 16.sp, textAlign = TextAlign.Center, overflow = TextOverflow.Ellipsis,
            softWrap = name.contains(' '), modifier = Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp))
    }
}

// ---- Wi-Fi Direct ----

// Over Bluetooth, a page that needs Wi-Fi says so and offers the way there (the Overview's
// Connect with Wi-Fi Direct): the page itself stays as it is.
@Composable
private fun WifiGate(core: Core, what: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    if (core.host == null || !core.link.ble) return
    val n = core.net
    val moving = n.state in listOf("asking", "hosting", "joining")
    Note(
        when {
            moving -> tr("{what} requires Wi-Fi Direct. Connecting…", "what" to what)
            n.state == "failed" -> tr("{what} requires Wi-Fi Direct. {error}", "what" to what, "error" to (n.error.ifEmpty { tr("Wi-Fi Direct couldn’t start") }))
            else -> tr("{what} requires Wi-Fi or Wi-Fi Direct.", "what" to what)
        },
        "warn",
    )
    if (!moving) Row(Modifier.padding(bottom = 14.dp)) {
        Primary(if (n.state == "failed") tr("Try again") else tr("Connect with Wi-Fi Direct")) { core.net.need("user"); core.changed() }
    }
}

// ---- Calls, Messages, Photos, File access (on the computer, from this phone: Hub.kt) ----

// The top of each: the switch (the computer keeps it), and what's missing here, with Allow.
@Composable
private fun HubHead(core: Core, v: Int, what: String, title: String, desc: String): Boolean {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val hub = core.hub
    val name = them(core)
    val perm = hub.perm(what)
    val on = hub.on(what)
    val scene = if (what == "files") "pfiles" else what
    PageHead(title, desc, if (core.host != null && hub.peer && perm != "none") on else null) {
        hub.set(what, it)
        if (it && perm != "ok") hub.askHere(what)
    }
    if (core.host == null) { NotConnected(core, v, scene); return false }
    if (!hub.peer) { Note(tr("Update TwinDesk on {name} to use {title}.", "name" to name, "title" to title), "warn"); return false }
    when {
        perm == "none" && what == "files" -> Note(tr("Requires Android 11. ADB mount still works.", "name" to name), "warn")
        perm == "none" -> Note(tr("{title} requires the full version. Install it from {name} › Phone.", "title" to title, "name" to name), "warn")
        !on -> FeatureCard(scene, tr("Off"), tr("Off. Turn it on on this phone or on {name}.", "name" to name))
        perm == "ask" -> {
            Note(
                when (what) {
                    "files" -> tr("Requires All files access.", "name" to name)
                    "media" -> tr("Requires photos and videos access.", "name" to name)
                    else -> tr("{title} requires {count} permissions.", "title" to title, "count" to Hub.wanted(what).size)
                },
                "warn",
            )
            Row(Modifier.padding(bottom = 14.dp)) { Primary(tr("Allow")) { hub.askHere(what) } }
        }
        perm == "partial" -> {
            Note(if (what == "media") tr("Selected photos only.", "name" to name) else tr("Some {title} features need more permissions.", "title" to title))
            Row(Modifier.padding(bottom = 14.dp)) { Secondary(tr("Allow more")) { hub.askHere(what) } }
        }
        else -> Note(tr("On. {title} from this phone is available on {name}.", "title" to title, "name" to name))
    }
    return on && perm != "none"
}

@Composable
private fun CallsPage(core: Core, v: Int) {
    val name = them(core)
    if (!HubHead(core, v, "calls", tr("Calls"), tr("Answer, make and end calls on {name}.", "name" to them(core)))) return
    MacCard(tr("On {name}", "name" to name)) {
        MacRow(tr("Answer and decline"), tr("Shows incoming calls on {name}", "name" to name), first = true)
        MacRow(tr("Make calls"), tr("Keypad, contacts and recents on {name}", "name" to name))
    }
    // The computer as this phone's headset: paired over classic Bluetooth by the person, in Bluetooth
    // settings (TwinDesk doesn't pair them itself). Forget at the bottom.
    val hub = core.hub
    if (hub.btAudio) MacCard(tr("Sound on {name}", "name" to name)) {
        val bt = hub.btState()
        val allowed = bt.optBoolean("allowed", true)
        val bonded = bt.optBoolean("bonded")
        MacRow(
            tr("Bluetooth"),
            when {
                !allowed -> tr("Requires Nearby devices permission", "name" to name)
                !bt.optBoolean("radio", true) -> tr("Bluetooth is off on this phone")
                bt.optBoolean("bonding") -> tr("Pairing… Confirm the code on both devices")
                bt.optBoolean("forget") -> tr("Forget {name} in Bluetooth settings, then pair again", "name" to name)
                bonded -> tr("Paired with {name}. Call audio available.", "name" to name)
                bt.optBoolean("le") -> tr("Bluetooth LE only: no call audio. Forget and pair again.")
                !hub.btKnown -> tr("Waiting for {name}…", "name" to name)
                else -> tr("Not paired with {name} over Bluetooth.", "name" to name)
            },
            first = true,
        ) {
            if (!allowed) Primary(tr("Allow")) { hub.askHere("bt") }
            else if (hub.btKnown && !bonded && !bt.optBoolean("bonding")) Secondary(tr("Open Bluetooth settings")) { hub.btSettings() }
        }
        var sure by remember { mutableStateOf(false) }
        MacRow(tr("Forget"), tr("Removes the Bluetooth pairing with {name}", "name" to name)) {
            TextButton(onClick = { if (sure) { sure = false; hub.forgetBt() } else { sure = true } }) { Text(if (sure) "Forget?" else tr("Forget"), color = pal.bad) }
        }
    }
}

@Composable
private fun MessagesPage(core: Core, v: Int) {
    val name = them(core)
    if (!HubHead(core, v, "messages", tr("Messages"), tr("Read and send text messages on {name}.", "name" to them(core)))) return
    MacCard(tr("On {name}", "name" to name)) {
        MacRow(tr("Conversations"), tr("Texts and MMS pictures in Messages on {name}", "name" to name), first = true)
        MacRow(tr("New texts"), tr("Shown as a badge in Messages on {name}", "name" to name))
    }
}

@Composable
private fun PhotosPage(core: Core, v: Int) {
    val name = them(core)
    WifiGate(core, tr("Photos on {name}", "name" to name))
    if (!HubHead(core, v, "media", tr("Photos"), tr("This phone’s photos and videos on {name}.", "name" to them(core)))) return
    MacCard(tr("On {name}", "name" to name)) {
        MacRow(tr("Photos, videos and screenshots"), tr("Newest first, in Photos on {name}", "name" to name), first = true)
        MacRow(tr("Save"), tr("Saved to the Downloads folder on {name}", "name" to name))
        // Photo backup: set on the computer (Photos › settings there), off until it's turned on.
        MacRow(tr("Photo backup"), tr("Selected albums to a folder on {name}. Enable in Photos on {name}.", "name" to name)) {
            if (NewMark.feature(core, "photo-backup")) NewPill()
        }
    }
    LaunchedEffect(Unit) { NewMark.see(core, "photo-backup") }
}

@Composable
private fun FileAccessPage(core: Core, v: Int) {
    val name = them(core)
    WifiGate(core, tr("Phone Files on {name}", "name" to name))
    if (HubHead(core, v, "files", tr("File access"), tr("This phone’s storage on {name}.", "name" to them(core)))) MacCard(tr("On {name}", "name" to name)) {
        MacRow(tr("Phone Files"), tr("Browse, upload, download, rename, delete"), first = true)
        MacRow(tr("Without ADB"), tr("All files access. For ADB, mount it on {name}.", "name" to name))
        MacRow(tr("Connection"), tr("Works over USB, Wi-Fi and Wi-Fi Direct"))
    }
    if (core.host != null) SharedFolders(core, v)
}

// Shared folders, both ways (FolderShare.kt): this phone's in the computer's file manager, the
// computer's in the Files app here.
@Composable
private fun SharedFolders(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val ctx = LocalContext.current
    val sh = core.share
    val name = them(core)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri -> if (uri != null) sh.choose(uri) }
    val ble = core.link.ble
    MacCard(tr("Shared folders")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(
            tr("Share a folder with {name}", "name" to name),
            when {
                !sh.allowed -> tr("Requires All files access")
                ble && sh.on -> tr("{folder}. {name} opens it over Wi-Fi Direct.", "folder" to sh.shown(), "name" to name)
                sh.error.isNotEmpty() -> tr("Couldn’t share: {error}", "error" to sh.error)
                sh.on && sh.serving -> tr("{folder} · Phone Files › Shared folders on {name}", "folder" to sh.shown(), "name" to name)
                else -> sh.shown()
            },
            sh.on, first = true,
        ) {
            sh.setOn(it)
            if (it && !sh.allowed) core.hub.askHere("files")
        }
        MacRow(tr("Folder"), sh.shown()) { Secondary(tr("Choose…")) { pick.launch(null) } }
        val pc = sh.pc
        val pcServe = sh.pcServe
        MacRow(
            tr("{name}’s shared folder", "name" to name),
            when {
                ble && sh.opening -> tr("Connecting with Wi-Fi Direct…")
                ble && sh.pcServe -> tr("Opening connects over Wi-Fi Direct")
                pc != null -> tr("“{name}” in Files and file pickers", "name" to pc.name)
                sh.pcServe -> tr("Opening…")
                else -> tr("A folder on {name} in the Files app", "name" to name)
            },
        ) {
            @Suppress("UNUSED_EXPRESSION") v // the controls lambda is remembered separately
            if (pc != null) Primary(tr("Open")) { openPcShare(ctx) }
            else if (ble && sh.pcServe && !sh.opening) Primary(tr("Open")) { sh.openOverWifi() }
            MacSwitch(pcServe, { sh.setPcServe(it) })
        }
    }
}

// The Files app at the computer's shared folder (its root; else the system's file picker there).
fun openPcShare(ctx: android.content.Context) {
    val root = android.provider.DocumentsContract.buildRootUri(PcShareProvider.authority(ctx), PcShareProvider.ROOT)
    val doc = android.provider.DocumentsContract.buildDocumentUri(PcShareProvider.authority(ctx), "/")
    val tries = listOf(
        Intent(Intent.ACTION_VIEW).setDataAndType(root, "vnd.android.document/root"),
        Intent(Intent.ACTION_VIEW).setDataAndType(doc, android.provider.DocumentsContract.Document.MIME_TYPE_DIR),
        Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI, doc),
    )
    for (i in tries) if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)) }.isSuccess) return
}

// ---- Screen ----

// This device's camera on the computer (its Camera tab: phoneview.js openCamera, over wireless
// debugging): its picture in TwinDesk there, and with Virtual camera on there, a camera every app
// there can pick ("TwinDesk Camera").
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CameraPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val adb = core.adb
    val cam = adb.camera
    val name = them(core)
    val canShow = adb.paired || adb.known
    var facing by rememberSaveable { mutableStateOf("back") }
    val shown = if (cam.on) cam.facing ?: facing else facing
    PageHead(
        tr("Camera"),
        tr("This camera on {name}.", "name" to name),
        master = if (host != null && (canShow || cam.on)) cam.on else null,
        onMaster = { adb.cameraOnComputer(it, facing) },
    )
    if (host == null) return NotConnected(core, v, "camera")
    MacCard(tr("This camera on {name}", "name" to name)) {
        MacRow(
            tr("Camera"),
            if (cam.on) tr("Switching may take a moment") else tr("Camera used when starting"),
            first = true,
        ) {
            Choice(listOf("back" to tr("camera|Back"), "front" to tr("camera|Front")), shown) { facing = it; if (cam.on) adb.cameraOnComputer(true, it) }
        }
        MacRow(
            tr("On {name}", "name" to name),
            when {
                !canShow -> tr("Requires wireless debugging.")
                cam.error.isNotEmpty() -> tr("Stopped: {error}", "error" to cam.error)
                cam.on && cam.virtual -> tr("Available as “TwinDesk Camera”.")
                cam.on -> tr("On TwinDesk’s Camera page. Virtual camera for other apps.")
                else -> tr("Off")
            },
        )
    }
    Note(
        if (cam.virtual) tr("Virtual camera on: “TwinDesk Camera” on {name}.", "name" to name)
        else tr("For other apps: Virtual camera on {name} › Camera.", "name" to name),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ScreenPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val s = core.screen
    val ctx = LocalContext.current
    val name = them(core)
    PageHead(tr("Screen"), tr("Mirror or extend {name}.", "name" to name))
    if (host == null) return NotConnected(core, v, "share")
    // The other way round: this device's screen in a window on the computer, over wireless debugging.
    // Paired now or before: the computer brings it back by itself (on Bluetooth, onto Wi-Fi first).
    val adb = core.adb
    val canShow = adb.paired || adb.known
    val viewed = adb.viewed
    val sharing = s.sharing
    val mode = s.mode
    val displays = s.displays
    val displayId = s.displayId
    val res = core.sync.value("res")
    MacCard(tr("This screen on {name}", "name" to name)) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        MacRow(
            tr("Show this screen on {name}", "name" to name),
            when {
                !canShow -> tr("Requires wireless debugging.")
                adb.viewed -> tr("This device’s windows are open on {name}", "name" to name)
                else -> tr("Window with mouse and keyboard control")
            },
            first = true,
        ) {
            if (viewed) Secondary(tr("Close")) { adb.showOnComputer(false) }
            Button(onClick = { adb.showOnComputer(true) }, enabled = canShow, colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = pal.onAccent), shape = RoundedCornerShape(50)) { Text(tr("Show")) }
        }
    }
    Note(
        when {
            !s.sharing -> tr("{name} isn’t sharing its screen.", "name" to name)
            s.mode == "extend" -> tr("Extended display for {name}.", "name" to name)
            else -> tr("{name} is mirroring its screen.", "name" to name)
        },
    )
    MacCard {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        MacRow(tr("Show {name}’s screen", "name" to name), tr("Full screen. Top handle: display and keyboard."), first = true) {
            Primary(tr("Open")) { ctx.startActivity(Intent(ctx, ViewerActivity::class.java)) }
        }
        if (s.remote) {
            MacRow(tr("Mode"), tr("Second display for {name}", "name" to name)) {
                // A phone: Mirror and Extend across the row's width, under the label.
                val at = if (!sharing) null else if (mode == "mirror" || (mode == "custom" && displayId.isNotEmpty())) "mirror" else if (mode == "extend") "extend" else null
                Choice(listOf("mirror" to tr("Mirror"), "extend" to tr("Extend")), at, fill = LocalConfiguration.current.screenWidthDp < 600) { if (it != at) s.control(share = true, mode = it) }
            }
            if (displays.size > 1) MacRow(tr("Display"), tr("Mirror one screen of {name}", "name" to name)) {
                MacDisplayPick(displays, if (sharing && mode != "extend") displayId else "") { s.pickDisplay(it) }
            }
        } else MacRow(tr("Mode"), tr("Managed from {name}", "name" to name))
        if (s.sharing && s.remote) MacRow(tr("Sharing"), "") { Secondary(tr("Stop")) { s.control(share = false) } }
    }
    MacCard(tr("Touch")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val pad = core.store.flag("screen.touchpad", true)
        SwitchRow(tr("Touchpad"), tr("Relative movement. Off: absolute."), pad, first = true) { s.setOpt("screen.touchpad", it) }
        if (pad) {
            MacRow(tr("Slide"), tr("Moves the pointer"))
            MacRow(tr("Tap"), if (core.remote.tapClick) tr("Clicks") else tr("No action (Tap to click is off in Remote)"))
            MacRow(tr("Touch and hold"), tr("Right-click"))
            MacRow(tr("Two fingers"), tr("Scrolls"))
            MacRow(tr("Zoom"), tr("Pinch to zoom, three fingers to pan."))
            MacRow(tr("Drag"), tr("Zoomed: hold, then slide to drag."))
        } else {
            MacRow(tr("Tap"), tr("Clicks"))
            MacRow(tr("Touch and hold"), tr("Right-click"))
            MacRow(tr("Drag"), tr("Select or move windows"))
            MacRow(tr("Two fingers"), tr("Scrolls"))
        }
        SwitchRow(tr("On-screen mouse"), tr("Lies beside the pointer, with two buttons and a wheel. Slide it to move the pointer."), core.store.flag("screen.mouse", false)) { s.setOpt("screen.mouse", it) }
        SwitchRow(tr("Keyboard for text fields"), tr("Comes up by itself when you tap a text field. Needs TwinDesk 4 on {name}.", "name" to name), core.store.flag("screen.autoKeyboard", false)) { s.setOpt("screen.autoKeyboard", it) }
        if (!s.inputOn) MacRow(tr("Input is off"), tr("Input refused. Share screen › Receive input on {name}.", "name" to name))
    }
    MacCard(tr("Gamepad")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val r = core.remote
        SwitchRow(tr("On-screen gamepad"), tr("Your Remote gamepad, with its layout and keys, over the computer’s screen"), r.overScreen, first = true) { r.setOverScreen(it) }
        if (r.overScreen) MacRow(tr("Opacity")) {
            MacSlider(r.overOpacity.toFloat(), 10f..100f, 17, { "${kotlin.math.round(it).toInt()}%" }) { r.setOverOpacity(kotlin.math.round(it).toInt()) }
        }
    }
    MacCard(tr("Stylus")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Pen"), tr("Pressure, tilt, eraser, side button. Palm rejection. Off: stylus as mouse.", "name" to name), core.store.flag("screen.pen", true), first = true) { s.setOpt("screen.pen", it) }
        SwitchRow(tr("Fast writing"), tr("Lower latency, may drop points. Off for drawing and handwriting.", "name" to name), core.store.flag("screen.penFast", false), enabled = core.store.flag("screen.pen", true)) { s.setOpt("screen.penFast", it) }
    }
    MacCard(tr("Playback")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        // The same setting as Share screen › Resolution on the computer (pair.sync "res"): either side changes both.
        MacRow(tr("Resolution"), tr("Share screen › Resolution on {name}", "name" to name), first = true) {
            Choice(listOf(1080 to "1080p", 1440 to "1440p", 2160 to "4K", 0 to tr("Full")), res.toIntOrNull(), fill = LocalConfiguration.current.screenWidthDp < 600) { core.sync.setValue("res", it) }
        }
        if (TdNative.there) MacRow(tr("Stream"), tr("TdStream is the fastest. Where it can’t get through, WebRTC takes over.")) {
            Choice(listOf(false to "TdStream", true to "WebRTC"), s.webrtc, fill = LocalConfiguration.current.screenWidthDp < 600) { s.setWebrtc(it) }
        }
        SwitchRow(tr("{name}’s sound with the screen", "name" to name), tr("When {name} shares audio with its screen", "name" to name), core.store.flag("screen.sound", false)) { s.setOpt("screen.sound", it) }
        SwitchRow(tr("Smooth motion"), tr("Smoother, about one frame of delay"), core.store.flag("screen.smooth", false)) { s.setOpt("screen.smooth", it) }
    }
}

// ---- Cursor ----

@Composable
private fun CursorPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val name = them(core)
    val me = core.store.deviceName
    // Over Bluetooth (pair.sync "ble", the computer's kvm.js): off, nothing crosses while the session runs through Bluetooth.
    val paused = core.link.ble && core.sync.value("ble") == "false"
    val shared = core.kvm.linked && core.sync.get("cursor", "in") && !paused
    val via = core.input.via
    var settings by rememberSaveable { mutableStateOf(false) }
    androidx.activity.compose.BackHandler(enabled = settings) { settings = false }
    if (settings && host != null) {
        BackHead(tr("Cursor")) { settings = false }
        return CursorSettings(core, v)
    }
    PageHead(tr("Cursor"), tr("Push the pointer past {name}’s screen edge.", "name" to name), if (host != null) shared else null, onGear = if (host != null) ({ settings = true }) else null) {
        // Through Bluetooth, with cursor sharing on, the switch is Over Bluetooth: off there leaves it on for Wi-Fi.
        if (core.link.ble && core.kvm.linked && core.sync.get("cursor", "in")) core.sync.setValue("ble", it)
        else {
            if (it && !core.sync.get("cursor", "in")) core.sync.set("cursor", "in", true)
            if (it && core.link.ble) core.sync.setValue("ble", true)
            core.kvm.setLinked(it)
        }
    }
    if (host == null) return NotConnected(core, v, "cursor")
    // Accessibility (chosen, or a session on Bluetooth): no wireless debugging needed, only the service.
    // ADB reached without wireless debugging (its TCP mode, on a direct Wi-Fi link) counts as there.
    val adbOn = core.adb.wifiDebugging || core.adb.paired
    val viaPhone = core.input.via == "phone" || (core.input.via == "auto" || core.link.ble) && !adbOn
    val adbMissing = !viaPhone && !adbOn
    Note(
        when {
            viaPhone && !core.input.supported -> tr("Accessibility isn’t in this build. Use wireless debugging, or the full version from {name} › Phone.", "name" to name)
            viaPhone && !core.input.on -> tr("Requires TwinDesk’s Accessibility service.", "name" to name)
            adbMissing -> tr("Wireless debugging off. Or use Limited.", "name" to name)
            !core.pointer.allowed -> tr("Requires General › Show the pointer.", "name" to name)
            !core.kvm.linked -> tr("Cursor sharing off. Double-tap {hotkey} on {name}.", "hotkey" to core.kvm.hotkey, "name" to name)
            paused -> tr("Paused over Bluetooth. Resumes on Wi-Fi, or double-tap {hotkey} on {name}.", "hotkey" to core.kvm.hotkey, "name" to name)
            else -> tr("Push the pointer past {name}’s screen edge. Double-tap {hotkey} to return.", "name" to name, "hotkey" to core.kvm.hotkey)
        },
        if (adbMissing || viaPhone && !core.input.on || !core.pointer.allowed) "warn" else "info",
    )
    if (viaPhone && !core.input.supported) Row(Modifier.padding(bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!adbOn) Primary(tr("Turn on wireless debugging")) { core.adb.turnOn() }
        if (core.adb.setupNeeded) Secondary(tr("Set up")) { Guide.open.value = true }
    }
    else if (viaPhone && !core.input.on) Row(Modifier.padding(bottom = 14.dp)) { Primary(tr("Allow")) { core.input.openSettings() } }
    else if (adbMissing || !viaPhone && core.adb.setupNeeded) Row(Modifier.padding(bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (adbMissing) Primary(tr("Turn on wireless debugging")) { core.adb.turnOn() }
        if (core.adb.setupNeeded) Secondary(tr("Set up")) { Guide.open.value = true }
    }
    // How the pointer gets onto this screen: a card each, with what it means.
    Text(tr("Control method"), color = pal.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, bottom = 8.dp))
    OptionCards(listOf(
        Option("auto", Ico.rezume, tr("Auto"), meaning(if (adbOn && !core.link.ble) tr("Auto: Full (ADB), wireless debugging is on") else tr("Auto: Limited until wireless debugging is on"))),
        Option("adb", Ico.cursor, tr("Full (ADB)"), meaning(tr("Full: wireless debugging. Limited over Bluetooth."))),
        Option("phone", Ico.phone, tr("Limited"), meaning(tr("Limited: Accessibility, any transport, no developer options"))),
    ), via) { core.input.setVia(it); core.changed() }
    MacCard(tr("Where {name} is", "name" to name)) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        LayoutPicker(me, name, core.kvm.macSide) { core.kvm.setMacSide(it) }
    }
}

// “Auto: what it does”, under a card that already says Auto.
private fun meaning(s: String): String = s.split(':', '：', limit = 2).last().trim().replaceFirstChar { it.uppercase() }

// The gear on Cursor.
@Composable
private fun CursorSettings(core: Core, v: Int) {
    val name = them(core)
    val me = core.store.deviceName
    MacCard {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(name, false, me, true)
        SwitchRow(tr("Use {name}’s mouse and keyboard on {me}", "name" to name, "me" to me), tr("Move the pointer past the edge of the screen"), core.sync.get("cursor", "in"), first = true) { core.sync.set("cursor", "in", it) }
    }
    MacCard(tr("Pointer")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val speed = core.sync.value("speed").toFloatOrNull() ?: 1f
        MacRow(tr("Pointer speed"), "", first = true) {
            MacSlider(speed, 0.25f..4f, 14, { "%.2f×".format(it) }) { v ->
                val steps = listOf(0.25f, 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f, 3.5f, 4f)
                val snapped = steps.minBy { kotlin.math.abs(it - v) }
                core.sync.setValue("speed", if (snapped % 1f == 0f) snapped.toInt() else snapped)
            }
        }
        SwitchRow(tr("Reverse scrolling"), tr("Invert the scroll direction on this device"), core.sync.value("reverseScroll") == "true") { core.sync.setValue("reverseScroll", it) }
        MacRow(tr("Right-click"), tr("Back"))
        MacRow(tr("Middle click"), tr("Home"))
        // Without the Accessibility service the arrow is an app's overlay: Android draws it under the
        // notification shade and hides it on the lock screen (#261). The service's window is above both.
        if (core.input.supported && InputService.running == null) {
            MacRow(tr("Pointer over the lock screen"), tr("Lock screen and notification shade need the Accessibility service")) {
                Primary(tr("Allow")) { core.input.openSettings() }
            }
        }
    }
    MacCard(tr("Not on the same network")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Over Bluetooth"), tr("Over Bluetooth off-network, at a lower rate. Off: pauses until Wi-Fi.", "name" to name),
            core.sync.value("ble") != "false", first = true) { core.sync.setValue("ble", it) }
    }
}

// ---- Keyboard ----

@Composable
private fun KeyboardPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val name = them(core)
    val me = core.store.deviceName
    val on = core.sync.value("keyboard") == "true"
    PageHead(tr("Keyboard"), tr("Type on whichever device the pointer is on."), if (host != null) on else null) { core.sync.setValue("keyboard", it) }
    if (host == null) return NotConnected(core, v, "keyboard")
    Note(if (on) tr("{name}’s keyboard types here while its pointer is here.", "name" to name) else tr("Keyboard sharing off. Pointer only."))
    MacCard(tr("Hotkey")) {
        MacRow(core.kvm.hotkey, tr("Double-tap on {name} toggles cursor sharing.", "name" to name), first = true)
    }
    MacCard {
        DirHead(name, false, me, true)
        MacRow(tr("Shortcuts"), tr("⌘ works as Ctrl, so ⌘C copies and ⌘V pastes"), first = true)
        MacRow(tr("Typing"), tr("Raw keys, any layout"))
    }
    MacCard(tr("On-screen keyboard")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        if (core.input.supported) {
            SwitchRow(tr("Hide the on-screen keyboard"), tr("While {name} is connected. Requires the Accessibility service.", "name" to name),
                core.input.hideSoftKeyboard, first = true, enabled = InputService.running != null || core.input.hideSoftKeyboard) { core.input.setHideSoftKeyboard(it) }
            if (InputService.running == null) MacRow(tr("Accessibility"), tr("Requires TwinDesk’s Accessibility service")) { Primary(tr("Allow")) { core.input.openSettings() } }
        } else MacRow(tr("Hide the on-screen keyboard"), tr("Settings › Keyboard › Show on-screen keyboard: off. Or Type as a hardware keyboard on {name}.", "name" to name), first = true)
    }
    MacCard(tr("In the screen view")) {
        MacRow(tr("{name}’s screen here", "name" to name), tr("A keyboard on this device types on {name}.", "name" to name), first = true)
    }
}

// ---- Remote ----

@Composable
private fun RezumeSteps() = MacCard(tr("How it works")) {
    Column(Modifier.padding(vertical = 8.dp)) {
        Step(1, tr("Open a web page, document or app on one device."))
        Step(2, tr("The other device offers it in a notification."))
        Step(3, tr("Tap it to go on where you left off."))
    }
}

// ReZume (Rezume.kt): the computer's tab or document here, this phone's tab or app there.
@Composable
private fun RezumePage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val r = core.rezume
    val ctx = LocalContext.current
    val name = them(core)
    PageHead("ReZume", tr("Continue web pages, documents and apps across devices.", "name" to name), r.on) { r.set("on", it) }
    if (!r.on) { FeatureCard("rezume", tr("Off")); return RezumeSteps() }
    if (core.host == null) return NotConnected(core, v, "rezume")
    FeatureCard("rezume")
    val o = r.incoming
    if (o != null) MacCard(tr("Continue from {name}", "name" to name)) {
        MacRow(o.title, if (o.kind == "web") (android.net.Uri.parse(o.url).host ?: o.url) else o.name, first = true) {
            Primary(tr("Open")) { r.take(o, ctx) }
            Spacer(Modifier.width(8.dp))
            Secondary(tr("Dismiss")) { r.dismiss() }
        }
    }
    val p = r.peer
    Note(when {
        p == null -> tr("Not available on {name}. Update TwinDesk there.", "name" to name)
        !p.optBoolean("on") -> tr("Off on {name}.", "name" to name)
        InputService.running == null && core.adb.wifiDebugging -> tr("Ready. Apps via wireless debugging; web pages need the Accessibility service.", "name" to name)
        InputService.running == null -> tr("Receiving only. Sending needs Accessibility (pages) or wireless debugging (apps).", "name" to name)
        r.offered.isNotEmpty() -> tr("Offered to {name}: {offered}", "name" to name, "offered" to r.offered)
        else -> "Ready."
    }, if (p == null || !p.optBoolean("on")) "warn" else "info")
    if (r.message.isNotEmpty()) Note(r.message)
    RezumeSteps()
    if (InputService.running == null) MacCard {
        MacRow(tr("Accessibility"), tr("Active app and browser address only"), first = true, icon = Ico.shield) {
            Secondary(tr("Open settings")) { ctx.startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
    MacCard(tr("Content")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Web pages"), tr("Active tab in Chrome, Firefox, Edge, Samsung Internet, Brave, Opera, Vivaldi, DuckDuckGo"), r.opt("web"), first = true, icon = Ico.link) { r.set("web", it) }
        SwitchRow(tr("Documents"), tr("Active document on {name}", "name" to name), r.opt("docs"), icon = Ico.files) { r.set("docs", it) }
        SwitchRow(tr("Apps"), tr("Active app on {name} in a window. Requires wireless debugging.", "name" to name), r.opt("apps"), icon = Ico.apps) { r.set("apps", it) }
    }
    MacCard(tr("Sharing")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Send from this device"), tr("{name} can continue what you’re using", "name" to name), r.opt("send"), first = true, icon = Ico.send) { r.set("send", it) }
        SwitchRow(tr("Take {name}’s", "name" to name), tr("Receive from {name}", "name" to name), r.opt("receive"), icon = Ico.display) { r.set("receive", it) }
        SwitchRow(tr("Open received items automatically"), tr("Opens items from {name} directly. Requires Display over other apps.", "name" to name), r.opt("push"), icon = Ico.rezume) { r.set("push", it) }
    }
    MacCard(tr("Items from {name}", "name" to name)) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(tr("Show a notification"), tr("Silent, replaced by the next"), r.opt("notify"), first = true, icon = Ico.bell) { r.set("notify", it) }
    }
    Note(tr("Share a link to “Open on computer”.", "name" to name))
}

@Composable
private fun RemotePage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val r = core.remote
    val ctx = LocalContext.current
    val name = them(core)
    val me = core.store.deviceName
    PageHead(tr("Remote"), tr("Touchpad, keyboard, air mouse, presenter, gamepad, voice typing.", "name" to name))
    if (core.host == null) {
        NotConnected(core, v, "remote")
        return BtPadCard(core) // works without TwinDesk on the computer
    }
    if (r.unsupported) Note(tr("Remote not supported on {name}. Update TwinDesk.", "name" to name), "warn")
    else if (r.allowed == false) Note(r.why.ifEmpty { tr("Input refused. Turn on Remote on {name}.", "name" to name) }, "warn")
    val open = { mode: String -> ctx.startActivity(Intent(ctx, RemoteActivity::class.java).putExtra("mode", mode)) }
    MacCard {
        MacRow(tr("Touchpad and keyboard"), tr("Tap to click, hold to right-click, two fingers to scroll. Keyboard and media keys."), first = true) {
            Primary(tr("Open")) { open("pad") }
        }
        MacRow(tr("Gamepad"), tr("Landscape. Left stick: WASD, right stick: mouse. Remap with Keys.")) {
            Primary(tr("Open")) { open("gamepad") }
        }
        MacRow(tr("Voice typing"), tr("Keyboard voice typing, typed live on {name}.", "name" to name)) {
            Primary(tr("Open")) { open("voice") }
        }
        MacRow(tr("Air mouse"), tr("Hold and point to move. Tap to click, hold Left click to drag, slide to scroll.")) {
            Primary(tr("Open")) { open("air") }
        }
        MacRow(tr("Presentation"), tr("PowerPoint, Keynote, Google Slides, PDF. Next and Previous (or volume keys), Start, Black screen, Hold to point.")) {
            Primary(tr("Open")) { open("present") }
        }
    }
    MacCard(tr("Touchpad")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        val speed = r.speed
        MacRow(tr("Pointer speed"), tr("Also the gamepad’s right stick and the touchpad"), first = true) {
            MacSlider(speed, 0.3f..3f, 0, { "%.1f×".format(java.util.Locale.ROOT, it) }) { r.setSpeed(it) }
        }
        SwitchRow(tr("Tap to click"), tr("Off: click buttons only."), r.tapClick) { r.setTapClick(it) }
        SwitchRow(tr("Reverse touchpad scrolling"), tr("Fingers down scroll down, like a wheel"), r.flipScroll) { r.setFlipScroll(it) }
        SwitchRow(tr("Smooth motion"), tr("Smoother, about one frame of delay", "name" to name), r.smooth) { r.setSmooth(it) }
    }
    BtPadCard(core)
    Note(
        when {
            core.link.wired -> tr("USB. Lowest latency.")
            core.link.ble -> tr("Bluetooth: ~30 Hz. Wi-Fi or USB is faster.")
            else -> tr("Latency shown at the top. USB is fastest.")
        },
    )
}

// As a Bluetooth gamepad (BtPad.kt): any computer, the Mac too, no driver and no TwinDesk there.
@Composable
private fun BtPadCard(core: Core) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val ctx = LocalContext.current
    val made = core.btPadMade
    val on = core.store.flag("remote.btpad", false)
    val pad = if (made || on) core.btPad else null
    LaunchedEffect(on) { if (on) core.btPad.start() }
    val findable = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { core.changed() }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { got ->
        if (got.values.all { it }) { core.btPad.setOn(true); findable.launch(core.btPad.discoverableIntent()) }
        else ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
    }
    val state = pad?.state ?: "off"
    MacCard(tr("As a Bluetooth gamepad")) {
        SwitchRow(tr("As a Bluetooth gamepad"), tr("Bluetooth HID controller, no drivers. ") +
            tr("Xbox-only games on Windows: use Real gamepad."), on, first = true) { v ->
            if (!v) core.btPad.setOn(false)
            else if (!core.btPad.allowed()) ask.launch(BtPad.permissions())
            else { core.btPad.setOn(true); findable.launch(core.btPad.discoverableIntent()) }
        }
        if (on) {
            MacRow(tr("Status"), when (state) {
                "starting" -> tr("Starting…")
                "unavailable" -> pad?.message ?: ""
                "connected" -> tr("Connected to {hostName}.", "hostName" to pad?.hostName)
                "ready" -> tr("Ready. Waiting for a computer to connect.")
                else -> pad?.message?.ifEmpty { tr("Off") } ?: tr("Off")
            }) { if (state == "connected") Primary(tr("Open")) { ctx.startActivity(Intent(ctx, RemoteActivity::class.java).putExtra("mode", "gamepad")) } }
            if (state == "ready") {
                MacRow(tr("Pair it once"), tr("Computer: Bluetooth › Add device › “{deviceName}”", "deviceName" to core.store.deviceName)) {
                    Secondary(tr("Make discoverable")) { findable.launch(core.btPad.discoverableIntent()) }
                }
            }
        }
    }
}

// ---- Clipboard ----

@Composable
private fun ClipboardPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val name = them(core)
    val me = core.store.deviceName
    val ctx = LocalContext.current
    val clip = core.clip
    val shots = core.shots
    val askPhotos = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted && !shots.canRead) ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
        core.changed()
    }
    // Laid out as on the computers (Feed.kt): Share and Receive, what was copied, the gear for the rest.
    val items = core.history.clip().sortedByDescending { it.at }.map { e ->
        FeedItem(e.dir == "out", if (e.dir == "out") tr("Copied here") else name, "", e.text, e.at) { clip.copyAgain(Clip.Item("in", e.text)) }
    }
    FeedPage(
        tr("Clipboard"), tr("Copy on one device and paste on the other."),
        tr("Share") to tr("To {name}", "name" to name), core.sync.get("clipboard", "out"), { core.sync.set("clipboard", "out", it) },
        tr("Receive") to tr("From {name}", "name" to name), core.sync.get("clipboard", "in"), { core.sync.set("clipboard", "in", it) },
        items, tr("Nothing copied yet. Copies on both devices show here."), Ico.clipboard,
        onClear = { core.history.clear("clip"); core.changed() }, onAll = { History.view.value = "clip" },
        notes = { if (core.host == null) NotConnected(core, v, "clipboard") },
        action = if (core.host != null) ({ Text(tr("Send now"), color = pal.accent, fontSize = 14.sp, modifier = Modifier.clickable { core.clip.sendCurrent(true) }) }) else null,
    ) {
        MacCard(tr("Pictures")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            SwitchRow(tr("Pictures"), tr("Up to 10 MB, both ways. Requires Pictures on {name}. Not over Bluetooth.", "name" to name), clip.picturesOn, first = true) { clip.setPictures(it); shots.watch() }
            if (clip.picturesOn && core.host != null && !clip.peerImages) MacRow(tr("Off on {name}", "name" to name), tr("Requires Pictures on {name} (TwinDesk 2.3+)", "name" to name))
            if (clip.picturesOn) {
                SwitchRow(tr("Send screenshots to {name}", "name" to name), tr("To {name}’s clipboard", "name" to name), shots.on) { shots.setOn(it) }
                if (shots.on && !shots.canRead) MacRow(tr("Allow photo access"), tr("TwinDesk only checks for new screenshots")) { Primary(tr("Allow")) { askPhotos.launch(shots.permission) } }
                if (shots.lastSent.isNotEmpty()) MacRow(tr("Last screenshot sent"), shots.lastSent)
            }
        }
        MacCard(tr("While away")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            SwitchRow(tr("Queue copies while away"),
                if (clip.queued > 0) tr("{count} queued for {name}’s Recent", "count" to clip.queued.toString(), "name" to name)
                else tr("Queued while {name} is away, delivered to its Recent", "name" to name),
                clip.queueOn, first = true) { clip.setQueue(it) }
            SwitchRow(tr("Put the latest on the clipboard"), tr("Newest queued copy goes on the clipboard"), clip.queueLatest) { clip.setQueueLatest(it) }
        }
        MacCard(tr("Send now")) {
            MacRow(tr("Send the clipboard now"), tr("Also a Quick Settings tile"), first = true) { Secondary(tr("Send")) { core.clip.sendCurrent(true) } }
        }
        HistoryCard(core, "clip") // History.kt
        @Suppress("UNUSED_EXPRESSION") me
    }
}

// ---- Notifications ----

@Composable
private fun NotificationsPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val name = them(core)
    val ctx = LocalContext.current
    // Read here, outside the card lambdas. Those lambdas are remembered, and their only capture was
    // this same Core, so a switch, a count or an access row stayed put until the page was left.
    val supported = core.notifs.supported
    val access = core.notifs.hasAccess
    val unbound = core.notifs.allowedButUnbound
    val outOn = core.sync.get("notifs", "out")
    val sent = core.notifs.sent
    val hideText = core.store.flag("notifs.hideText", false)
    val paired = core.adb.paired
    val inOn = core.sync.get("notifs", "in")
    val shown = core.notifs.shown
    val taskRoute = core.link.currentTrustedRoute()
    val taskOn = core.taskAlerts.enabled
    val taskCanNotify = core.taskAlerts.canNotify
    val taskHint = if (taskCanNotify)
        tr("Alerts when tasks on {name} finish.", "name" to name)
    else tr("Requires notifications permission.")
    val askTaskNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        core.taskAlerts.linkChanged()
        core.changed()
    }
    // The computer's notifications shown here (History.kt), newest first, as on the computers' page.
    val items = core.history.notifs().sortedByDescending { it.at }.map { e ->
        FeedItem(false, e.app.ifEmpty { name }, e.title, e.text, e.at) { core.clip.copyAgain(Clip.Item("in", listOf(e.title, e.text).filter { it.isNotEmpty() }.joinToString("\n"))) }
    }
    FeedPage(
        tr("Notifications"), tr("See notifications from both devices."),
        tr("Share") to tr("To {name} · {count} sent", "name" to name, "count" to sent), outOn, { core.sync.set("notifs", "out", it) },
        tr("Receive") to tr("From {name} · {count} shown", "name" to name, "count" to shown), inOn, { core.sync.set("notifs", "in", it) },
        items, tr("No notifications yet. Notifications from {name} show here.", "name" to name), Ico.bell,
        onClear = { core.history.clear("notifs"); core.changed() }, onAll = { History.view.value = "notifs" },
        notes = {
            if (core.host == null) NotConnected(core, v, "notifications")
            if (!supported) Note(tr("Notification access isn’t in this build. Install the full version from {name} › Phone.", "name" to name), "warn")
            else if (unbound) Note(tr("Allowed, but not listening. Turn it off and on in Settings."), "warn")
            else if (!access) Note(tr("Requires Notification access."), "warn")
        },
    ) {
        MacCard(tr("This device’s notifications")) {
            SwitchRow(tr("Hide the message text"), tr("App name and title only"), hideText, first = true) { core.store.setFlag("notifs.hideText", it); core.changed() }
            if (supported && !access) MacRow(tr("Notification access"), if (unbound) tr("Allowed, but not listening. Turn it off and on in Settings.") else tr("Required to read notifications")) { Primary(tr("Allow")) { if (unbound) core.notifs.requestRebind(); ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) } }
            if (!supported && !paired) MacRow(tr("Wireless debugging"), tr("Then install the full version from {name}", "name" to name)) { Primary(tr("Guide")) { Guide.open.value = true } }
        }
        if (isComputer(core.host?.os)) MacCard(tr("Task alerts")) {
            SwitchRow(tr("Task alerts"), taskHint, taskOn, first = true) { on ->
                core.taskAlerts.setEnabled(taskRoute, on)
                if (on && !core.taskAlerts.canNotify) {
                    if (Build.VERSION.SDK_INT >= 33 &&
                        ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
                    ) {
                        askTaskNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        val intent = if (Notify.nm(ctx).areNotificationsEnabled()) {
                            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                                .putExtra(Settings.EXTRA_CHANNEL_ID, Notify.CH_TASK)
                        } else {
                            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                        }
                        runCatching { ctx.startActivity(intent) }
                    }
                }
            }
        }
        // Each app on its own (#102): every app on the phone, as a block list or an allow list (AppCards.kt).
        if (core.notifs.supported) NotifAppsCard(core, name)
        HistoryCard(core, "notifs") // History.kt
    }
}

// ---- Flick ----

@Composable
private fun ColumnScope.FlickPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    if (!Flick.linked(core)) { PageHead(tr("Flick"), tr("Drag a file or a photo off any side of the screen, to the computer.")); NotConnected(core, v, "files"); return }
    FlickBody(core) // FlickPage.kt
}

// ---- Files ----

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FilesPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val host = core.host
    val ctx = LocalContext.current
    val name = them(core)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> if (uris.isNotEmpty()) core.files.send(core.files.describe(uris), "send") }
    val pickCopy = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> if (uris.isNotEmpty()) core.fclip.copy(core.files.describe(uris)) }
    PageHead(tr("Files"), tr("Send, copy and drag files."))
    if (host == null) { NotConnected(core, v, "files"); WaitingToSend(core, v); DriveCards(core, v); return }

    core.fclip.incoming?.let { o ->
        MacCard(tr("Copied on {name}", "name" to name)) {
            MacRow(if (o.names.size == 1) o.names[0] else tr("{count} items", "count" to o.names.size), FileClip.size(o.bytes), first = true) {
                Primary(tr("Copy")) { core.fclip.fetch(o.id, save = false) }
                Secondary(tr("Save")) { core.fclip.fetch(o.id, save = true) }
            }
        }
    }

    MacCard(tr("Send to {name}", "name" to name)) {
        MacRow(tr("Send files"), tr("Saved to Downloads on {name}.", "name" to name), first = true, icon = Ico.files) { Primary(tr("Choose…")) { pick.launch("*/*") } }
        MacRow(tr("Copy files"), tr("Paste on {name} with ⌃⌥V", "name" to name), icon = Ico.clipboard) { Secondary(tr("Choose…")) { pickCopy.launch("*/*") } }
        // Drag files here from another app (split screen or a floating window).
        var over by remember { mutableStateOf(false) }
        val target = remember {
            object : DragAndDropTarget {
                override fun onEntered(event: DragAndDropEvent) { over = true }
                override fun onExited(event: DragAndDropEvent) { over = false }
                override fun onEnded(event: DragAndDropEvent) { over = false }
                override fun onDrop(event: DragAndDropEvent): Boolean {
                    over = false
                    val e = event.toAndroidDragEvent()
                    (ctx as? android.app.Activity)?.requestDragAndDropPermissions(e)
                    val clip = e.clipData ?: return false
                    val uris = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
                    if (uris.isNotEmpty()) core.bg.execute { core.files.send(core.files.describe(uris), "send") }
                    else clip.getItemAt(0)?.text?.toString()?.let { core.clip.sendText(it) }
                    return true
                }
            }
        }
        Box(
            Modifier.padding(horizontal = 16.dp, vertical = 12.dp).fillMaxWidth().height(if (Modern.on) 52.dp else 100.dp)
                .clip(RoundedCornerShape(if (Modern.on) 16.dp else 10.dp))
                .let { if (Modern.on) it.background(if (over) pal.accentSoft else pal.chip) else it.border(2.dp, if (over) pal.accent else pal.faint.copy(alpha = 0.5f), RoundedCornerShape(10.dp)).background(if (over) pal.accentSoft else Color.Transparent) }
                .dragAndDropTarget(shouldStartDragAndDrop = { ev -> ev.mimeTypes().isNotEmpty() }, target = target),
            contentAlignment = Alignment.Center,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Ico.files, null, tint = if (over) pal.accent else pal.muted, modifier = Modifier.size(18.dp))
                Text(if (over) tr("Drop to send to {name}", "name" to name) else tr("Or drag files here"), color = if (over) pal.accent else pal.muted, fontSize = 13.5.sp, maxLines = 1)
            }
        }
    }
    MacCard(tr("From {name}", "name" to name)) {
        MacRow(tr("Drag across the screen edge"), tr("Saved to Downloads › TwinDesk"), first = true, icon = Ico.cursor)
        if (core.pointer.allowed) {
            SwitchRow(tr("Show animations when files are flicked"), tr("Light and a wave over the screen, and the files coming out of it"), core.flickIn.on, icon = Ico.files) { core.store.setFlag("flick.in", it); core.changed() }
            SwitchRow(tr("Show animations when dragging files"), tr("Only at the edge, where they come in"), core.flickIn.drags, icon = Ico.cursor) { core.store.setFlag("flick.drag", it); core.changed() }
        }
        MacRow(tr("Copy on {name} with ⌃⌥C", "name" to name), tr("Paste or save here"), icon = Ico.clipboard)
        MacRow(tr("Drop on the phone window"), tr("Files dropped on its window on {name} save here", "name" to name), icon = Ico.display)
    }

    if (core.fclip.status.isNotEmpty()) MacCard(tr("In progress")) { Text(core.fclip.status, color = pal.muted, modifier = Modifier.padding(16.dp)) }
    WaitingToSend(core, v)
    DriveCards(core, v)
    if (core.files.recent.isNotEmpty()) MacCard(tr("Recent")) {
        core.files.recent.take(10).forEachIndexed { i, r -> MacRow(r, "", first = i == 0) }
        MacRow(tr("Clear this list"), tr("List only. Files are kept.")) { Secondary(tr("Clear")) { core.files.clearRecent() } }
        MacRow(tr("Downloads"), "") { Secondary(tr("Show")) { ctx.startActivity(Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
    }
}

// What is sent and received (Files.queue): on its way, waiting, paused, stopped, failed, half here, done;
// its buttons, and how long files wait for a computer that's away. Drawn when Core changes: at most once a
// second while files move, not at all else.
@Composable
internal fun WaitingToSend(core: Core, v: Int) {
    val ctx = LocalContext.current
    val rows = remember(v) { core.files.queue }
    MacCard(tr("Transfers")) {
        rows.forEachIndexed { i, r ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(pal.trackOff))
            Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(r.name, color = pal.text, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                val who = if (r.who.isEmpty()) "" else tr(if (r.out) "To {device}" else "From {device}", "device" to r.who)
                val some = tr("{done} of {total}", "done" to FileClip.size(r.moved), "total" to FileClip.size(r.bytes))
                val state = when (r.state) {
                    "active" -> listOfNotNull("${Files.pct(r.moved, r.bytes)}%", some, if (r.speed > 0) FileClip.size(r.speed) + "/s" else null, Files.left(r.moved, r.bytes, r.speed)).joinToString(", ")
                    "waiting" -> tr("Waiting for {device}", "device" to r.who) + if (r.moved > 0) ", $some" else ""
                    "failed" -> tr("Failed: {error}", "error" to tr(r.error))
                    "done" -> tr(if (r.out) "Sent" else "Received") + ", " + FileClip.size(r.bytes)
                    else -> tr(if (r.state == "stopped") "Stopped" else "Paused") + ", $some"
                }
                Text(listOf(who, if (r.files > 1) tr("{done} of {total} files", "done" to r.filesDone, "total" to r.files) else "", if (r.files > 1) r.now else "").filter { it.isNotEmpty() }.joinToString(", "), color = pal.muted, fontSize = 13.sp, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                if (r.state != "done" && r.moved > 0) LinearProgressIndicator(progress = { Files.pct(r.moved, r.bytes) / 100f }, modifier = Modifier.fillMaxWidth(), color = pal.accent, trackColor = pal.trackOff)
                Text(state, color = if (r.state == "failed") pal.text else pal.muted, fontSize = 13.sp)
                androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (op in listOf("pause", "stop", "resume", "top", "up", "down", "open", "cancel", "delete", "remove")) if (op in r.can) {
                        val label = when (op) {
                            "pause" -> tr("Pause"); "stop" -> tr("Stop"); "resume" -> if (r.state == "failed") tr("Retry") else tr("Resume")
                            "top" -> tr("To the top"); "up" -> tr("Up"); "down" -> tr("Down"); "open" -> tr("Open")
                            "cancel" -> tr("Cancel"); "delete" -> if (r.moved > 0) tr("Delete") else tr("Remove"); else -> tr("Remove")
                        }
                        Secondary(label) { if (op == "open") core.files.openOf(r.id)?.let { runCatching { ctx.startActivity(it) } } else core.files.act(op, r.id) }
                    }
                }
            }
        }
        val pausable = rows.count { "pause" in it.can }
        val resumable = rows.count { "resume" in it.can }
        val live = rows.count { it.state != "done" }
        if (pausable > 1 || resumable > 1 || live > 1 || live < rows.size) androidx.compose.foundation.layout.FlowRow(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (pausable > 1) Secondary(tr("Pause all")) { core.files.act("pauseAll", "") }
            if (resumable > 1) Secondary(tr("Resume all")) { core.files.act("resumeAll", "") }
            if (live > 1) Secondary(tr("Cancel all")) { core.files.act("cancelAll", "") }
            if (live < rows.size) Secondary(tr("Clear finished")) { core.files.act("clear", "") }
        }
        val hours = core.files.keepHours
        val label = when (hours) { 0 -> tr("Off"); 1 -> tr("1 hour"); 168 -> tr("1 week"); else -> tr("1 day") }
        MacRow(tr("Keep queued files"), tr("Sent once the device is online") + " · " + label, first = rows.isEmpty(), icon = Ico.history) {
            Secondary(tr("Change")) { core.files.setKeepHours(when (hours) { 0 -> 1; 1 -> 24; 24 -> 168; else -> 0 }) }
        }
    }
}

// ---- Sound ----

@Composable
private fun SoundPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val name = them(core)
    val me = core.store.deviceName
    PageHead(tr("Sound"), tr("Play audio from one device on the other."))
    if (core.host == null) NotConnected(core, v, "audio")
    else WifiGate(core, tr("Sound"))
    MacCard {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(name, false, me, true)
        SwitchRow(tr("Play {name}’s sound here", "name" to name), if (core.macSound.playing) tr("Playing") else "", core.sync.get("audio", "in"), first = true) { core.sync.set("audio", "in", it) }
    }
    MacCard {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        DirHead(me, true, name, false)
        SwitchRow(tr("Play this device’s sound on {name}", "name" to name), soundHint(core), core.sync.get("audio", "out"), first = true) { core.sync.set("audio", "out", it) }
        SwitchRow(tr("Only on {name}", "name" to name), tr("Without wireless debugging: lowers media volume here while playing"), Quiet.on(core)) { Quiet.setOn(core, it) }
        SoundStart(core)
    }
    Note(tr("Screen sharing audio: Screen › Playback."))
}

// This device's sound there: through wireless debugging, else captured here (Sound.kt).
private fun soundHint(core: Core) = when {
    core.sound.on -> tr("Playing on the other device.")
    core.sound.error.isNotEmpty() -> core.sound.error
    else -> tr("Wireless debugging, else audio capture prompt")
}

// The computer is waiting for the capture: Start here, as in the notification.
@Composable
private fun SoundStart(core: Core) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes (Compose skips it otherwise: same core); read here, so it subscribes
    val ctx = LocalContext.current
    if (core.mirror.wanted && !core.mirror.on) MacRow(tr("Show this screen"), core.mirror.error.ifEmpty { tr("Android asks once to share the screen") }) { Primary(tr("Start")) { core.sound.start(ctx) } }
    else if (core.mirror.on) MacRow(tr("Screen shared"), tr("Stop, or close its window on the computer.")) { Secondary(tr("Stop")) { core.sound.stop() } }
    if (core.sound.wanted && !core.sound.on) MacRow(tr("Start the sound"), tr("Android asks for permission to capture audio")) { Primary(tr("Start")) { core.sound.start(ctx) } }
    else if (core.sound.on) MacRow(tr("Captured sound"), if (Quiet.on(core)) tr("Muted here while playing on the computer.") else tr("Also plays here. Wireless debugging plays it only on the computer.")) { Secondary(tr("Stop")) { core.sound.stop() } }
}

// ---- General ----

// Settings › Modules (Modules.kt), a section of its own: a switch per page but Overview, Connection, General and About.
// Exit-and-start-again applies them (the process holds the set it started with).
@Composable
private fun ModulesCard(core: Core) {
    val ctx = LocalContext.current
    var off by remember { mutableStateOf(Modules.off(core.store)) }
    val all = Tab.entries.filter { it.name.lowercase() !in Modules.FIXED }
    MacCard(tr("Plugins")) {
        SwitchRow(tr("Show plugins as tabs"), tr("Each plugin’s page is a tab of its own, in place of the Plugins page"), core.pluginPages.tabs, first = true, icon = Ico.plugins) { core.pluginPages.asTabs(it) }
        MacRow(tr("Arrange the pages"), tr("Bottom bar and order. Or hold the bar")) { Secondary(tr("Arrange…")) { NavOrder.open.value = true } }
    }
    MacCard(tr("Modules")) {
        MacRow(
            tr("Modules"),
            tr("{on} of {all} on", "on" to all.count { it.name.lowercase() !in off }, "all" to all.size) + ". " + tr("Off: not loaded. Applies after restart."),
            first = true,
        )
        if (off != core.modulesAtStart) MacRow(tr("Restart to apply"), tr("Modules load or unload when TwinDesk starts")) { Primary(tr("Restart")) { Modules.restart(ctx) } }
        for (t in Tab.entries) {
            val id = t.name.lowercase()
            if (id in Modules.FIXED) continue
            SwitchRow(tr(t.title), "", id !in off, icon = t.icon) {
                Modules.set(core.store, id, it)
                if (id == "notifications") core.taskAlerts.modulesChanged()
                off = Modules.off(core.store)
            }
        }
    }
}

// General › Linked with Android (CompanionLink.kt): Android's companion device link with a computer.
@Composable
private fun LinkedCard(core: Core, v: Int) {
    val ctx = LocalContext.current
    if (!CompanionLink.supported(ctx)) return
    var rev by remember { mutableStateOf(0) }
    val linked = remember(v, rev) { CompanionLink.linked(ctx) }
    val ask = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult(),
    ) { CompanionLink.watch(ctx); rev++; core.changed() }
    MacCard(tr("Linked with Android")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        MacRow(
            if (linked.isEmpty()) tr("Link a computer") else tr("Link another computer"),
            tr("Keeps TwinDesk running in the background, exempt from battery optimization. Requires Bluetooth on the computer"),
            first = true,
        ) {
            Secondary(tr("Link…")) {
                CompanionLink.link(ctx, { ask.launch(androidx.activity.result.IntentSenderRequest.Builder(it).build()) }) { err ->
                    android.widget.Toast.makeText(ctx, if (err.isBlank()) tr("No computer found nearby") else tr("Couldn’t link: {error}", "error" to err), android.widget.Toast.LENGTH_LONG).show()
                }
            }
        }
        linked.forEach { l ->
            MacRow(l.name, tr("Linked")) { TextButton(onClick = { CompanionLink.remove(ctx, l); rev++ }) { Text(tr("Remove"), color = pal.accent) } }
        }
        if (linked.isNotEmpty() && CompanionLink.canWatch()) SwitchRow(
            tr("Start TwinDesk when it’s near"),
            tr("Starts TwinDesk and resumes the session when it’s in Bluetooth range"),
            CompanionLink.near(ctx),
        ) { CompanionLink.setNear(ctx, it); rev++ }
    }
}

// Settings' sections, as the system's Settings lists them: an icon, the name and what's in it; a
// tap opens that section (Back, or its title's arrow, comes back to the list).
private class SettingsSection(val id: String, val label: String, val hint: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val colors: List<Color>)

@Composable
private fun SettingsList(sections: List<SettingsSection>, pick: (String) -> Unit) {
    MacCard {
        sections.forEachIndexed { i, x ->
            Column {
                if (i > 0) Box(Modifier.padding(start = 60.dp).fillMaxWidth().height(0.5.dp).background(pal.line))
                Row(Modifier.fillMaxWidth().clickable { pick(x.id) }.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Tile(x.icon, x.colors, 30)
                    Column(Modifier.weight(1f)) {
                        Text(x.label, color = pal.text, fontSize = 15.5.sp, fontWeight = FontWeight.Medium)
                        Text(x.hint, color = pal.muted, fontSize = 12.5.sp, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    }
                    Icon(Ico.right, null, tint = pal.muted, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

// An open section's title, with the way back to the list.
@Composable
private fun SectionHead(title: String, back: () -> Unit) {
    androidx.activity.compose.BackHandler(onBack = back)
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp, top = 6.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(androidx.compose.foundation.shape.CircleShape).clickable(onClick = back), contentAlignment = Alignment.Center) {
            Icon(Ico.left, tr("Back"), tint = pal.accent, modifier = Modifier.size(20.dp))
        }
        Text(title, color = pal.text, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun GeneralPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val ctx = LocalContext.current
    val name = them(core)
    var dev by remember { mutableStateOf(core.store.deviceName) }
    // Settings in sections: the list first; only the open one's cards are built (and asked for what they show).
    var tab by rememberSaveable { mutableStateOf("") }
    val sections = listOfNotNull(
        SettingsSection("general", tr("General"), tr("Startup, device, pages"), Ico.general, listOf(Color(0xFFAEAEB2), Color(0xFF636366))),
        SettingsSection("modules", tr("Modules"), tr("Turn pages off, show plugins as tabs"), Ico.deck, listOf(Color(0xFFBF5AF2), Color(0xFF5E5CE6))),
        SettingsSection("connections", tr("Connections"), tr("Reconnect, network, Bluetooth, Tailscale"), Ico.link, listOf(Color(0xFF5AC8FA), Color(0xFF0A84FF))),
        SettingsSection("permissions", tr("Permissions"), tr("What TwinDesk may use on this device"), Ico.shield, listOf(Color(0xFF5EE07A), Color(0xFF30B94D))),
        if (core.host != null && core.pluginPages.offered.isNotEmpty()) SettingsSection("plugins", tr("Plugins"), tr("Which plugins show on this phone"), Ico.plugins, listOf(Color(0xFFA48BFF), Color(0xFF7C5CFF))) else null,
        SettingsSection("unlock", tr("Unlock"), tr("Biometric unlock"), Ico.lock, listOf(Color(0xFFFFB340), Color(0xFFFF9500))),
        SettingsSection("security", tr("Security"), tr("Banking apps"), Ico.shield, listOf(Color(0xFFFF6961), Color(0xFFFF3B30))),
        SettingsSection("appearance", tr("Appearance"), tr("Theme and accent colour"), Ico.display, listOf(Color(0xFFBF5AF2), Color(0xFF5E5CE6))),
        SettingsSection("language", tr("Language"), tr("The language TwinDesk uses on this phone"), Ico.globe, listOf(Color(0xFF6FF0C0), Color(0xFF1F8BFF))),
    )
    if (tab.isEmpty() || sections.none { it.id == tab }) {
        PageHead(tr("General"), "")
        SettingsList(sections) { tab = it }
        return
    }
    SectionHead(sections.first { it.id == tab }.label) { tab = "" }
    if (tab == "general") {
        MacCard(tr("Startup")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            SwitchRow(tr("Run in the background"), if (core.background) tr("Connected while closed, starts at boot") else tr("Connected only while TwinDesk is open"), core.background, first = true) { core.background = it }
            // Home (Home.kt) or Connection, while nothing is connected.
            var start by remember { mutableStateOf(core.store.prefsString("home.start", "home")) }
            MacRow(tr("Open TwinDesk to"), tr("While nothing is connected")) {
                Choice(listOf("home" to tr("Home"), "connection" to tr("Connection")), start) { start = it; core.store.setPrefsString("home.start", it) }
            }
        }
    }
    // Connections (#143): quiet links (Link.kt) and reconnecting with TwinDesk closed.
    if (tab == "connections") {
        MacCard(tr("Connections")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            SwitchRow(tr("Prioritize performance over battery life"), if (core.performance) tr("Checks the connection every second") else tr("Idle check every few minutes"), core.performance, first = true) { core.performance = it }
            SwitchRow(tr("Reconnect in the background"), if (core.reconnectBg) tr("While TwinDesk is closed") else tr("On open"), core.reconnectBg) { core.reconnectBg = it }
            SwitchRow(tr("Reconnect over Bluetooth"), tr("After a drop, once the computer is in Bluetooth range. Uses a little more battery"), core.bleResume) { core.bleResume = it }
        }
        LinkedCard(core, v) // CompanionLink.kt
        TailscaleCard(core, v) // #161 (Tailnet.kt)
    }
    // Arrange (Arrange.kt): the pages' order, and which are in the bottom bar.
    if (tab == "general") {
        MacCard(tr("Page order")) {
            MacRow(tr("Arrange the pages"), tr("Bottom bar and order. Or hold the bar"), first = true) { Secondary(tr("Arrange…")) { NavOrder.open.value = true } }
        }
    }
    if (tab == "modules") ModulesCard(core)
    // The plugins on the computer with a page for the phone (PluginPages.kt): on by themselves, each can go from here and come back.
    if (tab == "plugins") {
        MacCard(tr("Plugins")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            core.pluginPages.offered.forEachIndexed { i, p -> SwitchRow(p.title, p.desc, core.pluginPages.shown(p.id), first = i == 0, icon = p.icon) { core.pluginPages.setShown(p.id, it) } }
            MacRow(tr("Added on {name}", "name" to name), tr("A plugin you install on {name} shows here by itself. Turned off here, it stays on {name}.", "name" to name))
        }
    }
    val pm = ctx.getSystemService(PowerManager::class.java)
    @Composable
    fun Setup(label: String, hint: String, done: Boolean, action: String, first: Boolean = false, onClick: () -> Unit) =
        MacRow(label, hint, first) { if (done) Pill(tr("Allowed"), "good") else Primary(action, onClick) }
    // Bluetooth and Wi-Fi Direct, for a computer not on this network.
    val nearbyPerms = (Ble.permissions() + BleServe.permissions() + Direct.permission()).distinct().toTypedArray()
    val nearbyAllowed = nearbyPerms.all { ctx.checkSelfPermission(it) == android.content.pm.PackageManager.PERMISSION_GRANTED }
    val askNearby = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions(),
    ) { core.changed() }
    val askNotify = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission(),
    ) { core.taskAlerts.linkChanged(); core.changed() }
    // Every permission and feature in one place: each is asked for only when switched on elsewhere,
    // or here.
    if (tab == "permissions") {
        MacCard(tr("Permissions")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            if (Build.VERSION.SDK_INT >= 33) Setup(tr("Notifications"), tr("Files, pairing, connection status"),
                ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED, tr("Allow")) {
                askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            // Calls, Messages, Photos and Files on $name (Hub): what each needs, asked here too.
            for ((what, hint) in listOf(
                "calls" to tr("Answer and make calls on {name}", "name" to name),
                "messages" to tr("Read and send texts on {name}", "name" to name),
                "media" to tr("Your photos and videos on {name}", "name" to name),
                "files" to tr("Storage and shared folders on {name}", "name" to name),
            )) {
                val perm = core.hub.perm(what)
                if (perm == "none") MacRow(Hub.label(what), if (what == "files") tr("Requires Android 11 or later") else tr("Requires the full version (from {name})", "name" to name))
                else Setup(Hub.label(what), if (perm == "partial") tr("Partially allowed · {hint}", "hint" to hint) else hint, perm == "ok", tr("Allow")) { core.hub.askHere(what) }
            }
            if (core.notifs.supported) Setup(tr("Notification access"), if (core.notifs.allowedButUnbound) tr("Allowed, but not listening. Turn it off and on in Settings.") else tr("Show this device’s notifications on {name}", "name" to name), core.notifs.hasAccess, tr("Allow")) {
                if (core.notifs.allowedButUnbound) core.notifs.requestRebind()
                ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            } else MacRow(tr("Notification access"), tr("Requires the full version (from {name})", "name" to name))
            if (xiaomi) MacRow(tr("Autostart"), tr("HyperOS and MIUI: turn it on for TwinDesk, so it and its notification access come back after a restart.")) { Secondary(tr("Open")) { openAutostart(ctx) } }
            Setup(tr("Battery optimization"), tr("Exempt from battery optimization", "name" to name), pm.isIgnoringBatteryOptimizations(ctx.packageName), tr("Allow")) {
                @Suppress("BatteryLife")
                ctx.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${ctx.packageName}")))
            }
            MacRow(
                tr("Wireless debugging"),
                when {
                    core.adb.paired -> tr("Paired with {name}", "name" to name)
                    core.link.ble -> tr("Requires Wi-Fi (on Bluetooth)")
                    core.adb.wifiDebugging && !core.adb.setupNeeded -> tr("Paired with {name} · Reconnecting…", "name" to name)
                    core.adb.wifiDebugging -> tr("On · Not yet paired with {name}", "name" to name)
                    else -> tr("Screen, sound and input with {name}", "name" to name)
                },
            ) {
                @Suppress("UNUSED_EXPRESSION") v // the controls lambda is remembered separately
                if (core.adb.paired) Pill(tr("Paired"), "good")
                else if (core.link.ble) Pill(tr("Wi-Fi only"), "muted")
                else {
                    if (!core.adb.wifiDebugging) Secondary(tr("Turn on")) { core.adb.turnOn() }
                    Primary(tr("Guide")) { Guide.open.value = true }
                }
            }
            // Without a computer (Elevate.kt): the same grants through Shizuku, if the person has it.
            val el = remember(v) { Elevate.state(ctx) }
            if (Elevate.supported) MacRow(
                tr("Without a computer"),
                when {
                    Elevate.last.isNotEmpty() -> Elevate.last
                    core.adb.canEnable -> tr("Already granted")
                    el == Elevate.State.Missing -> tr("Grant permissions on this phone with Shizuku")
                    el == Elevate.State.Stopped -> tr("Start Shizuku, then Grant")
                    else -> tr("Through Shizuku")
                },
            ) {
                @Suppress("UNUSED_EXPRESSION") v
                when {
                    core.adb.canEnable && Elevate.last.isEmpty() -> Pill(tr("Allowed"), "good")
                    el == Elevate.State.Missing -> Secondary(tr("Get Shizuku")) { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://shizuku.rikka.app/download/"))) } }
                    el == Elevate.State.Stopped -> Secondary(tr("Open Shizuku")) { ctx.packageManager.getLaunchIntentForPackage(Elevate.SHIZUKU)?.let { runCatching { ctx.startActivity(it) } } }
                    else -> Primary(if (Elevate.busy) tr("Granting…") else tr("Grant")) { Elevate.grant(ctx, core) }
                }
            }
            // Off until switched on (Adb.autoOffEnabled): only what TwinDesk switched on goes off again.
            SwitchRow(
                tr("Turn off wireless debugging when disconnected"),
                when {
                    !core.adb.canEnable -> tr("2 min after {name} disconnects, if TwinDesk turned it on", "name" to name)
                    core.adb.autoOffEnabled -> tr("Off 2 min after {name} disconnects, on when it reconnects", "name" to name)
                    else -> tr("Stays on after {name} disconnects", "name" to name)
                },
                core.adb.autoOffEnabled, enabled = core.adb.canEnable,
            ) { core.adb.setAutoOff(it) }
            val lanBlocked = core.discovery.lanBlocked
            Setup(tr("Nearby devices"), if (lanBlocked) tr("Local network blocked. Nearby devices: Allow") else tr("Bluetooth and Wi-Fi Direct off-network", "name" to name), nearbyAllowed && !lanBlocked, tr("Allow")) {
                if (lanBlocked) ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}")))
                else askNearby.launch(nearbyPerms)
            }
            if (core.input.supported) Setup(tr("Mouse and keyboard"), tr("Accessibility service, without wireless debugging", "name" to name), core.input.on, tr("Allow")) { core.input.openSettings() }
            else MacRow(tr("Mouse and keyboard"), tr("Wireless debugging. Accessibility requires the full version"))
            Setup(tr("Display over other apps"), tr("Shows the pointer from {name}", "name" to name), core.pointer.allowed, tr("Allow")) {
                ctx.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${ctx.packageName}")))
            }
            if (Build.VERSION.SDK_INT >= 30) Setup(tr("All files access"), tr("Wallpaper on {name}, Files and shared folders", "name" to name), android.os.Environment.isExternalStorageManager(), tr("Allow")) {
                ctx.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${ctx.packageName}")))
            }
        }
    }
    if (tab == "general") {
        NotifButtonsCard(core) // TwinDesk's notification: which buttons (QuickActions.kt)
    }
    if (tab == "security") {
        BankCard(core, v) // banking apps: debugging off and TwinDesk closes (BankGuard.kt)
    }
    if (tab == "appearance") { AppearanceCard(); AppIconCard() }
    if (tab == "language") LanguageCard(core)
    if (tab == "general") {
        MacCard(tr("This device")) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(tr("Device name"), color = pal.text, fontSize = 15.sp)
                Text(tr("How other devices see this one"), color = pal.muted, fontSize = 12.5.sp)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(dev, { dev = it }, singleLine = true, modifier = Modifier.weight(1f),
                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.sp, color = pal.text), shape = RoundedCornerShape(50))
                    Secondary(tr("Save")) { core.store.setDeviceName(dev); core.changed() }
                }
            }
        }
    }
    if (tab == "unlock") {
        // Biometric unlock (Unlock.kt): off until turned on here; a computer adds this phone from its Phone unlock page.
        MacCard(tr("Biometric unlock")) {
            val u = core.unlock
            SwitchRow(tr("Biometric unlock"), when {
                !u.supported() -> tr("Set up a fingerprint on this phone first")
                u.on -> tr("Fingerprint unlock for TwinDesk Professional. Add this phone in Phone unlock")
                else -> tr("Off")
            }, u.on, first = true) { u.on = it }
        }
        PhoneKeyCard(core)
    }
    if (tab == "connections") {
        MacCard(tr("Network and Bluetooth")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            BleSwitch(core, tr("Requires the Nearby devices permission"), first = true, revision = v)
            SwitchRow(tr("Turn off Bluetooth on Wi-Fi connections"), if (core.bleWifiOff) tr("On the same Wi-Fi as {name}", "name" to name)
                else tr("Bluetooth fallback if Wi-Fi drops"), core.bleWifiOff) { core.store.setFlag("bleWifiOff", it); core.changed() }
            SwitchRow(tr("Let computers connect"), if (core.dialInOn) tr("For computers that can’t accept connections{port}", "port" to core.dialIn.port.let { if (it > 0) " · $it" else "" })
                else tr("Off: this phone connects to computers"), core.dialInOn) { core.setDialIn(it) }
            val n = core.net
            if (n.state != "idle") MacRow(tr("Wi-Fi Direct"), when (n.state) {
                "asking", "hosting" -> tr("Starting a direct Wi-Fi link…")
                "joining" -> tr("Joining {name}’s Wi-Fi Direct link…", "name" to name)
                "joined" -> tr("Connected to {name} over Wi-Fi Direct", "name" to name)
                "failed" -> n.error
                else -> ""
            })
        }
    }
    if (tab == "connections") {
        NearCard(core, v) // Near.kt
        ContactsBackupCard(core, v) // ContactsDump.kt
        if (core.hosts().isNotEmpty()) MacCard(tr("Paired computers")) {
            @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
            core.hosts().forEachIndexed { i, h ->
                MacRow(h.name, if (core.host?.id == h.id) (if (core.link.wired) tr("Connected over USB") else if (core.link.ble) tr("Connected over Bluetooth") else tr("Connected")) else tr("Last address: {address}", "address" to h.address), first = i == 0, icon = Ico.display) {
                    if (core.host?.id == h.id) Pill(tr("Online"), "good")
                    TextButton(onClick = { core.forget(h.id) }) { Text(tr("Forget"), color = pal.muted) }
                }
            }
        }
    }
}


// The hero card: who is connected, large, and what to do with it.
@Composable
internal fun HeroCard(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.padding(bottom = 18.dp).fillMaxWidth().clip(RoundedCornerShape(32.dp)).background(pal.card), content = content)

// A computer or a phone, drawn, with something on its screen while it's connected.
@Composable
internal fun DevicePicture(phone: Boolean, on: Boolean) {
    val screen = if (on) Brush.linearGradient(listOf(Color(0xFF3A4F8F), Color(0xFF8F5FB0), Color(0xFFD98A86))) else Brush.linearGradient(listOf(pal.trackOff, pal.trackOff))
    if (phone) Box(Modifier.size(width = 48.dp, height = 84.dp).clip(RoundedCornerShape(14.dp)).background(pal.chip).padding(4.dp).clip(RoundedCornerShape(10.dp)).background(screen))
    else Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(width = 104.dp, height = 68.dp).clip(RoundedCornerShape(12.dp)).background(pal.chip).padding(4.dp).clip(RoundedCornerShape(8.dp)).background(screen))
        Box(Modifier.padding(top = 3.dp).size(width = 124.dp, height = 6.dp).clip(RoundedCornerShape(bottomStart = 6.dp, bottomEnd = 6.dp, topStart = 2.dp, topEnd = 2.dp)).background(pal.chip))
    }
}

// This device and the one it’s connected to, drawn, with how between them (as the computers’ Connection page has it).
@Composable
private fun LinkPicture(core: Core, v: Int, me: String) {
    @Suppress("UNUSED_EXPRESSION") v
    val host = core.host
    val ph = core.peer.takeIf { host == null && it.connected }
    val on = host != null || ph != null
    val other = host?.name ?: ph?.peerName ?: core.returning?.name ?: core.hosts().firstOrNull()?.name ?: tr("Computer")
    val how = if (host != null) listOfNotNull(tr(core.net.via), core.link.rttMs?.let { "$it ms" }).joinToString(" · ") else if (on) tr("Connected") else tr("Not connected")
    val line = if (on) pal.accent else pal.faint
    Box(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 28.dp), contentAlignment = Alignment.Center) {
        Row(Modifier.widthIn(max = 560.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Side(me, true, on)
            Column(Modifier.weight(1f).padding(horizontal = 6.dp).padding(bottom = 26.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(how, color = if (on) pal.text else pal.muted, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center, maxLines = 2, modifier = Modifier.padding(bottom = 8.dp))
                androidx.compose.foundation.Canvas(Modifier.fillMaxWidth().height(10.dp)) {
                    val y = size.height / 2
                    val dot = 4.dp.toPx()
                    drawLine(line, androidx.compose.ui.geometry.Offset(dot, y), androidx.compose.ui.geometry.Offset(size.width - dot, y), 2.dp.toPx(), androidx.compose.ui.graphics.StrokeCap.Round,
                        if (on) null else androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 6.dp.toPx())))
                    drawCircle(line, dot, androidx.compose.ui.geometry.Offset(dot, y))
                    drawCircle(line, dot, androidx.compose.ui.geometry.Offset(size.width - dot, y))
                }
            }
            Side(other, ph != null, on)
        }
    }
}

@Composable
private fun Side(name: String, phone: Boolean, on: Boolean) = Column(Modifier.width(124.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.height(88.dp), contentAlignment = Alignment.Center) { DevicePicture(phone, on) }
    Text(name, color = pal.text, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp))
}

@Composable
internal fun HeroButton(label: String, icon: ImageVector?, main: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) =
    Button(onClick = onClick, modifier = modifier.height(46.dp), shape = RoundedCornerShape(50), elevation = null, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 18.dp),
        colors = ButtonDefaults.buttonColors(containerColor = if (main) pal.accent else pal.chip, contentColor = if (main) pal.onAccent else pal.text)) {
        if (icon != null) Icon(icon, null, Modifier.padding(end = 8.dp).size(20.dp))
        Text(label, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }

@Composable
internal fun ColumnScope.HeroBody(core: Core, v: Int, me: String, host: Host?, link: Link, accent: Color, picture: Boolean = true) {
    // The card’s own width: beside a sidebar a tablet held upright has a phone’s. (Not BoxWithConstraints: Home’s level rows ask for heights, which it can’t answer.)
    val large = LocalConfiguration.current.screenWidthDp >= 940
    var wide by remember { mutableStateOf(large) }
    val room = with(androidx.compose.ui.platform.LocalDensity.current) { 640.dp.roundToPx() }
    Column(Modifier.fillMaxWidth().onSizeChanged { wide = it.width >= room }) {
    @Suppress("UNUSED_EXPRESSION") v
    // Another phone holds the session: this phone, the link, that phone.
    val ph = core.peer.takeIf { host == null && it.connected }
    val returning = core.returning.takeIf { ph == null }

        val c = core.dev.computer
        val batt = c?.optInt("battery", -1)?.takeIf { it in 0..100 }
        val sub = when {
            host != null -> listOfNotNull(when (host.os) { "mac" -> "Mac"; "linux" -> "Linux"; "win", "windows" -> "Windows"; else -> null },
                tr(core.net.via), link.rttMs?.let { "$it ms" }, batt?.let { batteryText(it, c.optBoolean("charging")) }).joinToString(" · ")
            ph != null -> tr("Connected") + (if (ph.role == "host") tr(" · It connected to this phone") else "")
            returning != null -> tr("Reconnecting…")
            link.pair != null -> tr("Pairing…")
            link.state == "connecting" -> tr("Connecting…")
            link.message.isNotEmpty() -> link.message
            core.hosts().isNotEmpty() -> tr("Not connected")
            else -> tr("No computer paired")
        }
        val show = { core.ctx.startActivity(Intent(core.ctx, ViewerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        val canUnlock = host != null && core.unlock.canUnlockHost()
        val canLock = host != null && c?.optJSONObject("can")?.optBoolean("lock") == true
        // On Bluetooth: a direct Wi-Fi link on request, or made for files and screens: Back to Bluetooth ends it (both sides).
        val onWifi = core.net.wanted("user") || core.net.linked
        val wifiLabel = if (host == null) null else if (onWifi) tr("Back to Bluetooth") else if (core.link.ble) tr("Connect with Wi-Fi Direct") else null
        val wifiClick = { if (onWifi) core.net.drop() else core.net.need("user"); core.changed() }
        // The screen first, Lock beside it; on a phone across the card, under the name.
        val buttons: @Composable (Boolean) -> Unit = { fill ->
            Row(if (fill) Modifier.fillMaxWidth() else Modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val m = if (fill) Modifier.weight(1f) else Modifier
                if (host != null) HeroButton(tr("Screen"), Ico.display, true, m, show)
                if (canUnlock) HeroButton(tr("Unlock"), Ico.lock, false) { core.unlock.want() }
                else if (canLock) HeroButton(tr("Lock"), Ico.lock, false) { core.dev.ask("lock") }
                if (ph != null && ph.can("screen")) HeroButton(tr("Screen"), Ico.phone, true, m) { PeerScreen.view(ph, core.ctx) }
            }
        }
        val any = host != null || (ph != null && ph.can("screen"))
        // On Connection the picture above has named both: with nothing connected or under way, that's all there is to say.
        val quiet = !picture && host == null && ph == null && returning == null && link.pair == null && link.state != "connecting" && link.message.isEmpty()
        if (quiet) Spacer(Modifier.height(24.dp))
        else Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 20.dp, bottom = if (any && !wide) 14.dp else 20.dp), verticalAlignment = Alignment.CenterVertically) {
            if (picture) DevicePicture(host == null && (ph != null || returning == null), host != null || ph != null)
            Column(Modifier.weight(1f).padding(start = if (picture) 18.dp else 4.dp, end = 8.dp)) {
                Text(host?.name ?: ph?.peerName ?: returning?.name ?: me, color = pal.text, fontSize = 24.sp, lineHeight = 29.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(sub, color = pal.muted, fontSize = 13.5.sp, lineHeight = 18.sp, modifier = Modifier.padding(top = 2.dp))
            }
            if (any && wide) buttons(false)
            if (host != null || ph != null || returning != null) Box(
                Modifier.padding(start = 6.dp).align(if (wide) Alignment.CenterVertically else Alignment.Top).size(44.dp).clip(RoundedCornerShape(50)).clickable { if (ph != null) ph.disconnect() else core.disconnect() },
                contentAlignment = Alignment.Center,
            ) { Icon(Ico.close, tr("Disconnect"), tint = pal.muted, modifier = Modifier.size(20.dp)) }
        }
        if (any && !wide) Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) { buttons(true) }
        if (wifiLabel != null) Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) { HeroButton(wifiLabel, null, false, if (wide) Modifier else Modifier.fillMaxWidth()) { wifiClick() } }
        // Wireless debugging not set up (or off): one line under Connected, with the way to fix it.
        // Reached anyway (adb's TCP mode, on a direct Wi-Fi link): nothing to fix.
        // Over Bluetooth: greyed out, it only works over Wi-Fi.
        val adbBle = core.link.ble
        if (host != null && !core.adb.paired && (adbBle || core.adb.setupNeeded || !core.adb.wifiDebugging)) Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp).clip(RoundedCornerShape(18.dp)).background(if (Modern.on) pal.chip else if (adbBle) pal.line.copy(alpha = 0.35f) else pal.warn.copy(alpha = 0.12f)).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                if (adbBle) tr("Wireless debugging requires Wi-Fi.", "name" to host.name)
                else if (!core.adb.needed) tr("Wireless debugging not in use. Needed for app windows and the camera.", "name" to host.name)
                else if (core.adb.setupNeeded) tr("Wireless debugging not set up.", "name" to host.name)
                else tr("Wireless debugging off.", "name" to host.name),
                color = if (adbBle) pal.muted else pal.text, fontSize = 12.5.sp, lineHeight = 17.sp, modifier = Modifier.weight(1f).padding(end = 8.dp),
            )
            if (!adbBle) { if (core.adb.setupNeeded) Secondary(tr("Set up")) { Guide.open.value = true } else Secondary(tr("Turn on")) { core.adb.turnOn() } }
        }
    }
}

// ---- About ----

@Composable
private fun AboutPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Logo(110)
        Text(tr("TwinDesk for Android"), fontSize = 28.sp, fontWeight = FontWeight.Bold, color = pal.text, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 10.dp))
        Text(tr("All your computers and phones as one desk"), color = pal.text, fontSize = 15.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 4.dp))
        Text(tr("by inukaasith"), color = pal.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
        Text(tr("Version {version}", "version" to BuildConfig.VERSION_NAME), color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(top = 6.dp, bottom = 20.dp))
    }
    val ctx = LocalContext.current
    val open = { url: String -> ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    val u = core.updates
    if (!BuildConfig.UPDATER) MacCard(tr("Updates")) {
        MacRow("TwinDesk", tr("Version {current}. Updated by F-Droid.", "current" to u.current), first = true)
    } else MacCard(tr("Updates")) {
        @Suppress("UNUSED_EXPRESSION") v
        MacRow(
            "TwinDesk",
            when {
                u.checking -> tr("Checking…")
                u.error.isNotEmpty() -> tr("Couldn’t check: {error}", "error" to u.error)
                u.available -> tr("{latest} is available. You have {current}. ", "latest" to u.latest, "current" to u.current) + (u.download?.let { tr("Download {name}", "name" to it.name) } ?: tr("Opens the release page"))
                u.noReleases -> tr("Version {current}. No releases.", "current" to u.current)
                u.checkedAt > 0 -> tr("Up to date · checked {time}", "time" to java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(u.checkedAt)))
                else -> tr("Version {current}", "current" to u.current)
            },
            first = true,
        ) {
            @Suppress("UNUSED_EXPRESSION") v
            if (u.available && u.download != null) {
                // In place, over this TwinDesk: no reinstall.
                val label = when (u.stage) {
                    "downloading" -> tr("Downloading… {percent}%", "percent" to (u.progress * 100).toInt())
                    "installing" -> tr("Installing…")
                    else -> tr("Install now")
                }
                Primary(label) { if (u.stage != "downloading" && u.stage != "installing") u.installNow() }
                Secondary(tr("Download")) { u.open() } // the APK from GitHub, in the browser
            } else if (u.available) Primary(tr("Download")) { u.open() }
            if (!u.checking) Secondary(tr("Check now")) { u.checkNow() }
        }
        if (u.installError.isNotEmpty()) MacRow(tr("Couldn’t update"), u.installError)
        SwitchRow(tr("Check automatically"), tr("Checks GitHub releases every few hours"), u.auto) { u.auto = it }
        SwitchRow(tr("Install automatically"), tr("Installs while no computer is connected"), u.install) { u.install = it }
    }
    MacCard(tr("This version")) {
        MacRow(tr("What’s new"), tr("TwinDesk {version}", "version" to BuildConfig.VERSION_NAME), first = true) { Secondary(tr("Show")) { Intro.news.value = true } }
        MacRow(tr("Intro")) { Secondary(tr("Play")) { Intro.play.value = true } }
    }
    MacCard(tr("Made by")) {
        MacRow("Inuka Asith", "inukaasith.com", first = true) { Secondary(tr("Portfolio")) { open("https://inukaasith.com") } }
        MacRow(tr("Source code"), "github.com/InukaAsith/TwinDesk") { Secondary("GitHub") { open("https://github.com/InukaAsith/TwinDesk") } }
        MacRow(tr("Releases"), tr("New versions for every platform")) { Secondary(tr("Open")) { open("https://github.com/InukaAsith/TwinDesk/releases") } }
    }
    MacCard(tr("License")) {
        MacRow(tr("GNU General Public License v3"), tr("Free and open source. Copyright © 2026 inukaasith"), first = true) {
            Secondary(tr("Read")) { open("https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE") }
        }
        MacRow(tr("Screen, input and sound over wireless debugging"), "scrcpy-server (Apache-2.0)")
        MacRow(tr("Network"), "OkHttp (Apache-2.0)")
    }
    Text(tr("Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰"), color = pal.muted, fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 24.dp))
}
