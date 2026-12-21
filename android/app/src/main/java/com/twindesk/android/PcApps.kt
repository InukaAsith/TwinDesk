// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's apps on this phone (the Apps page): list them, open one, and each of its windows
// opens here in a window of its own (AppWindowActivity, its own task, so it sits in Recents and in
// split screen or a desktop window like any app). An app can also be pinned to the home screen.
// The computer already sends app windows to another computer this way (mac/appsend.js,
// windows/pcapps.js, linux/pcapps.js), so the phone speaks the same messages as that viewer:
//   papps.list → papps.result {apps: [{id, name, icon}]}    papp.launch {id} → papp.launched {id, ok, why?}
//   papp.windows {windows: [{wid, id, title, w, h, scale, popup?, owner?, x?, y?}]}
//   papp.policy {accept}: windows are streamed only while it is true (while a window is open here)
//   papp.focus / papp.close / papp.size {wid, …}
//   each window: rtc2.offer {session, sdp, kind: 'window', wid, win: 'send'}; answered rtc2.answer /
//   rtc2.ice with win: 'view'; rtc2.stop ends it. Input is the viewer's in.* with the window's wid.
// viewer.html plays each window unchanged: rtc2.* become rtc.* / stream.stop on the way in, and back.
package com.twindesk.android

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.SystemClock
import android.util.Base64
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

class PcApps(core: Core) : Feature(core) {
    class App(val id: String, val name: String, val icon: String)
    class Win(val wid: Long, val id: String, val title: String, val w: Int, val h: Int, val scale: Double,
              val popup: Boolean, val owner: Long, val x: Int, val y: Int, val maxW: Int, val maxH: Int)

    // A window shown here: AppWindowActivity's viewer page for that wid (popups go to their owner's).
    interface View {
        fun deliver(wid: Long, m: JSONObject) // a message for the page of that window
        fun windows(list: List<Win>) // papp.windows changed (gone: finish; popups: placed over the owner)
    }

    @Volatile var apps: List<App> = emptyList(); private set
    @Volatile var loading = false; private set
    @Volatile var message = ""; private set // why the list is empty or an app didn't open
    @Volatile var windows: List<Win> = emptyList(); private set
    @Volatile var asked = false; private set // papps.list sent this session

    private val views = ConcurrentHashMap<Long, View>() // owner wid -> its window here
    private val sessions = HashMap<Long, Long>() // rtc2 session -> wid
    private val pending = HashMap<Long, MutableList<JSONObject>>() // wid -> what came before its page
    private val opening = HashMap<String, Long>() // app id -> when papp.launch went (its new windows open here)
    private var accepting = false
    private var launchAfterConnect: Pair<String, Long>? = null // (hostId|appId, until) from a home-screen pin

    private val ctx: Context get() = core.ctx

    fun app(id: String): App? = apps.firstOrNull { it.id == id }

    // ---- what the page and the activities do ----

    fun refresh() {
        if (core.host == null) return
        asked = true
        loading = core.send(msg(Proto.T.PAPPS_LIST))
        core.changed()
    }

    fun launch(id: String) {
        if (core.host == null) return
        message = ""
        opening[id] = SystemClock.elapsedRealtime()
        policy()
        // A window of it already here: to the front (the computer focuses it too).
        windows.firstOrNull { it.id == id && !it.popup }?.let { open(it) }
        core.send(msg(Proto.T.PAPP_LAUNCH, "id" to id))
        core.changed()
    }

    // An open window of the computer, here (its own task; the same one again if it is open).
    fun open(w: Win) {
        val i = Intent(ctx, AppWindowActivity::class.java)
            .setData(Uri.parse("twindesk-window://${core.host?.id ?: "pc"}/${w.wid}"))
            .putExtra("wid", w.wid)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NEW_DOCUMENT)
        runCatching { ctx.startActivity(i) }
    }

    fun attach(wid: Long, v: View) {
        views[wid] = v
        policy()
        v.windows(windows)
        pending.remove(wid)?.forEach { v.deliver(wid, it) }
        // Popups that came first.
        for (w in windows) if (w.popup && w.owner == wid) pending.remove(w.wid)?.forEach { v.deliver(w.wid, it) }
        if (!accepting) policy()
    }

    fun detach(wid: Long, v: View) {
        if (views[wid] === v) views.remove(wid)
        policy()
    }

    fun focus(wid: Long) { if (core.host != null) core.send(msg(Proto.T.PAPP_FOCUS, "wid" to wid)) }
    fun close(wid: Long) { if (core.host != null) core.send(msg(Proto.T.PAPP_CLOSE, "wid" to wid)) }

    // The computer's window sized to this phone's (w, h in the computer's physical pixels).
    fun size(wid: Long, w: Int, h: Int) {
        if (core.host != null && w >= 50 && h >= 50) core.send(msg(Proto.T.PAPP_SIZE, "wid" to wid, "w" to w, "h" to h))
    }

    // What a window's page sends: its answer and candidates as the viewer of that window, its input at it.
    fun fromPage(wid: Long, m: JSONObject) {
        when (val t = m.optString("t")) {
            "rtc.answer", "rtc.ice" -> {
                val out = JSONObject(m.toString()).put("t", if (t == "rtc.answer") Proto.T.RTC2_ANSWER else Proto.T.RTC2_ICE).put("win", "view")
                core.send(out)
            }
            else -> if (t.startsWith("in.") && t != "in.tc") core.send(m.put("wid", wid))
        }
    }

    // ---- home screen (Android only) ----

    fun canPin(): Boolean = ShortcutManagerCompat.isRequestPinShortcutSupported(ctx)

    fun pin(a: App): Boolean {
        val h = core.host ?: return false
        val icon = decodeIcon(a.icon)?.let { IconCompat.createWithBitmap(it) } ?: IconCompat.createWithResource(ctx, R.mipmap.ic_launcher)
        val intent = Intent(ctx, PcAppShortcutActivity::class.java).setAction(PcAppShortcutActivity.ACTION)
            .putExtra("host", h.id).putExtra("hostName", h.name).putExtra("app", a.id).putExtra("name", a.name)
            .putExtra("sig", sign(h.id, a.id))
        val s = ShortcutInfoCompat.Builder(ctx, "pcapp-" + Integer.toHexString((h.id + "\u0000" + a.id).hashCode()))
            .setShortLabel(a.name.take(24).ifBlank { a.id.take(24) })
            .setLongLabel(tr("{app} on {name}", "app" to a.name, "name" to h.name))
            .setIcon(icon)
            .setIntent(intent)
            .build()
        return runCatching { ShortcutManagerCompat.requestPinShortcut(ctx, s, null) }.getOrDefault(false)
    }

    // Pins are exported (the launcher starts them): only one this app made opens anything (an HMAC with a key kept here).
    fun sign(hostId: String, appId: String): String {
        val prefs = ctx.getSharedPreferences("pcapps", Context.MODE_PRIVATE)
        val key = prefs.getString("pinKey", null) ?: ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
            .let { Base64.encodeToString(it, Base64.NO_WRAP) }.also { prefs.edit().putString("pinKey", it).apply() }
        val mac = javax.crypto.Mac.getInstance("HmacSHA256")
        mac.init(javax.crypto.spec.SecretKeySpec(Base64.decode(key, Base64.NO_WRAP), "HmacSHA256"))
        return Base64.encodeToString(mac.doFinal("$hostId\u0000$appId".toByteArray()), Base64.NO_WRAP)
    }

    fun signed(hostId: String, appId: String, sig: String): Boolean =
        java.security.MessageDigest.isEqual(sign(hostId, appId).toByteArray(), sig.toByteArray())

    // A pin was tapped: open the app now, or once this computer is connected.
    fun openFromShortcut(hostId: String, appId: String): String? {
        val h = core.host
        if (h != null && h.id == hostId) { launch(appId); return null }
        val paired = core.hosts().firstOrNull { it.id == hostId } ?: return tr("That computer isn’t paired with this phone any more.")
        launchAfterConnect = "$hostId|$appId" to SystemClock.elapsedRealtime() + 45_000
        core.connect(paired)
        return tr("Connecting to {name}…", "name" to paired.name)
    }

    // ---- the link ----

    override fun onWelcome(host: Host) {
        clear()
        val l = launchAfterConnect
        launchAfterConnect = null
        if (l != null && SystemClock.elapsedRealtime() < l.second) {
            val (hid, app) = l.first.split('|', limit = 2).let { it[0] to it.getOrElse(1) { "" } }
            if (hid == host.id && app.isNotEmpty()) launch(app)
        }
    }

    override fun onClosed() {
        clear()
        for ((wid, v) in views) v.deliver(wid, msg("stream.stop"))
        for (v in views.values.toSet()) v.windows(emptyList())
    }

    private fun clear() {
        apps = emptyList(); loading = false; message = ""; windows = emptyList(); asked = false
        sessions.clear(); pending.clear(); opening.clear(); accepting = false
    }

    // Streamed only while a window is open here or one is opening.
    private fun policy() {
        val now = SystemClock.elapsedRealtime()
        opening.entries.removeAll { now - it.value > 30_000 }
        val want = views.isNotEmpty() || opening.isNotEmpty()
        if (want == accepting || core.host == null) return
        accepting = want
        core.send(msg(Proto.T.PAPP_POLICY, "accept" to want))
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.PAPPS_RESULT -> {
                val arr = m.optJSONArray("apps")
                apps = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
                    val a = arr!!.optJSONObject(i) ?: return@mapNotNull null
                    val id = a.optString("id")
                    if (id.isEmpty() || id.length > 1024) null else App(id, a.optString("name").take(120).ifBlank { id }, a.optString("icon"))
                }.sortedBy { it.name.lowercase() }
                loading = false
                message = if (apps.isEmpty()) tr("{name} doesn’t share its apps. In TwinDesk on {name}, turn on Remote › Share apps.", "name" to (core.host?.name ?: tr("the computer"))) else ""
                core.changed()
            }
            Proto.T.PAPP_LAUNCHED -> {
                if (!m.optBoolean("ok")) {
                    opening.remove(m.optString("id"))
                    message = m.optString("why").ifBlank { tr("Couldn’t open {app}.", "app" to (app(m.optString("id"))?.name ?: "")) }
                    policy()
                    core.changed()
                }
            }
            Proto.T.PAPP_WINDOWS -> onWindows(m)
            Proto.T.RTC2_OFFER, Proto.T.RTC2_ICE, Proto.T.RTC2_STOP -> return onRtc(t, m)
            else -> return false
        }
        return true
    }

    private fun onWindows(m: JSONObject) {
        val arr = m.optJSONArray("windows")
        val before = windows.map { it.wid }.toSet()
        windows = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            val w = arr!!.optJSONObject(i) ?: return@mapNotNull null
            if (!w.has("wid")) return@mapNotNull null
            Win(w.optLong("wid"), w.optString("id"), w.optString("title").take(200), w.optInt("w"), w.optInt("h"),
                w.optDouble("scale", 1.0).takeIf { it.isFinite() && it > 0 } ?: 1.0, w.optBoolean("popup"),
                w.optLong("owner", -1), w.optInt("x"), w.optInt("y"), w.optInt("maxW"), w.optInt("maxH"))
        }
        val now = SystemClock.elapsedRealtime()
        // New windows of an app opened from here open here (its first one, a dialog, a second document).
        for (w in windows) if (!w.popup && w.wid !in before && opening[w.id]?.let { now - it < 30_000 } == true && !views.containsKey(w.wid)) open(w)
        for (v in views.values.toSet()) v.windows(windows)
        pending.keys.retainAll(windows.map { it.wid }.toSet())
        policy()
        core.changed()
    }

    private fun ownerOf(wid: Long): Long = windows.firstOrNull { it.wid == wid }?.let { if (it.popup) it.owner else it.wid } ?: wid

    private fun onRtc(t: String, m: JSONObject): Boolean {
        // The computer's screen to this phone has no win (Screen, Web.kt); only app windows carry it.
        if (m.optString("win") != "send" && !(t == Proto.T.RTC2_OFFER && m.optString("kind") == "window")) return false
        val session = m.optLong("session", -1)
        val wid = if (t == Proto.T.RTC2_OFFER) m.optLong("wid", -1).also { if (it >= 0) sessions[session] = it } else sessions[session] ?: -1
        if (wid < 0) return true
        if (t == Proto.T.RTC2_STOP) sessions.remove(session)
        val out = when (t) {
            Proto.T.RTC2_OFFER -> JSONObject(m.toString()).put("t", "rtc.offer").apply { remove("win"); remove("kind") }
            Proto.T.RTC2_ICE -> JSONObject(m.toString()).put("t", "rtc.ice").apply { remove("win") }
            else -> msg("stream.stop", "session" to session)
        }
        val v = views[ownerOf(wid)]
        if (v != null) v.deliver(wid, out)
        else pending.getOrPut(wid) { mutableListOf() }.apply { if (t == Proto.T.RTC2_OFFER) clear(); if (size < 64) add(out) }
        return true
    }

    companion object {
        // An icon as papps.result sends it: a data: URL (PNG), or bare base64.
        fun decodeIcon(s: String): Bitmap? {
            if (s.isEmpty() || s.length > 2_000_000) return null
            val b64 = if (s.startsWith("data:")) s.substringAfter("base64,", "") else s
            return runCatching { Base64.decode(b64, Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) } }.getOrNull()
        }
    }
}
