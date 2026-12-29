// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Media Library (the plugin on the computers): the music and videos of every computer, seen and controlled from here.
// The computer this phone is connected to answers for all of them (its plugin's lib/phones.js): what there is, what
// plays where, and what to play. The page is LibraryPage.kt; what plays on the computer picked is also in the
// notification shade, its position, buttons and volume keys with it. This phone is a player too (LibraryPlayer.kt).
//   plugin.hi {v, pl: {"mesh-library": version}} both ways: whether the computer has it on, and that we take its messages
//   plugin {p, op, d, q} asks · plugin {p, r: q, d | e} answers · plugin {p, op: "players", d} what changed;
//   the computer asks this phone's player: ctl, queue, all
package com.twindesk.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.VolumeProvider
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.LruCache
import org.json.JSONArray
import org.json.JSONObject

class Library(core: Core) : Feature(core) {
    companion object {
        const val PLUGIN = "mesh-library"
        const val VERSION = "2.1.0" // the first one that knows phones
        private const val CH = "library"
        const val ID = 22
        private const val AGAIN_MS = 45_000L // the computer tells of changes for 70 s after each question
        private const val STEPS = 25 // of the volume keys

        // "2.10.1" against "2.9": by numbers.
        fun atLeast(have: String, want: String): Boolean {
            val a = have.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
            val b = want.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
            for (i in 0 until maxOf(a.size, b.size)) { val x = a.getOrElse(i) { 0 }; val y = b.getOrElse(i) { 0 }; if (x != y) return x > y }
            return true
        }

        fun time(s: Double): String { val n = maxOf(0, s.toInt()); return if (n >= 3600) "%d:%02d:%02d".format(n / 3600, n / 60 % 60, n % 60) else "%d:%02d".format(n / 60, n % 60) }
    }

    class Song(val id: String, val title: String, val who: String, val album: String, val pic: Boolean, val film: Boolean, val length: Double, val on: Boolean, val bad: Boolean, val track: Int, val artistKey: String)
    class Player(
        val dev: String, val name: String, val id: String, val playing: Boolean, val wait: Boolean, private val at: Double, val length: Double, val volume: Int,
        val mix: Boolean, val repeat: String, val index: Int, val count: Int, val song: Song?, val note: String, val queue: Int,
    ) {
        private val since = SystemClock.elapsedRealtime()
        val pos: Double get() = if (playing && !wait) minOf(if (length > 0) length else 1e9, at + (SystemClock.elapsedRealtime() - since) / 1000.0) else at
        fun same(o: Player?) = o != null && o.dev == dev && o.id == id && o.playing == playing && o.wait == wait && o.volume == volume && o.song?.title == song?.title && kotlin.math.abs(o.pos - pos) < 1.5 && o.length == length
    }
    class Sum(val rev: Int, val songs: Int, val films: Int, val watching: Int, val shows: Int, val artists: Int, val albums: Int, val scan: Boolean, val lists: List<Triple<String, String, Int>>, val devs: Map<String, String>)

    private val main = Handler(Looper.getMainLooper())
    var version = ""; private set // the plugin's on the computer; "": off, or not there
    val ready: Boolean get() = core.link.connected && version.isNotEmpty() && atLeast(version, VERSION)
    val old: Boolean get() = version.isNotEmpty() && !atLeast(version, VERSION)
    private var others: List<Player> = emptyList() // the computers
    val down by lazy { LibraryDownloads(core, this) } // songs kept here, to play without a connection
    val phone by lazy { LibraryPlayer(core, this) }
    val players: List<Player> get() = if (phone.there) others + phone.view else others
    @Volatile var sum: Sum? = null; private set
    var me = ""; private set
    private var picked = core.store.prefsString("library.dev", "")
    private var movedSeen = -1
    private var pageOpen = false

    // The computer controlled: the one picked; else one that plays, else the one we're connected to.
    val player: Player? get() = players.let { l -> l.firstOrNull { it.dev == picked } ?: l.firstOrNull { it.playing } ?: l.firstOrNull { it.dev == me } ?: l.firstOrNull() }
    fun phoneChanged() { show(); core.changed() }
    // What plays on one goes on on another, from the same moment. The phone does its own part.
    fun move(from: String, to: String, done: (String?) -> Unit) {
        val here = LibraryPlayer.DEV
        if (from != here && to != here) return ask("move", "from" to from, "to" to to) { _, e -> done(e) }
        ask("all", "dev" to from) { d, e ->
            val o = d as? JSONObject ?: return@ask done(e)
            val a = ArrayList<Pair<String, Any?>>(listOf("dev" to to, "do" to "play", "ids" to o.opt("ids"), "at" to o.optInt("at"), "pos" to o.optDouble("pos", 0.0), "paused" to !o.optBoolean("playing"), "mix" to o.optBoolean("mix")))
            if (o.has("order")) a.add("order" to o.opt("order"))
            ask("ctl", *a.toTypedArray()) { _, no ->
                if (no != null) return@ask done(no)
                ask("ctl", "dev" to from, "do" to "pause"); ask("went", "from" to from, "to" to to); done(null)
            }
        }
    }
    fun pick(dev: String) { picked = dev; core.store.setPrefsString("library.dev", dev); show(); core.changed() }

    val notifOn: Boolean get() = core.store.flag("library.notif", true)
    fun setNotif(on: Boolean) { core.store.setFlag("library.notif", on); look(); show(); core.changed() }
    fun page(open: Boolean) { pageOpen = open; look() }

    // ---- asking ----

    private class Ask(val done: (Any?, String?) -> Unit)
    private val asks = HashMap<Int, Ask>()
    private var seq = 0

    // done, on the main thread: the answer (a JSONObject, a JSONArray, a text or null), or why not.
    fun ask(op: String, vararg args: Pair<String, Any?>, ms: Long = 20_000, done: (Any?, String?) -> Unit = { _, _ -> }) {
        val d = JSONObject().put("op", op)
        for ((k, v) in args) if (v != null) d.put(k, v)
        if (d.optString("dev") == LibraryPlayer.DEV) return phone.answer(op, d, done)
        if ((op == "lib" || op == "ids") && (!ready || kept(if (op == "ids") d.optJSONObject("q") else d.optJSONArray("args")?.optJSONObject(0)))) { val (r, e) = down.answer(op, d); main.post { done(r, e) }; return }
        val q = ++seq
        if (!core.send(msg("plugin", "p" to PLUGIN, "op" to "page", "d" to d, "q" to q))) { done(null, tr("Not connected")); return }
        asks[q] = Ask(done)
        main.postDelayed({ asks.remove(q)?.done?.invoke(null, tr("No answer")) }, ms)
    }
    fun lib(call: String, vararg args: Any?, done: (Any?, String?) -> Unit) = ask("lib", "call" to call, "args" to JSONArray(args.toList()), done = done)

    // To the computer controlled: shown at once where that's easy, the computer's own word follows.
    fun ctl(what: String, vararg more: Pair<String, Any?>, done: (String?) -> Unit = {}) {
        val p = player ?: return
        ask("ctl", "dev" to p.dev, "do" to what, *more) { _, e -> if (e != null) said(e); done(e) }
    }
    private fun kept(q: JSONObject?) = q?.optJSONObject("by")?.has("dl") == true
    // What a view holds, from one of its songs; mix: in any order.
    fun play(query: JSONObject, from: String? = null, pos: Int = -1, mix: Boolean = false) {
        val p = player ?: return
        if (kept(query) && p.dev != LibraryPlayer.DEV) return ask("ids", "q" to query, "from" to from, "pos" to pos, "mix" to mix) { d, e -> // this phone's downloads, on a computer
            val o = d as? JSONObject ?: return@ask said(e ?: "?")
            ask("ctl", "dev" to p.dev, "do" to "play", "ids" to o.opt("ids"), "at" to o.optInt("at"), "mix" to mix, "order" to o.opt("order")) { _, no -> if (no != null) said(no) }
        }
        val a = ArrayList<Pair<String, Any?>>(listOf("dev" to p.dev, "q" to query, "mix" to mix))
        if (from != null) a.add("from" to from)
        if (pos >= 0) a.add("pos" to pos)
        ask("play", *a.toTypedArray()) { _, e -> if (e != null) said(e) }
    }

    @Volatile var word = ""; private set // the last thing worth saying on the page
    private var wordAt = 0L
    fun said(t: String) { word = t; wordAt = SystemClock.elapsedRealtime(); core.changed(); main.postDelayed({ if (SystemClock.elapsedRealtime() - wordAt >= 3900) { word = ""; core.changed() } }, 4000) }

    // ---- the connection ----

    override fun onWelcome(host: Host) { main.post { phone; reset(); core.send(msg("plugin.hi", "v" to 1, "pl" to JSONObject().put(PLUGIN, VERSION))) } }
    override fun onClosed() { main.post { reset(); show(); core.changed() } }
    private fun reset() {
        version = ""; others = emptyList(); sum = null; movedSeen = -1
        main.removeCallbacks(again)
        val l = asks.values.toList(); asks.clear()
        for (a in l) a.done(null, tr("Not connected"))
        pics.none.clear(); pics.line.clear(); pics.busy = 0
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "plugin.hi" -> {
                val v = m.optJSONObject("pl")?.optString(PLUGIN).orEmpty().take(40)
                if (v != version) { version = v; if (v.isEmpty()) { others = emptyList(); sum = null; show() } else { look(); phone.connected() }; core.changed() }
            }
            "plugin" -> if (m.optString("p") == PLUGIN) {
                if (m.has("r")) asks.remove(m.optInt("r"))?.done?.let { done -> if (m.has("e")) done(null, m.optString("e").ifEmpty { "?" }) else done(m.opt("d").takeIf { it != JSONObject.NULL }, null) }
                else if (m.optString("op") == "players") m.optJSONObject("d")?.let(::take)
                else if (m.has("q")) {
                    val a = m.optJSONObject("d") ?: JSONObject()
                    val (d, e) = when (m.optString("op")) {
                        "ctl" -> { val e = phone.run(a); (if (e == null) JSONObject().put("ok", 1) else null) to e }
                        "queue" -> phone.part(a.optInt("at"), a.optInt("n", 100)) to null
                        "all" -> phone.all() to null
                        else -> null to "unknown"
                    }
                    core.send(if (e == null) msg("plugin", "p" to PLUGIN, "r" to m.opt("q"), "d" to d) else msg("plugin", "p" to PLUGIN, "r" to m.opt("q"), "e" to e))
                }
            }
            else -> return false
        }
        return true
    }

    private val again = Runnable { look() }
    // Asked while the page or the controls in the notifications want it.
    private fun look() {
        main.removeCallbacks(again)
        if (!ready) return
        if (!pageOpen && !notifOn) { ask("unwatch"); return }
        ask("state") { d, _ -> (d as? JSONObject)?.let(::take) }
        main.postDelayed(again, AGAIN_MS)
    }

    private fun take(d: JSONObject) {
        me = d.optString("me")
        val was = player
        others = d.optJSONArray("players").objs().map(::playerOf)
        d.optJSONObject("sum")?.let { s ->
            sum = Sum(s.optInt("rev"), s.optInt("songs"), s.optInt("films"), s.optInt("watching"), s.optInt("shows"), s.optInt("artists"), s.optInt("albums"), s.optBoolean("scan"),
                s.optJSONArray("lists").objs().map { Triple(it.optString("id"), it.str("name", 100), it.optInt("n")) }, s.optJSONArray("devs").objs().associate { it.optString("id") to it.str("name", 100) })
        }
        down.follow()
        // What we control went on on another computer: along with it.
        val mv = d.optJSONObject("moved")
        val n = mv?.optInt("n") ?: 0
        if (movedSeen >= 0 && n != movedSeen && mv != null && was?.dev == mv.optString("from") && players.any { it.dev == mv.optString("to") }) pick(mv.optString("to"))
        movedSeen = n
        show()
        core.changed()
    }
    fun nameOf(dev: String) = players.firstOrNull { it.dev == dev }?.name ?: sum?.devs?.get(dev) ?: tr("Another computer")

    private fun playerOf(o: JSONObject) = Player(
        o.optString("dev"), o.str("name", 100), o.optString("id"), o.optBoolean("playing"), o.optBoolean("wait"), o.optDouble("pos", 0.0), o.optDouble("len", 0.0), o.optInt("vol", 80),
        o.optBoolean("mix"), o.optString("rep", "off"), o.optInt("i"), o.optInt("n"), o.optJSONObject("row")?.let(::songOf), o.str("note", 200), o.optInt("q"),
    )
    fun songOf(o: JSONObject): Song {
        val film = o.optInt("v") == 1
        val ep = if (film && o.optString("sh").isNotEmpty()) listOf(o.str("sh", 200), if (o.optInt("en") > 0) "S${o.optInt("sn")} E${o.optInt("en")}" else "").filter { it.isNotEmpty() }.joinToString(" · ") else ""
        return Song(o.optString("i"), o.str("t", 300), ep.ifEmpty { o.str("a", 200) }, o.str("b", 200), o.optInt("c") == 1, film, o.optDouble("l", 0.0), o.optBoolean("on", true) || o.optString("i") in down, o.optInt("z") == 1, o.optInt("n"), o.optString("a"))
    }

    // ---- pictures: small ones for the list, one big for what plays; three asked for at a time ----

    val pics = Pics()
    inner class Pics {
        private val kept = object : LruCache<String, Bitmap>(12_000_000) { override fun sizeOf(key: String, value: Bitmap) = value.byteCount }
        val none = HashSet<String>()
        val line = ArrayDeque<Pair<String, Boolean>>()
        var busy = 0
        private fun key(id: String, big: Boolean) = if (big) "$id+" else id
        fun get(id: String, big: Boolean = false): Bitmap? = kept.get(key(id, big))
        // Wanted now: the last asked for comes first, as a list is scrolled.
        fun want(id: String, big: Boolean = false) {
            if (id.isEmpty() || (!ready && id !in down) || key(id, big) in none || get(id, big) != null || line.any { it.first == id && it.second == big }) return
            line.addFirst(id to big)
            while (line.size > 40) line.removeLast()
            next()
        }
        private fun next() {
            while (busy < 3 && line.isNotEmpty()) {
                val (id, big) = line.removeFirst()
                busy++
                val f = down.cover(id)
                if (id in down && (f.exists() || !ready)) { // kept with its song
                    core.bg.execute {
                        val bmp = runCatching { Bitmaps.decode(f.readBytes(), if (big) 640 else 200) }.getOrNull()
                        main.post { busy = maxOf(0, busy - 1); if (bmp != null) { kept.put(key(id, big), bmp); if (big) show(); core.changed() } else { none.add(key(id, big)); f.delete() }; next() }
                    }
                    continue
                }
                ask("pic", "id" to id, "big" to big) { d, e ->
                    busy = maxOf(0, busy - 1)
                    val b = (d as? JSONObject)?.optString("b").orEmpty()
                    if (b.isEmpty()) { if (e == null) none.add(key(id, big)); next() } else core.bg.execute {
                        val bmp = runCatching { Bitmaps.decode(Base64.decode(b, Base64.DEFAULT), if (big) 640 else 200) }.getOrNull()
                        main.post { if (bmp != null) { kept.put(key(id, big), bmp); if (big) show(); core.changed() } else none.add(key(id, big)); next() }
                    }
                }
            }
        }
    }

    // ---- in the notification shade ----

    private var session: MediaSession? = null
    private var shown: Player? = null
    private var volume: VolumeProvider? = null
    private var shownArt = false
    // What the library plays is shown by its own controls, not twice (PcMedia.kt).
    fun covers(title: String) = session != null && shown?.song?.title == title

    fun button(a: String) {
        when (a) {
            "toggle", "resume", "pause", "next", "prev" -> ctl(a)
        }
    }

    private fun show() {
        val p = player
        val nm = Notify.nm(core.ctx)
        // Paused: it stays, to go on from; gone once nothing is loaded.
        val own = p?.dev == LibraryPlayer.DEV // playing here: always shown, Android wants it, and no computer is needed
        if (p == null || p.id.isEmpty() || (!own && (p.song == null || !notifOn || !ready)) || (!p.playing && session == null)) {
            if (session == null) return
            runCatching { nm.cancel(ID) }
            session?.run { isActive = false; release() }
            session = null; shown = null; volume = null; last = null
            core.pcMedia.again()
            return
        }
        val song = p.song ?: Song(p.id, tr("Library"), p.note, "", false, false, 0.0, true, false, 0, "") // its title isn't here yet
        pics.want(if (song.pic) song.id else "", true)
        val art = if (song.pic) pics.get(song.id, true) else null
        if (session != null && p.same(shown) && (art != null) == shownArt) return
        val first = session == null
        val s = session ?: MediaSession(core.ctx, "TwinDesk library").also { ms ->
            ms.setCallback(object : MediaSession.Callback() {
                override fun onPlay() = ctl("resume")
                override fun onPause() = ctl("pause")
                override fun onStop() = ctl("pause")
                override fun onSkipToNext() = ctl("next")
                override fun onSkipToPrevious() = ctl("prev")
                override fun onSeekTo(pos: Long) = ctl("seek", "to" to pos / 1000.0)
            }, main)
            session = ms
        }
        if (own) { if (volume != null || first) { volume = null; s.setPlaybackToLocal(phone.attributes) } }
        else if (volume == null) volume = object : VolumeProvider(VOLUME_CONTROL_ABSOLUTE, STEPS, p.volume * STEPS / 100) {
            override fun onSetVolumeTo(v: Int) { currentVolume = v; ctl("vol", "to" to v * 100 / STEPS) }
            override fun onAdjustVolume(by: Int) { val v = (currentVolume + by).coerceIn(0, STEPS); if (by != 0 && v != currentVolume) onSetVolumeTo(v) }
        }.also { s.setPlaybackToRemote(it) } else if (shown?.volume != p.volume || shown?.dev != p.dev) volume?.currentVolume = p.volume * STEPS / 100
        shown = p; shownArt = art != null
        s.setMetadata(MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, song.title).putString(MediaMetadata.METADATA_KEY_ARTIST, song.who).putString(MediaMetadata.METADATA_KEY_ALBUM, song.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, if (p.length > 0) (p.length * 1000).toLong() else -1L)
            .apply { if (art != null) putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art) }.build())
        s.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
            .setState(if (!p.playing) PlaybackState.STATE_PAUSED else if (p.wait) PlaybackState.STATE_BUFFERING else PlaybackState.STATE_PLAYING, (p.pos * 1000).toLong(), if (p.playing && !p.wait) 1f else 0f).build())
        s.isActive = true
        nm.createNotificationChannel(NotificationChannel(CH, tr("Library"), NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        val act = { icon: Int, label: String, a: String, req: Int -> Notification.Action.Builder(Icon.createWithResource(core.ctx, icon), label, Notify.action(core.ctx, ActionReceiver.LIBRARY, req, a)).build() }
        val open = PendingIntent.getActivity(core.ctx, ID, Intent(core.ctx, MainActivity::class.java).putExtra("tab", "Library").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = Notification.Builder(core.ctx, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle(song.title).setContentText(song.who).setSubText(p.name)
            .setContentIntent(open).setOnlyAlertOnce(true).setShowWhen(false).setOngoing(p.playing).setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(act(android.R.drawable.ic_media_previous, tr("Previous"), "prev", 41))
            .addAction(if (p.playing) act(android.R.drawable.ic_media_pause, tr("Pause"), "pause", 42) else act(android.R.drawable.ic_media_play, tr("Play"), "resume", 42))
            .addAction(act(android.R.drawable.ic_media_next, tr("Next"), "next", 43))
            .setStyle(Notification.MediaStyle().setMediaSession(s.sessionToken).setShowActionsInCompactView(0, 1, 2))
        if (art != null) b.setLargeIcon(art)
        last = b.build()
        runCatching { nm.notify(ID, last) }
        if (first) core.pcMedia.again()
    }
    private var last: Notification? = null
    // For LibraryService, which has to show one at once.
    fun notification(): Notification = last ?: run {
        Notify.nm(core.ctx).createNotificationChannel(NotificationChannel(CH, tr("Library"), NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        Notification.Builder(core.ctx, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle(tr("Library")).build()
    }
}
