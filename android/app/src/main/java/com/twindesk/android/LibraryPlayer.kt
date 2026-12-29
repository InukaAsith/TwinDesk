// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone as one of the library's players: a queue of its own, and the songs' bytes from the computer it's connected
// to, piece by piece, kept in the cache (so what was heard once needs no network again). It goes on with the screen off
// (LibraryService below), stops for calls and when the headphones come out, and takes the same words as a computer's
// player (the plugin's lib/player.js): from the page and the lock screen, and from the computer. Main thread, but for
// the files and what Android's player reads.
// A video in the queue plays in LibraryFilm.kt, shown by FilmActivity.kt, with the same words.
// Only on Wi-Fi (on at first): on mobile data nothing is fetched; what is here already plays.
package com.twindesk.android

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.Executors

class LibraryPlayer(private val core: Core, private val lib: Library) {
    companion object {
        const val DEV = "phone"
        const val VERSION = "2.2.0" // the first plugin that gives a phone its songs; its videos: 2.4.0
        val AHEADS = listOf(2, 5, 10, 25, 50) // songs fetched before their turn
        private const val CACHE = 800_000_000L
        private const val LEAST = 16_000
        private const val MOST = 180_000 // the computer's own most
        private const val STAY_MS = 5 * 60_000L // paused: how long Android is asked to keep us
    }

    // One song's file, as it comes. Android's player reads it on threads of its own and waits here for what isn't there yet.
    private inner class Bytes(val id: String, val conv: Boolean, private val into: File = dir) : MediaDataSource() {
        private val done = if (!conv && id in lib.down) lib.down.file(id) else File(into, if (conv) "$id.conv" else id) // downloaded, or in the cache
        private val part = File(into, "${done.name}.part")
        private val lock = Object()
        private val parts = Parts()
        private var f: RandomAccessFile? = null
        @Volatile var length = 0L; private set
        @Volatile var whole = false; private set
        @Volatile private var want = 0L
        @Volatile private var shut = false
        @Volatile var starving = false; private set
        init {
            if (done.length() > 0) { f = RandomAccessFile(done, "r"); length = done.length(); parts.add(0, length); whole = true; done.setLastModified(System.currentTimeMillis()) }
        }
        fun missing(): Long = synchronized(lock) { if (whole) -1 else if (length == 0L) 0 else parts.missing(want, length) }
        fun room(at: Long): Long = synchronized(lock) { if (length == 0L) MOST.toLong() else parts.hole(at, length) - at }
        // On the files' thread.
        fun put(at: Long, b: ByteArray, size: Long) = synchronized(lock) {
            if (shut) return@synchronized
            if (length != 0L && size != length) throw IOException("it changed")
            val x = f ?: RandomAccessFile(part, "rw").also { it.setLength(0); f = it }
            length = size
            x.seek(at); x.write(b)
            parts.add(at, at + b.size)
            if (parts.whole(size)) { x.fd.sync(); part.renameTo(done); whole = true } // the open file goes on
            lock.notifyAll()
        }
        override fun getSize(): Long = length
        override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int = synchronized(lock) {
            if (position >= length) return -1
            if (size == 0) return 0
            while (!shut && parts.until(position) <= position) {
                want = position; starving = true
                main.post(pump)
                lock.wait(10_000)
            }
            starving = false
            if (shut) return -1
            val n = minOf(size.toLong(), parts.until(position) - position).toInt()
            val x = f ?: return -1
            x.seek(position); x.readFully(buffer, offset, n)
            if (!whole && parts.until(position) >= position + n) want = position + n
            n
        }
        override fun close() = synchronized(lock) { // also by Android's player, once it's done with it
            if (shut) return@synchronized
            shut = true; runCatching { f?.close() }; if (!whole) part.delete()
            lock.notifyAll()
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val files = Executors.newSingleThreadExecutor { r -> Thread(r, "td-library").apply { isDaemon = true } }
    private val dir = File(core.ctx.cacheDir, "library").apply { mkdirs(); listFiles()?.forEach { if (it.name.endsWith(".part")) it.delete() } }
    private val saved = File(core.ctx.filesDir, "library-player.json")
    private val audio = core.ctx.getSystemService(AudioManager::class.java)

    private val q = LibraryQueue()
    private val rows = object : LinkedHashMap<String, JSONObject>(64, 0.75f, true) { override fun removeEldestEntry(e: MutableMap.MutableEntry<String, JSONObject>) = size > 600 }
    private var playing = false
    private var at = 0.0 // where it is while Android's player doesn't say
    private var length = 0.0
    private var note = ""
    private var bad = 0

    var film: LibraryFilm? = null; private set // instead of Android's player: a video
    private var asked: Double? = null // where the one that plays was to begin
    private fun isFilm(id: String) = rows[id]?.optInt("v") == 1

    private var mp: MediaPlayer? = null
    private var ready = false
    private var bytes: Bytes? = null
    private var coming = LinkedHashMap<String, Bytes>() // the next ones
    private var turn = 0
    private var stalled = false

    init {
        runCatching {
            val j = JSONObject(saved.readText())
            fun l(k: String) = j.optJSONArray(k)?.let { a -> List(a.length()) { a.optString(it) } }
            q.restore(l("ids").orEmpty(), j.optInt("i"), j.optBoolean("mix"), j.optString("rep"), l("was"))
            at = j.optDouble("pos", 0.0); j.optJSONObject("row")?.let { rows[it.optString("i")] = it; length = it.optDouble("l", 0.0) }
        }
    }

    // ---- what others see ----

    val canPlay: Boolean get() = lib.ready && Library.atLeast(lib.version, VERSION)
    val there: Boolean get() = canPlay || q.id.isNotEmpty() || lib.down.shelf.size > 0
    val on: Boolean get() = playing
    private val waiting: Boolean get() = playing && film.let { if (it != null) !it.ready else !ready || stalled }
    private fun pos(): Double = film?.pos ?: if (ready) runCatching { mp!!.currentPosition / 1000.0 }.getOrDefault(at) else at
    private fun level(): Int { val most = maxOf(1, audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)); return Math.round(audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / most) }

    var view: Library.Player = look(); private set
    private fun look(): Library.Player = Library.Player(DEV, tr("This phone"), q.id, playing, waiting, pos(), length, level(), q.mix, q.repeat, q.at, q.ids.size, rows[q.id]?.let(lib::songOf), note, q.version)
    private fun state(): JSONObject = JSONObject().put("id", q.id).put("playing", playing).put("wait", waiting).put("pos", pos()).put("len", length).put("vol", level())
        .put("mix", q.mix).put("rep", q.repeat).put("i", q.at).put("n", q.ids.size).put("note", note).put("q", q.version).put("row", rows[q.id] ?: JSONObject.NULL)

    private var telling = false
    private fun told() {
        view = look()
        lib.phoneChanged()
        if (telling) return
        telling = true
        main.postDelayed({ telling = false; tell(); save() }, 250)
    }
    // The computer's own page shows this phone too.
    fun tell() { if (canPlay) lib.ask("now", *state().let { s -> s.keys().asSequence().map { it to s.opt(it) }.toList().toTypedArray() }) }
    private fun save() {
        val j = JSONObject().put("ids", JSONArray(q.ids)).put("i", q.at).put("pos", pos()).put("mix", q.mix).put("rep", q.repeat).put("row", rows[q.id] ?: JSONObject.NULL)
        q.was?.let { j.put("was", JSONArray(it)) }
        files.execute { runCatching { val n = File(saved.path + ".new"); n.writeText(j.toString()); n.renameTo(saved) } }
    }

    // ---- the words: {do: play {ids, at, pos, paused, mix, order} | toggle | pause | resume | next | prev | seek {to} | vol {to} | mix {on} | rep {how} | go {to} | add {ids, next} | take {at, id} | clear} ----

    // → why not, or null
    fun run(a: JSONObject): String? {
        when (a.optString("do")) {
            "play" -> {
                val l = a.optJSONArray("ids").texts()
                if (LibraryQueue.clean(l).isEmpty()) return tr("Nothing here yet")
                q.set(l, a.optInt("at"), if (a.has("mix")) a.optBoolean("mix") else null, a.optJSONArray("order")?.let { o -> List(o.length()) { o.optInt(it, -1) } })
                playing = !a.optBoolean("paused"); bad = 0
                load(a.optDouble("pos", -1.0).takeIf { it.isFinite() && it >= 0 })
            }
            "toggle" -> if (playing) pause() else resume()
            "pause" -> pause()
            "resume" -> resume()
            "next" -> skip(false)
            "prev" -> if (pos() > 4 || !q.prev()) seek(0.0) else load()
            "seek" -> seek(a.optDouble("to", 0.0))
            "vol" -> { val most = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC); runCatching { audio.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(a.optInt("to").coerceIn(0, 100) * most / 100f), 0) } }
            "mix" -> { q.mix(a.optBoolean("on")); ahead() }
            "rep" -> { q.repeat(a.optString("how")); ahead() }
            "go" -> if (q.go(a.optInt("to", -1))) { playing = true; load() }
            "add" -> { val empty = q.ids.isEmpty(); if (!q.add(a.optJSONArray("ids").texts(), a.optBoolean("next"))) return tr("The queue is full."); if (empty) name(); ahead() }
            "take" -> { q.take(a.optInt("at", -1), a.optString("id")); ahead() }
            "clear" -> { q.clear(playing); if (q.id.isEmpty()) stop() else ahead() }
            else -> return "unknown"
        }
        told()
        return null
    }
    private fun JSONArray?.texts(): List<String> = if (this == null) emptyList() else List(length()) { optString(it) }

    // What is asked of a computer's player with a question (Library.ask), asked of this one.
    fun answer(op: String, d: JSONObject, done: (Any?, String?) -> Unit) {
        when (op) {
            "ctl" -> { val e = run(d); done(if (e == null) state() else null, e) }
            "all" -> done(all(), null)
            "add" -> { val ids = d.optJSONArray("ids"); if (ids != null) { val e = run(JSONObject().put("do", "add").put("ids", ids).put("next", d.optBoolean("next"))); done(null, e) } else done(null, "unknown") }
            "queue" -> {
                val from = maxOf(0, d.optInt("at")); val l = q.ids.drop(from).take(100)
                want(l) { done(JSONObject().put("at", from).put("total", q.ids.size).put("i", q.at).put("rows", JSONArray(l.map { rows[it] ?: JSONObject().put("i", it) })), null) }
            }
            "play" -> lib.ask("ids", "q" to d.opt("q"), "from" to d.opt("from"), "pos" to d.opt("pos"), "mix" to d.optBoolean("mix")) { r, e ->
                val o = r as? JSONObject
                if (o == null) done(null, e) else done(null, run(o.put("do", "play").put("mix", d.optBoolean("mix")).apply { remove("pos") }))
            }
            else -> done(null, "unknown")
        }
    }
    fun all(): JSONObject = JSONObject().put("ids", JSONArray(q.ids)).put("at", q.at).put("pos", pos()).put("playing", playing).put("mix", q.mix).apply { q.order()?.let { put("order", JSONArray(it)) } }
    // The computer asks for a piece of the queue: ids, it knows the songs.
    fun part(from: Int, n: Int): JSONObject = JSONObject().put("at", from).put("total", q.ids.size).put("i", q.at).put("ids", JSONArray(q.ids.drop(maxOf(0, from)).take(n.coerceIn(1, 200))))

    // Titles, for the ids that have none yet.
    private fun want(l: List<String>, then: () -> Unit) {
        for (id in l) if (id !in rows) lib.down.shelf.row(id)?.let { rows[id] = it }
        val none = l.filter { it.isNotEmpty() && it !in rows }.distinct()
        if (none.isEmpty() || !lib.ready) return then()
        lib.lib("rows", JSONArray(none)) { d, _ -> (d as? JSONArray)?.objs()?.forEach { rows[it.optString("i")] = it }; then() }
    }
    private fun name() {
        val id = q.id
        want(listOf(id) + q.after(20)) { if (id == q.id) { if (length == 0.0) length = rows[id]?.optDouble("l", 0.0) ?: 0.0; if (isFilm(id) && film == null && bytes != null) load(asked) else told() } }
    }

    // ---- playing ----

    // from null: from the beginning, a video from where it was left
    private fun load(from: Double? = null, conv: Boolean = false) {
        ++turn
        drop()
        asked = from; at = from ?: 0.0; stalled = false; note = if (bad > 0) note else ""
        if (q.id.isEmpty()) { stop(); return }
        if (!conv) length = rows[q.id]?.optDouble("l", 0.0) ?: 0.0
        name()
        if (isFilm(q.id)) return watch(from)
        val b = (if (conv) null else coming.remove(q.id)) ?: runCatching { Bytes(q.id, conv) }.getOrNull() ?: return cannot("")
        bytes = b
        tries = 0
        if (playing && !hear()) playing = false
        ahead(); keep(); start()
        told()
    }
    private fun watch(from: Double?) {
        val t = turn
        if (playing && !hear()) playing = false
        film = LibraryFilm(core, lib, q.id, from, playing, object : LibraryFilm.Events {
            override fun changed() { if (t != turn) return; val f = film; if (f != null) { if (f.length > 0) length = f.length; if (f.ready) { bad = 0; note = "" } }; told() }
            override fun ended() { if (t == turn) skip(true) }
            override fun failed(why: String) { if (t == turn) main.post { if (t == turn) cannot(why) } }
            override fun waits(): String { val w = closed(); if (w.isNotEmpty() && note != w && film?.ready != true) note = w else if (w.isEmpty() && (note == tr("Waiting for Wi-Fi") || note == tr("Waiting for the connection"))) note = ""; return w }
        })
        for (k in coming.keys.toList()) coming.remove(k)?.close() // the line is the film's
        keep(); told()
        if (playing) FilmActivity.open(core.ctx)
    }
    // Why nothing may be fetched now.
    fun closed(): String = if (!canPlay) tr("Waiting for the connection") else if (wifiOnly && !core.phoneDrive.onWifi()) tr("Waiting for Wi-Fi") else ""
    // Android's player, once there is something to read.
    private fun start() {
        val b = bytes ?: return
        if (mp != null || b.length == 0L) return
        val t = turn
        val p = MediaPlayer()
        mp = p; ready = false
        try {
            p.setAudioAttributes(sound); p.setWakeMode(core.ctx, PowerManager.PARTIAL_WAKE_LOCK)
            p.setOnPreparedListener {
                if (t != turn) return@setOnPreparedListener
                ready = true; bad = 0; note = ""
                if (p.duration > 0) length = p.duration / 1000.0
                if (at > 0.5) p.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST)
                if (playing) p.start()
                told()
            }
            p.setOnCompletionListener { if (t == turn) skip(true) }
            p.setOnSeekCompleteListener { if (t == turn) told() }
            p.setOnInfoListener { _, what, _ ->
                if (t == turn && (what == MediaPlayer.MEDIA_INFO_BUFFERING_START || what == MediaPlayer.MEDIA_INFO_BUFFERING_END)) { stalled = what == MediaPlayer.MEDIA_INFO_BUFFERING_START; told() }
                false
            }
            p.setOnErrorListener { _, what, extra ->
                Log.w("TwinDesk", "library: ${q.id} $what $extra")
                if (t == turn) main.post { if (t == turn) { if (!b.conv) load(pos(), true) else cannot("") } } // can't be read here: as the computer makes it
                true
            }
            p.setDataSource(b)
            p.prepareAsync()
        } catch (e: Exception) { Log.w("TwinDesk", "library: ${e.message}"); cannot("") }
    }
    private fun drop() {
        val p = mp; val b = bytes
        at = pos(); mp = null; ready = false; bytes = null
        film?.let { film = null; it.close() }
        b?.close() // first: it may be waiting for bytes in there
        p?.setOnCompletionListener(null); p?.setOnErrorListener(null)
        if (p != null) files.execute { runCatching { p.release() } }
    }
    private fun stop() { turn++; drop(); playing = false; at = 0.0; length = 0.0; silent(); keep(); told() }

    private fun resume() {
        if (playing || q.id.isEmpty()) return
        if (!hear()) return
        playing = true; note = ""; bad = 0
        film?.let { it.play(); keep(); told(); if (!FilmActivity.up) FilmActivity.open(core.ctx); return }
        if (bytes == null) { load(at); return }
        if (ready) runCatching { mp?.start() }
        keep(); main.post(pump)
    }
    private fun pause(forNow: Boolean = false) {
        back = forNow && (playing || back)
        if (!playing) return
        at = pos(); playing = false
        film?.pause()
        if (ready) runCatching { mp?.pause() }
        if (!forNow) silent()
        keep(); told()
    }
    private fun seek(to: Double) {
        at = to.takeIf { it.isFinite() }?.coerceIn(0.0, if (length > 0) length else 1e6) ?: 0.0
        film?.seek(at)
        if (ready) runCatching { mp?.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST) }
        told()
    }
    private fun skip(byItself: Boolean) {
        if (q.next(byItself)) { load(); return }
        // The end: ready to begin again.
        turn++; drop(); playing = false; at = 0.0
        if (byItself) q.go(0)
        length = 0.0; name(); silent(); keep(); told()
    }
    // This one can't be played: said, and on to the next; not forever.
    private fun cannot(why: String) {
        note = why.ifEmpty { tr("“{song}” couldn’t be played.", "song" to (rows[q.id]?.optString("t") ?: "")) }
        lib.said(note)
        if (++bad >= minOf(5, q.ids.size) || !playing) { turn++; drop(); playing = false; bad = 0; silent(); keep(); told(); return }
        val t = turn
        main.post { if (t == turn) { if (q.next(false)) load() else { turn++; drop(); playing = false; silent(); keep(); told() } } }
    }

    // ---- the bytes: one piece at a time, the song that plays first; smaller pieces on a slow line ----

    val wifiOnly: Boolean get() = core.store.flag("library.wifi", true)
    fun setWifiOnly(on: Boolean) { core.store.setFlag("library.wifi", on); main.post(pump); told() }
    private var asking = false
    private var tries = 0
    private var size = 48_000
    private val pump = Runnable { fetch() }
    fun wake() { main.post(pump); lib.down.films.wake() }
    val aheadOf: Int get() = core.store.prefsString("library.ahead", "2").toIntOrNull()?.coerceIn(0, 50) ?: 2
    fun setAhead(n: Int) { core.store.setPrefsString("library.ahead", "$n"); ahead(); core.changed() }

    // The download on its way: after all that plays.
    private var load: Bytes? = null
    private var copying = false
    private val awake = Awake(core.ctx)
    private fun download(): Bytes? {
        val d = lib.down
        load?.let { if (d.coming(it.id)) return it; it.close(); load = null }
        if (copying) return null
        val id = d.next()
        if (id == null) { if (d.waitingNames().first > 0 && !d.full) main.postDelayed(pump, 30_000); return null }
        val had = File(dir, id)
        if (had.length() > 0) { // heard before: it's here already
            if (!d.fits(had.length())) return null
            copying = true
            files.execute {
                val ok = runCatching { val n = File(d.dir, "$id.part"); had.copyTo(n, true); n.renameTo(d.file(id)) }.getOrDefault(false)
                main.post { copying = false; if (ok) d.done(id) else { had.delete(); d.missed(id, "copy") }; fetch() }
            }
            return null
        }
        return runCatching { Bytes(id, false, d.dir) }.getOrNull()?.also { load = it }
    }
    private fun ahead() {
        val next = q.after(aheadOf).filter { rows[it]?.optInt("v") != 1 }
        for (k in coming.keys.filter { it !in next }) coming.remove(k)?.close()
        for (id in next) if (id !in coming && id != q.id) runCatching { Bytes(id, false) }.getOrNull()?.let { coming[id] = it }
        main.post(pump)
    }
    private fun fetch() {
        main.removeCallbacks(pump)
        if (asking) return
        if (film != null && playing) { main.postDelayed(pump, 10_000); return } // downloads wait for the film
        val now = bytes
        // Paused: enough to go on at once, no more.
        val enough = now == null || now.missing() < 0 || (!playing && now.length > 0 && !now.starving && now.missing() > 400_000)
        val b = (if (enough) null else now) ?: (if (playing) coming.values.firstOrNull { it.missing() >= 0 } else null) ?: download() ?: return
        val why = closed()
        if (why.isNotEmpty()) {
            if (b === now && playing && (mp == null || !ready || b.starving) && note != why) { note = why; told() }
            if (playing || canPlay) main.postDelayed(pump, if (playing) 3000 else 10_000) // else connected() goes on
            return
        }
        if (note == tr("Waiting for Wi-Fi") || note == tr("Waiting for the connection")) { note = ""; told() }
        val from = b.missing(); val n = minOf(size.toLong(), b.room(from)).toInt()
        asking = true
        if (b === load) awake.touch()
        val began = SystemClock.elapsedRealtime()
        lib.ask("read", "id" to b.id, "conv" to b.conv, "at" to from, "most" to n, ms = if (b.conv) 125_000 else 25_000) { d, e ->
            asking = false
            val o = d as? JSONObject
            val took = SystemClock.elapsedRealtime() - began
            if (o == null) { main.postDelayed(pump, 1500); if (canPlay) missed(b, e.orEmpty()); return@ask }
            if (b === load && b.length == 0L && !lib.down.fits(o.optLong("size"))) { b.close(); load = null; main.post(pump); return@ask }
            if (o.optString("type").startsWith("video") && b !== load) { if (b === bytes) { if (isFilm(q.id)) load(asked) else cannot("") } else { coming.remove(b.id); b.close() }; main.post(pump); return@ask }
            if (took > 250) size = maxOf(LEAST, size / 2) else if (took < 90) size = minOf(MOST, size * 3 / 2)
            files.execute {
                val r = runCatching { val x = Base64.decode(o.optString("b"), Base64.DEFAULT); if (x.isEmpty()) throw IOException("nothing came"); b.put(from, x, o.optLong("size")) }
                if (b.whole) tidy()
                main.post {
                    if (r.isFailure) missed(b, r.exceptionOrNull()?.message.orEmpty()) else if (b === bytes) { tries = 0; start() } else if (b === load && b.whole) { b.close(); load = null; lib.down.done(b.id) }
                    // A pause after each: the line is the pointer's and the calls' too.
                    main.postDelayed(pump, if (b === bytes && (!ready || b.starving)) 0 else minOf(took, 300))
                }
            }
        }
    }
    private fun missed(b: Bytes, why: String) {
        Log.i("TwinDesk", "library: ${b.id}: $why")
        if (b === load) { b.close(); load = null; lib.down.missed(b.id, why); return }
        if (b !== bytes) { coming.remove(b.id); b.close(); return } // asked for again when it's its turn
        if (++tries >= 3) { tries = 0; if (b.conv || why.isEmpty()) cannot("") else cannot(why) }
    }
    private fun tidy() { // the ones heard last stay
        var sum = 0L
        for (f in dir.listFiles().orEmpty().filter { !it.name.endsWith(".part") }.sortedByDescending { it.lastModified() }) { sum += f.length(); if (sum > CACHE) f.delete() }
    }
    fun connected() { wake(); name(); tell(); lib.down.tellWatched() }

    // ---- this phone's sound: others that want it, calls, headphones ----

    private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    val attributes get() = sound
    private var back = false // paused by a call: goes on after it
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sound).setOnAudioFocusChangeListener({ how ->
        when (how) {
            AudioManager.AUDIOFOCUS_LOSS -> pause()
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> pause(forNow = true)
            AudioManager.AUDIOFOCUS_GAIN -> if (back) { back = false; resume(); told() }
        }
    }, main).build()
    private var held = false
    private fun hear(): Boolean { back = false; held = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED; if (!held) lib.said(tr("Another app is using the sound.")); return held }
    private fun silent() { back = false; if (held) { held = false; audio.abandonAudioFocusRequest(focus) } }

    private val heard = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) pause() else if (i.getIntExtra("android.media.EXTRA_VOLUME_STREAM_TYPE", -1) == AudioManager.STREAM_MUSIC) told() }
    }
    private var hearing = false
    private val wake = core.ctx.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TwinDesk:library").apply { setReferenceCounted(false) }
    @Suppress("DEPRECATION")
    private val wifi = core.ctx.applicationContext.getSystemService(WifiManager::class.java)?.let { runCatching { it.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "TwinDesk:library") }.getOrNull() }?.apply { setReferenceCounted(false) }
    private val leave = Runnable { if (!playing) LibraryService.stop(core.ctx) }
    // Awake, and kept by Android, while it plays.
    private fun keep() {
        main.removeCallbacks(leave)
        if (playing) {
            if (!hearing) { hearing = true; val f = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY).apply { addAction("android.media.VOLUME_CHANGED_ACTION") }; if (Build.VERSION.SDK_INT >= 33) core.ctx.registerReceiver(heard, f, Context.RECEIVER_EXPORTED) else core.ctx.registerReceiver(heard, f) }
            runCatching { wake.acquire(); wifi?.acquire() }
            LibraryService.start(core.ctx)
        } else {
            runCatching { if (wake.isHeld) wake.release(); if (wifi?.isHeld == true) wifi.release() }
            main.postDelayed(leave, STAY_MS)
        }
    }
}

// Android lets a phone's app play with the screen off only from a service people can see: its notification is the library's.
class LibraryService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val core = Core.get(this)
        runCatching { startForeground(Library.ID, core.library.notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }.onFailure { Log.w("TwinDesk", "library service: ${it.message}") }
        up = true
        if (!core.library.phone.on && intent?.action != "start") stopSelf()
        return START_NOT_STICKY
    }
    override fun onDestroy() { up = false; super.onDestroy() }
    companion object {
        @Volatile private var up = false
        fun start(ctx: Context) { if (!up) runCatching { ctx.startForegroundService(Intent(ctx, LibraryService::class.java).setAction("start")) }.onFailure { Log.w("TwinDesk", "library service: ${it.message}") } }
        fun stop(ctx: Context) { if (up) ctx.stopService(Intent(ctx, LibraryService::class.java)) }
    }
}
