// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders on the phone (docs/drive.md): the switches, the folders, and one
// SyncEngine + SyncLink per folder while a computer that has it too is connected. The page: DrivePage.kt.
//
//   Off means off: with Drive off and no shared folder on, there is no engine, thread, watcher or message;
//   what a computer offers (drive.folders) and its drive.hello are only remembered, for the page.
//   The computer speaks first: phone.info says 'drive' in its caps, so a computer that has Drive or a folder
//   for this phone says drive.hello; only then is the folder opened, looked at and watched.
//   Not used: Bluetooth, never. While battery saver is on. Mobile data, unless Wi-Fi only is off. On
//   battery, when Only while charging is on. A folder waits then, its files stay as they are, and it goes
//   on once it may.
//   What it costs: connected and nothing changing, nothing runs (events only: no polling, no timer, no
//   wake lock, no service of its own, and the session goes quiet as ever). A change looks at that file's
//   folder; the whole folder is looked at when a computer connects. Files come while the screen is on or
//   the phone charges. Threads at background priority, gone after 10 s without work.
//   Android 11 and later, with All files access (as File access and Shared folders need it).
//
// drive.sync (settings): {on, folder, wifi, charge, folders: [{id, name, path, on, devices, mode, removes, ignore}], declined}
package com.twindesk.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.Process
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

class PhoneDrive(core: Core) : Feature(core) {
    // A synced folder as it is set. id '' = TwinDesk Drive itself. devices: the computers it's shared with (null: all).
    data class Def(
        val id: String, val name: String, val path: String, val on: Boolean = true, val devices: List<String>? = null,
        val mode: SyncMode = SyncMode.BOTH, val removes: Boolean = false, val ignore: String = "",
    ) {
        val folder get() = File(path)
        fun with(host: String) = devices == null || host in devices
    }
    data class Offer(val f: String, val name: String)
    data class State(val files: Int, val bytes: Long, val skipped: Int, val conflicts: Int, val lastSync: Long, val connected: Boolean, val scanning: Boolean, val moving: Int, val error: String)

    companion object {
        const val FOLDERS = "drive.folders"
        const val MAX = 10
        private val ID = Regex("[0-9a-f]{8,40}")
        val supported get() = Build.VERSION.SDK_INT >= 30
        private const val EVENT_MS = 2500L // after the last event (a file counts as settled after 2 s)
        private const val EVENT_MAX_MS = 15000L
        private const val MEDIA_MS = 5000L
        private const val DIRTY_MAX = 500 // more files than this at once: the whole folder
        private const val BUSY_TRIES = 5 // still being written: then its CLOSE_WRITE tells
        private const val SAVE_MS = 15000L
        private fun thread(name: String) = java.util.concurrent.ThreadFactory { r ->
            Thread({ runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND) }; r.run() }, name).apply { isDaemon = true }
        }
        fun safeName(n: String) = n.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), " ").trim(' ', '.').take(60).ifEmpty { "Folder" }
    }

    // ---- settings ----
    private var cfg: JSONObject = runCatching { JSONObject(core.store.prefsString("drive.sync", "{}")) }.getOrDefault(JSONObject())
    private val storage: File get() = Environment.getExternalStorageDirectory()
    private val defaultFolder get() = File(storage, "TwinDesk Drive")
    val driveOn get() = cfg.optBoolean("on")
    val driveFolder: File get() = cfg.optString("folder").let { if (it.isEmpty()) defaultFolder else File(it) }
    val customFolder get() = cfg.optString("folder").isNotEmpty()
    val wifiOnly get() = cfg.optBoolean("wifi", true)
    val chargeOnly get() = cfg.optBoolean("charge", false)

    @Synchronized fun folders(): List<Def> {
        val a = cfg.optJSONArray("folders") ?: return emptyList()
        return (0 until minOf(a.length(), MAX)).mapNotNull { a.optJSONObject(it) }.filter { ID.matches(it.optString("id")) && it.optString("path").startsWith("/") }.map { o ->
            Def(o.getString("id"), safeName(o.optString("name")), o.getString("path"), o.optBoolean("on", true),
                o.optJSONArray("devices")?.let { d -> (0 until d.length()).map { d.getString(it) } }, SyncMode.of(o.optString("mode")), o.optBoolean("removes"), o.optString("ignore"))
        }
    }
    private fun main() = Def("", "TwinDesk Drive", driveFolder.path, driveOn, removes = true)
    private fun active() = (listOf(main()) + folders()).filter { it.on }

    @Synchronized private fun change(f: (JSONObject) -> Unit) {
        cfg = JSONObject(cfg.toString()).also(f)
        core.store.setPrefsString("drive.sync", cfg.toString())
        core.bg.execute { settle(); tell() }
        core.changed()
    }
    // The page follows, twice a second at most, and only while TwinDesk is on screen.
    @Volatile private var redraw = false
    private fun ui() {
        if (redraw || !MainActivity.shown) return
        redraw = true
        core.bg.schedule({ redraw = false; core.changed() }, 500, TimeUnit.MILLISECONDS)
    }

    fun setDrive(on: Boolean) = change { it.put("on", on) }
    fun setDriveFolder(f: File?) = change { it.put("folder", f?.path ?: "") }
    fun setWifiOnly(on: Boolean) = change { it.put("wifi", on) }
    fun setChargeOnly(on: Boolean) = change { it.put("charge", on) }

    fun save(d: Def) = change { o ->
        val list = folders().let { l -> if (l.any { it.id == d.id }) l.map { if (it.id == d.id) d else it } else l + d }
        o.put("folders", jsonArray(list.take(MAX).map { x ->
            JSONObject().put("id", x.id).put("name", x.name).put("path", x.path).put("on", x.on).put("mode", x.mode.id).put("removes", x.removes).put("ignore", x.ignore)
                .also { j -> x.devices?.let { j.put("devices", JSONArray(it)) } }
        }))
    }

    // Stops syncing it here; its files stay, here and there.
    fun remove(id: String) {
        change { o ->
            val a = o.optJSONArray("folders") ?: JSONArray()
            o.put("folders", jsonArray((0 until a.length()).map { a.getJSONObject(it) }.filter { it.optString("id") != id }))
        }
        core.bg.schedule({ if (folders().none { it.id == id }) indexFile(id).delete() }, 30, TimeUnit.SECONDS)
    }

    // Why a folder can't be synced, or ''.
    fun problem(f: File, except: String? = null): String {
        val p = f.path.trimEnd('/') + "/"
        val top = storage.path + "/"
        if (p == top || p.startsWith(top + "Android/") || Regex("^/storage/[^/]+/$").matches(p)) return tr("Choose a folder inside the storage")
        for (d in listOf(main()) + folders()) {
            if (d.id == except || (d.id.isEmpty() && !d.on)) continue
            val q = d.path.trimEnd('/') + "/"
            if (p == q || p.startsWith(q) || q.startsWith(p)) return tr("Overlaps {folder}", "folder" to d.name)
        }
        return ""
    }

    fun newFolder(f: File, devices: List<String>) = Def(Proto.randomHex(8), safeName(f.name), f.path, devices = devices)

    // A folder a computer shares with this phone, taken into a folder of its name.
    fun accept(o: Offer): Def? {
        val h = core.host ?: return null
        val f = File(File(storage, "TwinDesk Folders"), o.name)
        var at = f
        var i = 2
        while (problem(at).isNotEmpty()) { if (i > 50) return null; at = File(f.path + " ${i++}") }
        return Def(o.f, o.name, at.path, devices = listOf(h.id)).also { save(it) }
    }
    fun decline(o: Offer) = change { c -> c.put("declined", JSONArray((declined() - o.f + o.f).takeLast(64))) }
    private fun declined(): List<String> = cfg.optJSONArray("declined")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()

    // ---- the computer connected ----
    private val theirs = ConcurrentHashMap<String, String>() // folder id -> name: what it shares with this phone
    private val heard = ConcurrentHashMap<String, JSONObject>() // folder id -> its last drive.hello of this session
    @Volatile private var session = 0
    private var told = false
    private var lastLink = ""

    fun offers(): List<Offer> {
        val mine = folders().map { it.id } + declined()
        return theirs.filter { it.key !in mine }.map { Offer(it.key, it.value) }.sortedBy { it.name.lowercase() }
    }

    override fun onWelcome(host: Host) {
        if (!supported) return
        theirs.clear()
        heard.clear()
        session++
        told = false
        if (active().isNotEmpty()) core.bg.execute { settle(); tell() }
    }

    override fun onClosed() {
        if (core.link.connected) return // the next session is up already: onWelcome has cleared the last one's
        theirs.clear()
        heard.clear()
        session++
        if (units.isNotEmpty() || power != null) core.bg.execute { settle() } // (waiting: nothing to listen for any more)
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("drive.")) return false
        if (!supported) return true
        if (t == FOLDERS) {
            val a = m.optJSONArray("list")
            val list = (0 until minOf(a?.length() ?: 0, MAX)).mapNotNull { a!!.optJSONObject(it) }.filter { ID.matches(it.optString("f")) }.associate { it.getString("f") to safeName(it.optString("name")) }
            theirs.keys.retainAll(list.keys)
            theirs.putAll(list)
            heard.keys.removeAll { it.isNotEmpty() && it !in list } // no longer shared there
            if (active().isNotEmpty()) core.bg.execute { settle() }
            ui()
            return true
        }
        val f = m.optString("f").take(40)
        if (t == SyncLink.HELLO) {
            val fresh = heard.put(f, m) == null
            if (fresh || units[f]?.linked != true) { if (active().any { it.id == f }) core.bg.execute { settle() }; return true }
        }
        units[f]?.message(m)
        return true
    }

    // The session moved (Bluetooth <-> Wi-Fi, the cable): Core.onChange.
    fun linkChanged() {
        val key = "${core.link.connected}|${core.link.ble}|${core.link.wired}|${core.link.host?.address}"
        if (key == lastLink) return
        lastLink = key
        if (heard.isNotEmpty() || units.isNotEmpty()) core.bg.execute { settle() }
    }

    // What this phone shares with the computer (v: 1: it can keep them in sync).
    @Synchronized private fun tell() {
        val h = core.host ?: return
        val list = if (moduleOn && FsBrowse.allowed()) folders().filter { it.on && it.with(h.id) } else emptyList()
        if (list.isEmpty() && !told) return
        told = true
        core.send(msg(FOLDERS, "v" to 1, "list" to jsonArray(list.map { JSONObject().put("f", it.id).put("name", it.name) })))
    }
    private val moduleOn get() = core.moduleOn("files")

    // ---- whether it may run now ----
    @Volatile var waiting = ""; private set // "" | access | ble | old | saver | wifi | charge
    private fun blocked(): String = when {
        !FsBrowse.allowed() -> "access"
        core.link.ble -> "ble"
        core.link.fx() == null -> "old"
        core.ctx.getSystemService(PowerManager::class.java)?.isPowerSaveMode == true -> "saver"
        wifiOnly && !onWifi() -> "wifi"
        chargeOnly && !charging() -> "charge"
        else -> ""
    }
    private fun onWifi(): Boolean {
        if (core.link.wired) return true
        if (Proto.GROUP_NETS.any { core.link.endpoint()?.first?.startsWith(it) == true }) return true // Wi-Fi Direct or a hotspot between the two
        val cm = core.ctx.getSystemService(ConnectivityManager::class.java) ?: return false
        val c = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return !c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
    }

    // Told by Android when that changes, only while it matters.
    private var power: BroadcastReceiver? = null
    private var net: ConnectivityManager.NetworkCallback? = null
    private fun listen(on: Boolean) {
        if (on && power == null) {
            power = object : BroadcastReceiver() { override fun onReceive(c: Context, i: Intent) { core.bg.schedule({ settle(); resume() }, 1, TimeUnit.SECONDS) } }
            core.ctx.registerReceiver(power, IntentFilter().apply {
                addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED); addAction(Intent.ACTION_POWER_CONNECTED); addAction(Intent.ACTION_POWER_DISCONNECTED); addAction(Intent.ACTION_SCREEN_ON)
            })
        } else if (!on) power?.let { runCatching { core.ctx.unregisterReceiver(it) }; power = null }
        val wantNet = on && wifiOnly
        val cm = core.ctx.getSystemService(ConnectivityManager::class.java) ?: return
        if (wantNet && net == null) {
            var last = ""
            val cb = object : ConnectivityManager.NetworkCallback() {
                private fun look(k: String) { if (k != last) { last = k; core.bg.execute { settle() } } }
                override fun onCapabilitiesChanged(n: Network, c: NetworkCapabilities) = look("$n ${c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)} ${c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)}")
                override fun onLost(n: Network) = look("")
            }
            if (runCatching { cm.registerDefaultNetworkCallback(cb) }.isSuccess) net = cb
        } else if (!wantNet) net?.let { runCatching { cm.unregisterNetworkCallback(it) }; net = null }
    }

    // ---- the folders running ----
    private fun charging() = core.ctx.getSystemService(BatteryManager::class.java)?.isCharging == true
    private fun mayGet() = core.ctx.getSystemService(PowerManager::class.java)?.isInteractive != false || charging()
    private fun resume() { if (mayGet()) for (u in units.values) u.resume() }

    private val units = ConcurrentHashMap<String, Running>()
    private val closing = HashMap<String, ExecutorService>()
    private val pool by lazy { Executors.newCachedThreadPool(thread("td-drive-bytes")).also { (it as java.util.concurrent.ThreadPoolExecutor).setKeepAliveTime(10, TimeUnit.SECONDS) } }

    // What should run, runs; the rest stops.
    @Synchronized private fun settle() {
        val host = core.host
        val on = if (moduleOn && supported) active() else emptyList()
        for ((id, u) in units.toList()) if (on.none { it.id == id && it == u.def }) { units.remove(id); closing[id] = u.close() }
        listen(host != null && on.any { it.with(host.id) && heard.containsKey(it.id) })
        waiting = if (host == null || on.isEmpty()) "" else blocked()
        for (d in on) {
            val may = host != null && waiting.isEmpty() && d.with(host.id) && heard.containsKey(d.id) && (d.id.isEmpty() || theirs.containsKey(d.id))
            if (may) units.getOrPut(d.id) { Running(d, closing.remove(d.id)) }.connect(host)
            else units[d.id]?.disconnect()
        }
        ui()
    }

    // TwinDesk came on screen: All files access may have been given in Settings.
    fun opened() { if (waiting == "access" && FsBrowse.allowed()) core.bg.execute { settle(); tell() } }

    // Sync now: a look at the folders, and everything that failed again.
    fun syncNow() = core.bg.execute { settle(); for (u in units.values) u.now() }

    // The folder was gone and the person goes on with it as a new one.
    fun startAgain(id: String) { units[id]?.again() }

    fun state(id: String): State {
        val u = units[id]
        val last = core.store.prefsString("drive.last.${id.ifEmpty { "main" }}", "").split(' ').map { it.toLongOrNull() ?: 0L }
        val at = maxOf(u?.lastSync ?: 0L, last.getOrElse(3) { 0L })
        val s = u?.engine?.status ?: return State(last.getOrElse(0) { 0L }.toInt(), last.getOrElse(1) { 0L }, 0, last.getOrElse(2) { 0L }.toInt(), at, false, false, 0, "")
        return State(s.files, s.bytes, s.skipped, s.conflicts, at, u.connected, s.scanning, u.moving, s.error)
    }

    // The conflict copies, for the page; none while the folder isn't open.
    fun conflicts(id: String, done: (List<File>) -> Unit) { units[id]?.conflicts(done) ?: done(emptyList()) }

    // What a computer replaced or deleted here in the last 30 days (a folder that is on).
    fun trash(id: String, done: (List<SyncEngine.Trashed>) -> Unit) = withEngine(id) { done(it.trashed()) }
    fun restore(id: String, t: SyncEngine.Trashed, done: (Boolean) -> Unit) = withEngine(id) { done(it.restore(t)); units[id]?.now() }
    fun emptyTrash(id: String, done: () -> Unit) = withEngine(id) { it.emptyTrash(); done() }
    private fun withEngine(id: String, f: (SyncEngine) -> Unit) = core.bg.execute {
        synchronized(this) { if (supported && FsBrowse.allowed()) active().find { it.id == id }?.let { d -> units.getOrPut(id) { Running(d, closing.remove(id)) }.use(f) } }
    }

    private fun indexFile(id: String) = File(File(core.ctx.filesDir, "drive"), "index-${id.ifEmpty { "main" }}")

    private inner class Running(val def: Def, private val before: ExecutorService?) {
        private val exec = ScheduledThreadPoolExecutor(1, thread("td-drive")).apply {
            setKeepAliveTime(10, TimeUnit.SECONDS)
            allowCoreThreadTimeOut(true)
            executeExistingDelayedTasksAfterShutdownPolicy = false
            removeOnCancelPolicy = true
        }
        val engine = SyncEngine(
            core.store.deviceId, { core.store.deviceName }, def.folder, indexFile(def.id), def.mode, def.removes || def.mode == SyncMode.BOTH, def.ignore,
            count = { maxOf(it + 1, System.currentTimeMillis() / 1000) }, allowed = { FsBrowse.allowed() },
            placed = ::fresh,
        )

        // Photos that came show in the gallery: told a few seconds later, many at once.
        private val came = ArrayList<String>()
        private fun fresh(f: File) {
            came.add(f.path)
            if (came.size == 1) runCatching { exec.schedule(::showFresh, 3, TimeUnit.SECONDS) }
        }
        private fun showFresh() {
            if (came.isNotEmpty()) MediaScannerConnection.scanFile(core.ctx, came.toTypedArray(), null, null)
            came.clear()
        }
        private val memories = HashMap<String, SyncLink.Memory>()
        @Volatile private var link: SyncLink? = null
        @Volatile private var watch: SyncWatch? = null
        @Volatile private var key = "" // the session it's linked in; '' none
        @Volatile var lastSync = 0L; private set
        val linked get() = key.isNotEmpty()
        val connected get() = link?.connected == true
        val moving get() = link?.let { it.moving + it.putting } ?: 0
        private var saving: ScheduledFuture<*>? = null
        private var scanning: ScheduledFuture<*>? = null
        private var firstEvent = 0L
        private val dirty = HashSet<File>()
        private var whole = false
        private var asked: ScheduledFuture<*>? = null
        private var busy = 0

        init {
            exec.execute { before?.let { runCatching { it.awaitTermination(2, TimeUnit.MINUTES) } } } // the same index file, written by the last one
            engine.onSave = { if (saving?.isDone != false) saving = exec.schedule({ engine.save() }, SAVE_MS, TimeUnit.MILLISECONDS) }
        }

        private fun run(f: () -> Unit) = runCatching { exec.execute { runCatching(f).onFailure { Log.w("TwinDesk", "drive ${def.name}", it) } } }

        fun connect(host: Host) {
            val k = "$session ${host.id} ${core.link.endpoint()}"
            if (k == key) return
            disconnect()
            key = k
            run { open(k, host) }
        }

        private fun open(k: String, host: Host) {
            if (k != key) return
            if (!engine.started && !engine.start()) { ui(); return }
            ui()
            // Watched before it's looked at, so a change in between isn't missed; a folder that only
            // receives needs no watching (a file is looked at before anything replaces it).
            val w = if (def.mode == SyncMode.RECEIVE) null else SyncWatch(core.ctx, def.folder, ::touched, ::media)
            watch = w
            w?.watch(engine.dirs.ifEmpty { listOf(def.folder) })
            scan(null)
            if (k != key || engine.error == SyncEngine.GONE || engine.error == SyncEngine.ACCESS) return
            val fx = core.link.fx() ?: return
            val http = SyncHttp(fx.base.removeSuffix(Proto.FX_PATH), fx.token, fx.client)
            val l = SyncLink(engine, def.id, { m -> core.link.send(m) }, http, exec, pool, memories.getOrPut(host.id) { SyncLink.Memory() }, { host.name }, { core.link.queued() }, ::changed, ::mayGet)
            link = l
            if (k != key) return disconnectNow()
            Log.i("TwinDesk", "drive: a folder with a computer, ${engine.status.files} files")
            l.start(heard[def.id])
        }

        private fun changed() {
            val at = link?.lastSync ?: 0L
            if (at > lastSync) lastSync = at
            ui()
        }
        private fun remember() = engine.status.let { core.store.setPrefsString("drive.last.${def.id.ifEmpty { "main" }}", "${it.files} ${it.bytes} ${it.conflicts} $lastSync") }

        fun message(m: JSONObject) { link?.onMessage(m) }

        private fun disconnectNow() {
            link?.stop(); link = null
            watch?.stop(); watch = null
        }
        fun disconnect() {
            if (key.isEmpty()) return
            key = ""
            disconnectNow()
            synchronized(this) { scanning?.cancel(false); scanning = null; asked?.cancel(false); asked = null; firstEvent = 0; dirty.clear(); whole = false }
            run { if (engine.started) { if (lastSync > 0) remember(); engine.save() } }
        }

        fun close(): ExecutorService {
            engine.stopping = true
            disconnect()
            run { engine.stop(); showFresh() }
            exec.shutdown()
            return exec
        }

        // Something in the folder changed: a look at it once it has been quiet for a moment.
        private fun touched(f: File, isDir: Boolean) = synchronized(this) {
            if (key.isEmpty()) return@synchronized
            // A folder under a name that was there already: what is in it may be all new.
            if (dirty.size >= DIRTY_MAX || (isDir && engine.dirs.any { it.path == f.path })) { whole = true; dirty.clear() }
            if (!whole) dirty.add(f)
            val t = System.currentTimeMillis()
            if (firstEvent == 0L) firstEvent = t
            if (scanning?.isDone == false && t - firstEvent > EVENT_MAX_MS) return@synchronized
            busy = 0
            scanning?.cancel(false)
            schedule(EVENT_MS)
        }
        private fun schedule(ms: Long) { scanning = runCatching { exec.schedule({ if (key.isNotEmpty()) look() }, ms, TimeUnit.MILLISECONDS) }.getOrNull() }

        private fun media() = synchronized(this) {
            if (key.isEmpty() || asked?.isDone == false) return@synchronized
            asked = runCatching { exec.schedule({ watch?.newMedia()?.filterNot(engine::unchanged)?.forEach { touched(it, false) } }, MEDIA_MS, TimeUnit.MILLISECONDS) }.getOrNull()
        }

        private fun look() {
            val (files, all) = synchronized(this) { (dirty.toList() to whole).also { dirty.clear(); whole = false; firstEvent = 0 } }
            if (all) return scan(null)
            val dirs = files.filterNot(engine::unchanged).mapNotNullTo(HashSet<File>(engine.busyDirs)) { it.parentFile }
            if (dirs.isNotEmpty()) scan(dirs)
        }

        private fun scan(only: Collection<File>?) {
            var again = engine.scan(only)
            // New folders: looked at once more now that they are watched.
            val added = watch?.watch(engine.dirs).orEmpty()
            if (added.isNotEmpty()) again = engine.scan(added) || again
            // Still being written (a video being recorded): a little later, a few times.
            busy = if (again) busy + 1 else 0
            if (again && busy <= BUSY_TRIES) synchronized(this) { if (scanning?.isDone != false && key.isNotEmpty()) schedule(EVENT_MS shl (busy - 1)) }
            ui()
        }

        fun resume() { link?.resume() }
        fun use(f: (SyncEngine) -> Unit) = run { if (engine.started || engine.start()) f(engine) }
        fun now() = run { if (key.isNotEmpty()) { if (link == null) { val k = key; core.host?.let { open(k, it) } } else { scan(null); link?.kick() } } }
        fun again() = run { if (engine.error == SyncEngine.GONE) { engine.startOver(); memories.clear(); link?.stop(); link = null; watch?.stop(); watch = null; val k = key; core.host?.let { open(k, it) } } }
        fun conflicts(done: (List<File>) -> Unit) { run { done(engine.conflicts()) } }
    }
}
