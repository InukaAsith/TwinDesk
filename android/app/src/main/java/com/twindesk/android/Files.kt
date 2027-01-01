// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files both ways, in the computers' batch protocol (mac/filesend.js, mac/drop.js):
//   in:  file.offer (drop 'send' or 'paste', a batch with folders by `rel`) → file.accept →
//        file.chunk… → file.end {sha256} → file.done; files.done when the whole batch is here.
//        Send files land in Download/TwinDesk (folders kept); a paste we asked for lands where
//        FileClip wants it (the clipboard's cache, or Downloads).
//   out: the same, the other way: offers for every file, chunks one file at a time while the socket
//        has little queued, so pings and input never wait behind a big file.
// Fast files (Link.fx(), the computers' shared/fastfile.js "fx"): on the network or a cable, with a
// computer that gave a token, the bytes go as one plain HTTPS stream instead of base64 file.chunk
// (a third more on the wire, and slower): we PUT what we send, and GET what the computer sends when it
// says file.pull. Anything wrong before a byte went: that file, and the rest of the session's, go as
// file.chunk. An older computer gives no token, so it gets file.chunk as before.
// Fast files v2 (Fx2.kt), with a computer whose files engine is there (welcome {fx2}) and not through
// the cable: a big file as 4 ranges at once, both ways, the ranges' hashes in file.end. Anything wrong
// before a byte went: that file and the rest of the session's go the fx way (fx2Broken). On a Wi-Fi
// Direct group or a hotspot made for the files, the bytes keep it up (Netlink.touch), as chunks do.
// Resuming inside a file (docs/protocol.md; FileParts.kt keeps what's half here): a big Send files file,
// with fx2 and a computer that says so (rs in file.offer and file.accept), goes on where it stopped, both
// ways. queue is the Files page's list: on their way, waiting, paused, stopped, failed, half-received, done.
package com.twindesk.android

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class Files(core: Core) : Feature(core) {
    // Where a batch goes: Downloads (with a notification), or a folder of ours (FileClip's copy), or
    // one on the storage the computer chose (FsBrowse: `where` names it, keepBoth: a name already
    // there gets " 2", nothing is overwritten).
    class Target(val toDownloads: Boolean, val dir: File? = null, val where: String = "", val keepBoth: Boolean = false, val onDone: ((Batch) -> Unit)? = null)

    class Incoming(val id: String, val batch: String, val name: String, val rel: String, val size: Long, var out: OutputStream, val uri: Uri?, val file: File?, @Volatile var part: FileParts.Part? = null) {
        val hash: MessageDigest = MessageDigest.getInstance("SHA-256")
        @Volatile var got = 0L
        var seq = 0
        // Fast files: its bytes come through a GET (pulling); a file.end that overtook them waits.
        var pulling = false
        var heldEnd: JSONObject? = null
        @Volatile var stop: (() -> Unit)? = null // cancels the GET
        // fx2: the ranges' hashes once every one is in (file.end {fx2} must match them).
        @Volatile var fx2Hashes: List<String>? = null
        var counted = 0L // of it in its batch's got
    }

    class Batch(val id: String, val kind: String, val count: Int, val bytes: Long, val target: Target) {
        var done = 0
        var ok = true
        var got = 0L
        val saved = !target.toDownloads && target.onDone == null // into the folder chosen on Flick (SaveTo.kt)
        val placed = mutableListOf<Pair<Uri, String?>>() // (uri, mime) of each file, in order
        val tops = linkedSetOf<String>()
        val key = (id.hashCode() and 0x7fff)
        var lastNote = 0L
        @Volatile var paused = false // the computer paused it: the rest comes on Resume there
        var root = id // the first batch's id, when this is the rest of one
        var ctl = false // the computer takes files.ctl: Pause and Stop here work on its queue
        val meter = SpeedMeter()
        @Volatile var now = "" // the file coming in
        @Volatile var error = ""
    }

    class Outgoing(val id: String, val uri: Uri, val name: String, val size: Long, val batch: String) {
        @Volatile var state = "offered" // offered | accepted | sending
        var sent = 0L
        var rel = ""
        var index = 0
        // A file that can go on: its id and change time as offered, the segments the computer has, how often it stopped.
        var tid = ""
        var mtime = 0L
        @Volatile var have: Set<Int>? = null
        var tries = 0
        var best = 0L
        @Volatile var yielded = false
    }

    class OutBatch(val id: String, val kind: String, val name: String, val files: Int, val bytes: Long) {
        var sent = 0L
        val key = (id.hashCode() and 0x7fff) or 0x8000 // its notification (apart from the incoming ones')
        // The rest of an earlier one: what of the whole Send had arrived, and its place in the queue.
        var doneFiles = 0
        var doneBytes = 0L
        @Volatile var order = 0L
        @Volatile var filesDone = 0
        @Volatile var now = ""
        @Volatile var error = ""
        var more: Array<Pair<String, Any?>> = emptyArray() // cont, to: in each file.offer
        val meter = SpeedMeter()
        var refused = 0 // of its files, by the computer
        var shown = false // big enough for one (the progress bar while it goes)
        var lastNote = 0L
    }

    private val awake = Awake(core.ctx) // the phone stays awake while file bytes move
    val moving: Boolean get() = awake.busy
    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "td-files-in").apply { isDaemon = true } }
    private val pump = Executors.newCachedThreadPool { r -> Thread(r, "td-files-out").apply { isDaemon = true } }
    private val store = Executors.newFixedThreadPool(4) { r -> Thread(r, "td-files-store").apply { isDaemon = true } } // the phone's list of files (MediaStore): each asks it twice
    private val pulls = Executors.newCachedThreadPool { r -> Thread(r, "td-files-fx").apply { isDaemon = true } }
    @Volatile private var fxBroken = false // fast files failed before a byte went: file.chunk for the rest of the session
    @Volatile private var fx2Broken = false // fx2 failed before a byte went: the fx way for the rest of the session
    private val ranges = Executors.newCachedThreadPool { r -> Thread(r, "td-files-fx2").apply { isDaemon = true } }
    private val progress = Any() // sentBytes from the ranges' threads
    private val incoming = ConcurrentHashMap<String, Incoming>()
    private val batches = ConcurrentHashMap<String, Batch>()
    private val expected = ConcurrentHashMap<String, Target>() // batch (fclip id) -> where a paste we asked for goes
    private val outgoing = java.util.concurrent.ConcurrentLinkedQueue<Outgoing>()
    private val outBatches = ConcurrentHashMap<String, OutBatch>()
    val recent = java.util.concurrent.CopyOnWriteArrayList<String>() // newest first, one line each
    val recentAt = java.util.concurrent.CopyOnWriteArrayList<Long>() // when each of recent happened (Activity, ActivityPage.kt)
    private fun logLine(line: String) {
        recent.add(0, line); recentAt.add(0, System.currentTimeMillis())
        while (recent.size > 20) recent.removeAt(recent.size - 1)
        while (recentAt.size > recent.size) recentAt.removeAt(recentAt.size - 1)
    }
    private val drags = ConcurrentHashMap<String, Int>() // drag id -> files announced (drag.start)
    private val dropped = java.util.Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>()) // batches cancelled here: the rest of their offers refused

    // Waiting to send (as the computers' shared/outbox.js): files sent while no computer is connected,
    // a paused batch's rest, and what a dropped connection cut off. They go when that computer
    // connects (Resume for a paused one), the rest of a batch with cont: the first batch's id, so the
    // computer puts it into the same folders. For Files › Keep files to send (files.outboxHours, 0 =
    // off). Saved (files.waiting), so a restart keeps them: what can still be read then goes (the
    // phone's own files, a voice note, a photo); a file another app shared, whose read grant ended
    // with the app, is left out.
    class Waiting(val id: String, val items: List<Item>, val name: String, val cont: String, val host: String, val hostName: String, @Volatile var paused: Boolean, @Volatile var at: Long,
        @Volatile var order: Long = 0, @Volatile var error: String = "", val stopped: Boolean = false, val doneFiles: Int = 0, val doneBytes: Long = 0)
    val waiting = java.util.concurrent.CopyOnWriteArrayList<Waiting>()

    private fun saveWaiting() {
        val a = org.json.JSONArray()
        for (w in waiting) a.put(JSONObject().put("id", w.id).put("name", w.name).put("cont", w.cont).put("host", w.host).put("hostName", w.hostName)
            .put("paused", w.paused).put("at", w.at).put("order", w.order).put("error", w.error).put("stopped", w.stopped).put("doneFiles", w.doneFiles).put("doneBytes", w.doneBytes)
            .put("items", itemsJson(w.items)))
        core.store.setPrefsString("files.waiting", a.toString())
    }

    private fun itemsJson(l: List<Item>) = org.json.JSONArray(l.map { JSONObject().put("uri", it.uri.toString()).put("name", it.name).put("size", it.size).put("rel", it.rel) })
    private fun itemsOf(o: JSONObject): List<Item> {
        val its = o.getJSONArray("items")
        return (0 until its.length()).map { its.getJSONObject(it) }.map { Item(Uri.parse(it.getString("uri")), it.getString("name"), it.getLong("size"), it.optString("rel")) }
    }
    private val orders = java.util.concurrent.atomic.AtomicLong(0)
    val parts = FileParts(core.ctx)
    private val going = GoingBatches(core.ctx)

    private fun readable(u: Uri) = runCatching { core.ctx.contentResolver.openFileDescriptor(u, "r")?.use { true } ?: false }.getOrDefault(false)

    private fun loadWaiting() {
        val a = runCatching { org.json.JSONArray(core.store.prefsString("files.waiting", "[]")) }.getOrNull() ?: org.json.JSONArray()
        for (i in 0 until a.length()) runCatching {
            val o = a.getJSONObject(i)
            val items = itemsOf(o).filter { readable(it.uri) }
            val order = o.optLong("order", i + 1L)
            orders.accumulateAndGet(order) { x, y -> maxOf(x, y) }
            if (items.isNotEmpty()) waiting.add(Waiting(o.getString("id"), items, o.optString("name"), o.optString("cont"), o.getString("host"), o.optString("hostName"), o.optBoolean("paused"), o.getLong("at"), order, o.optString("error"), o.optBoolean("stopped"), o.optInt("doneFiles"), o.optLong("doneBytes")))
        }
        // On its way when the app ended: what hadn't arrived goes when that computer is back.
        val cut = going.left()
        for ((o, got) in cut) runCatching {
            val all = itemsOf(o)
            val (there, rest) = all.partition { it.rel.ifEmpty { it.name } in got }
            val items = rest.filter { readable(it.uri) }
            if (items.isNotEmpty()) waiting.add(Waiting(UUID.randomUUID().toString(), items, o.optString("name"), o.getString("root"), o.getString("host"), o.optString("hostName"), false, System.currentTimeMillis(), orders.incrementAndGet(),
                if (keepHours > 0) "" else "TwinDesk was closed", false, o.optInt("doneFiles") + there.size, o.optLong("doneBytes") + there.sumOf { it.size }))
        }
        prune()
        if (cut.isNotEmpty()) saveWaiting()
        parts.load()
    }
    // Read once, off the main thread (each file is checked).
    init { Thread { runCatching { loadWaiting(); if (waiting.isNotEmpty() || parts.waiting.isNotEmpty()) core.changed(); if (core.link.connected && waiting.isNotEmpty()) core.bg.execute { flush() } } }.apply { isDaemon = true }.start() }

    private val offered = ConcurrentHashMap<String, Pair<String, String>>() // file id -> (batch, rel), for what arrived
    private val outItems = ConcurrentHashMap<String, List<Item>>() // batch -> its items as offered
    private val outCont = ConcurrentHashMap<String, String>() // batch -> the first batch's id
    private val arrived = ConcurrentHashMap<String, MutableSet<String>>() // batch -> rels the computer saved
    val keepHours: Int get() = core.store.prefsString("files.outboxHours", "24").toIntOrNull() ?: 24
    fun setKeepHours(h: Int) { core.store.setPrefsString("files.outboxHours", h.toString()); prune(); core.changed() }

    private fun prune() {
        val now = System.currentTimeMillis()
        val keep = keepHours * 3600_000L
        if (waiting.removeIf { now - it.at >= if (it.paused || it.error.isNotEmpty()) maxOf(keep, 7 * 86400_000L) else keep }) saveWaiting()
    }

    private fun lastHost(): Host? = core.host ?: core.store.hosts().firstOrNull()

    // A batch on its way stops here; the files that hadn't arrived wait (paused: for Resume).
    private fun keepRest(batch: String, paused: Boolean, stopped: Boolean = false, error: String = ""): Boolean {
        val items = outItems[batch] ?: return false
        val got = arrived[batch] ?: emptySet<String>()
        val (there, rest) = items.partition { it.rel.ifEmpty { it.name } in got }
        val h = lastHost() ?: return false
        if (rest.isEmpty()) return false
        val why = error.ifEmpty { if (!paused && keepHours <= 0) "The other device disconnected" else "" }
        val b = outBatches[batch]
        waiting.add(Waiting(UUID.randomUUID().toString(), rest, b?.name ?: trCount(rest.size, "item"), outCont[batch] ?: batch, h.id, h.name, paused, System.currentTimeMillis(),
            b?.order ?: orders.incrementAndGet(), why, stopped, (b?.doneFiles ?: 0) + there.size, (b?.doneBytes ?: 0L) + there.sumOf { it.size }))
        saveWaiting()
        return true
    }

    // The notification's or the Files page's Pause (Stop: the same, called stopped): the files on their way
    // stop where they are (file.cancel pause), the rest waits for Resume.
    fun pause(batchId: String, stop: Boolean = false) = io.execute {
        val b = outBatches[batchId] ?: return@execute
        if (b.kind != "send") return@execute
        keepRest(batchId, true, stop)
        endOut(b, "pause" to true, "stop" to stop)
        Notify.files(core.ctx, b.key, if (stop) tr("Stopped: {file}", "file" to b.name) else tr("Paused: {file}", "file" to b.name), tr("Resume it on the Files page"), null, null, up = true)
        core.changed()
    }

    // Nothing more of a batch goes: each of its files is cancelled (how), or the batch when none is on its way.
    private fun endOut(b: OutBatch, vararg how: Pair<String, Any?>) {
        val root = outCont[b.id] ?: b.id
        outBatches.remove(b.id)
        val files = outgoing.filter { it.batch == b.id }
        for (f in files) outgoing.remove(f) // its upload thread sees it gone and stops
        ended.values.removeIf { it.batch == b.id }
        for (id in files.map { it.id }.ifEmpty { listOf(UUID.randomUUID().toString()) }) core.send(msg(Proto.T.FILE_CANCEL, "id" to id, "batch" to b.id, "root" to root, *how))
        forgetOut(b.id)
    }

    fun resume(id: String) {
        val w = waiting.find { it.id == id } ?: return
        w.paused = false
        w.error = ""
        w.at = System.currentTimeMillis()
        saveWaiting()
        core.changed()
        if (core.link.connected) core.bg.execute { flush() }
    }

    fun forget(id: String) {
        val w = waiting.find { it.id == id } ?: return
        waiting.remove(w)
        // What's there of it goes over there too.
        if (w.cont.isNotEmpty() && core.link.connected && core.host?.id == w.host) core.send(msg(Proto.T.FILE_CANCEL, "id" to UUID.randomUUID().toString(), "batch" to w.cont, "root" to w.cont, "end" to true))
        saveWaiting()
        core.changed()
    }

    // What waits for the computer connected now goes, oldest first.
    private fun flush() {
        prune()
        val h = core.host ?: return
        for (w in waiting.sortedBy { it.order }) {
            if (w.paused || w.error.isNotEmpty() || w.host != h.id) continue
            if (!waiting.remove(w)) continue // another thread has it
            send(w.items, "send", UUID.randomUUID().toString(), w.cont, from = w)
        }
        saveWaiting()
        core.changed()
    }

    private fun forgetOut(batch: String) {
        outItems.remove(batch)
        outCont.remove(batch)
        arrived.remove(batch)
        offered.values.removeIf { it.first == batch }
        going.end(batch)
    }

    // ---- the queue (the Files page) ----

    // state: active | waiting | paused | stopped | failed | done. can: what its buttons do (act).
    class Row(val id: String, val out: Boolean, val name: String, val who: String, val state: String, val files: Int, val filesDone: Int, val bytes: Long, val moved: Long, val speed: Long, val now: String, val error: String, val can: List<String>)
    private class Done(val id: String, val out: Boolean, val name: String, val who: String, val files: Int, val bytes: Long, val open: Pair<Uri, String?>?)
    private val finished = java.util.concurrent.CopyOnWriteArrayList<Done>() // newest first; this run's
    private fun finish(d: Done) {
        finished.add(0, d)
        while (finished.size > 20) finished.removeAt(finished.size - 1)
    }

    val queue: List<Row> get() {
        val out = mutableListOf<Pair<Long, Row>>()
        val who = core.host?.name ?: ""
        for (b in sending) out.add(b.order to Row(b.id, true, b.name, who, "active", b.files + b.doneFiles, b.filesDone + b.doneFiles, b.bytes + b.doneBytes, b.sent + b.doneBytes, b.meter.speed, b.now, "", if (b.kind == "send") listOf("pause", "stop", "cancel") else listOf("cancel")))
        for (w in waiting) out.add(w.order to Row(w.id, true, w.name, w.hostName, if (w.error.isNotEmpty()) "failed" else if (w.stopped && w.paused) "stopped" else if (w.paused) "paused" else "waiting",
            w.items.size + w.doneFiles, w.doneFiles, w.items.sumOf { it.size } + w.doneBytes, w.doneBytes, 0, "", w.error, if (w.paused || w.error.isNotEmpty()) listOf("resume", "delete") else listOf("pause", "delete")))
        out.sortBy { it.first }
        val rows = out.mapIndexed { i, (_, r) -> if (r.can.size == 1) r else Row(r.id, r.out, r.name, r.who, r.state, r.files, r.filesDone, r.bytes, r.moved, r.speed, r.now, r.error, r.can + (if (i > 0) listOf("top", "up") else emptyList()) + if (i < out.size - 1) listOf("down") else emptyList()) }.toMutableList()
        for (b in receiving) if (b.kind != "backup") rows.add(Row(b.id, false, if (b.tops.size == 1) b.tops.first() else trCount(b.count, "file"), who, "active", b.count, b.done, b.bytes, b.got, b.meter.speed, b.now, "", if (b.ctl) listOf("pause", "stop", "cancel") else listOf("cancel")))
        for (p in parts.waiting) rows.add(Row("part:${p.host}|${p.id}", false, p.name, p.hostName, p.state, 1, 0, p.size, p.held, 0, "", "", if (p.ctl && core.link.connected && core.host?.id == p.host) listOf("resume", "delete") else listOf("delete")))
        for (d in finished) rows.add(Row(d.id, d.out, d.name, d.who, "done", d.files, d.files, d.bytes, d.bytes, 0, "", "", if (d.open != null) listOf("open", "remove") else listOf("remove")))
        return rows
    }

    // A button of the queue; id: a Row's.
    fun act(op: String, id: String) {
        when (op) {
            "pauseAll" -> return queue.filter { "pause" in it.can }.forEach { act("pause", it.id) }
            "resumeAll" -> return queue.filter { "resume" in it.can }.forEach { act("resume", it.id) }
            "cancelAll" -> return queue.filter { "cancel" in it.can || "delete" in it.can }.forEach { act("cancel", it.id) }
            "clear" -> { finished.clear(); return core.changed() }
            "up", "down", "top" -> return move(id, op)
            "remove" -> { finished.removeIf { it.id == id }; return core.changed() }
        }
        val b = batches[id]
        val p = parts.waiting.find { "part:${it.host}|${it.id}" == id }
        val w = waiting.find { it.id == id }
        when {
            p != null -> io.execute {
                if (op == "resume") core.send(msg("files.ctl", "root" to p.root, "op" to "resume"))
                else {
                    if (p.ctl && core.link.connected && core.host?.id == p.host) core.send(msg("files.ctl", "root" to p.root, "op" to "cancel"))
                    parts.remove(p)
                }
                core.changed()
            }
            b != null && op != "cancel" -> core.send(msg("files.ctl", "root" to b.root, "op" to op)) // its queue does it, and says so (file.cancel)
            w != null -> when (op) {
                "resume" -> resume(id)
                "pause" -> { w.paused = true; w.at = System.currentTimeMillis(); saveWaiting(); core.changed() }
                else -> forget(id)
            }
            op == "pause" || op == "stop" -> pause(id, op == "stop")
            op == "cancel" -> cancel(id)
        }
    }

    fun openOf(id: String): Intent? = finished.find { it.id == id }?.open?.let { Notify.viewIntent(it.first, it.second) }

    private fun move(id: String, how: String) = io.execute {
        val ids = (sending.map { it.id to it.order } + waiting.map { it.id to it.order }).sortedBy { it.second }.map { it.first }.toMutableList()
        val i = ids.indexOf(id)
        val to = when (how) { "top" -> 0; "up" -> i - 1; else -> i + 1 }
        if (i < 0 || to < 0 || to >= ids.size || to == i) return@execute
        ids.add(to, ids.removeAt(i))
        ids.forEachIndexed { n, x -> outBatches[x]?.order = n + 1L; waiting.find { it.id == x }?.order = n + 1L }
        orders.accumulateAndGet(ids.size.toLong()) { a, b -> maxOf(a, b) }
        saveWaiting()
        // A big file on its way lets one that comes first now go: it goes on after.
        val cur = outgoing.find { it.state == "sending" && it.have != null }
        val first = outgoing.filter { it.state == "accepted" }.minByOrNull { orderOf(it) }
        if (cur != null && first != null && orderOf(first) < orderOf(cur)) cur.yielded = true
        core.changed()
    }

    private fun orderOf(f: Outgoing) = outBatches[f.batch]?.order ?: 0L

    // The computer's buttons on what we send it (docs/protocol.md files.ctl).
    private fun ctl(m: JSONObject) {
        val root = m.optString("root")
        val op = m.optString("op")
        val b = outBatches.values.find { it.kind == "send" && (outCont[it.id] ?: it.id) == root }
        if (b != null) when (op) { "pause" -> pause(b.id); "stop" -> pause(b.id, true); "cancel" -> cancel(b.id) }
        else waiting.find { it.cont == root && it.host == core.host?.id }?.let { if (op == "resume") resume(it.id) else if (op == "cancel") forget(it.id) }
    }

    // Cancel (the notification, the Files page): stops a batch either way. Each file gets file.cancel,
    // which the computer already takes as cancelled here (as when one end disconnects).
    fun cancel(batchId: String) = io.execute {
        if (batchId.isEmpty()) return@execute
        outBatches[batchId]?.let { b ->
            endOut(b, "end" to true)
            Notify.cancelFiles(core.ctx, b.key)
            logLine(tr("Cancelled sending {file}", "file" to b.name))
            core.changed()
        }
        batches[batchId]?.let { b ->
            dropped.add(batchId)
            if (b.ctl) core.send(msg("files.ctl", "root" to b.root, "op" to "cancel"))
            for (f in incoming.values.filter { it.batch == batchId }) abort(f.id, "cancelled here", true, drop = true)
            core.host?.let { parts.forget(it.id, b.root) }
            while (batches[batchId] === b) fileFinished(b, false) // the files not offered yet: the batch ends now
            Notify.cancelFiles(core.ctx, b.key)
            recent[0] = tr("Cancelled receiving {files}", "files" to trCount(b.count, "file"))
            core.changed()
        }
    }

    fun clearRecent() {
        recent.clear()
        recentAt.clear()
        core.changed()
    }

    fun expect(batch: String, target: Target) {
        expected[batch] = target
    }

    // One line for the ongoing notification while something moves.
    fun activeLine(): String? {
        val inb = batches.values.firstOrNull()
        if (inb != null) return tr("Receiving {files} · {percent}%", "files" to trCount(inb.count, "file"), "percent" to pct(inb.got, inb.bytes))
        val outb = outBatches.values.firstOrNull { it.kind != "backup" } // Photo backup's: quiet
        if (outb != null) return tr("Sending {file} · {percent}%", "file" to outb.name, "percent" to pct(outb.sent, outb.bytes))
        return null
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.FILE_OFFER -> io.execute { offer(m) }
            Proto.T.FILE_CHUNK -> io.execute { chunk(m) }
            Proto.T.FILE_END -> io.execute { end(m) }
            Proto.T.FILE_PULL -> io.execute { pull(m) }
            Proto.T.FILE_CANCEL -> io.execute { opened(); cancelled(m) }
            "files.ctl" -> io.execute { opened(); ctl(m) }
            Proto.T.FILE_ACCEPT -> {
                outgoing.find { it.id == m.optString("id") }?.let { if (it.state == "offered") accepted(it, m) }
                pump.execute { pumpNext() }
            }
            Proto.T.FILE_REFUSE -> {
                if (m.optString("why") == "no_space") offered[m.optString("id")]?.let { outBatches[it.first]?.error = "Not enough space there" }
                val b = outgoing.find { it.id == m.optString("id") }?.let { outBatches[it.batch] }
                cancelOut(m.optString("id"))
                if (b != null) refusedOut(b, m.optString("why"))
            }
            Proto.T.FILE_DONE -> {
                val id = m.optString("id")
                val f = ended.remove(id) ?: outgoing.find { it.id == id }
                if (m.optBoolean("ok")) offered[id]?.let { (batch, rel) -> outArrived(batch, rel) }
                else if (m.optBoolean("again") && f?.have != null) io.execute { again(f, m.optString("error"), false) }
                else if (m.optString("error").isNotEmpty()) offered[id]?.let { outBatches[it.first]?.error = m.optString("error").take(300) }
            }
            Proto.T.FILES_DONE -> outDone(m)
            Proto.T.DRAG_POLICY -> Unit
            // The Mac's pointer crossed onto the phone dragging files: they land in Download/TwinDesk.
            "drag.start" -> {
                val id = m.optString("drag")
                if (id.isNotEmpty()) {
                    drags[id] = m.optInt("files", 0)
                    if (m.optInt("files", 0) == 0) core.send(msg("drag.end", "drag" to id, "result" to "dropped", "where" to SaveTo.downloads(core.store)))
                    // where they go is looked up as they come (offer)
                }
            }
            "drag.cancel" -> io.execute {
                opened()
                val id = m.optString("drag")
                drags.remove(id)
                expected.remove(id)
                for (f in incoming.values.filter { it.batch == id }) abort(f.id, "cancelled", false)
                batches.remove(id)?.let { Notify.cancelFiles(core.ctx, it.key) }
            }
            else -> return false
        }
        return true
    }

    override fun onWelcome(host: Host) {
        fxBroken = false
        fx2Broken = false
        core.send(msg(Proto.T.DRAG_POLICY, "accept" to true)) // files dragged across the edge go to Downloads
        if (waiting.isNotEmpty()) core.bg.execute { flush() }
    }

    override fun onClosed() {
        io.execute {
            opened()
            for (b in batches.values) b.paused = true // not a failure: it goes on, or is sent again, when the computer is back
            for (id in incoming.keys.toList()) abort(id, "disconnected", false)
            for (b in batches.values) Notify.cancelFiles(core.ctx, b.key)
            batches.clear()
            dropped.clear()
        }
        // Send files cut off: what hadn't arrived goes again when the computer is back.
        for (b in outBatches.values) if (b.kind == "send") { keepRest(b.id, false); Notify.cancelFiles(core.ctx, b.key) }
        for (b in outBatches.keys.toList()) forgetOut(b)
        for (o in outgoing) cancelOut(o.id)
        ended.clear()
        outBatches.clear()
        awake.release()
        core.changed()
    }

    // ---- in ----

    private fun refuse(id: String, why: String) { core.send(msg(Proto.T.FILE_REFUSE, "id" to id, "why" to why)) }

    private fun cleanSegment(s: String): String {
        var n = s.replace(Regex("[\\u0000-\\u001f/:\\\\]"), "_").trim()
        if (n.isEmpty() || n == "." || n == "..") n = "file"
        return n.take(200)
    }

    private fun offer(m: JSONObject) {
        val id = m.optString("id")
        if (id.isEmpty() || incoming.containsKey(id) || id in opening) return
        val drop = m.optString("drop")
        if (drop != "send" && drop != "paste" && drop != "drag" && drop != "rezume") return refuse(id, "not_allowed") // rezume: a document taken here (Rezume.kt), only when asked
        val size = m.optLong("size", -1)
        if (size < 0 || size > Proto.FILE_MAX_BYTES) return refuse(id, "too_big")
        val batchId = (if (drop == "drag") m.optString("drag") else m.optString("batch")).ifEmpty { id }
        if (batchId in dropped) return refuse(id, "cancelled")
        if (drop == "send" && batchId.startsWith(FLICK) && !core.flickIn.here) return refuse(id, "not_allowed") // Flick › Settings
        val rel = m.optString("rel").ifEmpty { m.optString("name") }.split('/').filter { it.isNotEmpty() }.map(::cleanSegment)
        if (rel.isEmpty()) return refuse(id, "bad_name")
        var batch = batches[batchId]
        if (batch == null) {
            val target = expected.remove(batchId) ?: if (drop == "send" || drop == "drag") (SaveTo.dir(core.store)?.let { Target(false, it, SaveTo.name(core.store), keepBoth = true) } ?: Target(true)) else return refuse(id, "not_expected")
            batch = Batch(batchId, drop, m.optInt("count", 1).coerceAtLeast(1), m.optLong("bytes", size), target)
            batch.ctl = drop == "send" && m.optInt("q") == 1
            if (drop == "send") m.optString("cont").ifEmpty { null }?.let { batch.root = it.take(128) }
            batches[batchId] = batch
        }
        batch.tops.add(rel[0])
        val name = rel.last()
        val rs = m.optJSONObject("rs")
        val tid = rs?.optString("id") ?: ""
        val mtime = rs?.optLong("m", -1) ?: -1
        val host = core.host
        val canGoOn = drop == "send" && batch.target.toDownloads && host != null && tid.length == 32 && mtime >= 0 && Fx2.big(size) && !fxBroken && (core.link.fx()?.fx2Port ?: 0) > 0
        if (canGoOn && parts.isWhole(host!!.id, tid, size, mtime)) { // it came whole before we were cut off
            core.send(msg(Proto.T.FILE_ACCEPT, "id" to id, "rs" to JSONObject().put("done", 1)))
            batch.got += size
            return fileFinished(batch, true)
        }
        val old = if (canGoOn) parts.find(host!!.id, tid, size, mtime) else null
        if (Fx2.big(size) && !parts.fits(size - (old?.held ?: 0))) {
            old?.waits("waiting")
            batch.error = "Not enough space here"
            refuse(id, "no_space")
            return fileFinished(batch, false)
        }
        try {
            val inc = if (old != null) Incoming(id, batchId, name, rel.joinToString("/"), size, NoOut, old.uri, null, old)
            else if (batch.target.toDownloads) {
                val dir = (listOf(SaveTo.downloads(core.store)) + rel.dropLast(1)).joinToString("/") + "/"
                val mime = mimeOf(name)
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, dir)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                if (!canGoOn) { // many small ones: made beside each other
                    val into: Batch = batch
                    val made = java.util.concurrent.FutureTask<Pair<Uri, OutputStream>> {
                        val uri = core.ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("no space")
                        uri to (runCatching { core.ctx.contentResolver.openOutputStream(uri)!! }.onFailure { runCatching { core.ctx.contentResolver.delete(uri, null, null) } }.getOrThrow())
                    }
                    opening[id] = {
                        try {
                            val (uri, out) = made.get()
                            took(into, Incoming(id, batchId, name, rel.joinToString("/"), size, out, uri, null, null))
                        } catch (e: Exception) { notTaken(into, id, name, e.cause ?: e) }
                    }
                    store.execute { made.run(); io.execute { opening.remove(id)?.invoke() } }
                    return
                }
                val uri = core.ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("no space")
                val part = parts.make(host!!, tid, batch.root, rel.joinToString("/"), size, mtime, uri, batch.ctl)
                Incoming(id, batchId, name, rel.joinToString("/"), size, NoOut, uri, null, part)
            } else {
                var f = File(batch.target.dir!!, rel.joinToString("/"))
                if (batch.target.keepBoth && rel.size == 1 && !batch.saved) {
                    var i = 2
                    val dot = name.lastIndexOf('.')
                    val (base, ext) = if (dot > 0) name.substring(0, dot) to name.substring(dot) else name to ""
                    while (f.exists()) f = File(batch.target.dir, "$base ${i++}$ext")
                }
                if (batch.saved) f = SaveTo.free(f)
                f.parentFile?.mkdirs()
                Incoming(id, batchId, name, rel.joinToString("/"), size, f.outputStream(), null, f)
            }
            took(batch, inc)
        } catch (e: Exception) {
            notTaken(batch, id, name, e)
        }
    }

    // Files being made for an offer (io's): what's left to do once one is there. Everything about a batch or its files waits for them.
    private val opening = LinkedHashMap<String, () -> Unit>()
    private fun opened() { while (opening.isNotEmpty()) opening.remove(opening.keys.first())?.invoke() }

    private fun took(batch: Batch, inc: Incoming) {
        incoming[inc.id] = inc
        val part = inc.part
        core.send(if (part != null) msg(Proto.T.FILE_ACCEPT, "id" to inc.id, "rs" to JSONObject().put("have", Fx2.pack(part.have.keys))) else msg(Proto.T.FILE_ACCEPT, "id" to inc.id))
        if (part != null) { inc.counted = part.held; batch.got += inc.counted }
        note(batch, batch.lastNote == 0L)
    }
    private fun notTaken(batch: Batch, id: String, name: String, e: Throwable) {
        Log.w("TwinDesk", "offer $name: ${e.message}")
        refuse(id, "not_allowed")
        fileFinished(batch, false)
    }

    private fun chunk(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) return abort(f.id, "out of order", true)
        if (!plain(f)) return
        try {
            val data = Base64.getDecoder().decode(m.optString("data"))
            if (m.optInt("seq") != f.seq++ || f.got + data.size > f.size) return abort(f.id, "out of order", true)
            f.out.write(data)
            f.hash.update(data)
            f.got += data.size
            awake.touch()
            f.counted += data.size
            batches[f.batch]?.let { it.got += data.size; it.meter.add(data.size.toLong()); it.now = f.name; note(it, false) }
        } catch (e: Exception) {
            abort(f.id, e.message ?: "write failed", true)
        }
    }

    private fun end(m: JSONObject) {
        val f = incoming[m.optString("id")] ?: return
        if (f.pulling) { f.heldEnd = m; return } // the GET is still bringing the last bytes
        f.part?.let { p ->
            val ours = f.fx2Hashes ?: return stopped(f, "the transfer stopped") // its bytes didn't come
            val theirs = m.optJSONArray("fx2")
            if (!Fx2.same(theirs, ours)) { // only the segments that don't match come again
                p.bad(ours.indices.filter { theirs == null || theirs.optString(it).lowercase() != ours[it] })
                return stopped(f, "checksum mismatch")
            }
            parts.done(p)
        }
        incoming.remove(f.id)
        val batch = batches[f.batch]
        val h2 = f.fx2Hashes
        val ok = f.got == f.size && if (h2 != null) Fx2.same(m.optJSONArray("fx2"), h2) else f.hash.digest().hex() == m.optString("sha256")
        runCatching { f.out.close() }
        if (!ok) {
            f.uri?.let { runCatching { core.ctx.contentResolver.delete(it, null, null) } }
            f.file?.delete()
            core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to false, "error" to "checksum"))
            batch?.let { fileFinished(it, false) }
            return
        }
        if (f.uri != null) {
            store.execute { // beside each other too: the gallery looks at each one
                runCatching { core.ctx.contentResolver.update(f.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) }.onFailure { Log.w("TwinDesk", "file ${f.name}: ${it.message}") }
                io.execute {
                    core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to true, "path" to (batch?.target?.where?.ifEmpty { null } ?: SaveTo.downloads(core.store)) + "/${f.rel}"))
                    if (batch != null && batches[f.batch] === batch) { batch.placed.add(f.uri to mimeOf(f.name)); fileFinished(batch, true) }
                }
            }
            return
        } else if (f.file != null) {
            // (only FileClip's folder is shared through the FileProvider; a folder on the storage isn't)
            if (batch?.saved == true) { // the folder chosen on Flick: known to the phone's other apps, and opened from the notification
                core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to true, "path" to batch.target.where + "/${f.rel}"))
                return SaveTo.seen(core.ctx, f.file) { u -> io.execute { u?.let { batch.placed.add(it to mimeOf(f.name)) }; fileFinished(batch, true) } }
            }
            runCatching { FileProvider.getUriForFile(core.ctx, "${core.ctx.packageName}.files", f.file) }.getOrNull()?.let { batch?.placed?.add(it to mimeOf(f.name)) }
        }
        core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to true, "path" to (batch?.target?.where?.ifEmpty { null } ?: SaveTo.downloads(core.store)) + "/${f.rel}"))
        batch?.let { fileFinished(it, true) }
    }

    // drop: what's here of a file that could go on goes too.
    private fun abort(id: String, why: String, tell: Boolean, drop: Boolean = false) {
        val f = incoming.remove(id) ?: return
        f.stop?.invoke()
        runCatching { f.out.close() }
        val p = f.part
        if (p != null) { if (drop) parts.remove(p) else p.waits(batches[f.batch]?.let { b -> if (b.paused && core.link.connected) (if (b.error == "stop") "stopped" else "paused") else null } ?: "waiting") }
        else {
            f.uri?.let { runCatching { core.ctx.contentResolver.delete(it, null, null) } }
            f.file?.delete()
        }
        if (tell) core.send(msg(Proto.T.FILE_CANCEL, "id" to id))
        Log.w("TwinDesk", "file ${f.name}: $why")
        batches[f.batch]?.let { fileFinished(it, false) }
    }

    // A file that can go on stopped, the session is still up: the computer offers it again in this batch.
    // This phone's storage: it failed, and when it's full what's here of it goes.
    private fun stopped(f: Incoming, why: String) {
        if (why.contains("ENOSPC") || why.contains("EDQUOT")) {
            batches[f.batch]?.error = "Not enough space here"
            incoming.remove(f.id)
            parts.remove(f.part!!)
            core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to false, "error" to "Not enough space here"))
            batches[f.batch]?.let { fileFinished(it, false) }
            return
        }
        core.send(msg(Proto.T.FILE_DONE, "id" to f.id, "ok" to false, "again" to true, "error" to why))
        hold(f)
    }

    // … it isn't one of the batch's until it's offered again.
    private fun hold(f: Incoming) {
        if (incoming.remove(f.id) == null) return
        f.stop?.invoke()
        f.part?.waits("waiting")
        batches[f.batch]?.let { it.got -= f.counted }
        core.changed()
    }

    // A file with a part, whose bytes come the old way after all: from its start.
    private fun plain(f: Incoming): Boolean {
        val p = f.part ?: return true
        parts.release(p)
        f.part = null
        batches[f.batch]?.let { it.got -= f.counted }
        f.counted = 0
        return runCatching { f.out = core.ctx.contentResolver.openOutputStream(f.uri!!, "wt")!! }.isSuccess.also { if (!it) abort(f.id, "can’t write it", true) }
    }

    private object NoOut : OutputStream() { override fun write(b: Int) = throw IOException("not this way") } // a part is written at offsets

    // file.cancel: hold (the file goes on later in this batch), pause (stop: said so), skip (this file isn't
    // coming), end (cancelled: what's here goes), else as before. About the batch when no file of that id is here.
    private fun cancelled(m: JSONObject) {
        val f = incoming[m.optString("id")]
        val b = batches[f?.batch ?: m.optString("batch")]
        if (f != null && f.part != null && m.optBoolean("hold")) return hold(f)
        if (m.optBoolean("pause")) b?.let { it.paused = true; if (m.optBoolean("stop")) it.error = "stop" }
        if (f != null) abort(f.id, "cancelled", false, drop = m.optBoolean("end"))
        else if (b != null && m.optBoolean("skip")) return fileFinished(b, false)
        if (m.optBoolean("end")) {
            b?.paused = true
            val root = b?.root ?: m.optString("root")
            for (x in incoming.values.filter { it.batch == b?.id }) abort(x.id, "cancelled", false, drop = true)
            core.host?.let { parts.forget(it.id, root) }
        }
        if (b != null && b.ctl && (m.optBoolean("pause") || m.optBoolean("end"))) while (batches[b.id] === b) fileFinished(b, false) // it ends here
        cancelOut(m.optString("id"))
        core.changed()
    }

    // file.pull from the computer (fast files): GET the bytes of a file we accepted. Answered
    // {failed} when we can't, and the computer sends it as file.chunk.
    private fun pull(m: JSONObject) {
        val id = m.optString("id")
        if (m.has("fx2")) return pull2(id, m.optLong("size", -1), m.has("rs"))
        val f = incoming[id]
        if (f != null && !plain(f)) return
        val fx = if (fxBroken) null else core.link.fx()
        if (f == null || fx == null || f.pulling || f.got > 0 || f.seq > 0) { core.send(msg(Proto.T.FILE_PULL, "id" to id, "failed" to true)); return }
        f.pulling = true
        pulls.execute { download(f, fx) }
    }

    private fun download(f: Incoming, fx: Link.Fx) {
        var error: String? = null
        var wrote = false
        var unsent = 0L
        try {
            val body: java.io.InputStream = if (fx.plain != null) {
                val b = FxHttp.get(fx.address, fx.plain.port, Proto.FX_PATH + Uri.encode(f.id), fx.plain.token) { sock ->
                    f.stop = { runCatching { sock.close() } }
                    if (incoming[f.id] !== f) runCatching { sock.close() }
                }
                if (b.code != 200) { b.close(); throw IOException("HTTP ${b.code}") }
                b
            } else {
                val call = fx.client.newCall(Request.Builder().url(fx.base + Uri.encode(f.id)).header(Proto.FX_HEADER, fx.token).build())
                f.stop = { call.cancel() }
                if (incoming[f.id] !== f) call.cancel()
                val res = call.execute()
                if (res.code != 200) { res.close(); throw IOException("HTTP ${res.code}") }
                res.body.byteStream()
            }
            run {
                body.use { s ->
                    val buf = ByteArray(minOf(1024L * 1024, maxOf(f.size, 1L)).toInt())
                    while (true) {
                        val n = s.readNBytesCompat(buf)
                        if (n == 0) break
                        if (incoming[f.id] !== f) throw IOException("cancelled")
                        if (f.got + n > f.size) throw IOException("more than offered")
                        wrote = true
                        f.out.write(buf, 0, n)
                        f.hash.update(buf, 0, n)
                        f.got += n
                        unsent += n
                        if (unsent >= 1024 * 1024) { val d = unsent; unsent = 0; io.execute { gotBytes(f, d) } }
                    }
                }
            }
        } catch (e: Exception) {
            error = e.message ?: "transfer failed"
        }
        val d = unsent
        io.execute {
            if (d > 0) gotBytes(f, d)
            pulled(f, error, wrote)
        }
    }

    // ---- fx2: in ----

    // file.pull {fx2, size}: GET its ranges at once, each written at its offset. Answered {failed,
    // fx2} when we can't (before a byte): the computer sends it the fx way.
    private fun pull2(id: String, size: Long, rs: Boolean) {
        val f = incoming[id]
        val fx = if (fxBroken || fx2Broken) null else core.link.fx()
        val port = fx?.let { if (it.plain != null && it.plain.fx2Port > 0) it.plain.fx2Port else it.fx2Port } ?: 0
        if (f == null || fx == null || port == 0 || f.pulling || f.got > 0 || f.seq > 0 || size != f.size || rs != (f.part != null)) {
            core.send(msg(Proto.T.FILE_PULL, "id" to id, "failed" to true, "fx2" to 1))
            return
        }
        f.pulling = true
        pulls.execute { download2(f, fx, port) }
    }

    // Writes at offsets into the file the offer opened: a second descriptor on it (the stream the
    // offer opened writes nothing then, and closing it truncates nothing).
    private fun positional(f: Incoming): Pair<java.nio.channels.FileChannel, java.io.Closeable> {
        if (f.uri != null) {
            val pfd = core.ctx.contentResolver.openFileDescriptor(f.uri, "rw") ?: throw IOException("can’t open it")
            return java.io.FileOutputStream(pfd.fileDescriptor).channel to pfd
        }
        val raf = java.io.RandomAccessFile(f.file!!, "rw")
        return raf.channel to raf
    }

    private fun download2(f: Incoming, fx: Link.Fx, port: Int) {
        val part = f.part
        val plan = if (part != null) Fx2.runs(f.size, part.have.keys.toSet(), core.fast.asked) else Fx2.plan(f.size)
        val got = java.util.concurrent.atomic.AtomicLong(0)
        val dead = java.util.concurrent.atomic.AtomicBoolean(false)
        val stops = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()
        // A range's socket or call: closed when the file stops (one at once when it already has).
        val stopWith: (() -> Unit) -> Unit = { s -> stops.add(s); if (dead.get()) runCatching { s() } }
        val stopAll = { dead.set(true); for (s in stops) runCatching { s() } }
        f.stop = stopAll
        var error: String? = null
        var lost = false
        val hashes = java.util.concurrent.atomic.AtomicReferenceArray<String?>(if (part != null) Fx2.segCount(f.size) else plan.size)
        var opened: Pair<java.nio.channels.FileChannel, java.io.Closeable>? = null
        var jobs: List<java.util.concurrent.Future<*>> = emptyList()
        try {
            val (ch, _) = positional(f).also { opened = it }
            // A segment is noted once its bytes are written.
            val fetch: (Fx2.Range) -> Unit = { r -> viaFast(part != null, fx.address, { dead.get() || incoming[f.id] !== f }) { address ->
                    val md = Fx2.Hasher(f.size, r) { i, hex -> hashes.set(i, hex); part?.add(i, hex) }
                    var pos = r.off
                    var left = r.len
                    val path = Fx2.path(f.id, r, f.size)
                    val body: java.io.InputStream = if (fx.plain != null && fx.plain.fx2Port > 0) {
                        if (dead.get()) throw IOException("stopped")
                        val b = FxHttp.get(address, port, path, fx.plain.token) { sock -> stopWith { sock.close() }; if (incoming[f.id] !== f) sock.close() }
                        if (b.code != 200) { b.close(); throw IOException("HTTP ${b.code}") }
                        b
                    } else {
                        val h = if (address.contains(':')) "[$address]" else address
                        if (dead.get()) throw IOException("stopped")
                        val call = fx.client.newCall(Request.Builder().url("https://$h:$port$path").header(Proto.FX_HEADER, fx.token).build())
                        stopWith { call.cancel() }
                        if (incoming[f.id] !== f) call.cancel()
                        val res = call.execute()
                        if (res.code != 200) { res.close(); throw IOException("HTTP ${res.code}") }
                        res.body.byteStream()
                    }
                    body.use { s ->
                        val buf = ByteArray(minOf(1024L * 1024, maxOf(r.len, 1L)).toInt()) // filled before it's written: the connection gives 8 KB at a time
                        var unsent = 0L
                        while (true) {
                            val n = s.readNBytesCompat(buf)
                            if (n == 0) break
                            if (incoming[f.id] !== f || dead.get()) throw IOException("cancelled")
                            if (n > left) throw IOException("more than offered")
                            val bb = java.nio.ByteBuffer.wrap(buf, 0, n)
                            while (bb.hasRemaining()) pos += ch.write(bb, pos)
                            md.update(buf, 0, n)
                            left -= n
                            got.addAndGet(n.toLong())
                            unsent += n
                            if (unsent >= 1024 * 1024) { val d = unsent; unsent = 0; io.execute { gotBytes(f, d) } }
                        }
                        if (unsent > 0) { val d = unsent; io.execute { gotBytes(f, d) } }
                    }
                    if (left != 0L) throw IOException("the transfer stopped")
            } }
            for (j in workers(plan, dead, fetch, part?.let { p -> val had = synchronized(p) { p.have.toMap() }; { oldSegs(had, p.ours, f.size, ch, dead) { i, hex -> hashes.set(i, hex) } } }).also { jobs = it }) {
                try {
                    j.get()
                } catch (e: java.util.concurrent.ExecutionException) {
                    stopAll() // the other ranges stop too
                    for (k in jobs) runCatching { k.get() } // … and write nothing more (the fx way may follow)
                    throw (e.cause ?: e)
                }
            }
        } catch (e: Throwable) {
            error = e.message ?: "transfer failed"
            lost = e is LinkLost // not fx2's fault: the file goes on the usual way
        } finally {
            opened?.let { runCatching { it.second.close() } }
        }
        val wrote = got.get() > 0 || lost
        io.execute {
            if (error == null) {
                f.got = f.size
                f.fx2Hashes = (0 until hashes.length()).map { hashes.get(it)!! }
            }
            pulled2(f, error, wrote)
        }
    }

    // A range, to the computer's address on the direct link while there is one and the file can go on where it stopped
    // (FastWifi.kt): one that fails there stops the file, which goes on the usual way.
    private fun viaFast(resumes: Boolean, usual: String, stopped: () -> Boolean, go: (String) -> Unit) {
        val address = (if (resumes) core.fast.begin() else null) ?: return go(usual)
        var ok = false
        try { go(address); ok = true } catch (e: Throwable) {
            ok = stopped() // stopped here, not by the link
            throw if (ok) e else LinkLost(e.message ?: "the direct link stopped")
        } finally { core.fast.done(ok) }
    }
    private class LinkLost(message: String) : IOException(message)

    // Ranges, 4 at a time (what's left of a file cut off a few times can be more of them than that), and
    // with them `also`: the segments that were there before, read and hashed.
    private fun workers(plan: List<Fx2.Range>, dead: java.util.concurrent.atomic.AtomicBoolean, go: (Fx2.Range) -> Unit, also: (() -> Unit)?): List<java.util.concurrent.Future<*>> {
        val rest = java.util.concurrent.ConcurrentLinkedQueue(plan)
        return List(minOf(4, plan.size)) { ranges.submit { while (!dead.get()) go(rest.poll() ?: break) } } + listOfNotNull(also?.let { a -> ranges.submit { a() } })
    }

    // known: they came or went in this run, so their hashes are of these bytes.
    private fun oldSegs(have: Map<Int, String>, known: Boolean, size: Long, ch: java.nio.channels.FileChannel, dead: java.util.concurrent.atomic.AtomicBoolean, set: (Int, String) -> Unit) {
        val buf by lazy { ByteArray(256 * 1024) }
        for ((i, hex) in have) {
            if (known && hex.isNotEmpty()) { set(i, hex); continue }
            val md = MessageDigest.getInstance("SHA-256")
            var pos = i * Fx2.segSize(size)
            val end = pos + Fx2.segBytes(size, i)
            while (pos < end) {
                if (dead.get()) throw IOException("stopped")
                val n = ch.read(java.nio.ByteBuffer.wrap(buf, 0, minOf(buf.size.toLong(), end - pos).toInt()), pos)
                if (n < 0) break // short: its hash won't match, so it comes again
                md.update(buf, 0, n)
                pos += n
            }
            set(i, md.digest().hex())
        }
    }

    private fun pulled2(f: Incoming, error: String?, wrote: Boolean) {
        f.pulling = false
        f.stop = null
        if (incoming[f.id] !== f) return // cancelled meanwhile
        if (error != null) {
            Log.w("TwinDesk", "fast file (fx2) ${f.name}: $error")
            if (f.part != null && (wrote || f.part!!.held > 0)) return stopped(f, error)
            if (wrote) return abort(f.id, error, true)
            fx2Broken = true
            core.send(msg(Proto.T.FILE_PULL, "id" to f.id, "failed" to true, "fx2" to 1)) // nothing came: the computer sends it the fx way
            return
        }
        f.heldEnd?.let { f.heldEnd = null; end(it) }
    }

    private fun gotBytes(f: Incoming, n: Long) {
        awake.touch()
        core.net.touch("files") // a Wi-Fi Direct group made for files stays up while they move
        core.fast.moved(n)
        if (incoming[f.id] !== f) return // held meanwhile: not counted
        f.counted += n
        batches[f.batch]?.let { it.got += n; it.meter.add(n); it.now = f.name; note(it, false) }
    }

    private fun pulled(f: Incoming, error: String?, wrote: Boolean) {
        f.pulling = false
        f.stop = null
        if (incoming[f.id] !== f) return // cancelled meanwhile
        if (error != null) {
            Log.w("TwinDesk", "fast file ${f.name}: $error")
            if (wrote) return abort(f.id, error, true)
            fxBroken = true
            core.send(msg(Proto.T.FILE_PULL, "id" to f.id, "failed" to true)) // nothing came: the computer sends it as file.chunk
            return
        }
        f.heldEnd?.let { f.heldEnd = null; end(it) }
    }

    private fun fileFinished(b: Batch, ok: Boolean) {
        b.done++
        if (!ok) b.ok = false
        if (b.done < b.count) return
        batches.remove(b.id)
        val where = b.target.where.ifEmpty { SaveTo.downloads(core.store) }
        if (drags.remove(b.id) != null) core.send(msg("drag.end", "drag" to b.id, "result" to if (b.ok) "dropped" else "failed", "where" to where))
        else core.send(msg(Proto.T.FILES_DONE, "batch" to b.id, "ok" to b.ok, "where" to where, "files" to b.done))
        val from = core.host?.name ?: tr("your computer")
        val what = if (b.tops.size == 1) b.tops.first() else trCount(b.tops.size, "item")
        if (b.paused) { // paused on the computer: not a failure, the rest comes on Resume there
            Notify.cancelFiles(core.ctx, b.key)
            if (b.ctl || core.link.connected) logLine(tr("{what} from {from}: paused", "what" to what, "from" to from))
            core.changed()
            return
        }
        if (b.ok && b.kind == "send") finish(Done(b.id, false, what, from, b.count, b.bytes, b.placed.firstOrNull()))
        logLine(if (b.ok) tr("Received {what} from {from}", "what" to what, "from" to from) else tr("Some of {what} from {from}", "what" to what, "from" to from))
        if (b.target.onDone != null) {
            Notify.cancelFiles(core.ctx, b.key)
            b.target.onDone.invoke(b)
            if (b.target.where.isNotEmpty()) Notify.files(core.ctx, b.key, if (b.ok) tr("{what} from {from}", "what" to what, "from" to from) else tr("Some files didn’t arrive from {from}", "from" to from), tr("In {where}", "where" to b.target.where), null, null)
        } else {
            val open = if (b.placed.size == 1) Notify.viewIntent(b.placed[0].first, b.placed[0].second)
            else Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            Notify.files(core.ctx, b.key, if (b.ok) tr("{what} from {from}", "what" to what, "from" to from) else tr("Some files didn’t arrive from {from}", "from" to from), if (b.ok) SaveTo.line(core.store) else tr("{what} is incomplete", "what" to what), null, open)
        }
        core.changed()
    }

    private fun note(b: Batch, force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - b.lastNote < 1000) return
        b.lastNote = now
        if (b.target.onDone != null && b.target.where.isEmpty()) Notify.fclipProgress(core.ctx, tr("Copying {files} from {name}", "files" to trCount(b.count, "file"), "name" to (core.host?.name ?: tr("your computer"))), pct(b.got, b.bytes))
        else Notify.files(core.ctx, b.key, tr("Receiving {files} from {name}", "files" to trCount(b.count, "file"), "name" to (core.host?.name ?: tr("your computer"))), moving(b.got, b.bytes, b.meter), pct(b.got, b.bytes), null, cancel = b.id)
        core.changed()
    }

    // "42%, 31 MB/s, 2 min left"
    private fun moving(moved: Long, bytes: Long, meter: SpeedMeter): String {
        val speed = meter.speed
        return "${pct(moved, bytes)}%" + if (speed > 0) ", ${FileClip.size(speed)}/s" + (left(moved, bytes, speed)?.let { ", $it" } ?: "") else ""
    }

    // ---- out ----

    // rel: where it goes, folders kept (FsBrowse's folders); empty: the name alone.
    data class Item(val uri: Uri, val name: String, val size: Long, val rel: String = "")

    fun describe(uris: List<Uri>): List<Item> = uris.mapNotNull { uri ->
        runCatching {
            core.ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (!c.moveToFirst()) return@use null
                val name = c.getString(0) ?: uri.lastPathSegment ?: "file"
                val size = if (c.isNull(1)) -1L else c.getLong(1)
                Item(uri, cleanSegment(name), size)
            }
        }.getOrNull()
    }.map { if (it.size >= 0) it else it.copy(size = sizeByReading(it.uri)) }

    private fun sizeByReading(uri: Uri): Long = runCatching {
        core.ctx.contentResolver.openInputStream(uri)!!.use { s -> var n = 0L; val b = ByteArray(65536); while (true) { val r = s.read(b); if (r < 0) break; n += r }; n }
    }.getOrDefault(0L)

    // Offer every file now (kind 'send' = Send to computer, 'paste' = the computer pasted what we copied).
    // Not connected, for Send files: kept for the computer last connected (Waiting, above), when that's on.
    // to: another computer of the mesh (the share picker); the one connected takes it and passes it on (shared/files-relay.js).
    fun send(items: List<Item>, kind: String, batch: String = UUID.randomUUID().toString(), cont: String = "", to: String = "", from: Waiting? = null): Boolean {
        if (items.isEmpty()) return false
        if (!core.link.connected) {
            val h = lastHost()
            if (kind != "send" || h == null || keepHours <= 0) return false
            waiting.add(Waiting(UUID.randomUUID().toString(), items, if (items.size == 1) items[0].name else trCount(items.size, "item"), "", h.id, h.name, false, System.currentTimeMillis(), orders.incrementAndGet()))
            saveWaiting()
            core.changed()
            return true
        }
        val seen = mutableSetOf<String>()
        val unique = items.map { if (it.rel.contains('/')) return@map it; var n = it.name; var i = 2; while (!seen.add(n)) { n = it.name.substringBeforeLast('.') + " ${i++}" + it.name.substringAfterLast('.', "").let { e -> if (e.isEmpty()) "" else ".$e" } }; it.copy(name = n) }
        val bytes = unique.sumOf { it.size }
        val tops = unique.map { it.rel.ifEmpty { it.name }.substringBefore('/') }.toSet()
        val b = OutBatch(batch, kind, from?.name?.ifEmpty { null } ?: if (tops.size == 1) tops.first() else trCount(tops.size, "item"), unique.size, bytes)
        b.shown = batch.startsWith(FLICK) // a flick is always told to its end, however small
        b.order = from?.order ?: orders.incrementAndGet()
        b.doneFiles = from?.doneFiles ?: 0
        b.doneBytes = from?.doneBytes ?: 0
        outBatches[batch] = b
        if (kind == "send") {
            outItems[batch] = unique
            if (cont.isNotEmpty()) outCont[batch] = cont
            core.host?.let { h -> going.start(batch, JSONObject().put("batch", batch).put("root", cont.ifEmpty { batch }).put("name", b.name).put("host", h.id).put("hostName", h.name).put("doneFiles", b.doneFiles).put("doneBytes", b.doneBytes).put("items", itemsJson(unique))) }
        }
        val more: Array<Pair<String, Any?>> = listOfNotNull(if (cont.isNotEmpty()) "cont" to cont else null, if (to.isNotEmpty() && kind == "send") "to" to to else null).toTypedArray()
        b.more = more
        unique.forEachIndexed { index, it -> offerOut(b, Outgoing(UUID.randomUUID().toString(), it.uri, it.name, it.size, batch).apply { rel = it.rel.ifEmpty { it.name }; this.index = index }) }
        core.changed()
        return true
    }

    // One file of a batch, offered (again: going on where it was).
    private fun offerOut(b: OutBatch, f: Outgoing) {
        var rs: JSONObject? = null
        if (b.kind == "send" && Fx2.big(f.size) && !fxBroken && (core.link.fx()?.fx2Port ?: 0) > 0) {
            val m = mtimeOf(f)
            if (m >= 0) {
                f.mtime = m
                f.tid = Fx2.fileId(outCont[b.id] ?: b.id, f.rel)
                rs = JSONObject().put("id", f.tid).put("m", m)
            }
        }
        if (b.kind == "send") offered[f.id] = b.id to f.rel
        outgoing.add(f)
        val more = b.more + listOfNotNull(if (b.kind == "send") "q" to 1 else null, rs?.let { "rs" to it })
        core.send(msg(Proto.T.FILE_OFFER, "id" to f.id, "name" to f.name, "size" to f.size, "drop" to b.kind, "batch" to b.id, "rel" to f.rel, "index" to f.index, "count" to b.files, "bytes" to b.bytes, *more))
    }

    // When a file was changed (ms), -1 when it isn't a file of its size that can be read at offsets.
    private fun mtimeOf(f: Outgoing): Long = runCatching {
        core.ctx.contentResolver.openFileDescriptor(f.uri, "r")!!.use { p ->
            val st = android.system.Os.fstat(p.fileDescriptor)
            if (!android.system.OsConstants.S_ISREG(st.st_mode) || st.st_size != f.size) -1L else st.st_mtim.tv_sec * 1000 + st.st_mtim.tv_nsec / 1000000
        }
    }.getOrDefault(-1L)

    private fun accepted(f: Outgoing, m: JSONObject) {
        val b = outBatches[f.batch]
        val rs = if (f.tid.isNotEmpty()) m.optJSONObject("rs") else null
        if (rs != null && rs.has("done")) { // it came whole before we were cut off
            b?.let { synchronized(progress) { it.sent += f.size } }
            outgoing.remove(f)
            return outArrived(f.batch, f.rel)
        }
        if (rs != null) {
            val have = Fx2.unpack(rs.optJSONArray("have"), f.size)
            f.have = have
            val held = have.sumOf { Fx2.segBytes(f.size, it) }
            synchronized(progress) { f.sent = held; b?.let { it.sent += held } }
        }
        f.state = "accepted"
    }

    private fun outArrived(batch: String, rel: String) {
        if (arrived.getOrPut(batch) { java.util.concurrent.ConcurrentHashMap.newKeySet() }.add(rel)) outBatches[batch]?.let { it.filesDone++ }
        going.arrived(batch, rel)
    }

    // A file that can go on didn't get there, the session is still up: it's offered again. tell: the computer
    // keeps what it has (it asked itself otherwise). Given up after 4 times without getting further.
    private fun again(f: Outgoing, why: String, tell: Boolean) {
        val b = outBatches[f.batch] ?: return
        outgoing.remove(f)
        offered.remove(f.id)
        synchronized(progress) { b.sent -= f.sent }
        if (tell) core.send(msg(Proto.T.FILE_CANCEL, "id" to f.id, "hold" to true))
        if (f.sent > f.best) f.tries = 0
        f.best = maxOf(f.best, f.sent)
        if (!f.yielded) f.tries++
        Log.w("TwinDesk", "send ${f.name}: $why: ${if (f.tries < 4) "going on with it" else "given up"}")
        if (f.tries >= 4) {
            b.error = why
            core.send(msg(Proto.T.FILE_CANCEL, "id" to f.id, "batch" to f.batch, "skip" to true)) // it isn't coming: the batch can end
            return
        }
        val go = {
            if (outBatches[b.id] === b) {
                val size = runCatching { core.ctx.contentResolver.openFileDescriptor(f.uri, "r")!!.use { it.statSize } }.getOrDefault(f.size).let { if (it > 0) it else f.size }
                offerOut(b, Outgoing(UUID.randomUUID().toString(), f.uri, f.name, size, f.batch).apply { rel = f.rel; index = f.index; tries = f.tries; best = f.best })
            }
        }
        if (f.yielded) go() else android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ io.execute { go() } }, 250L shl f.tries)
    }

    private val ended = ConcurrentHashMap<String, Outgoing>() // file.end said, file.done not heard yet (files that can go on)
    // The hashes of the segments sent in this run: tid:mtime -> segment -> hash.
    private val sentHashes = java.util.Collections.synchronizedMap(object : LinkedHashMap<String, ConcurrentHashMap<Int, String>>() {
        override fun removeEldestEntry(e: MutableMap.MutableEntry<String, ConcurrentHashMap<Int, String>>) = size > 20
    })

    // Several at once, as the computers send (native/engine/files.h parallelFor): 16 small ones or 4 of up to 8 MB, but no more than the
    // link carries in about a second, so a slow one isn't flooded; one big one, which has 4 connections of its own. One at a time each
    // small file waited for the one before it to be answered. file.chunk: one at a time.
    private val lanes = Any()
    private var busy = 0
    private fun atOnce(f: Outgoing): Int {
        val fx = (if (fxBroken) null else core.link.fx()) ?: return 1
        if (Fx2.big(f.size) && fx.fx2Port > 0 && !fx2Broken) return 1
        val most = maxOf(4L * 1024 * 1024, outBatches[f.batch]?.meter?.speed ?: 0) / maxOf(f.size, 1)
        return most.coerceIn(1, if (f.size < 1024 * 1024) 16 else 4).toInt()
    }

    private fun pumpNext() {
        while (true) {
            val f = synchronized(lanes) {
                val f = (if (outBatches.size < 2) outgoing.firstOrNull { it.state == "accepted" } else outgoing.filter { it.state == "accepted" }.minByOrNull { orderOf(it) }) ?: return
                if (busy >= atOnce(f)) return // whoever ends next comes back for it
                busy++
                f.state = "sending"
                f
            }
            pump.execute { pumpNext() } // the next one beside it
            try { sendOne(f) } finally { synchronized(lanes) { busy-- } }
        }
    }

    private fun sendOne(f: Outgoing) {
        outBatches[f.batch]?.now = f.name
        val fx = if (fxBroken) null else core.link.fx()
        val port2 = fx?.let { if (it.plain != null && it.plain.fx2Port > 0) it.plain.fx2Port else it.fx2Port } ?: 0
        if (fx != null && port2 > 0 && !fx2Broken) {
            val hashes = try {
                upload2(f, fx, port2)
            } catch (e: NotSeekable) {
                if (f.have != null) { again(f, e.message ?: "", true); return } // it changed
                null // this file can't be read at offsets: the fx way, this file only
            } catch (e: Early) {
                if (f.have?.isNotEmpty() == true) { again(f, e.message ?: "", true); return }
                f.have = null // from its start then
                Log.w("TwinDesk", "fast file (fx2) ${f.name}: ${e.message}: the fx way for this session")
                fx2Broken = true
                null
            } catch (e: Exception) {
                if (f.have != null) { if (outgoing.contains(f) && core.link.connected) again(f, e.message ?: "", true); return }
                Log.w("TwinDesk", "send ${f.name}: ${e.message}")
                core.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
                outgoing.remove(f)
                return
            }
            if (hashes != null) {
                if (f.have != null) {
                    if (mtimeOf(f) != f.mtime) { again(f, "the file changed while it was sent", true); return }
                    ended[f.id] = f
                }
                core.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to Fx2.joined(hashes), "fx2" to org.json.JSONArray(hashes)))
                outgoing.remove(f)
                return
            }
        }
        if (fx != null) {
            val sha = try {
                upload(f, fx)
            } catch (e: Early) {
                Log.w("TwinDesk", "fast file ${f.name}: ${e.message}: file.chunk for this session")
                fxBroken = true
                null
            } catch (e: Exception) {
                Log.w("TwinDesk", "send ${f.name}: ${e.message}")
                core.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
                outgoing.remove(f)
                return
            }
            if (sha != null) {
                core.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to sha))
                outgoing.remove(f)
                return
            }
        }
        val md = MessageDigest.getInstance("SHA-256")
        var seq = 0
        try {
            core.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                val buf = ByteArray(Proto.FILE_CHUNK_BYTES)
                while (true) {
                    if (!outgoing.contains(f) || !core.link.connected) return
                    while (core.link.queued() > 1024 * 1024) Thread.sleep(5)
                    val n = s.readNBytesCompat(buf)
                    if (n <= 0) break
                    md.update(buf, 0, n)
                    core.send(msg(Proto.T.FILE_CHUNK, "id" to f.id, "seq" to seq++, "data" to Base64.getEncoder().encodeToString(buf.copyOf(n))))
                    sentBytes(f, n)
                }
            }
            core.send(msg(Proto.T.FILE_END, "id" to f.id, "sha256" to md.digest().hex()))
        } catch (e: Exception) {
            Log.w("TwinDesk", "send ${f.name}: ${e.message}")
            core.send(msg(Proto.T.FILE_CANCEL, "id" to f.id))
        }
        outgoing.remove(f)
    }

    private class Early(message: String) : IOException(message)
    private class NotSeekable(message: String) : IOException(message)

    // fx2: PUT its ranges at once, each read at its offset; the ranges' hashes for file.end.
    // Early: nothing went. NotSeekable: this file can't be read at offsets (a stream, not a file).
    private fun upload2(f: Outgoing, fx: Link.Fx, port: Int): List<String> {
        val pfd = runCatching { core.ctx.contentResolver.openFileDescriptor(f.uri, "r") }.getOrNull() ?: throw NotSeekable("no descriptor")
        pfd.use {
            val ch = java.io.FileInputStream(pfd.fileDescriptor).channel
            val len = runCatching { ch.size() }.getOrDefault(-1L)
            if (len != f.size) throw NotSeekable("not a file of its size")
            val have = f.have
            if (have != null && mtimeOf(f) != f.mtime) throw NotSeekable("the file changed")
            val plan = if (have != null) Fx2.runs(f.size, have, core.fast.asked) else Fx2.plan(f.size)
            val out = java.util.concurrent.atomic.AtomicReferenceArray<String?>(if (have != null) Fx2.segCount(f.size) else plan.size)
            val known = if (have != null) sentHashes.getOrPut("${f.tid}:${f.mtime}") { ConcurrentHashMap() } else null
            val sent = java.util.concurrent.atomic.AtomicLong(0)
            val dead = java.util.concurrent.atomic.AtomicBoolean(false)
            val stops = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()
            val stopWith: (() -> Unit) -> Unit = { s -> stops.add(s); if (dead.get()) runCatching { s() } }
            val put: (Fx2.Range) -> Unit = { r -> viaFast(have != null, fx.address, { dead.get() || !outgoing.contains(f) || f.yielded }) { address ->
                    val md = Fx2.Hasher(f.size, r) { i, hex -> out.set(i, hex); known?.put(i, hex) }
                    val pumpTo: (java.io.OutputStream) -> Unit = { to ->
                        val buf = ByteArray(256 * 1024)
                        val bb = java.nio.ByteBuffer.wrap(buf)
                        var pos = r.off
                        val end = r.off + r.len
                        while (pos < end) {
                            if (!outgoing.contains(f) || dead.get() || f.yielded) throw IOException("cancelled")
                            bb.clear()
                            bb.limit(minOf(buf.size.toLong(), end - pos).toInt())
                            val n = ch.read(bb, pos)
                            if (n < 0) throw IOException("the file shrank")
                            md.update(buf, 0, n)
                            to.write(buf, 0, n)
                            pos += n
                            sent.addAndGet(n.toLong())
                            synchronized(progress) { sentBytes(f, n) }
                        }
                    }
                    val path = Fx2.path(f.id, r, f.size)
                    if (dead.get()) throw IOException("stopped")
                    val code = if (fx.plain != null && fx.plain.fx2Port > 0) {
                        FxHttp.put(address, port, path, fx.plain.token, r.len, { sock -> stopWith { sock.close() } }, pumpTo)
                    } else {
                        val body = object : RequestBody() {
                            override fun contentType() = "application/octet-stream".toMediaType()
                            override fun contentLength() = r.len
                            override fun isOneShot() = true
                            override fun writeTo(sink: BufferedSink) = pumpTo(sink.outputStream())
                        }
                        val h = if (address.contains(':')) "[$address]" else address
                        val call = fx.client.newCall(Request.Builder().url("https://$h:$port$path").header(Proto.FX_HEADER, fx.token).put(body).build())
                        stopWith { call.cancel() }
                        call.execute().use { it.code }
                    }
                    if (code != 200) throw IOException("HTTP $code")
            } }
            val jobs = workers(plan, dead, put, have?.let { h -> { oldSegs(h.associateWith { known!![it] ?: "" }, true, f.size, ch, dead) { i, hex -> out.set(i, hex); known!![i] = hex } } })
            for (j in jobs) {
                try {
                    j.get()
                } catch (e: java.util.concurrent.ExecutionException) {
                    dead.set(true)
                    for (s in stops) runCatching { s() } // the other ranges stop too
                    for (k in jobs) runCatching { k.get() } // … and are done before the next file
                    val why = e.cause?.message ?: "no answer"
                    if (sent.get() == 0L && outgoing.contains(f) && e.cause !is LinkLost) throw Early(why)
                    throw IOException(why)
                }
            }
            return (0 until out.length()).map { out.get(it) ?: throw IOException("stopped") }
        }
    }

    // PUT the file to the computer (fast files); its SHA-256 for file.end. Early: nothing went.
    private fun upload(f: Outgoing, fx: Link.Fx): String {
        val md = MessageDigest.getInstance("SHA-256")
        var sent = 0L
        // The file's bytes into `out`, hashed as they go.
        val pumpTo: (java.io.OutputStream) -> Unit = { out ->
            core.ctx.contentResolver.openInputStream(f.uri)!!.use { s ->
                val buf = ByteArray(256 * 1024)
                while (true) {
                    if (!outgoing.contains(f)) throw IOException("cancelled")
                    val n = s.read(buf)
                    if (n < 0) break
                    if (sent + n > f.size) throw IOException("the file grew")
                    md.update(buf, 0, n)
                    out.write(buf, 0, n)
                    sent += n
                    synchronized(progress) { sentBytes(f, n) }
                }
            }
        }
        val path = Uri.encode(f.id)
        try {
            val code = if (fx.plain != null) {
                FxHttp.put(fx.address, fx.plain.port, Proto.FX_PATH + path, fx.plain.token, f.size, {}, pumpTo)
            } else {
                val body = object : RequestBody() {
                    override fun contentType() = "application/octet-stream".toMediaType()
                    override fun contentLength() = f.size
                    override fun isOneShot() = true
                    override fun writeTo(sink: BufferedSink) = pumpTo(sink.outputStream())
                }
                val req = Request.Builder().url(fx.base + path).header(Proto.FX_HEADER, fx.token).put(body).build()
                fx.client.newCall(req).execute().use { it.code }
            }
            if (code != 200) throw if (sent == 0L) Early("HTTP $code") else IOException("HTTP $code")
        } catch (e: Early) {
            throw e
        } catch (e: IOException) {
            if (sent == 0L && outgoing.contains(f)) throw Early(e.message ?: "no answer")
            throw e
        }
        if (sent != f.size) throw IOException("the file shrank")
        return md.digest().hex()
    }

    private fun sentBytes(f: Outgoing, n: Int) {
        f.sent += n
        awake.touch()
        core.net.touch("files") // a Wi-Fi Direct group made for files stays up while they move
        core.fast.moved(n.toLong())
        val b = outBatches[f.batch] ?: return
        b.sent += n
        b.meter.add(n.toLong())
        val now = System.currentTimeMillis()
        if (now - b.lastNote < 1000) return
        b.lastNote = now
        core.changed()
        // Over 5 MB: a notification with a live progress bar, as for files coming in.
        if ((b.bytes > 5L * 1024 * 1024 || b.id.startsWith(FLICK)) && b.kind != "backup") { // Photo backup's: quiet
            b.shown = true
            Notify.files(core.ctx, b.key, tr("Sending {file} to {name}", "file" to b.name, "name" to (core.host?.name ?: tr("your computer"))), moving(b.sent + b.doneBytes, b.bytes + b.doneBytes, b.meter), pct(b.sent + b.doneBytes, b.bytes + b.doneBytes), null, up = true, cancel = b.id, pause = if (b.kind == "send") b.id else null)
            if (outBatches[b.id] == null) Notify.cancelFiles(core.ctx, b.key) // cancelled meanwhile
        }
    }

    private fun cancelOut(id: String) {
        outgoing.removeIf { it.id == id }
    }

    // The computer takes none of a batch (Accept files is off there): it never says files.done for it, so the
    // batch ends here, with why, and waits for Retry (#496). Some of its files refused: files.done comes.
    private fun refusedOut(b: OutBatch, why: String) {
        if (why !in setOf("not_allowed", "too_big", "bad_message") || ++b.refused < b.files) return
        if (why == "not_allowed" && b.kind == "send") b.error = "It doesn’t accept files from this device"
        Log.w("TwinDesk", "send: all ${b.files} refused ($why)")
        if (b.kind == "send") b.shown = true // said also for a small one
        outDone(msg(Proto.T.FILES_DONE, "batch" to b.id, "ok" to false))
    }

    private fun outDone(m: JSONObject) {
        val b = outBatches[m.optString("batch")] ?: return
        // What didn't arrive waits for Retry.
        if (!m.optBoolean("ok") && b.kind == "send") keepRest(b.id, false, error = b.error.ifEmpty { "Not everything arrived" })
        if (m.optBoolean("ok") && b.kind != "backup") finish(Done(b.id, true, b.name, core.host?.name ?: "", b.files + b.doneFiles, b.bytes + b.doneBytes, null))
        outBatches.remove(b.id)
        outgoing.removeIf { it.batch == b.id }
        forgetOut(b.id)
        val to = core.host?.name ?: tr("your computer")
        if (b.kind == "backup") { core.changed(); return } // Photo backup's: no line, no notification
        if (b.shown) Notify.files(core.ctx, b.key, if (m.optBoolean("ok")) tr("Sent {file}", "file" to b.name) else tr("Some files weren’t delivered"), if (b.refused >= b.files && b.error.isNotEmpty()) to + ": " + tr("It doesn’t accept files from this device") else tr("On {name}", "name" to to), null, null, up = true)
        logLine(if (m.optBoolean("ok")) tr("Sent {file} to {name}", "file" to b.name, "name" to to) else tr("{file} didn’t all arrive on {name}", "file" to b.name, "name" to to))
        core.changed()
    }

    val sending: List<OutBatch> get() = outBatches.values.filter { it.kind != "backup" } // Photo backup's aren't shown
    val receiving: List<Batch> get() = batches.values.toList()

    companion object {
        fun mimeOf(name: String): String =
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

        fun plural(n: Int, what: String) = "$n $what${if (n == 1) "" else "s"}"
        fun left(moved: Long, bytes: Long, speed: Long): String? {
            if (speed <= 0 || bytes <= moved) return null
            val s = ((bytes - moved) / speed).toInt() + 1
            return if (s < 60) tr("{count} s left", "count" to s) else if (s < 3600) tr("{count} min left", "count" to (s + 59) / 60) else tr("{hours} h {minutes} min left", "hours" to s / 3600, "minutes" to s % 3600 / 60)
        }
        fun pct(a: Long, b: Long) = if (b <= 0) 100 else ((a * 100) / b).toInt().coerceIn(0, 100)
    }
}

// InputStream.readNBytes(buf, off, len) is API 33: fill the buffer as far as the stream allows.
fun java.io.InputStream.readNBytesCompat(buf: ByteArray): Int {
    var n = 0
    while (n < buf.size) {
        val r = read(buf, n, buf.size - n)
        if (r < 0) break
        n += r
    }
    return n
}
