// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Half-received files that can go on (docs/protocol.md "Resuming inside a file", the computers'
// shared/partials.js): what the phone keeps of a big Send files file when the connection drops, the
// computer pauses, or the app is ended.
//   · The file itself stays a pending entry in Download/TwinDesk (MediaStore IS_PENDING: no other app sees
//     it) until every segment's hash matched the computer's.
//   · Its record is in the app's own folder: a line of JSON (whose it is, name, size, when it was changed
//     there), then "<segment> <sha256>" for each one that's here; "x <segment>" takes one back, "s <state>"
//     says why it waits. Added to at most once a second, and when the file stops: no write per chunk, no sync.
// It goes on only for the same computer, transfer, size and change time. After a restart its segments are
// read and hashed again. Gone after 7 days, or sooner when the phone is short of room. No timers: looked at
// when the app starts and when a file comes.
package com.twindesk.android

import android.content.Context
import android.net.Uri
import android.os.Environment
import android.os.StatFs
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

class FileParts(private val ctx: Context) {
    class Part(val file: File, val host: String, val hostName: String, val id: String, val root: String, val rel: String, val size: Long, val mtime: Long, val uri: Uri, val ctl: Boolean, @Volatile var at: Long) {
        val name: String get() = rel.substringAfterLast('/')
        val have = java.util.TreeMap<Int, String>()
        @Volatile var ours = false // received in this run: its hashes needn't be read again
        @Volatile var busy = false
        @Volatile var state = "waiting" // waiting | paused | stopped
        private val lines = StringBuilder()
        private var written = 0L

        val held: Long get() = synchronized(this) { have.keys.sumOf { Fx2.segBytes(size, it) } }

        @Synchronized fun add(i: Int, hash: String) {
            have[i] = hash
            lines.append(i).append(' ').append(hash).append('\n')
            if (System.currentTimeMillis() - written >= 1000) flush()
        }

        @Synchronized fun bad(list: List<Int>) {
            for (i in list) { have.remove(i); lines.append("x ").append(i).append('\n') }
            flush()
        }

        @Synchronized fun waits(why: String) {
            busy = false
            state = why
            at = System.currentTimeMillis()
            lines.append("s ").append(why).append('\n')
            flush()
        }

        @Synchronized fun flush() {
            written = System.currentTimeMillis()
            if (lines.isEmpty()) return
            runCatching { file.appendText(lines.toString()) }
            lines.setLength(0)
        }
    }

    private val dir = File(ctx.filesDir, "fileparts")
    private val parts = ConcurrentHashMap<String, Part>()
    private val whole = java.util.Collections.synchronizedMap(object : LinkedHashMap<String, String>() {
        override fun removeEldestEntry(e: MutableMap.MutableEntry<String, String>) = size > 100
    }) // came whole in this run, for a computer that didn't hear of it: key -> size:mtime

    val waiting: List<Part> get() = parts.values.filter { !it.busy }.sortedBy { it.at }

    // Off the main thread.
    fun load() {
        for (f in dir.listFiles() ?: return) {
            val p = runCatching { read(f) }.getOrNull()
            if (p == null) f.delete() else parts.putIfAbsent(p.host + "|" + p.id, p)
        }
        prune()
    }

    private fun read(f: File): Part? {
        val all = f.readText()
        val lines = all.substringBeforeLast('\n', "").split('\n') // a last line cut short is left out
        val o = JSONObject(lines[0])
        val p = Part(f, o.getString("host"), o.optString("hostName"), o.getString("id"), o.getString("root"), o.getString("rel"), o.getLong("size"), o.getLong("mtime"), Uri.parse(o.getString("uri")), o.optBoolean("ctl"), f.lastModified())
        val n = Fx2.segCount(p.size)
        for (l in lines.drop(1)) {
            val w = l.split(' ')
            if (w.size != 2) continue
            if (w[0] == "s") { p.state = w[1]; continue }
            if (w[0] == "x") { w[1].toIntOrNull()?.let { p.have.remove(it) }; continue }
            val i = w[0].toIntOrNull() ?: continue
            if (i in 0 until n && w[1].length == 64) p.have[i] = w[1]
        }
        return p
    }

    private fun there(p: Part) = runCatching { ctx.contentResolver.openFileDescriptor(p.uri, "rw")?.use { true } ?: false }.getOrDefault(false)

    // The part of a file offered with rs {id, m}, to go on with; null: there is none (make() starts one).
    fun find(host: String, id: String, size: Long, mtime: Long): Part? {
        val p = parts[host + "|" + id] ?: return null
        if (p.busy) return null
        if (p.size != size || p.mtime != mtime || !there(p)) { remove(p); return null }
        // All of it: the last segment comes again, so that the end is told as usual.
        if (p.have.size == Fx2.segCount(size)) p.bad(listOf(Fx2.segCount(size) - 1))
        p.busy = true
        return p
    }

    fun make(host: Host, id: String, root: String, rel: String, size: Long, mtime: Long, uri: Uri, ctl: Boolean): Part? = runCatching {
        dir.mkdirs()
        val f = File(dir, Fx2.fileId(host.id, id))
        val head = JSONObject().put("host", host.id).put("hostName", host.name).put("id", id).put("root", root).put("rel", rel).put("size", size).put("mtime", mtime).put("uri", uri.toString()).put("ctl", ctl)
        f.writeText(head.toString() + "\n")
        Part(f, host.id, host.name, id, root, rel, size, mtime, uri, ctl, System.currentTimeMillis()).also { it.ours = true; it.busy = true; parts[host.id + "|" + id] = it }
    }.getOrNull()

    fun isWhole(host: String, id: String, size: Long, mtime: Long) = whole[host + "|" + id] == "$size:$mtime"

    // It's whole and in its place: only the record goes.
    fun done(p: Part) {
        parts.remove(p.host + "|" + p.id)
        whole[p.host + "|" + p.id] = "${p.size}:${p.mtime}"
        p.file.delete()
    }

    // The record goes, the file stays (its bytes come another way after all).
    fun release(p: Part) {
        parts.remove(p.host + "|" + p.id)
        p.file.delete()
    }

    fun remove(p: Part) {
        release(p)
        runCatching { ctx.contentResolver.delete(p.uri, null, null) }
    }

    fun forget(host: String, root: String) {
        for (p in parts.values) if (p.host == host && p.root == root && !p.busy) remove(p)
    }

    private fun prune() {
        val old = System.currentTimeMillis() - 7 * 86400_000L
        for (p in parts.values) if (!p.busy && p.at < old) remove(p)
    }

    // Is there room for `need` more bytes? When not, half-received files go, the oldest first.
    fun fits(need: Long): Boolean {
        prune()
        val spare = 64L * 1024 * 1024
        fun free() = runCatching { StatFs(Environment.getExternalStorageDirectory().path).availableBytes }.getOrDefault(Long.MAX_VALUE)
        for (p in waiting) { if (free() >= need + spare) return true; remove(p) }
        return free() >= need
    }
}

// Bytes a second over the last few seconds.
class SpeedMeter {
    private val marks = ArrayDeque<LongArray>()
    private val start = System.currentTimeMillis()

    @Synchronized fun add(n: Long) {
        val now = System.currentTimeMillis()
        val l = marks.lastOrNull()
        if (l != null && now - l[0] < 200) l[1] += n else marks.addLast(longArrayOf(now, n))
        while (marks.isNotEmpty() && now - marks.first()[0] > 4000) marks.removeFirst()
    }

    val speed: Long @Synchronized get() {
        val now = System.currentTimeMillis()
        return marks.filter { now - it[0] <= 4000 }.sumOf { it[1] } * 1000 / (now - start).coerceIn(1000, 4000)
    }
}

// Send files batches on their way, kept so that an ended app sends the rest (Files.kt waiting). Written when
// one starts and ends; the files that arrived are lines added at most once a second.
class GoingBatches(ctx: Context) {
    private val file = File(ctx.filesDir, "files-going.json")
    private val log = File(ctx.filesDir, "files-going.arrived")
    private val going = LinkedHashMap<String, JSONObject>()
    private val lines = StringBuilder()
    private var written = 0L

    @Synchronized fun start(batch: String, o: JSONObject) { old; going[batch] = o; save() } // (old: read before it's written over)

    @Synchronized fun end(batch: String) {
        if (going.remove(batch) != null) save()
    }

    @Synchronized fun arrived(batch: String, rel: String) {
        if (batch !in going) return
        lines.append(org.json.JSONArray().put(batch).put(rel)).append('\n')
        val now = System.currentTimeMillis()
        if (now - written < 1000) return
        written = now
        runCatching { log.appendText(lines.toString()) }
        lines.setLength(0)
    }

    private fun save() {
        if (going.isEmpty()) { file.delete(); log.delete(); lines.setLength(0); return }
        val a = org.json.JSONArray()
        for (o in going.values) a.put(o)
        runCatching {
            val tmp = File(file.path + ".tmp")
            tmp.writeText(a.toString())
            tmp.renameTo(file)
        }
    }

    // What an ended app was sending: (its record, the rels that had arrived). Once, at the start.
    @Synchronized fun left(): List<Pair<JSONObject, Set<String>>> = old
    private val old: List<Pair<JSONObject, Set<String>>> by lazy {
        if (!file.exists()) return@lazy emptyList()
        val got = HashMap<String, MutableSet<String>>()
        runCatching { log.forEachLine { l -> runCatching { org.json.JSONArray(l).let { got.getOrPut(it.getString(0)) { mutableSetOf() }.add(it.getString(1)) } } } }
        val out = runCatching { org.json.JSONArray(file.readText()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } } }.getOrDefault(emptyList())
        if (going.isEmpty()) { file.delete(); log.delete() }
        out.map { it to (got[it.optString("batch")] ?: emptySet()) }
    }
}
