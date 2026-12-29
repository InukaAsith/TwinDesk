// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Videos kept on this phone (LibraryDownloads.kt has the list), one at a time and after the songs. As it is when this
// phone can play it: in blocks, a few at a time, going on where it stopped, also another day. Else, or when a smaller one
// is wanted, as the computer that has it makes it: from the beginning to the end, then put into an ordinary MP4 here, so
// that one can jump in it. With its subtitles, and what it is, to play it without a connection.
package com.twindesk.android

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaMuxer
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.util.TreeSet
import java.util.concurrent.Executors
import java.util.zip.GZIPInputStream

class LibraryFilmLoad(private val core: Core, private val lib: Library, private val down: LibraryDownloads) {
    companion object {
        private const val BLOCK = 180_000
        private const val AT_ONCE = 3
        private const val SMALL = 190_000.0 // bytes a second of a smaller one with 720 lines, about
        // How big what the computer makes will be: less for a small picture, seldom much more than it was.
        fun about(info: JSONObject, size: Long): Long {
            val h = info.optJSONObject("raw")?.optInt("h") ?: 0; val part = if (h in 1..719) maxOf(0.15, h * h / (720.0 * 720)) else 1.0
            val n = (info.optDouble("l", 0.0) * SMALL * part).toLong()
            return if (size > 0) minOf(n, size * 3 / 2) else n
        }

        // What ffmpeg makes while it goes has no table to jump by: the same picture and sound, in a file that has.
        fun whole(from: File, to: File) {
            val x = MediaExtractor(); var m: MediaMuxer? = null
            try {
                x.setDataSource(from.path)
                val out = MediaMuxer(to.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4); m = out
                val at = HashMap<Int, Int>()
                for (i in 0 until x.trackCount) { val f = x.getTrackFormat(i); val k = f.getString("mime").orEmpty(); if (k.startsWith("video/") || k.startsWith("audio/")) { at[i] = out.addTrack(f); x.selectTrack(i) } }
                if (at.isEmpty()) throw IOException("nothing in it")
                out.start()
                val b = ByteBuffer.allocate(6_000_000); val info = MediaCodec.BufferInfo()
                while (true) {
                    val n = x.readSampleData(b, 0); if (n < 0) break
                    info.set(0, n, x.sampleTime, if (x.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                    out.writeSampleData(at[x.sampleTrackIndex]!!, b, info); x.advance()
                }
                out.stop()
            } finally { runCatching { m?.release() }; x.release() }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val files = Executors.newSingleThreadExecutor { r -> Thread(r, "td-film-kept").apply { isDaemon = true } }
    private val awake = Awake(core.ctx)
    private var job: Job? = null
    val now: String get() = job?.id.orEmpty()
    val part: Float get() = job?.done ?: 0f // of the one on its way
    private val look = Runnable { run() }
    fun wake() { main.removeCallbacks(look); main.post(look) }
    private fun later(ms: Long) { main.removeCallbacks(look); main.postDelayed(look, ms) }

    // Not now: no connection, not on Wi-Fi, or a film is being watched here, which needs the line.
    private fun waits(): Boolean = lib.phone.closed().isNotEmpty() || (lib.phone.film != null && lib.phone.on)
    private fun run() {
        job?.let { if (down.coming(it.id)) return; it.stop(true); job = null }
        val r = down.nextFilm()
        if (r == null) { if (down.waitingFilms) later(30_000); return }
        if (waits()) { if (lib.phone.canPlay) later(10_000); return }
        job = Job(r).also { it.begin() }
    }

    private inner class Job(val r: JSONObject) {
        val id: String = r.optString("i")
        private val small = r.optBoolean("_small"); private val audio = r.optInt("_audio", -1)
        private val got = File(down.dir, "$id.part")
        private var info = JSONObject(); private var f: RandomAccessFile? = null
        private var over = false; private var size = 0L; private var first = 0L; private var next = 0L
        private val ahead = TreeSet<Long>() // blocks that came before one that is still on its way
        private var busy = 0; private var missed = 0; private var told = 0f
        var done = 0f; private set

        fun begin() {
            lib.ask("film", "id" to id, ms = 45_000) { d, e ->
                if (over) return@ask
                info = d as? JSONObject ?: return@ask fail(e.orEmpty())
                val a = if (audio >= 0) audio else info.optInt("first")
                if (!small && LibraryFilm.plays(info, a)) original() else convert(a)
            }
        }
        private fun show(p: Float) { done = p.coerceIn(0f, 0.99f); if (done - told >= 0.005f) { told = done; core.changed() } }
        fun stop(drop: Boolean) { over = true; val x = f; f = null; files.execute { runCatching { x?.close() }; if (drop) got.delete() } }
        private fun fail(why: String) { if (over) return; Log.i("TwinDesk", "film to keep: $why"); stop(false); job = null; if (lib.phone.canPlay) down.missed(id, why); wake() }

        // ---- as it is ----

        private fun original() {
            val had = if (r.optString("_how") == "whole") r.optLong("_got") else 0L // all before this is here
            r.put("_how", "whole")
            files.execute {
                val o = runCatching { RandomAccessFile(got, "rw").also { if (it.length() < had) throw IOException("gone") } }.getOrNull()
                main.post { if (over) { o?.close(); return@post }; if (o == null) { r.put("_got", 0); fail("no file") } else { f = o; first = had / BLOCK * BLOCK; next = first; Log.i("TwinDesk", "film to keep: from $first"); pull() } }
            }
        }
        private fun pull() {
            if (over) return
            if (waits()) { if (busy == 0) main.postDelayed({ pull() }, 5000); return }
            while (busy < (if (size == 0L) 1 else AT_ONCE) && (size == 0L || next < size)) {
                val at = next; next += BLOCK; busy++; get(at, ByteArray(0))
            }
        }
        private fun get(at: Long, had: ByteArray) {
            val began = SystemClock.elapsedRealtime(); awake.touch()
            lib.ask("read", "id" to id, "at" to at + had.size, "most" to BLOCK - had.size, ms = 25_000) { d, e ->
                if (over) return@ask
                val o = d as? JSONObject
                if (o == null) { again(at, e.orEmpty()); return@ask }
                val total = o.optLong("size"); val took = SystemClock.elapsedRealtime() - began
                if (size == 0L) { size = total; if (!down.fits(total)) { stop(true); job = null; return@ask } }
                if (total != size) { r.put("_got", 0); fail("it changed"); return@ask }
                files.execute {
                    val x = runCatching { had + Base64.decode(o.optString("b"), Base64.DEFAULT) }.getOrDefault(had)
                    val need = minOf(BLOCK.toLong(), size - at).toInt()
                    val ok = x.size >= need && runCatching { f!!.run { seek(at); write(x, 0, need) } }.isSuccess
                    main.post {
                        if (over) return@post
                        if (!ok) { if (x.size in (had.size + 1) until need) get(at, x) else again(at, "cut short"); return@post }
                        missed = 0; ahead.add(at); while (ahead.remove(first)) first = minOf(size, first + BLOCK)
                        if (first / 20_000_000 != r.optLong("_got") / 20_000_000) down.note() // for another day
                        r.put("_got", first); show(first.toFloat() / size)
                        if (first >= size) finish(null) else main.postDelayed({ busy--; pull() }, minOf(took / 4, 200)) // room for the others on the line
                    }
                }
            }
        }
        private fun again(at: Long, why: String) { if (++missed > 8) { fail(why); return }; main.postDelayed({ if (!over) { if (waits()) again2(at) else get(at, ByteArray(0)) } }, 1500) }
        private fun again2(at: Long) { main.postDelayed({ if (!over) { if (waits()) again2(at) else get(at, ByteArray(0)) } }, 5000) }

        // ---- as the computer makes it ----

        private fun convert(a: Int) {
            r.put("_how", "made").put("_got", 0)
            val l = info.optDouble("l", 0.0)
            val about = if (small) about(info, 0) else (l * 450_000).toLong()
            if (!down.fits(about / 2)) { stop(true); job = null; return }
            files.execute { val o = runCatching { got.delete(); RandomAccessFile(got, "rw") }.getOrNull(); main.post { if (over) { o?.close(); return@post }; f = o
                if (o == null) return@post fail("no file")
                lib.ask("conv", "do" to "open", "from" to info.optString("from"), "id" to id, "at" to 0, "audio" to a, "small" to small, "can" to JSONObject(), ms = 60_000) { d, e ->
                    val s = (d as? JSONObject)?.optString("s").orEmpty()
                    if (over) { if (s.isNotEmpty()) lib.ask("conv", "do" to "close", "from" to info.optString("from"), "s" to s); return@ask }
                    if (s.isEmpty()) fail(e.orEmpty()) else make(s, a, l, about, 0)
                }
            } }
        }
        private fun make(s: String, a: Int, l: Double, about: Long, at: Long) {
            if (over) { lib.ask("conv", "do" to "close", "from" to info.optString("from"), "s" to s); return }
            if (lib.phone.closed().isNotEmpty()) { fail("the connection went"); return } // the computer doesn't wait: from the beginning, later
            awake.touch()
            lib.ask("conv", "do" to "read", "from" to info.optString("from"), "s" to s, ms = 60_000) { d, e ->
                if (over) return@ask make(s, a, l, about, at)
                val o = d as? JSONObject ?: return@ask fail(e.orEmpty())
                if (o.optInt("end") == 1) return@ask finish(a)
                files.execute {
                    val n = runCatching { val x = Base64.decode(o.optString("b"), Base64.DEFAULT); f!!.run { seek(at); write(x) }; x.size }.getOrDefault(-1)
                    main.post {
                        if (n < 0) return@post fail("not written")
                        val now = at + n
                        if (now / 20_000_000 != at / 20_000_000 && !down.fits(now)) { lib.ask("conv", "do" to "close", "from" to info.optString("from"), "s" to s); stop(true); job = null; return@post }
                        show(now.toFloat() / maxOf(1, about)); make(s, a, l, about, now)
                    }
                }
            }
        }

        // ---- the rest: its subtitles, and what it is ----

        private fun finish(made: Int?) {
            val x = f; f = null
            files.execute {
                val e = runCatching {
                    x?.fd?.sync(); x?.close()
                    if (made != null) { val n = File(down.dir, "$id.new.part"); runCatching { whole(got, n) }.onSuccess { got.delete(); n.renameTo(got) }.onFailure { Log.w("TwinDesk", "film to keep: ${it.message}"); n.delete() } } // else as it came: it plays, without jumping
                    if (got.length() < 1000) throw IOException("nothing came")
                }.exceptionOrNull()
                main.post { if (!over) { if (e != null) fail(e.message.orEmpty()) else words(info.optJSONArray("subs").objs(), made, JSONObject()) } }
            }
        }
        // The file's own ones stay in it, when it's a file whose own are read with it.
        private fun words(left: List<JSONObject>, made: Int?, had: JSONObject) {
            if (over) return
            val inside = made == null && info.optJSONObject("raw")?.optString("x") in setOf("mkv", "webm")
            val s = left.firstOrNull { !(inside && it.optString("k").startsWith("s")) } ?: return keep(made, had, inside)
            val rest = left.drop(left.indexOf(s) + 1)
            lib.ask("sub", "from" to info.optString("from"), "id" to id, "k" to s.optString("k"), ms = 125_000) { d, _ ->
                val z = (d as? JSONObject)?.optString("z").orEmpty()
                files.execute {
                    val t = runCatching { GZIPInputStream(ByteArrayInputStream(Base64.decode(z, Base64.DEFAULT))).readBytes().toString(Charsets.UTF_8) }.getOrDefault("")
                    main.post { if (t.isNotEmpty()) had.put(s.optString("k"), t.take(3_000_000)); words(rest, made, had) }
                }
            }
        }
        private fun keep(made: Int?, texts: JSONObject, inside: Boolean) {
            val o = JSONObject(info.toString()).put("tools", false).put("texts", texts)
            o.put("subs", JSONArray(info.optJSONArray("subs").objs().filter { texts.has(it.optString("k")) || (inside && it.optString("k").startsWith("s")) }))
            if (made != null) o.put("raw", JSONObject().put("x", "mp4").put("codec", "h264").put("pix", "yuv420p").put("w", 1280).put("h", 720).put("audio", JSONArray(listOf("aac")))).put("audio", JSONArray(listOfNotNull(info.optJSONArray("audio")?.optJSONObject(made)))).put("first", 0)
            files.execute {
                val ok = runCatching { down.about(id).writeText(o.toString()); got.renameTo(down.file(id)) }.getOrDefault(false)
                main.post { if (over) { down.about(id).delete(); down.file(id).delete() } else if (ok) { over = true; job = null; down.done(id); wake() } else fail("not kept") }
            }
        }
    }
}
