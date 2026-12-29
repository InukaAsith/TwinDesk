// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A video of the library played on this phone (LibraryPlayer.kt has it in its queue, FilmActivity.kt shows it). As it is,
// whatever its size, when this phone can decode it: its bytes come as they're needed, and only a part of them is kept.
// Else as the computer that has it converts it while it's watched, from the moment that is wanted. Main thread, but for
// what the player reads.
package com.twindesk.android

import android.media.MediaCodecList
import android.media.MediaFormat
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.Executors
import java.util.zip.GZIPInputStream

@OptIn(UnstableApi::class)
class LibraryFilm(private val core: Core, private val lib: Library, val id: String, private var from: Double?, play: Boolean, private val on: Events) {
    interface Events {
        fun changed()
        fun ended()
        fun failed(why: String)
        fun waits(): String // why nothing may be fetched now; "": it may
    }
    companion object {
        private const val BLOCK = 180_000 // the computer's own most
        private const val AHEAD = 300 // blocks: 54 MB
        private const val PLACES = 900 // 162 MB on the disk
        private const val AT_ONCE = 4
        private val FILES = setOf("mp4", "m4v", "mov", "3gp", "mkv", "webm", "ts", "m2ts", "mpg", "mpeg", "vob", "flv") // what Android's film player opens
        private val VIDEO = mapOf("h264" to "video/avc", "hevc" to "video/hevc", "vp8" to "video/x-vnd.on2.vp8", "vp9" to "video/x-vnd.on2.vp9", "av1" to "video/av01", "mpeg4" to "video/mp4v-es", "mpeg2video" to "video/mpeg2", "h263" to "video/3gpp")
        private val SOUND = mapOf("aac" to "audio/mp4a-latm", "mp3" to "audio/mpeg", "ac3" to "audio/ac3", "eac3" to "audio/eac3", "opus" to "audio/opus", "vorbis" to "audio/vorbis", "flac" to "audio/flac", "dts" to "audio/vnd.dts", "truehd" to "audio/true-hd", "pcm_s16le" to "audio/raw")
        private val codecs by lazy { MediaCodecList(MediaCodecList.REGULAR_CODECS) }
        private fun decodes(mime: String?, w: Int = 0, h: Int = 0): Boolean = mime != null && (mime == "audio/raw" || runCatching {
            codecs.findDecoderForFormat(if (mime.startsWith("video")) MediaFormat.createVideoFormat(mime, maxOf(16, w), maxOf(16, h)) else MediaFormat.createAudioFormat(mime, 48000, 2)) != null
        }.getOrDefault(false))
        // Can this phone play it as it is, with that sound?
        fun plays(info: JSONObject, audio: Int): Boolean {
            val r = info.optJSONObject("raw") ?: return false
            if (r.optString("codec").isEmpty()) return r.optString("x") in FILES // the computer can't tell: tried
            val sound = r.optJSONArray("audio")?.optString(audio).orEmpty()
            val pix = r.optString("pix")
            return r.optString("x") in FILES && decodes(VIDEO[r.optString("codec")], r.optInt("w"), r.optInt("h")) && (sound.isEmpty() || decodes(SOUND[sound])) &&
                (pix.isEmpty() || pix.matches(Regex("yuvj?420p")) || (pix == "yuv420p10le" && r.optString("codec") in setOf("hevc", "av1", "vp9")))
        }
        fun language(l: String): String = if (l.isEmpty()) "" else java.util.Locale.forLanguageTag(l).getDisplayLanguage(I18n.locale()).replaceFirstChar { it.uppercase() }
        fun tracks(o: JSONObject, k: String) = o.optJSONArray(k).objs().mapIndexed { i, x -> Track(if (k == "subs") x.optString("k") else "$i", listOf(language(x.optString("lang")), x.optString("title").take(80)).filter { it.isNotEmpty() }.joinToString(" – ").ifEmpty { "${i + 1}" }, x.optString("lang")) }
    }

    class Track(val key: String, val name: String, val lang: String)
    private val main = Handler(Looper.getMainLooper())
    private val files = Executors.newSingleThreadExecutor { r -> Thread(r, "td-film").apply { isDaemon = true } }
    private val here = id in lib.down // downloaded; before look(), which begins with it
    private var closed = false
    private var info: JSONObject? = null
    private var where = "" // the computer that has it
    private var can = JSONObject()
    private var direct = true
    private var base = 0.0 // where what the computer makes begins
    private var tries = 0
    var length = 0.0; private set
    var audio: List<Track> = emptyList(); private set
    var subs: List<Track> = emptyList(); private set
    var audioAt = 0; private set
    var sub = ""; private set
    var shape = 16f / 9; private set
    val converted: Boolean get() = info != null && !direct
    private var cues: LibraryCues? = null
    private var inside = "" // said by the file's own subtitles
    val ready: Boolean get() = exo.playbackState == Player.STATE_READY
    val pos: Double get() = if (info == null || exo.playbackState == Player.STATE_IDLE) from ?: 0.0 else base + exo.currentPosition / 1000.0
    fun words(): String = cues?.at(pos) ?: inside

    val exo: ExoPlayer = ExoPlayer.Builder(core.ctx, DefaultRenderersFactory(core.ctx).setEnableDecoderFallback(true))
        .setLoadControl(DefaultLoadControl.Builder().setBufferDurationsMs(15_000, 40_000, 1_000, 2_500).setTargetBufferBytes(48_000_000).setPrioritizeTimeOverSizeThresholds(false).build())
        .setSeekBackIncrementMs(10_000).setSeekForwardIncrementMs(10_000).build().apply {
            playWhenReady = play
            addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(state: Int) {
                    if (closed) return
                    if (state == Player.STATE_READY) { tries = 0; if (direct && duration > 0 && length <= 0) length = duration / 1000.0 }
                    if (state == Player.STATE_ENDED) {
                        val real = info?.optDouble("l", 0.0) ?: 0.0
                        // Over long before its end: a file this player can't follow, though it says it can.
                        if (direct && real > 0 && pos < real * 0.9 - 5 && info?.optBoolean("tools") == true) { Log.w("TwinDesk", "film: over at $pos of $real: converted"); val at = maxOf(from ?: 0.0, pos); direct = false; tries = 1; main.post { start(at) }; return }
                        seen(length); on.ended()
                    } else on.changed()
                }
                override fun onIsPlayingChanged(isPlaying: Boolean) { if (!closed) on.changed() }
                override fun onVideoSizeChanged(s: VideoSize) { if (s.width > 0 && s.height > 0) { shape = s.width * s.pixelWidthHeightRatio / s.height; on.changed() } }
                override fun onTracksChanged(t: Tracks) { if (!closed && direct) choose(t) }
                override fun onCues(g: CueGroup) { inside = g.cues.mapNotNull { it.text?.toString() }.joinToString("\n") }
                override fun onPlayerError(e: PlaybackException) { if (!closed) broke(e) }
            })
        }

    init { look() }
    private fun look() {
        if (here) { files.execute { val o = runCatching { JSONObject(lib.down.about(id).readText()) }.getOrNull(); main.post { if (!closed) { if (o == null) on.failed("") else know(o.put("at", lib.down.shelf.row(id)?.optDouble("at", 0.0) ?: 0.0)) } } }; return }
        lib.ask("film", "id" to id, ms = 45_000) { d, e ->
            if (closed) return@ask
            val o = d as? JSONObject ?: return@ask on.failed(if (e == "unknown") tr("Update the Media Library plugin on {name} to use it from this phone.", "name" to (core.host?.name ?: "")) else e.orEmpty())
            know(o)
        }
    }
    private fun know(o: JSONObject) {
            info = o; where = o.optString("from"); length = o.optDouble("l", 0.0)
            can = JSONObject().put("hevc", decodes("video/hevc", 1920, 1080))
            audio = tracks(o, "audio"); subs = tracks(o, "subs")
            val a = o.optString("aud"); val s = o.optString("sub") // the languages chosen last, on any film
            audioAt = audio.indexOfFirst { a.isNotEmpty() && it.lang == a }.takeIf { it >= 0 } ?: o.optInt("first")
            val was = from ?: o.optDouble("at", 0.0)
            direct = here || plays(); from = was
            Log.i("TwinDesk", "film: ${o.optJSONObject("raw")} direct $direct")
            start(was)
            subs.firstOrNull { s.isNotEmpty() && s != "-" && it.lang == s }?.let { subtitle(it.key) }
            on.changed()
    }
    private fun plays() = info?.let { plays(it, audioAt) } ?: false

    // ---- where it comes from ----

    private var bytes: Whole? = null
    private var made: Made? = null
    private fun start(at: Double) {
        if (closed) return
        letGo()
        from = at
        if (here) {
            base = 0.0
            exo.setMediaSource(ProgressiveMediaSource.Factory(androidx.media3.datasource.FileDataSource.Factory()).createMediaSource(MediaItem.fromUri(Uri.fromFile(lib.down.file(id)))), (at * 1000).toLong())
            exo.prepare(); return
        }
        if (direct) {
            base = 0.0
            val b = Whole(); bytes = b
            exo.setMediaSource(ProgressiveMediaSource.Factory({ b.source() }).createMediaSource(MediaItem.fromUri(Uri.parse("film:$id"))), (at * 1000).toLong())
            exo.prepare(); return
        }
        val m = Made(); made = m
        open(m, at)
    }
    private fun open(m: Made, at: Double) {
        if (m !== made || closed) return
        val why = on.waits()
        if (why.isNotEmpty()) { on.changed(); main.postDelayed({ open(m, at) }, 2000); return }
        lib.ask("conv", "do" to "open", "from" to where, "id" to id, "at" to at, "audio" to audioAt, "can" to can, "again" to (tries > 1), ms = 60_000) { d, e ->
            val o = d as? JSONObject
            if (m !== made || closed) { o?.let { lib.ask("conv", "do" to "close", "from" to where, "s" to it.optString("s")) }; return@ask }
            if (o == null) return@ask on.failed(e.orEmpty())
            base = o.optDouble("start", at)
            m.begin(o.optString("s"))
            exo.setMediaSource(ProgressiveMediaSource.Factory({ m.source() }).createMediaSource(MediaItem.fromUri(Uri.parse("made:$id"))), maxOf(0L, ((at - base) * 1000).toLong()))
            exo.prepare()
        }
    }
    private fun letGo() { bytes?.close(); bytes = null; made?.close(); made = null }
    private fun broke(e: PlaybackException) {
        val at = pos
        Log.w("TwinDesk", "film: ${e.errorCodeName} ${e.cause?.message} at $at, direct $direct")
        if (made?.over == true && tries < 5) { tries++; start(at); return } // paused for long: the computer let it go
        if (direct && info?.optBoolean("tools") == true) { direct = false; tries = 1; start(at); on.changed(); return } // as the computer makes it, then
        if (!direct && tries++ < 2) { start(at); return }
        on.failed("")
    }

    // The file, in blocks: read anywhere, asked for a way ahead.
    private inner class Whole {
        private val lock = Object()
        private val f = File(core.ctx.cacheDir, "library-film-${System.nanoTime()}").let { x -> core.ctx.cacheDir.listFiles()?.forEach { if (it.name.startsWith("library-film-")) it.delete() }; RandomAccessFile(x, "rw").also { x.delete() } } // gone with the app, whatever happens
        private val b = FilmBlocks(PLACES, AHEAD, BLOCK)
        private var want = 0
        private var busy = 0
        private var missed = 0
        private var shut = false
        private val pump = Runnable { fetch() }
        init { main.post(pump) }
        private fun fetch() {
            main.removeCallbacks(pump)
            if (closed || shut) return
            if (on.waits().isNotEmpty()) { on.changed(); main.postDelayed(pump, 2000); return }
            while (busy < (if (b.size < 0) 1 else AT_ONCE)) {
                val n = synchronized(lock) { b.next(want) } ?: return
                busy++
                lib.ask("read", "id" to id, "at" to n.toLong() * BLOCK, "most" to BLOCK, ms = 25_000) { d, e ->
                    busy--
                    val o = d as? JSONObject
                    if (o == null) { synchronized(lock) { b.missed(n) }; miss(e.orEmpty()); return@ask }
                    files.execute {
                        val r = runCatching {
                            val x = Base64.decode(o.optString("b"), Base64.DEFAULT)
                            synchronized(lock) {
                                if (shut) return@runCatching
                                if (!b.size(o.optLong("size"))) throw IOException("it changed")
                                if (x.size < b.length(n)) throw IOException("cut short") // through another computer pieces may be smaller
                                val p = b.room(want); f.seek(p.toLong() * BLOCK); f.write(x, 0, b.length(n)); b.have(n, p); lock.notifyAll()
                            }
                        }
                        main.post { if (r.isFailure) { val had = Base64.decode(o.optString("b"), Base64.DEFAULT); if (had.isNotEmpty() && r.exceptionOrNull()?.message == "cut short") rest(n, had) else { synchronized(lock) { b.missed(n) }; miss(r.exceptionOrNull()?.message.orEmpty()) } } else { missed = 0; fetch() } }
                    }
                }
            }
        }
        // A block that came in smaller pieces: the others, one after another.
        private fun rest(n: Int, had: ByteArray) {
            if (closed || shut) return
            val need = b.length(n)
            lib.ask("read", "id" to id, "at" to n.toLong() * BLOCK + had.size, "most" to need - had.size, ms = 25_000) { d, e ->
                val x = (d as? JSONObject)?.let { Base64.decode(it.optString("b"), Base64.DEFAULT) } ?: ByteArray(0)
                if (x.isEmpty()) { synchronized(lock) { b.missed(n) }; miss(e.orEmpty()); return@ask }
                val all = had + x
                if (all.size < need) return@ask rest(n, all)
                files.execute { runCatching { synchronized(lock) { if (!shut) { val p = b.room(want); f.seek(p.toLong() * BLOCK); f.write(all, 0, need); b.have(n, p); lock.notifyAll() } } }; main.post { missed = 0; fetch() } }
            }
        }
        private fun miss(why: String) { Log.i("TwinDesk", "film: $why"); if (++missed > 12) { missed = 0; synchronized(lock) { lock.notifyAll() }; if (!closed) on.failed(why) } else main.postDelayed(pump, 1000) }
        fun close() { synchronized(lock) { shut = true; lock.notifyAll() }; files.execute { runCatching { f.close() } } }
        fun read(at: Long, out: ByteArray, off: Int, n: Int): Int = synchronized(lock) {
            while (!shut && b.size < 0) lock.wait(5000)
            if (shut) throw IOException("closed")
            if (at >= b.size) return -1
            val k = (at / BLOCK).toInt()
            if (k != want) { want = k; main.post(pump) }
            while (!shut && !b.has(k)) lock.wait(5000)
            if (shut) throw IOException("closed")
            val i = (at % BLOCK).toInt(); val m = minOf(n, b.length(k) - i)
            f.seek(b.place(k)!!.toLong() * BLOCK + i); f.readFully(out, off, m)
            m
        }
        fun source() = object : BaseDataSource(true) {
            private var at = 0L; private var left = 0L; private var uri: Uri? = null
            override fun open(s: DataSpec): Long {
                uri = s.uri; transferInitializing(s); at = s.position
                synchronized(lock) { want = (at / BLOCK).toInt(); main.post(pump); while (!shut && b.size < 0) lock.wait(5000); if (shut) throw IOException("closed") }
                left = if (s.length != C.LENGTH_UNSET.toLong()) minOf(s.length, b.size - at) else b.size - at
                if (left < 0) throw androidx.media3.datasource.DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
                transferStarted(s); return left
            }
            override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                if (length == 0) return 0
                if (left <= 0) return C.RESULT_END_OF_INPUT
                val n = read(at, buffer, offset, minOf(length.toLong(), left).toInt())
                if (n < 0) return C.RESULT_END_OF_INPUT
                at += n; left -= n; bytesTransferred(n); return n
            }
            override fun getUri() = uri
            override fun close() { if (uri != null) { uri = null; transferEnded() } }
        }
    }

    // What the computer makes of it: one piece after another, once.
    private inner class Made {
        private val lock = Object()
        private val q = ArrayDeque<ByteArray>()
        private var held = 0; private var first = 0; private var end = false; private var shut = false; private var asking = false; private var s = ""
        @Volatile var over = false; private set
        private var bad: String? = null
        fun begin(session: String) { s = session; pump() }
        private fun pump() {
            if (shut || asking || end || synchronized(lock) { held } > 6_000_000) return
            if (on.waits().isNotEmpty()) { on.changed(); main.postDelayed({ pump() }, 2000); return }
            asking = true
            lib.ask("conv", "do" to "read", "from" to where, "s" to s, ms = 60_000) { d, e ->
                asking = false
                val o = d as? JSONObject
                synchronized(lock) {
                    if (o == null) { bad = e ?: "?"; over = e?.endsWith("over") == true } else if (o.optInt("end") == 1) end = true else { val x = Base64.decode(o.optString("b"), Base64.DEFAULT); if (x.isNotEmpty()) { q.add(x); held += x.size } }
                    lock.notifyAll()
                }
                if (o != null) pump()
            }
        }
        fun close() { synchronized(lock) { shut = true; lock.notifyAll() }; if (s.isNotEmpty() && !end) lib.ask("conv", "do" to "close", "from" to where, "s" to s) }
        fun source() = object : BaseDataSource(true) {
            private var uri: Uri? = null
            override fun open(s: DataSpec): Long { if (s.position != 0L) throw IOException("only once"); uri = s.uri; transferInitializing(s); transferStarted(s); return C.LENGTH_UNSET.toLong() }
            override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                if (length == 0) return 0
                val n = synchronized(lock) {
                    while (!shut && q.isEmpty() && !end && bad == null) lock.wait(5000)
                    if (shut) throw IOException("closed")
                    if (q.isEmpty()) { bad?.let { throw IOException(it) }; return C.RESULT_END_OF_INPUT }
                    val x = q.first(); val m = minOf(length, x.size - first)
                    x.copyInto(buffer, offset, first, first + m); first += m; held -= m
                    if (first == x.size) { q.removeFirst(); first = 0 }
                    m
                }
                main.post { pump() }
                bytesTransferred(n); return n
            }
            override fun getUri() = uri
            override fun close() { if (uri != null) { uri = null; transferEnded() } }
        }
    }

    // ---- controls ----

    fun play() { exo.playWhenReady = true; if (exo.playbackState == Player.STATE_IDLE && info != null) start(pos) }
    fun pause() { exo.playWhenReady = false; seen(pos) }
    fun seek(to: Double) {
        val t = to.coerceIn(0.0, if (length > 0) length else 1e6)
        if (info == null) from = t else if (direct) exo.seekTo((t * 1000).toLong()) else { exo.stop(); start(t) }
        seen(t)
    }
    fun language(n: Int) {
        if (n == audioAt || n !in audio.indices) return
        val at = pos; audioAt = n
        val was = direct; direct = here || (plays() && (was || tries == 0))
        if (was && direct) choose(exo.currentTracks) else start(at)
        on.changed()
    }
    private fun choose(t: Tracks) {
        fun override(type: Int, n: Int) { val g = t.groups.filter { it.type == type }.getOrNull(n) ?: return; if (!g.isSelected) exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon().setTrackTypeDisabled(type, false).setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build() }
        override(C.TRACK_TYPE_AUDIO, audioAt)
        if (own() >= 0) override(C.TRACK_TYPE_TEXT, own()) else if (!exo.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)) exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
    }
    // The file's own subtitles, read with it: at once, however big the film.
    private fun own(): Int = if (direct && sub.startsWith("s") && info?.optJSONObject("raw")?.optString("x") in setOf("mkv", "webm")) sub.drop(1).toIntOrNull() ?: -1 else -1
    fun subtitle(k: String) {
        sub = k; cues = null; inside = ""
        if (direct) choose(exo.currentTracks)
        if (here && k.isNotEmpty() && own() < 0) { cues = info?.optJSONObject("texts")?.optString(k)?.let { LibraryCues(it) }; on.changed(); return }
        if (k.isNotEmpty() && own() < 0) lib.ask("sub", "from" to where, "id" to id, "k" to k, ms = 120_000) { d, e ->
            if (closed || sub != k) return@ask
            val z = (d as? JSONObject)?.optString("z").orEmpty()
            if (z.isEmpty()) return@ask lib.said(e ?: "?")
            files.execute { val c = runCatching { LibraryCues(GZIPInputStream(ByteArrayInputStream(Base64.decode(z, Base64.DEFAULT))).readBytes().take(5_000_000).toByteArray().toString(Charsets.UTF_8)) }.getOrNull(); main.post { if (!closed && sub == k) cues = c } }
        }
        on.changed()
    }

    // How far it was watched, for every computer.
    private var noted = 0L
    fun note() { if (exo.isPlaying && System.currentTimeMillis() - noted > 45_000) seen(pos) }
    private fun seen(at: Double) { if (info == null || length <= 0) return; noted = System.currentTimeMillis(); if (here) lib.down.watched(id, at, length); lib.ask("watched", "id" to id, "at" to at, "len" to length) }
    fun close() { if (closed) return; if (exo.playbackState != Player.STATE_ENDED) seen(pos); closed = true; letGo(); exo.release(); files.shutdown() }
}
