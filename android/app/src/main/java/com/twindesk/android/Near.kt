// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// "When the phone isn't near" (General › Connections), set here for each computer, all off:
//   Hold notifications while I'm away       nothing new goes there; back near, what's still on this
//                                           phone goes marked `held` (Recent there, no pop-ups)
//   Screen and control only while I'm near  its screen, app windows, camera, typing and mouse, texts and
//                                           calls from the computer are refused, wireless debugging off
// Near is being on the same network (at first: no Bluetooth at all, only Android's own word that the
// network changed), or the computer's rotating Bluetooth beacon (NearRules.kt; the key comes through the
// session). The phone decides and enforces it (Core.onMessage and
// Core.send ask here); the computer is told, to show it (near.state), and may lock itself (near.lock).
// Nothing runs unless a switch is on (or the computer asked for its lock) and a session is up. By Bluetooth
// it looks for a second or three, 15 s apart while something changes, 1 to 2 minutes when nothing does, and
// as seldom as is picked (Advanced, 4 minutes at first) while the phone lies still (Android's motion sensor says when it doesn't any more, #1027),
// for that beacon alone, on its own beside Ble.kt's scan, which this never touches; a session through
// Bluetooth is read by its own link, with no scan. No alarm: only a motion wakes a sleeping phone, and what
// it knew goes stale. A wakelock only while it looks. What it costs: docs/phone-state.md
package com.twindesk.android

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.UUID

class Near(core: Core) : Feature(core) {
    companion object {
        private const val ANSWER_MS = 5_000L // no near.key by then: a TwinDesk there that doesn't know this
        private const val LOOK_MS = 3_000L // a look at most; three readings end it, mostly within a second
        private const val LINK_GAP_MS = 250L // between readings of a session's own link
        private const val FRESH_MS = 20_000L // held no longer than this: only until a look, not while away
        private const val HERE_MS = 60 * 60_000L
        private const val MEASURE_MS = 10_000L
        private const val BACK_MAX = 30 // notifications sent on coming back
        private const val TCP_ADB = 5555 // where a computer had adb listen on the network (phone-bridge.js)
        private val FULL_UUID = ParcelUuid(UUID.fromString("ffffffff-ffff-ffff-ffff-ffffffffffff"))
    }

    private val main = Handler(Looper.getMainLooper())
    private fun clock() = SystemClock.elapsedRealtime()

    // ---- the switches, for each computer ----

    fun hold(id: String) = core.store.flag("near.hold.$id", false)
    fun screen(id: String) = core.store.flag("near.screen.$id", false)
    fun level(id: String) = core.store.prefsString("near.level.$id", "network").takeIf { it == "desk" || it == "room" } ?: "network"
    fun desk(id: String) = core.store.prefsString("near.desk.$id", "").toIntOrNull() ?: 0
    // Minutes between two looks while the phone lies still, for every computer. It costs battery; a motion looks at once either way.
    val minutes get() = core.store.prefsString("near.every", "").toIntOrNull()?.takeIf { it in NearMeter.STILL_MINUTES } ?: (NearMeter.STILL_MS / 60_000L).toInt()
    fun setMinutes(n: Int) {
        core.store.setPrefsString("near.every", "$n")
        synchronized(this) { meter.moved(clock()); meter.every = minutes * 60_000L } // the phone is in a hand
        main.post { look() } // the look that's due may be one of the old pace's; the next goes by the new one
        core.changed()
    }
    fun setHold(id: String, on: Boolean) = set(id) { core.store.setFlag("near.hold.$id", on) }
    fun setScreen(id: String, on: Boolean) = set(id) { core.store.setFlag("near.screen.$id", on) }
    fun setLevel(id: String, v: String) = set(id) { core.store.setPrefsString("near.level.$id", v) }
    private fun set(id: String, change: () -> Unit) {
        change()
        if (core.host?.id == id) { apply(); told = "" }
        else if (!screen(id)) openAdb()
        refresh()
        if (!hold(hostId)) release()
        core.nearSlot.settle(lockWanted) // all off: as if it had never been
        core.changed()
    }
    // Hold was switched off while away: what waited goes now, as it would coming back.
    private fun release() {
        val keys = synchronized(held) { held.keys.toSet().also { held.clear() } }
        if (keys.isEmpty()) return
        if (beacon.isNotEmpty()) core.notifs.sendHeld(keys, BACK_MAX, quiet = true)
        core.notifs.chatsBack()
    }
    fun forget(id: String) {
        for (k in listOf("hold", "screen")) core.store.setFlag("near.$k.$id", false)
        for (k in listOf("level", "desk")) core.store.setPrefsString("near.$k.$id", "")
        openAdb()
    }

    // ---- the session's state ----

    @Volatile private var hostId = "" // the computer connected now
    @Volatile var lockWanted = false; private set // it locks itself when this phone moves away (near.lock)
    @Volatile private var key: NearClock? = null
    @Volatile private var beacon = "" // its beacon: "" not heard from yet
    private var askedAt = 0L
    private var running = false
    private var levels = NearMeter.levels("room", 0)
    private val meter = NearMeter(levels.first, levels.second).apply { every = minutes * 60_000L }
    @Volatile private var hereUntil = 0L
    @Volatile private var hereAt = "" // which computer
    @Volatile var out = NearOut(false, "searching"); private set
    private var told = ""
    private val held = LinkedHashMap<String, Long>() // notifications that came while away, by key, and when

    val here get() = hereUntil > clock() && hereAt == hostId
    val active get() = running
    private fun wanted(id: String) = id.isNotEmpty() && (hold(id) || screen(id) || lockWanted)
    // The meter's own level: the lock needs the signal, whatever the switches here go by.
    private fun meterLevel(id: String) = level(id).let { if (it == "network") "room" else it }
    private fun byBeacon(id: String) = lockWanted || (hold(id) || screen(id)) && level(id) != "network"

    init { if (core.link.connected) hostId = core.host?.id.orEmpty() } // made in the middle of a session

    override fun onWelcome(host: Host) {
        stop()
        hostId = host.id
        lockWanted = false
        key = null
        beacon = ""
        told = ""
        if (!screen(host.id)) openAdb() // off for another computer's sake: this one may use it
        apply()
    }

    override fun onClosed() {
        stop()
        hostId = ""
        lockWanted = false
        key = null
        beacon = ""
        synchronized(held) { held.clear() }
        out = NearOut(false, "searching")
    }

    // A switch, the level or the lock changed, or a session started: what runs follows.
    private fun apply() {
        val id = hostId
        if (!wanted(id)) {
            if (running) { stop(); core.send(msg("near.want", "on" to false)) }
            else openAdb()
            return
        }
        synchronized(this) {
            val l = NearMeter.levels(meterLevel(id), desk(id))
            if (l != levels) watchMotion(false) // the meter starts over
            levels = l
            meter.set(l)
        }
        val beaconWanted = byBeacon(id) && !byLink()
        if (!running) {
            running = true
            askedAt = clock()
            runCatching { core.ctx.registerReceiver(radioWatch, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED)) }
        }
        if (beaconWanted && beacon.isEmpty()) { askedAt = clock(); main.postDelayed(again, ANSWER_MS + 100) }
        watchNet(level(id) == "network")
        core.send(msg("near.want", "on" to true, "beacon" to beaconWanted))
        look()
        refresh()
    }

    private fun stop() {
        if (running) runCatching { core.ctx.unregisterReceiver(radioWatch) }
        running = false
        main.removeCallbacks(again)
        main.removeCallbacks(due)
        main.removeCallbacks(lookEnd)
        looking = false
        watchNet(false)
        stopScan()
        measuring = false
        synchronized(this) { watchMotion(false); meter.reset() }
    }

    private val radioWatch = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (!core.ble.radioOn) endLook(false)
            look()
            refresh()
        }
    }

    private val again = Runnable { if (running) { look(); refresh() } }

    // On the same network: worked out when the session starts, its address changes or Android says the
    // network did, not at each question.
    private var netWatch: ConnectivityManager.NetworkCallback? = null
    @Volatile private var netOf: Pair<String?, Boolean>? = null
    private fun watchNet(on: Boolean) {
        if (on == (netWatch != null)) return
        val cm = core.ctx.getSystemService(ConnectivityManager::class.java) ?: return
        netOf = null
        netWatch?.let { runCatching { cm.unregisterNetworkCallback(it) } }
        netWatch = null
        if (!on) return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onLinkPropertiesChanged(n: Network, p: LinkProperties) = turned()
            override fun onLost(n: Network) = turned()
            private fun turned() { netOf = null; main.post { refresh() } }
        }
        runCatching { cm.registerDefaultNetworkCallback(cb, main); netWatch = cb }
    }
    private fun sameNet(): Boolean {
        val a = core.link.endpoint()?.first
        netOf?.let { if (it.first == a) return it.second }
        return NearRules.sameNet(a, nets()).also { netOf = a to it }
    }

    // The screen came on (Core has that anyway): away, it's worth a look now.
    fun screenOn() { if (running && !out.near) main.post { look() } }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "near.key" -> {
                beacon = m.str("state", 12).ifEmpty { "off" }
                val k = runCatching { Base64.decode(m.str("key", 100), Base64.DEFAULT) }.getOrNull()
                val step = m.optLong("step", 0)
                key = if (k != null && k.size == 32 && step in 30_000L..3_600_000L)
                    NearClock(k, m.optLong("n"), m.optLong("left").coerceIn(0, step), step, clock()) else null
                look()
                refresh()
            }
            "near.lock" -> if (m.optBoolean("on") != lockWanted) {
                lockWanted = !lockWanted
                told = ""
                apply()
                refresh()
                core.nearSlot.settle(lockWanted)
            }
            else -> return false
        }
        core.changed()
        return true
    }

    private fun nets(): List<NearRules.Net> = runCatching {
        java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }.flatMap { n ->
            n.interfaceAddresses.mapNotNull { a -> a.address?.hostAddress?.let { NearRules.Net(n.name, it, a.networkPrefixLength.toInt()) } }
        }
    }.getOrDefault(emptyList())

    private fun input(id: String, level: String) = NearIn(
        level = level, override = here, wired = core.link.wired,
        sameNet = level == "network" && !core.link.ble && sameNet(),
        radio = level == "network" || core.bleOn && core.ble.radioOn, allowed = level == "network" || core.ble.allowed(),
        link = level != "network" && byLink(),
        beacon = beacon, waited = clock() - askedAt > ANSWER_MS,
    )

    // Near now? Worked out at each question too, not only after a look: a timer Android put off never
    // leaves an old "near" standing; then it looks at once.
    @Volatile private var askedLast = 0L
    fun near(): Boolean {
        val id = hostId
        if (!running || id.isEmpty()) return false
        val now = clock()
        if (now - askedLast < 500 && !meter.stale(now)) return out.near // a finger on the glass asks a hundred times a second
        askedLast = now
        val stale = meter.stale(now)
        val o = synchronized(this) { NearRules.decide(input(id, level(id)), meter, now) }
        if (o != out || stale) main.post { if (stale) look(); refresh() }
        return o.near
    }

    private fun refresh() {
        val id = hostId
        if (!running || id.isEmpty()) return
        val now = clock()
        val was = out
        val (o, lock) = synchronized(this) {
            NearRules.decide(input(id, level(id)), meter, now) to
                if (lockWanted) NearRules.decide(input(id, meterLevel(id)), meter, now) else null
        }
        out = o
        if (o.near) { openAdb(); if (!was.near) back() }
        else if (screen(id)) shut()
        else openAdb()
        val m = msg("near.state", "near" to o.near, "why" to o.why, "hold" to hold(id), "screen" to screen(id),
            "lock" to lock?.let { JSONObject().put("near", it.near).put("why", it.why) })
        val s = m.toString()
        if (s != told) { told = s; core.send(m); core.changed() }
    }

    // ---- asked by Core and Notifs ----

    // Every message from the computer: true refuses it. What waits for an answer gets one.
    fun refuses(t: String, m: JSONObject): Boolean {
        val id = hostId
        if (!running || !screen(id) || !NearGate.refuses(t, m.optBoolean("on", true)) || near()) return false
        val why = "Your phone isn’t near this computer"
        when (t) {
            Proto.T.CALL_DO -> core.send(msg(Proto.T.CALL_DONE, "a" to m.str("a", 20), "ok" to false, "error" to why))
            Proto.T.SMS_SEND -> core.send(msg(Proto.T.SMS_SENT, "ref" to m.str("ref", 60), "ok" to false, "error" to why))
            "chat.pic" -> core.send(msg("chat.picd", "ref" to m.str("ref", 60), "ok" to false, "opened" to false, "error" to why))
            ContactsDump.T -> core.send(msg(t, "ref" to m.str("ref", 40), "error" to "away"))
            Proto.T.ADB_ENABLE -> core.adb.sendState()
        }
        return true
    }

    // Every message to the computer: true keeps it here.
    fun holds(m: JSONObject): Boolean {
        if (!running || m.has("error")) return false // why not, always told
        val id = hostId
        val h = hold(id)
        val s = screen(id)
        if (!h && !s) return false
        return NearGate.holds(m.optString("t"), m.optString("state"), h, s) && !near()
    }

    // Notifs: is this one kept here (and remembered, for coming back)?
    fun holdsNotif(k: String): Boolean {
        if (!running || !hold(hostId) || near()) return false
        synchronized(held) { held.remove(k); held[k] = clock(); if (held.size > 200) held.remove(held.keys.first()) }
        return true
    }

    // Wireless debugging must stay off (Adb.enable, Adb.check).
    val keepsAdbOff: Boolean get() { val id = hostId; return id.isNotEmpty() && screen(id) && !near() }

    // "I'm at this computer": near for an hour, whatever the signal says.
    fun imHere(on: Boolean) { hereAt = hostId; hereUntil = if (on) clock() + HERE_MS else 0L; main.removeCallbacks(again); if (on) main.postDelayed(again, HERE_MS + 100); look(); refresh(); core.changed() }

    // Back: what came while away and is still on this phone, marked held (no burst of pop-ups there).
    // One that came just now only waited for a look (the phone had slept): it goes as it always did.
    // A TwinDesk there that doesn't know held (it never answered) would show each: it gets none.
    private fun back() {
        val now = clock()
        val (fresh, old) = synchronized(held) { held.entries.partition { now - it.value < FRESH_MS }.let { (a, b) -> a.map { it.key }.toSet() to b.map { it.key }.toSet() }.also { held.clear() } }
        if (hold(hostId) && fresh.isNotEmpty()) core.notifs.sendHeld(fresh, BACK_MAX, quiet = old.isNotEmpty())
        if (beacon.isEmpty()) return
        if (hold(hostId) && old.isNotEmpty()) core.notifs.sendHeld(old, BACK_MAX, quiet = true)
        core.notifs.chatsBack()
    }

    // Away with the screen's switch on: what runs stops, and wireless debugging (its screen, app
    // windows and camera go through it) goes off, when TwinDesk may switch it.
    private fun shut() {
        if (core.mirror.wanted) core.mirror.off()
        CaptureActivity.running?.end(tell = true)
        shutAdb()
    }
    @Volatile var adbOpen = false; private set // on, and we may not switch it off: said on the card
    @Volatile private var adbChecking = false
    val adbHeld get() = core.store.prefsString("near.adb", "").isNotEmpty()
    private fun shutAdb() {
        if (adbChecking) return
        adbChecking = true
        core.bg.execute {
            try {
                val a = core.adb
                val wifi = a.wifiDebugging
                val usb = Settings.Global.getInt(core.ctx.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1
                val tcp = usb && runCatching { java.net.Socket().use { it.connect(java.net.InetSocketAddress("127.0.0.1", TCP_ADB), 300) }; true }.getOrDefault(false)
                val open = (wifi || tcp) && !a.canEnable
                if (open != adbOpen) { adbOpen = open; core.changed() }
                if (!(wifi || tcp) || !a.canEnable || !keepsAdbOff) return@execute
                Log.i("TwinDesk", "away: wireless debugging off")
                val was = runCatching { JSONObject(core.store.prefsString("near.adb", "")) }.getOrNull()
                core.store.setPrefsString("near.adb", JSONObject().put("wifi", wifi || was?.optBoolean("wifi") == true).put("tcp", tcp || was?.optBoolean("tcp") == true).toString())
                a.enable(false)
                if (tcp) runCatching { Settings.Global.putInt(core.ctx.contentResolver, Settings.Global.ADB_ENABLED, 0) } // adbd itself: nothing else closes that port
                a.sendState()
            } finally { adbChecking = false }
        }
    }
    private fun openAdb() {
        adbOpen = false
        val was = core.store.prefsString("near.adb", "")
        if (was.isEmpty() || core.bank.pending) return
        core.store.setPrefsString("near.adb", "")
        val w = runCatching { JSONObject(was) }.getOrNull() ?: return
        if (!core.adb.canEnable) return
        Log.i("TwinDesk", "near: wireless debugging as it was")
        if (w.optBoolean("tcp")) runCatching { Settings.Global.putInt(core.ctx.contentResolver, Settings.Global.ADB_ENABLED, 1) }
        if (w.optBoolean("wifi")) core.adb.enable(true)
        core.adb.sendState()
    }

    // ---- looks ----

    private var scanner: BluetoothLeScanner? = null
    private var lookedAt = 0L // the last scan's start
    @Volatile private var looking = false
    private val readings = ArrayList<Int>()
    private val due = Runnable { look() }
    private val lookEnd = Runnable { endLook(true) }

    // The session runs on a Bluetooth link of this phone's own making: that link's signal says it.
    private fun byLink() = core.link.ble && core.ble.linkedTo(hostId)

    // While the signal decides something: not on the cable, not in the hour of "I'm at this computer".
    private fun wants() = running && byBeacon(hostId) && !core.link.wired && !here && core.bleOn && core.ble.radioOn && core.ble.allowed()

    // Android's significant motion sensor: kept by the phone's own sensor chip while the processor sleeps, it
    // fires once, when the phone is carried off, and wakes it. No permission. Without one (or if it can't be
    // armed) the looks stay as often as they were. With this object's lock held; it fires on the main thread.
    private val sensors by lazy { core.ctx.getSystemService(SensorManager::class.java) }
    private var motion: TriggerEventListener? = null
    private fun watchMotion(on: Boolean) {
        if (on == (motion != null)) { meter.still = on; return }
        val sensor = runCatching { sensors?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION, true) }.getOrNull()
        if (!on) {
            runCatching { sensors?.cancelTriggerSensor(motion, sensor) }
            motion = null
            meter.still = false
            return
        }
        if (sensor == null) return
        val l = object : TriggerEventListener() {
            override fun onTrigger(e: TriggerEvent) {
                val wait = synchronized(this@Near) {
                    if (motion !== this) return // let go meanwhile
                    motion = null // it fires once
                    meter.moved(clock())
                }
                if (looking) return // endLook plans the next
                main.removeCallbacks(due)
                if (wait > 0) main.postDelayed(due, wait) else look()
                refresh()
            }
        }
        if (runCatching { sensors?.requestTriggerSensor(l, sensor) }.getOrNull() != true) return
        motion = l
        meter.still = true
    }

    // Awake while it looks: a phone that fell asleep in the middle left the radio on at full until something
    // else woke it. LOOK_MS and a little at most, mostly under a second.
    private val awake by lazy {
        runCatching { core.ctx.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TwinDesk:near") }
            .getOrNull()?.apply { setReferenceCounted(false) }
    }

    // One look now, or as soon as Android takes another scan. endLook plans the next.
    private fun look() {
        main.removeCallbacks(due)
        if (looking || measuring || !wants()) return
        val link = byLink()
        if (!link && (key == null || beacon != "on")) return
        val wait = if (link || lookedAt == 0L) 0L else NearMeter.SOON_MS - (clock() - lookedAt)
        if (wait > 0) { main.postDelayed(due, wait); return }
        synchronized(readings) { readings.clear() }
        looking = true
        if (link) core.ble.onRssi = { r -> reading(r) }
        if (if (link) !core.ble.readRssi(hostId) else !scan()) { looking = false; core.ble.onRssi = null; main.postDelayed(due, NearMeter.NEAR_MS); return }
        main.postDelayed(lookEnd, LOOK_MS)
    }

    private fun endLook(count: Boolean) {
        if (!looking) return
        looking = false
        main.removeCallbacks(lookEnd)
        stopScan()
        core.ble.onRssi = null
        if (!count) return
        val l = synchronized(readings) { readings.toList() }
        val next = synchronized(this) {
            meter.look(l, clock())
            watchMotion(meter.settled && wants() && !byLink())
            meter.next()
        }
        refresh()
        main.postDelayed(due, next)
    }

    private fun reading(rssi: Int) {
        val n = synchronized(readings) { readings.add(rssi); readings.size }
        if (measuring) return
        if (n >= NearMeter.NEED) main.post(lookEnd)
        else if (core.ble.onRssi != null) main.postDelayed({ if (looking) core.ble.readRssi(hostId) }, LINK_GAP_MS)
    }

    // For this computer's beacon only: the radio drops the rest, and nothing else wakes the app.
    @SuppressLint("MissingPermission") // allowed()
    private fun scan(): Boolean {
        val k = key ?: return false
        val now = clock()
        val sc = runCatching { core.ctx.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner }.getOrNull() ?: return false
        val filters = k.accepted(now + LOOK_MS).plus(k.accepted(now)).distinct().flatMap { n ->
            val token = NearToken.at(k.key, n)
            listOf(
                ScanFilter.Builder().setServiceUuid(ParcelUuid(NearToken.uuid(token)), FULL_UUID).build(),
                ScanFilter.Builder().setManufacturerData(NearToken.COMPANY, token).build(),
            )
        }
        lookedAt = now
        if (looking) runCatching { awake?.acquire(LOOK_MS + 1000) }
        return runCatching { sc.startScan(filters, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), heard); scanner = sc }
            .onFailure { Log.w("TwinDesk", "near: scan: ${it.message}"); stopScan() }.isSuccess
    }

    @SuppressLint("MissingPermission")
    private fun stopScan() {
        runCatching { if (awake?.isHeld == true) awake?.release() }
        val sc = scanner ?: return
        scanner = null
        runCatching { sc.stopScan(heard) }
    }

    private val heard = object : ScanCallback() {
        override fun onScanResult(type: Int, r: ScanResult) = sample(r)
        override fun onBatchScanResults(results: MutableList<ScanResult>) { for (r in results) sample(r) }
        // Not listened: it says nothing about where the computer is.
        override fun onScanFailed(code: Int) {
            Log.w("TwinDesk", "near: scan failed $code")
            main.post { scanner = null; if (looking) { endLook(false); main.postDelayed(due, NearMeter.NEAR_MS) } }
        }
    }

    private fun sample(r: ScanResult) {
        val k = key ?: return
        val rec = r.scanRecord ?: return
        val tokens = rec.serviceUuids.orEmpty().map { ByteBuffer.allocate(16).putLong(it.uuid.mostSignificantBits).putLong(it.uuid.leastSignificantBits).array() } +
            listOfNotNull(rec.getManufacturerSpecificData(NearToken.COMPANY))
        val now = clock()
        if (tokens.any { it.size == 16 && k.accepts(it, now) }) reading(r.rssi)
    }

    // ---- Measure where I sit ----

    @Volatile var measuring = false; private set
    @Volatile var measureFailed = false; private set
    fun measure() {
        if (measuring || !running || !byLink() && beacon != "on") { measureFailed = !measuring; core.changed(); return }
        val id = hostId
        endLook(false)
        main.removeCallbacks(due)
        synchronized(readings) { readings.clear() }
        measuring = true
        measureFailed = false
        if (byLink()) {
            core.ble.onRssi = { r -> reading(r) }
            for (i in 0 until 10) main.postDelayed({ if (measuring) core.ble.readRssi(id) }, i * MEASURE_MS / 11)
        } else scan()
        core.changed()
        main.postDelayed({
            if (!measuring) return@postDelayed
            measuring = false
            stopScan()
            core.ble.onRssi = null
            val l = synchronized(readings) { readings.toList() }
            measureFailed = l.size < 5
            if (!measureFailed && hostId == id) core.store.setPrefsString("near.desk.$id", NearMeter.median(l).toString())
            if (hostId == id) apply()
            core.changed()
        }, MEASURE_MS)
    }

    // Why, in words, for the card here.
    fun reason(o: NearOut, name: String): String = when (o.why) {
        "here" -> tr("Near: you said you’re at this computer")
        "cable" -> tr("Near: on the USB cable")
        "network" -> tr("Near: on the same network")
        "signal" -> tr("Near")
        "far" -> tr("Away: too far from {name}", "name" to name)
        "lost" -> tr("Away: {name} isn’t heard any more", "name" to name)
        "othernet" -> tr("Away: not on the same network as {name}", "name" to name)
        "btoff" -> tr("Counts as away: Bluetooth is off on this phone")
        "permission" -> tr("Counts as away: TwinDesk needs the Nearby devices permission")
        "pcbtoff" -> tr("Counts as away: Bluetooth is off on {name}", "name" to name)
        "cant" -> tr("Counts as away: {name}’s Bluetooth can’t announce it. Use the same network instead", "name" to name)
        "update" -> tr("Counts as away: TwinDesk on {name} needs an update", "name" to name)
        else -> tr("Looking for {name}…", "name" to name)
    }
}
