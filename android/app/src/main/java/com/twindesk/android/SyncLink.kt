// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One synced folder over the session with a computer (docs/drive.md): shared/drive-link.js from the
// phone's side, message for message. The computer is always the session's host (also when it dialled this
// phone, DialIn.kt), so this is the guest: it GETs what it downloads and PUTs what the host asks for in
// drive.want, both over the session's port with its fast-files token (SyncTransport: Link.fx(), the
// certificate pinned). The other half, asking a guest for a file, is the computer's.
//
// Everything runs on `exec`, one thread per folder; the bytes move on `pool`. What failed is asked for
// again after 30 s, then half as often each time, six times (half an hour); then not until something
// changes, the next session or Sync now, so a file that can't come costs nothing. No other timers.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

interface SyncTransport {
    fun get(pathAndQuery: String, to: File): Boolean // written through to the disk
    fun put(pathAndQuery: String, from: File): Boolean
    fun cancel() {}
}

class SyncLink(
    private val engine: SyncEngine,
    private val folder: String, // '' = TwinDesk Drive itself
    private val sendRaw: (JSONObject) -> Boolean,
    private val transport: SyncTransport,
    private val exec: ScheduledExecutorService,
    private val pool: ExecutorService,
    private val memory: Memory,
    private val peerName: () -> String = { "" },
    private val queued: () -> Long = { 0L }, // bytes waiting on the session's socket
    private val onChange: () -> Unit = {},
    private val mayGet: () -> Boolean = { true }, // no: what is to come waits for resume()
    private val partGapMs: Long = 100,
    private val stableMs: Long = 15000,
    private val retryMs: Long = 30000,
    private val heldMs: Long = 5000,
) {
    class Cursor(val e: String, val n: Long) {
        fun json(): JSONObject = JSONObject().put("e", e).put("n", n)
        companion object {
            fun of(o: JSONObject?): Cursor? {
                val e = o?.opt("e") as? String ?: return null
                val n = (o.opt("n") as? Number)?.toLong() ?: return null
                return if (e.length <= 64 && n >= 0) Cursor(e, n) else null
            }
        }
    }
    // Kept per computer and folder while the engine is: where we last had all of its index, its reconnects.
    class Memory { var have: Cursor? = null; val ups = ArrayList<Long>() }

    companion object {
        const val HELLO = "drive.hello"
        const val INDEX = "drive.index"
        const val UPDATE = "drive.update"
        const val WANT = "drive.want"
        const val GONE = "drive.gone"
        const val PATH = "/twindesk/drive/"
        const val HEADER = "x-twindesk-drive"
        private const val PART = 1000
        private const val PARALLEL = 4
        private const val FLAP_MS = 60000L
        private const val FLAP_COUNT = 3
        private const val QUEUE_MAX = 1024 * 1024L
        private const val RETRIES = 6
        fun q(s: String): String = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    }

    private var theyHello = false
    private var saidHello = false
    private var theirHave: Cursor? = null
    private var holding = false
    private var sendGen = 0
    private var candidate: Cursor? = null
    private var broken = false
    private val queue = ArrayDeque<SyncEngine.Pull>()
    private var active = 0
    private var fails = 0
    private var retry: ScheduledFuture<*>? = null
    private var hold: ScheduledFuture<*>? = null
    private var held: SyncEngine.Range? = null // numbers of our index the computer hasn't been told of
    private var heldLater: ScheduledFuture<*>? = null
    @Volatile private var closed = false
    @Volatile var moving = 0; private set // files to come or on their way
    @Volatile var putting = 0; private set
    @Volatile var connected = false; private set // the computer has this folder in sync too
    @Volatile var lastSync = 0L; private set // everything of the computer's was here

    private val ready get() = theyHello && !closed

    // On the engine's thread, from here on.
    private fun run(f: () -> Unit) = runCatching { exec.execute { if (!closed) f() } }

    private fun send(m: JSONObject): Boolean { if (folder.isNotEmpty()) m.put("f", folder); return sendRaw(m) }

    // The session is up. heard: its drive.hello, when it came before this link was made.
    fun start(heard: JSONObject? = null) = run {
        engine.onChanged = { list, r -> if (!closed) update(list, r) }
        if (heard != null) { theyHello = true; connected = true; theirHave = Cursor.of(heard.optJSONObject("have")) }
        val t = System.currentTimeMillis()
        memory.ups.removeAll { t - it >= FLAP_MS }
        memory.ups.add(t)
        if (memory.ups.size >= FLAP_COUNT) { // a flapping network: once it stayed up
            holding = true
            hold = exec.schedule({ if (!closed) { holding = false; begin(heard != null) } }, stableMs, TimeUnit.MILLISECONDS)
        } else begin(heard != null)
    }

    private fun begin(again: Boolean) {
        saidHello = true
        hello(again)
        if (theyHello) sendIndex()
        onChange()
    }

    private fun hello(again: Boolean) {
        val m = msg(HELLO, "v" to 1)
        memory.have?.let { m.put("have", it.json()) }
        if (again) m.put("again", true)
        send(m)
    }

    fun resume() = run { next() }

    // Everything again (Sync now): what failed too.
    fun kick() = run { if (saidHello && !holding) { fails = 0; hello(true); sendIndex() } }

    // The session ended, or may not be used now: what was on its way comes again next time.
    fun stop() {
        if (closed) return
        closed = true
        transport.cancel()
        connected = false
        moving = 0
        runCatching {
            exec.execute {
                retry?.cancel(false)
                hold?.cancel(false)
                letGo()
                engine.onChanged = { _, _ -> }
                for (p in queue) engine.release(p)
                queue.clear()
            }
        }
    }

    fun onMessage(m: JSONObject) = run {
        when (val t = m.optString("t")) {
            HELLO -> {
                val first = !theyHello
                theyHello = true
                connected = true
                theirHave = Cursor.of(m.optJSONObject("have"))
                when {
                    holding || !saidHello -> Unit
                    first || m.optBoolean("again") -> sendIndex()
                    else -> { hello(true); sendIndex() } // it started again there and knows nothing of us
                }
                onChange()
            }
            INDEX, UPDATE -> if (theyHello) {
                if (t == INDEX) broken = false
                merge(SyncRules.entries(m.optJSONArray("entries"), PART), mark(m))
            }
            WANT -> if (theyHello) put(m)
        }
    }

    private fun sendIndex() {
        if (!ready || !saidHello) return
        val (e, n) = engine.cursor()
        val since = theirHave?.takeIf { it.e == e && it.n <= n }?.n ?: -1L
        val all = engine.entries(since)
        val gen = ++sendGen
        letGo() // upto says it
        fun part(i: Int) {
            if (closed || gen != sendGen) return
            if (queued() > QUEUE_MAX) { exec.schedule({ part(i) }, partGapMs, TimeUnit.MILLISECONDS); return }
            val last = i + PART >= all.size
            val m = msg(INDEX, "entries" to wire(all.subList(i, minOf(i + PART, all.size))), "last" to last)
            if (last) m.put("upto", Cursor(e, n).json())
            send(m)
            if (!last) exec.schedule({ part(i + PART) }, partGapMs, TimeUnit.MILLISECONDS)
        }
        part(0)
    }

    private fun wire(l: List<SyncEntry>) = JSONArray().also { a -> for (x in l) a.put(x.wire()) }

    // What came from the computer isn't sent back to it: 5,000 files coming would be 5,000 messages, and a
    // look at its folder for each. Their numbers go with the next change here, or alone once everything came (or no more does).
    private fun update(list: List<SyncEntry>, r: SyncEngine.Range) {
        if (!ready || !saidHello) return
        held = SyncEngine.Range(r.e, held?.from ?: r.from, r.to)
        val echo = engine.echo?.takeIf { it.from === this }
        val news = if (echo == null) list else list.filter { it.p !in echo.paths }
        heldLater?.cancel(false)
        if (news.isEmpty()) heldLater = exec.schedule({ if (ready && held != null) tell(news) }, heldMs, TimeUnit.MILLISECONDS)
        else tell(news)
    }

    private fun tell(list: List<SyncEntry>) {
        val r = held
        letGo()
        for (i in 0..maxOf(0, list.size - 1) step PART) {
            val m = msg(UPDATE, "entries" to wire(list.subList(i, minOf(i + PART, list.size))))
            if (r != null && i + PART >= list.size) m.put("r", JSONObject().put("e", r.e).put("from", r.from).put("to", r.to))
            send(m)
        }
    }

    private fun letGo() { heldLater?.cancel(false); held = null }

    private fun mark(m: JSONObject): Cursor? {
        if (m.optString("t") == INDEX) return if (m.optBoolean("last")) Cursor.of(m.optJSONObject("upto")) else null
        val r = m.optJSONObject("r") ?: return null
        val to = Cursor.of(JSONObject().put("e", r.opt("e")).put("n", r.opt("to"))) ?: return null
        val from = (r.opt("from") as? Number)?.toLong() ?: return null
        val at = candidate ?: memory.have
        return if (at != null && at.e == to.e && at.n == from && to.n >= from) to else null
    }

    private fun merge(entries: List<SyncEntry>, mark: Cursor?) {
        if (mark != null && !broken) candidate = mark
        val r = engine.merge(entries, peerName(), this)
        if (engine.wantAll) { // a name freed: what was left out because of it is needed again
            engine.wantAll = false
            memory.have = null
            missed()
            retryLater()
        }
        if (r.deferred) { missed(); retryLater() }
        queue.addAll(r.pulls)
        next()
        settle()
    }

    private fun missed() { candidate = null; broken = true }

    private fun settle() {
        if (queue.isNotEmpty() || active > 0) return
        val c = candidate ?: return
        if (broken) return
        memory.have = c
        candidate = null
        if (held != null) tell(emptyList())
        fails = 0
        lastSync = System.currentTimeMillis()
        onChange()
    }

    private fun retryLater() {
        if (retry?.isDone == false || fails >= RETRIES) return
        val wait = retryMs shl fails++
        retry = exec.schedule({ if (ready && saidHello) hello(true) }, wait, TimeUnit.MILLISECONDS)
    }

    // ---- bytes ----
    private fun next() {
        while (active < PARALLEL && queue.isNotEmpty() && ready && mayGet()) {
            val p = queue.removeFirst()
            if (!engine.room(p.s)) { engine.release(p); missed(); retryLater(); continue }
            active++
            val tmp = engine.tempFile()
            val path = "${PATH}f?p=${q(p.p)}&h=${p.h}${if (folder.isEmpty()) "" else "&f=" + q(folder)}"
            pool.execute {
                val ok = !closed && runCatching { transport.get(path, tmp) }.getOrDefault(false)
                // Also when this link closed meanwhile: a whole file is worth keeping, and the pull is let go.
                runCatching {
                    exec.execute {
                        val r = if (ok) engine.adopt(p, tmp) else { tmp.delete(); engine.release(p); SyncEngine.Placed.RETRY }
                        active--
                        if (closed) return@execute
                        if (r == SyncEngine.Placed.RETRY) { missed(); retryLater() }
                        next()
                        settle()
                        onChange()
                    }
                }
            }
        }
        val n = queue.size + active
        if (n != moving) { moving = n; onChange() }
    }

    // The host asked for a file: PUT it.
    private fun put(m: JSONObject) {
        val id = m.optString("id").take(32)
        val f = engine.open(m.optString("p"), m.optString("h"))
        if (f == null || !id.matches(Regex("[0-9a-zA-Z]+"))) { send(msg(GONE, "id" to id)); return }
        putting++
        onChange()
        pool.execute {
            if (!closed) runCatching { transport.put("${PATH}u?id=$id${if (folder.isEmpty()) "" else "&f=" + q(folder)}", f) }
            runCatching { exec.execute { putting--; if (!closed) onChange() } }
        }
    }
}
