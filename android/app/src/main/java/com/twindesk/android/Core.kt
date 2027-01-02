// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Everything the phone does, in one place: discovery, the link and the features on it. The
// foreground service (TwinService) keeps it alive; the UI reads it and bumps on `version`.
//
// When to connect: only when asked — the Mac's phone tile (an invite from a paired computer),
// Connect here, or Pair — and to resume a session that dropped by accident (for
// PHONE_GRACE_MS, while the Mac keeps the session for us). A capable paired Mac also allows a
// durable, non-takeover return after sleep, outages and restarts. Disconnect and Forget end it.
package com.twindesk.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// Near: on the network, or (with Bluetooth on) seen over it.
internal fun near(onNet: Boolean, bleOn: Boolean, overBle: Boolean) = onNet || (bleOn && overBle)

// A late resume (Core.lateResume): past the grace window, nothing connected or on the way, the
// computer near, and the last try LATE_RESUME_MS ago.
internal const val LATE_RESUME_MS = 30_000L
internal fun lateResumeDue(now: Long, resumeUntil: Long, lateTried: Long, busy: Boolean, near: Boolean) =
    now > resumeUntil && !busy && now - lateTried >= LATE_RESUME_MS && near

// The window a late resume opens: on the network the grace one (retries in it); only over Bluetooth
// none, or a computer that stays near and fails would be dialed without a break.
internal fun lateResumeWindow(onNet: Boolean) = if (onNet) Proto.PHONE_GRACE_MS else 0L

// How long after a failed try to return to a computer the next one is (Core.returnTick): twice as long each
// time, to half a minute. Nobody looking (the screen off) and the phone on another network than the computer's:
// to four minutes, or a phone away from home dialed it all day. A change of network starts over.
internal fun returnWait(failures: Int, slow: Boolean) = if (failures <= 0) 0L else 1000L shl failures.coerceAtMost(if (slow) 8 else 5)

abstract class Feature(val core: Core) {
    open fun onWelcome(host: Host) {}
    open fun onClosed() {}
    // Return true when the message was this feature's.
    open fun onMessage(t: String, m: JSONObject): Boolean = false
}

class Core private constructor(val ctx: Context) : Link.Events {
    val store = Store(ctx)
    init { I18n.init(ctx, store) }
    val version = MutableStateFlow(0)
    val bg = Executors.newScheduledThreadPool(2) { r -> Thread(r, "td-core").apply { isDaemon = true } }
    private val main = Handler(Looper.getMainLooper())

    val discovery = Discovery(ctx, { JSONObject().put("id", store.deviceId).put("name", store.deviceName) }, ::changed, ::onInvite)
    val link = Link(store, this)
    // Computers that aren't on this phone's network, through Bluetooth (Ble.kt).
    val ble = Ble(ctx, { JSONObject().put("id", store.deviceId).put("name", store.deviceName).put("os", Proto.OS) },
        { id -> store.hosts().any { it.id == id } }, ::changed, ::onInvite)
    val bleOn get() = store.flag("ble", true)
    val bleWifiOff get() = store.flag("bleWifiOff", true) // General's Turn off Bluetooth on Wi-Fi connections (bleTick)
    // … and PCs that connect to us: this phone advertises (BleServe.kt), as a PC's Bluetooth often can't.
    // Let computers connect (DialIn.kt): off until the switch is on.
    val dialIn = DialIn(this)
    val dialInOn get() = store.flag("dialIn", false)
    fun setDialIn(on: Boolean) {
        store.setFlag("dialIn", on)
        discovery.dialPort = if (on) dialIn.start() else 0.also { dialIn.stop() }
        discovery.beacon()
        changed()
    }
    // Only one session: not while a computer holds it, a pairing is on, or a phone has it.
    fun dialInAdmits(): Boolean = dialInOn && !link.connected && link.state != "connecting" && link.pair == null && !peer.connected
    // A computer dialed this phone: the usual session over the pipe, or pairing when it isn't paired yet.
    fun onDialed(id: String, port: Int) {
        stopReturn()
        resumeUntil = 0
        val h = store.hosts().find { it.id == id }
        if (h != null) link.connect(h.copy(address = "127.0.0.1", port = port))
        else link.startPairing("127.0.0.1", port, tr("Your computer"))
    }
    val serve = BleServe(ctx, { JSONObject().put("id", store.deviceId).put("name", store.deviceName).put("os", Proto.OS) }, ::changed, ::onServeOpen, { dialIn.port })
    init {
        link.bleRx = { maxOf(ble.lastDown, serve.lastRx) }
        discovery.onHost = { returnTick(); lateResume() }
    }

    // An unpaired computer asked us to pair (shown until acted on).
    @Volatile var invite: Found? = null; private set
    // Resume: until when we try to get a dropped session back.
    @Volatile private var resumeUntil = 0L
    @Volatile private var resumeHost: Host? = null
    private val returnPrefs = ctx.getSharedPreferences("phone-return", Context.MODE_PRIVATE)
    @Volatile private var returnGeneration = 0
    @Volatile private var returnAfter = 0L
    private var returnFailures = 0
    private var returnFailed = 0L // when, by elapsedRealtime

    val sync = PairSync(this)
    val clip = Clip(this)
    val notifs = Notifs(this)
    val history = History(this) // the clipboard's and notifications' history, kept encrypted when asked (History.kt)
    val files = Files(this)
    val fclip = FileClip(this)
    // When the phone isn't near (Near.kt): what a computer gets and may do then. Made only once one of its
    // switches is on, or the computer locks itself by it; while all is off there's none, and nothing asks it.
    val nearSlot = NearSlot({ NearSlot.leftOn({ store.flag(it, false) }, store.prefsString("near.adb", ""), store.hosts().map { it.id }) }) { Near(this) }
    val nearIf: Near? get() = nearSlot.now
    val dnd = Dnd(ctx) // Do Not Disturb here, for a computer that follows it
    val info = PhoneInfo(this)
    val apps = Apps(this)
    val wake = Wake(this)
    val adb = Adb(this)
    val pointer = Pointer(this)
    val flickIn = FlickIn(this)
    val input = Input(this)
    val drive = Drive(this)
    val screen = Screen(this)
    val macSound = MacSound(this)
    val shortcuts = Shortcuts(this)
    val kvm = Kvm(this)
    val deck = Deck(this) // the Deck: buttons here the computer runs (only when it offers it)
    val pluginPages = PluginPages(this) // pages of the plugins on the computer (only when it offers one)
    val remote = Remote(this) // this phone as the computer's touchpad, keyboard and gamepad (the Remote page)
    // …and as a Bluetooth gamepad for any computer: made only when it's on or the Remote page asks.
    private val btPadLazy = lazy { BtPad(this) }
    val btPad by btPadLazy
    val btPadMade: Boolean get() = btPadLazy.isInitialized()
    val updates = Updates(this)
    val net = Netlink(this)
    val fast = FastWifi(this)
    val hub = Hub(this) // Calls, Messages and Photos on the computer: nothing runs until one is on
    val share = FolderShare(this) // shared folders with the computer, both ways
    val phoneDrive = PhoneDrive(this) // TwinDesk Drive and synced folders with the computers (off until turned on)
    val tether = Tether(this) // Internet over USB: the computer's internet through the cable (only when it offers it)
    val phoneNet = PhoneNet(this) // this phone's internet for the computer (only when it asks, #361)
    val sound = PhoneSound(this) // this phone's sound there without wireless debugging
    val mirror = PhoneMirror(this) // this phone's screen there without wireless debugging
    val shots = Screenshots(this) // screenshots both ways, onto the other clipboard
    val nowPlaying = NowPlaying(this) // what plays here, for the computer's media controls
    val rezume = Rezume(this) // ReZume: go on with what's in use on the other device (off until turned on)
    val drop = Drop(this) // Drop: one conversation with every device (shared/drop.js)
    val unlock = Unlock(this) // Biometric unlock: this phone's fingerprint unlocks a Full KVM computer (off until turned on)
    val phoneKey = PhoneKey(this) // a computer's Touch ID or Windows Hello unlocks this phone (off until turned on)
    val mesh = MeshMgr(this) // the whole mesh's computers on Overview (shared/mesh-view.js, read only): asks only while shown
    val dev = DevCtl(this) // this phone's controls on the computer's Overview, the computer's on the Computer page
    val appList = AppList(this) // the phone's apps, for the pages that pick some (Notifications, Banking apps)
    val bank = BankGuard(this) // a banking app opened: debugging off, and TwinDesk exits (General › Banking apps)
    val pcApps = PcApps(this) // the computer's apps here, each window in its own window (the Apps page)
    val term = Term(this) // the computer's terminal here: the Terminal page
    val pcMedia = PcMedia(this) // what plays on the computer: the Media page and a media notification here
    val debugLog = DebugLog(this) // this app's own log, kept in files, for the computers' Debug (shared/phone-debug.js)
    val pcPerf = PcPerf(this) // the PC performance widget's numbers (Widgets.kt)
    val wakePc = WakePc(this) // how to wake the computers over the network (Widgets.kt)
    val widgets = Widgets(this) // the home screen widgets: nothing runs until one is placed
    val taskAlerts = TaskAlerts(this) // terminal task alerts from the computer (TaskAlerts.kt, docs/local-api.md)
    // Connect with Android: another phone, on a session of its own beside the computer's (Peer.kt).
    // Not a Feature: the computer's messages never reach it, nor its the computer.
    val peer = Peer(this)
    // General › Modules (Modules.kt): the modules off when this process started; a page off isn't
    // shown and its features hear nothing from the computer.
    val modulesAtStart: Set<String> = Modules.off(store)
    fun moduleOn(id: String) = id in Modules.FIXED || id !in modulesAtStart
    private val features: List<Feature> = listOf(pluginPages, net, fast, sync, clip, notifs, files, fclip, info, apps, wake, adb, pointer, flickIn, input, drive, pcApps, screen, macSound, shortcuts, kvm, remote, hub, share, phoneDrive, sound, mirror, shots, nowPlaying, rezume, dev, mesh, pcMedia, term, deck, tether, phoneNet, drop, unlock, phoneKey, debugLog, pcPerf, wakePc)
        .filter { f ->
            when (f) {
                clip, fclip -> moduleOn("clipboard")
                notifs -> moduleOn("notifications")
                rezume -> moduleOn("rezume")
                drop -> moduleOn("drop")
                remote -> moduleOn("remote")
                pcMedia, nowPlaying -> moduleOn("media")
                sound, macSound -> moduleOn("sound")
                hub -> listOf("calls", "messages", "photos", "fileaccess").any(::moduleOn)
                term -> moduleOn("terminal")
                deck -> moduleOn("deck")
                pcApps -> moduleOn("apps")
                pluginPages -> moduleOn("plugins")
                phoneDrive -> moduleOn("files")
                else -> true
            }
        }

    val host: Host? get() = if (link.connected) link.host else null
    val returning: Host? get() = if (!link.connected) returnHost() else null

    // Not after Exit (the notification's): Android brings the process back for the notification
    // listener or the Accessibility service, and nothing should start or show then. wake() (TwinService.start:
    // the app opened, the phone restarted, a cable) starts it again.
    private var started = false
    private fun start() {
        if (started || store.flag("exited", false)) return
        started = true
        discovery.free = { !link.connected && link.state != "connecting" && link.pair == null && !peer.connected }
        discovery.start()
        if (dialInOn) discovery.dialPort = dialIn.start()
        bg.scheduleWithFixedDelay({ runCatching { returnTick() }.onFailure { Log.e("TwinDesk", "reconnect", it) } }, 3, 3, TimeUnit.SECONDS)
        runCatching { peer.start() }.onFailure { Log.e("TwinDesk", "peer", it) }
        Notify.channels(ctx)
        updates.start()
        if (store.flag("remote.btpad", false)) btPad.start()
        runCatching { bank.start() }.onFailure { Log.e("TwinDesk", "bank", it) }
        bg.scheduleWithFixedDelay({ runCatching { performanceTick() }.onFailure { Log.e("TwinDesk", "performance", it) } }, 2, 2, TimeUnit.SECONDS)
        bg.scheduleWithFixedDelay({ runCatching { bleTick() }.onFailure { Log.e("TwinDesk", "ble", it) } }, 2, 2, TimeUnit.SECONDS)
        // Quiet links (Link.kt, shared/quiet.js, #143): what keeps the session pinging every second.
        // Clipboard, notifications and cursor sharing switched on don't: their messages go when
        // something happens, and a message makes the link active at once.
        link.keepPinging = performance
        link.moving = { files.moving }
        link.busyHere = {
            screen.viewing || adb.viewed || remote.active || files.moving || mirror.wanted || sound.wanted || SoundService.running != null ||
                MainActivity.shown
        }
        nearSlot.start()
        // Another network (home again): a return that had slowed down starts over. Android tells, nothing asks.
        runCatching {
            ctx.getSystemService(android.net.ConnectivityManager::class.java).registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(n: android.net.Network) { bg.execute { runCatching { if (returnHost() != null) returnNow() } } }
            })
        }
        // The screen came on or the phone was unlocked: look at the session now (a dead one is found
        // within seconds instead of at the next quiet ping).
        runCatching {
            ctx.registerReceiver(object : android.content.BroadcastReceiver() {
                override fun onReceive(c: Context, i: android.content.Intent) { link.wake(); nearIf?.screenOn() }
            }, android.content.IntentFilter().apply { addAction(android.content.Intent.ACTION_SCREEN_ON); addAction(android.content.Intent.ACTION_USER_PRESENT) })
        }
    }

    // General › Connections › Prioritize performance over battery life (off): on, the session pings
    // every second even when nothing is in use (as before); off, an idle one goes quiet.
    var performance: Boolean
        get() = store.flag("performance", false)
        set(on) { store.setFlag("performance", on); link.keepPinging = on; changed() }

    // General › Connections › Reconnect in the background (on): a session that dropped by accident is
    // taken up again with TwinDesk closed. Off: only once TwinDesk is opened (foreground()).
    // General › Tailscale (Tailnet.kt): on unless switched off.
    var tailscale: Boolean
        get() = store.flag("tailscale", true)
        set(on) { store.setFlag("tailscale", on); changed() }
    // General › Connections › Reconnect over Bluetooth (off): a dropped session is also taken up again
    // when only Bluetooth sees the computer (lateResume).
    var bleResume: Boolean
        get() = store.flag("bleResume", false)
        set(on) { store.setFlag("bleResume", on); changed() }
    var reconnectBg: Boolean
        get() = store.flag("reconnectBg", true)
        set(on) { store.setFlag("reconnectBg", on); changed() }
    @Volatile private var resumeLater: Host? = null

    // MainActivity on screen: a session put off by Reconnect in the background, and a look at the
    // current one.
    fun foreground() {
        bank.opened() // Banking apps: Restore when TwinDesk opens
        phoneDrive.opened()
        link.wake()
        if (returnHost() != null) { returnNow(); return }
        val h = resumeLater ?: return
        resumeLater = null
        if (link.connected || link.state == "connecting" || link.pair != null || peer.connected) return
        val known = store.hosts().find { it.id == h.id } ?: return
        Log.i("TwinDesk", "opened: reconnecting to ${known.name}")
        bg.execute { connect(known) }
    }
    fun background() { if (inBackground() && returnHost() != null) link.pauseConnecting() }
    // A linked computer came near (CompanionLink): the return to it starts now rather than at the next
    // tick. Only a return (a Mac this phone was in a session with, never taking over): nothing else.
    fun near() {
        if (bank.pending) return // a banking app is open: connecting would turn debugging back on under it
        link.wake()
        if (returnHost() != null) returnNow()
    }
    @Synchronized private fun returnNow() { returnAfter = 0L; returnFailures = 0; returnTick() }
    private fun inBackground() = !reconnectBg && !MainActivity.shown

    // Every 2 s: Bluetooth scans while it may be needed (not connected, or connected through it),
    // and a session through Bluetooth moves onto the network as soon as the computer is seen there
    // (the same Wi-Fi, or a group Netlink made). On the same Wi-Fi, with General's Turn off Bluetooth
    // on Wi-Fi connections on, Bluetooth goes altogether (its fallback, then its links): the Wi-Fi
    // dropping ends the session, which comes back over Bluetooth (resume). On a group Netlink made,
    // or a USB cable, it stays as the fallback.
    private val resumeTried = HashMap<String, Long>()
    private fun bleTick() {
        ble.prune()
        if (bleWifiOff && link.connected && net.via == "Wi-Fi") {
            link.dropAlt()
            ble.trim()
            serve.trim()
        }
        val want = bleOn && ble.allowed() && ble.radioOn && (!link.connected || link.ble)
        ble.scan(want)
        if (!bleOn && ble.found.isNotEmpty()) ble.stop()
        serve.advertise(bleOn && serve.allowed() && ble.radioOn && !link.connected && !peer.connected) // a phone holds the session: computers wait
        if (!bleOn && serve.found.isNotEmpty()) serve.stop()
        val h = link.host
        if (link.connected && !link.ble) screen.onWifi()
        if (bleResume && !link.connected) lateResume() // a computer only Bluetooth sees sends no beacon
        if (h == null || !link.connected || !link.ble || link.resuming) return
        val now = System.currentTimeMillis()
        val f = discovery.found[h.id]
        if (f != null) {
            if (now - (resumeTried[f.address] ?: 0) < 8000) return
            resumeTried[f.address] = now
            Log.i("TwinDesk", "${h.name} is on the network at ${f.address}: moving the session there")
            link.resume(f.address, f.port)
            return
        }
        // Not seen on the network (it drops broadcasts, #287): the computer's own LAN addresses from its
        // welcome, one per try, each again after 30 s; a dial that fails leaves the session on Bluetooth.
        if (link.hostLanPort == 0) return
        val a = Lan.reachable(link.hostLan).firstOrNull { now - (resumeTried[it] ?: 0) >= 30000 } ?: return
        resumeTried[a] = now
        Log.i("TwinDesk", "${h.name} not seen on the network: trying its address $a from the session")
        link.resume(a, link.hostLanPort)
    }

    // Computers near: on the network, then the ones only Bluetooth sees.
    fun nearby(): List<Found> {
        val net = discovery.list()
        val near = net + ble.found.values.filter { b -> bleOn && net.none { it.id == b.id } }.sortedBy { it.name }
        return near + serve.found.values.filter { b -> bleOn && near.none { it.id == b.id } }.sortedBy { it.name }
    }

    fun isNear(id: String) = near(discovery.found.containsKey(id), bleOn, ble.found.containsKey(id) || serve.found.containsKey(id))

    // Wi-Fi out of power save while a screen streams either way, or the Remote is in use (power
    // save adds 50–200 ms bursts).
    private val wifiFast by lazy { WifiFast(ctx) }

    // General › Run in the background (on by default): connected with the app closed, and started with
    // the phone. Off: only while the app is open (swiping it away stops TwinDesk, as Exit does).
    var background: Boolean
        get() = store.flag("background", true)
        set(on) { store.setFlag("background", on); changed() }

    // General › Language: the pages redraw at once (tr() reads I18n.lang); the notification
    // channels' names and the status notification follow.
    fun setLanguage(code: String) {
        I18n.choose(code, store)
        Notify.channels(ctx)
        changed()
    }

    fun changed() {
        // (runCatching: discovery may report before every feature exists)
        val pcFast = link.connected && !link.wired && (screen.viewing || adb.viewed || remote.active)
        val peerFast = peer.connected && (
            PeerScreen.viewer != null ||
            PeerScreen.screenActive ||
            PeerScreen.standaloneSoundActive ||
            peer.isPlayingAudio ||
            peer.isCapturingAudio
        )
        runCatching { wifiFast.hold(pcFast || peerFast) }
        runCatching { link.nudge() } // a hold started or ended: the computer hears within a tick
        version.value++
        main.post { TwinService.refresh(ctx); if (started) bank.checkSoon(); widgets.changed() }
    }

    // Away from the computer, what's held stays here (Near.kt). Through Bluetooth, files wait for Wi-Fi (Netlink.holdOut).
    fun send(m: JSONObject): Boolean = nearSlot.asks { it.holds(m) } || net.holdOut(m) || link.send(m)

    fun hosts(): List<Host> = store.hosts()

    // The UI's Connect, or the Mac's invite: take the session.
    fun connect(h: Host) {
        if (link.connected && link.host?.id == h.id && link.host?.fp == h.fp) return
        stopReturn()
        resumeHost = null // an older drop's: a late resume mustn't dial it while this one waits
        connect(h, false)
    }

    // skipNet: the network just failed to reach it (a stale address after the Wi-Fi went): Bluetooth first.
    private fun connect(h: Host, skipNet: Boolean) {
        resumeUntil = 0
        // The computer's screen, input and sound through ADB need wireless debugging: switch it on as
        // we connect (unless that computer said it doesn't use it: all through Native there).
        if (adb.canEnable && !adb.wifiDebugging && adb.neededBy(h) && !bank.pending && nearIf?.screen(h.id) != true) adb.enable(true)
        val seen = if (skipNet) null else discovery.found[h.id]
        if (seen != null && (seen.address != h.address || seen.port != h.port)) {
            h.address = seen.address
            h.port = seen.port
            store.putHost(h)
        }
        // Not on this network but near: through Bluetooth (a PC's link to us first: blePipe).
        val viaBle = seen == null && bleOn && (serve.get(h.id) != null || ble.get(h.id) != null)
        triedNet = !viaBle
        if (viaBle) {
            val gen = returnGeneration
            val pairs = pairTurn
            val phone = peer.connected // one already on: this Connect takes the session back (onWelcome)
            bg.execute {
                val port = blePipe(h.id)
                // Overtaken meanwhile (Connect, Disconnect, Forget, Pair, a phone): drop this dial; an unused pipe expires.
                if (gen != returnGeneration || pairs != pairTurn || (peer.connected && !phone) || store.hosts().none { it.id == h.id }) return@execute
                if (port != null) link.connect(h, blePort = port)
                else if (h.address != "127.0.0.1") link.connect(h)
            }
            return
        }
        // Not seen on this network: every other Connect through Tailscale, when both are on it (#161).
        // The address is for this attempt only (a copy); discovery puts the network's back.
        if (seen == null && tailscale) {
            tailTurn = !tailTurn
            val t = Tailnet.address(h)
            if (tailTurn && t != null && t != h.address && Tailnet.onIt()) {
                Log.i("TwinDesk", "${h.name} isn’t on this network: through Tailscale")
                link.connect(h.copy(address = t))
                return
            }
        }
        // Not seen here either way: every other Connect through the computer's own relay, if it has one.
        val r = h.relay
        if (seen == null && r != null) {
            relayTurn = !relayTurn
            if (relayTurn) {
                bg.execute {
                    val port = Relay.open(r)
                    if (port != null) {
                        Log.i("TwinDesk", "${h.name} isn’t on this network: through its relay")
                        link.connect(h.copy(address = "127.0.0.1", port = port))
                    } else link.connect(h)
                }
                return
            }
        }
        link.connect(h)
    }
    @Volatile private var tailTurn = false
    @Volatile private var relayTurn = false
    @Volatile private var pairTurn = 0 // Pair over Bluetooth, which ends the return only once its pipe opens

    // A PC opened a pipe on its own (its Pair or Connect, an invite): a paired one connects through
    // it now, an unpaired one is shown as an invite (Pair asks it for a pipe again).
    private fun onServeOpen(f: Found, port: Int): Boolean {
        val h = store.hosts().find { it.id == f.id }
        if (h == null || link.connected || link.state == "connecting" || link.pair != null || peer.connected) {
            if (h == null) onInvite(f.copy(invited = true))
            return false
        }
        Log.i("TwinDesk", "${f.name} opened a Bluetooth pipe: connecting")
        stopReturn()
        resumeUntil = 0
        link.connect(h, blePort = port)
        return true
    }

    // The computer found this device on a USB cable (adb reverse to its port, then a broadcast:
    // WiredReceiver): take the session through the cable, also from a Wi-Fi session with it. Not
    // paired with it yet: pair through the cable (no Wi-Fi needed), then the session follows.
    fun connectWired(id: String, port: Int, nonce: String, name: String) {
        if (link.host?.id == id && link.wired && link.state in setOf("connected", "connecting")) return
        if (peer.connected) { Log.i("TwinDesk", "USB: ${name.ifEmpty { id }} found, but another phone is connected"); return }
        val h = store.hosts().find { it.id == id }
        if (h == null) {
            if (link.pair != null && link.pair?.phase != "failed") { Log.i("TwinDesk", "USB: already pairing"); return }
            Log.i("TwinDesk", "USB: pairing with ${name.ifEmpty { id }} through the cable")
            stopReturn()
            resumeUntil = 0
            wiredNonce = nonce
            invite?.let { discovery.clearInvite(it.id) }
            invite = null
            link.startPairing("127.0.0.1", port, name.ifEmpty { "Computer" }, nonce)
            return
        }
        Log.i("TwinDesk", "USB: connecting to ${h.name} through the cable")
        stopReturn()
        resumeUntil = 0
        wiredNonce = nonce
        link.connect(h, port)
    }
    @Volatile private var wiredNonce = ""

    // The computer's pairing QR code, scanned here (QrActivity): the first of its addresses that
    // answers, then pairing with its nonce (only Allow there, as on the cable). A computer already
    // paired connects where discovery sees it or at its stored address; only when neither answers,
    // at the code's address for this one attempt, never stored: a browsable link can't re-point it,
    // and the session pins the computer's certificate, so another machine there fails.
    // false: none of them answers from this network.
    fun connectQr(id: String, addrs: List<String>, port: Int, nonce: String, name: String): Boolean {
        if (id.isBlank() || port !in 1..65535) return false
        val answers = { a: String, p: Int ->
            runCatching { java.net.Socket().use { s -> s.connect(java.net.InetSocketAddress(a, p), 800) }; true }.getOrDefault(false)
        }
        store.hosts().find { it.id == id }?.let { h ->
            val use = if (discovery.found[h.id] != null || answers(h.address, h.port)) h
                else addrs.firstOrNull { answers(it, port) }?.let { h.copy(address = it, port = port) } ?: return false
            Log.i("TwinDesk", "QR: connecting to ${h.name}")
            connect(use)
            return true
        }
        val address = addrs.firstOrNull { answers(it, port) } ?: return false
        stopReturn()
        resumeUntil = 0
        Log.i("TwinDesk", "QR: pairing with ${name.ifEmpty { id }} at $address")
        invite?.let { discovery.clearInvite(it.id) }
        invite = null
        link.startPairing(address, port, name.ifEmpty { "Computer" }, nonce, qr = true)
        return true
    }

    fun disconnect() {
        stopReturn()
        resumeUntil = 0
        resumeHost = null
        resumeLater = null
        link.disconnect() // parting first, so a queue flush already in flight cannot send
        clip.abandonQueue()
    }

    // Another paired computer, while connected: this one is let go (bye), then that one.
    fun switchTo(h: Host) {
        disconnect()
        connect(h)
    }

    fun pair(f: Found) {
        if (f.address.isBlank() || (!f.address.startsWith("blp:") && !f.address.startsWith("ble:") && f.port !in 1..65535)) return
        invite = null
        discovery.clearInvite(f.id)
        if (f.address.startsWith("blp:") || f.address.startsWith("ble:")) {
            // Through Bluetooth: "Connecting…" at once (the pipe takes a few seconds), and why when it
            // doesn't open (it used to say nothing, so Pair looked dead).
            link.pairOpening(f.name)
            pairTurn++
            bg.execute {
                val port = blePipe(f.id)
                if (link.pair?.phase != "connecting" || link.pair?.port != 0) return@execute // cancelled meanwhile
                if (port != null) { stopReturn(); link.startPairing("127.0.0.1", port, f.name, viaBle = true) }
                else link.pairUnreachable(tr("No answer from {name} over Bluetooth. Open TwinDesk on it or use the same Wi-Fi, then pair again.", "name" to f.name))
            }
            return
        }
        stopReturn()
        link.startPairing(f.address, f.port, f.name)
    }

    // A pipe to a computer near over Bluetooth: through the link a PC holds to us (BleServe) first,
    // as it is up already, else to the computer's own advertising (Ble), which a PC's Bluetooth
    // often can't keep up (it was tried first, and Pair failed in silence when it was stale).
    private fun blePipe(id: String): Int? =
        (if (serve.get(id) != null) serve.open(id) else null) ?: (if (ble.get(id) != null) ble.open(id) else null)

    fun pairAddress(address: String) {
        val use = address.trim()
        if (use.isEmpty()) return
        stopReturn()
        link.startPairing(use, Proto.PORT, use)
    }

    fun dismissInvite() {
        invite?.let { discovery.clearInvite(it.id) }
        invite = null
        changed()
    }

    fun forget(id: String) {
        clip.forgetQueue(id)
        pluginPages.forget(id)
        if (returnHost()?.id == id) stopReturn()
        taskAlerts.forget(id)
        nearIf?.forget(id)
        store.setFlag("contacts.backup.$id", false)
        store.setPrefsString("wol.$id", "")
        if (link.host?.id == id) link.disconnect()
        store.forgetHost(id)
        changed()
    }

    private fun onInvite(f: Found) {
        val h = store.hosts().find { it.id == f.id }
        if (h != null) {
            // A phone holds the session (one at a time): the computer waits; Connect here takes it back.
            if (peer.connected) { Log.i("TwinDesk", "invite from ${f.name}: a phone holds the session"); return }
            Log.i("TwinDesk", "invite from ${f.name}: connecting")
            if (link.host?.id == h.id && (link.state == "connected" || link.state == "connecting")) return
            if (!f.address.startsWith("ble:") && !f.address.startsWith("blp:")) {
                h.address = f.address
                h.port = f.port
            }
            connect(h)
            return
        }
        if (link.pair != null) return
        invite = f
        Notify.invite(ctx, f.name)
        changed()
    }

    // ---- Link.Events ----

    override fun onChange() {
        screen.doctorLinkChanged()
        runCatching { share.linkChanged() } // the session moved (Bluetooth <-> Wi-Fi): shared folders follow
        runCatching { phoneDrive.linkChanged() } // … and synced folders
        runCatching { remote.linkChanged() } // … and the Remote page's pace
        runCatching { taskAlerts.linkChanged() }
        changed()
    }

    override fun onWelcome(host: Host) {
        Log.i("TwinDesk", "session with ${host.name}")
        rememberReturn(host, link.sessionMarker())
        resumeUntil = 0
        resumeHost = null // an older drop's: this session's end decides anew
        Notify.cancelInvite(ctx)
        // One session: a phone's ends (Peer.started ends ours the other way).
        if (peer.connected) { Log.i("TwinDesk", "ending the phone session for ${host.name}"); peer.disconnect() }
        // Tells the computer which of its USB devices this is (its screen and input use that one).
        if (link.wired) link.send(JSONObject().put("t", "phone.wired").put("nonce", wiredNonce))
        // Paired through the cable: its network address once discovery has seen it.
        val seen = discovery.found[host.id]
        if (host.address == "127.0.0.1" && seen != null) {
            host.address = seen.address
            host.port = seen.port
            store.putHost(host)
        }
        runCatching { nearIf?.onWelcome(host) }.onFailure { Log.e("TwinDesk", "near", it) }
        for (f in features) runCatching { f.onWelcome(host) }.onFailure { Log.e("TwinDesk", "welcome", it) }
        changed()
    }

    override fun onMessage(m: JSONObject, route: Link.TrustedRoute?, source: okhttp3.WebSocket) {
        val t = m.optString("t")
        if (t == Proto.T.TASK_ALERT) {
            val alert = TaskAlertGate.parse(m.opt("id"), m.opt("title"), m.opt("ok"))
            main.post { taskAlerts.receive(alert, route) }
            return
        }
        main.post {
            if (t == "rtc.offer") {
                screen.onOffer(m, route)
                return@post
            }
            if (t == "tds.offer") {
                screen.onTdsOffer(m, route)
                return@post
            }
            if (t == "near.lock") { nearSlot.lock(m.optBoolean("on"))?.onMessage(t, m); return@post }
            if (nearSlot.asks { it.refuses(t, m) || it.onMessage(t, m) }) return@post // away from the computer (Near.kt)
            for (f in features) {
                val mine = try {
                    if (f === clip) clip.onMessage(t, m, route) else f.onMessage(t, m)
                } catch (e: Exception) { Log.e("TwinDesk", "message $t", e); true }
                if (mine) return@post
            }
        }
    }

    // phone.in on the mirror's TdStream: as in the session, which has it too.
    fun onPhoneIn(m: JSONObject) {
        if (m.optString("t") != Proto.T.PHONE_IN) return
        main.post {
            if (link.connected && !nearSlot.asks { it.refuses(Proto.T.PHONE_IN, m) }) runCatching { input.early(m) }.onFailure { Log.e("TwinDesk", "phone.in", it) }
        }
    }

    override fun onClosed(host: Host, code: String?) {
        main.post {
            // bad_token forgets the pair in Link before this runs. A drop keeps the while-away queue.
            clip.onSessionEnded(code, host.id)
            runCatching { nearIf?.onClosed() }
            for (f in features) runCatching { f.onClosed() }
            changed()
        }
        // Capable Macs can be reclaimed without taking another session. Keep this intent across
        // outages, sleep and process death, until Disconnect/Forget/replacement explicitly ends it.
        if (link.ble && returnHost()?.id == host.id) stopReturn()
        if (returnHost()?.id == host.id) {
            if (link.state == "failed" || code in setOf("local", "reclaim", "bad_message", Proto.E.VERSION_MISMATCH, Proto.E.RELEASED, Proto.E.REPLACED, Proto.E.BAD_TOKEN)) stopReturn()
            else {
                returnFailures = (returnFailures + 1).coerceAtMost(8)
                returnFailed = android.os.SystemClock.elapsedRealtime()
            }
            return
        }
        // Legacy peers retain the existing thirty-second retry behavior.
        val accidental = code == null || code !in setOf("local", "paused", "reclaim", Proto.E.RELEASED, Proto.E.REPLACED, Proto.E.BAD_TOKEN, Proto.E.BUSY, Proto.E.ASLEEP)
        if (!accidental || link.state == "failed") { resumeHost = null; return } // not one to take up again later either (lateResume)
        if (inBackground()) { resumeLater = host; Log.i("TwinDesk", "dropped in the background: reconnecting when TwinDesk opens"); return }
        if (resumeUntil == 0L) resumeUntil = System.currentTimeMillis() + Proto.PHONE_GRACE_MS
        resumeHost = host
        bg.schedule({ resume() }, 1500, TimeUnit.MILLISECONDS)
    }

    // This is only consent to return to one already-paired Mac, never permission to take over.
    // Synchronous removal makes Disconnect survive an immediate process death.
    @Synchronized private fun stopReturn() {
        link.invalidateReturn()
        returnGeneration++
        returnAfter = 0L
        returnFailures = 0
        returnPrefs.edit().remove("host").commit()
        changed()
    }

    @Synchronized private fun rememberReturn(h: Host, socket: Any?) {
        if (!link.canRememberReturn(h, socket)) return
        returnGeneration++
        returnAfter = 0L
        returnFailures = 0
        returnPrefs.edit().remove("host").commit()
        if (h.os in RETURN_OS && link.canReclaim && !link.ble) {
            returnPrefs.edit().putString("host", JSONObject().put("id", h.id).put("fp", h.fp).toString()).commit()
        }
    }

    private fun returnHost(): Host? {
        val saved = returnPrefs.getString("host", null) ?: return null
        val o = runCatching { JSONObject(saved) }.getOrNull() ?: return null
        return store.hosts().find { it.os in RETURN_OS && it.id == o.optString("id") && it.fp == o.optString("fp") }
    }

    @Synchronized private fun returnTick() {
        val h = returnHost() ?: return
        if (inBackground() || link.connected || link.state == "connecting" || link.pair != null || peer.connected) return
        val now = System.currentTimeMillis()
        if (now < returnAfter) return
        val seen = discovery.found[h.id]
        val since = android.os.SystemClock.elapsedRealtime() - returnFailed
        if (since < returnWait(returnFailures, slow = false)) return
        if (since < returnWait(returnFailures, slow = true) && seen == null && ctx.getSystemService(android.os.PowerManager::class.java)?.isInteractive == false && Lan.reachable(listOf(h.address)).isEmpty()) return // on its own Wi-Fi never slower: with the screen off it may only not be heard
        if (seen != null && (seen.os !in RETURN_OS || !seen.rc)) return
        val gen = returnGeneration
        returnAfter = now + 5000L
        // Discovery refreshes a roamed LAN address. Without broadcasts (screen off), a pinned
        // stored-address dial still works; old hosts reject rc+resume rather than taking over.
        val dial = if (seen != null) h.copy(address = seen.address, port = seen.port) else h
        val address = dial.address.lowercase().removeSurrounding("[", "]")
        if (dial.port !in 1..65535 || address.isBlank() || address == "localhost" || address == "::1" || address.startsWith("127.") || address.startsWith("::ffff:127.") || address.startsWith("ble:") || address.startsWith("blp:")) return
        // A beacon only supplies a candidate for this dial. Link saves it after the pinned
        // TLS handshake and the matching Mac welcome, never before authentication.
        link.connect(dial, reclaim = true) {
            val same = gen == returnGeneration && returnHost()?.let { it.id == h.id && it.fp == h.fp } == true
            val paused = same && inBackground()
            link.denyCode = if (paused) "paused" else "local"
            same && !paused && !peer.connected
        }
    }

    @Volatile private var triedNet = false

    // once: a late resume's single try, whatever the window says (it may wait for a thread).
    private fun resume(once: Boolean = false) {
        val h = resumeHost ?: return
        if ((!once && System.currentTimeMillis() > resumeUntil) || link.connected || link.state == "connecting" || link.pair != null || peer.connected) return
        if (inBackground()) { resumeLater = h; return }
        Log.i("TwinDesk", "resuming the session with ${h.name}")
        val until = resumeUntil
        val known = store.hosts().find { it.id == h.id } ?: return
        val seen = discovery.found[h.id]
        val changedAddress = seen != null && (seen.address != known.address || seen.port != known.port)
        connect(known, triedNet && !changedAddress)
        resumeUntil = until // connect() clears it; keep the window open for the next drop
    }

    // A drop the grace window didn't mend (the phone dozing: its Wi-Fi asleep, the computer not
    // answering yet): taken up again as soon as that computer is near again (on the network, or over
    // Bluetooth with bleResume), at most every LATE_RESUME_MS, instead of waiting for Connect (#439). Not after
    // Disconnect, Forget, or once the phone heard the computer let go or take another device. A
    // takeover while the phone is disconnected isn't heard of.
    @Volatile private var lateTried = 0L
    @Synchronized private fun lateResume() { // from discovery's thread and bleTick's
        val h = resumeHost ?: return
        val now = System.currentTimeMillis()
        val busy = link.connected || link.state == "connecting" || link.pair != null || peer.connected
        if (!lateResumeDue(now, resumeUntil, lateTried, busy, if (bleResume) isNear(h.id) else discovery.found[h.id] != null)) return
        lateTried = now
        Log.i("TwinDesk", "${h.name} is near again: reconnecting")
        val onNet = discovery.found[h.id] != null
        resumeUntil = now + lateResumeWindow(onNet)
        bg.execute { resume(once = !onNet) }
    }

    // General › Connections › Prioritize performance over battery life, while connected over the
    // network: the CPU and the Wi-Fi radio stay awake. Without them Doze stopped the second-by-second
    // pings with the screen off, and the computer closed the session after 8 s of silence (#439).
    private val perfWake = runCatching {
        (ctx.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "TwinDesk:performance")
    }.getOrNull()?.apply { setReferenceCounted(false) }
    @Suppress("DEPRECATION")
    private val perfWifi = runCatching {
        (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as android.net.wifi.WifiManager).createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "TwinDesk:performance")
    }.getOrNull()?.apply { setReferenceCounted(false) }
    private var perfHeld = false
    private var perfAt = 0L
    @Synchronized private fun performanceTick() {
        val on = performance && link.connected && !link.ble
        val now = System.currentTimeMillis()
        if (on) {
            // Taken for PERF_HOLD_MS at a time and renewed: a lock that's never let go can't outlive the app.
            if (!perfHeld || now - perfAt > PERF_HOLD_MS / 2) { runCatching { perfWake?.acquire(PERF_HOLD_MS) }; perfAt = now }
            if (!perfHeld) { runCatching { perfWifi?.acquire() }; perfHeld = true; Log.i("TwinDesk", "performance: the CPU and Wi-Fi stay awake while connected") }
        } else if (perfHeld) {
            perfHeld = false
            runCatching { if (perfWake?.isHeld == true) perfWake.release() }
            runCatching { if (perfWifi?.isHeld == true) perfWifi.release() }
            Log.i("TwinDesk", "performance: may sleep")
        }
    }

    companion object {
        private const val PERF_HOLD_MS = 10 * 60_000L
        // Computers that take a paired phone back by itself after a long drop (hello rc:1,
        // #192/#266). Each still has to advertise rc, so an older computer is never dialed this way.
        val RETURN_OS = setOf("mac", "win", "linux")
        @Volatile private var instance: Core? = null
        fun get(ctx: Context): Core = instance ?: synchronized(this) {
            instance ?: Core(ctx.applicationContext).also { instance = it; it.start() }
        }

        fun wake(ctx: Context): Core = get(ctx).also { it.store.setFlag("exited", false); it.bank.opened(); it.start() } // opened: what a banking app had switched off comes back first
    }
}
