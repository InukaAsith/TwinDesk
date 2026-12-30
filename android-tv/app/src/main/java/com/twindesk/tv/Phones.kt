// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone on this TV: the phone app's Connect with Android, with this TV as the host (the phone's
// PeerServer, its pairing by code and its hello, as Peer.kt hosts another phone). The phone lists the
// TV from its beacon (ap, phost, tv) and connects; peer.info says caps tv and trackpad, so the phone
// shows only its trackpad (its Remote page) and Disconnect.
//
// The trackpad (both ways tv.*):
//   phone -> TV: tv.move {dx, dy} (dp on the phone), tv.click {long?}, tv.scroll {dx, dy} (dp),
//                tv.key {k: back | home | recents | up | down | left | right | ok}
//   TV -> phone: tv.state {input}: whether the cursor can work (TwinDesk TV on in Accessibility)
// InputService draws the pointer and taps where it is. Runs while discovery does (Tv.kt): the app is
// open, or a computer or a phone is connected.
package com.twindesk.tv

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.twindesk.android.PeerServer
import com.twindesk.android.Proto
import com.twindesk.android.ShareKey
import com.twindesk.android.hex
import com.twindesk.android.jsonArray
import com.twindesk.android.msg
import org.json.JSONObject
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket

class Phones(private val tv: Tv) : PeerServer.Handler {
    private val main = Handler(Looper.getMainLooper())
    private val prefs = tv.ctx.getSharedPreferences("phones", 0)
    val server = PeerServer(this)

    class PairReq(val ws: PeerServer.Ws, val id: String, val name: String, val commit: String, val nm: String) {
        @Volatile var nw = ""
        @Volatile var code = ""
        @Volatile var confirmed = false // the phone said the codes match
        @Volatile var allowed = false // and so did this TV
        val at = System.currentTimeMillis()
    }
    @Volatile var pairing: PairReq? = null; private set
    @Volatile private var ws: PeerServer.Ws? = null
    @Volatile var name = ""; private set
    @Volatile var id = ""; private set
    val connected get() = ws != null
    val port get() = if (server.running) server.port else 0

    private val myFp: String by lazy { runCatching { Proto.sha256(android.util.Base64.decode(ShareKey.cert(), android.util.Base64.NO_WRAP)).hex() }.getOrDefault("") }

    // ---- hosting ----

    fun start() {
        if (server.running) return
        if (!server.start()) Log.w("TwinDeskTV", "phones: can't host")
    }

    // Once a second while a phone is connected or pairing; nothing runs otherwise.
    private fun startTick() = main.post { main.removeCallbacks(tick); main.postDelayed(tick, 1000) }

    // Only when nothing needs it: no phone, no pairing.
    fun stop() {
        if (connected || pairing != null) return
        main.removeCallbacks(tick)
        server.stop()
    }

    private val tick: Runnable = object : Runnable {
        override fun run() {
            val now = System.currentTimeMillis()
            ws?.let { w -> if (now - w.lastRx > Proto.TIMEOUT_MS) { Log.i("TwinDeskTV", "phones: $name stopped answering"); w.close() } else w.send(msg(Proto.T.PING, "ts" to now).toString()) }
            pairing?.let { p -> if (now - p.at > 60_000) { pairing = null; fail(p.ws, Proto.E.PAIR_TIMEOUT, "Pairing timed out"); tv.changed() } }
            if (server.running && (connected || pairing != null)) main.postDelayed(this, 1000)
        }
    }

    // ---- paired phones ----

    private fun guests(): JSONObject = runCatching { JSONObject(prefs.getString("guests", "{}") ?: "{}") }.getOrDefault(JSONObject())
    private fun saveGuests(g: JSONObject) = prefs.edit().putString("guests", g.toString()).apply()
    fun paired(): List<Pair<String, String>> = guests().let { g -> g.keys().asSequence().map { it to (g.optJSONObject(it)?.optString("name") ?: "Phone") }.toList() }

    fun forget(phoneId: String) {
        if (id == phoneId && connected) { send(msg("peer.forget")); disconnect() }
        val g = guests(); g.remove(phoneId); saveGuests(g)
        tv.changed()
    }

    fun disconnect() {
        ws?.let { it.send(msg(Proto.T.BYE).toString()); it.close() }
    }

    fun send(m: JSONObject): Boolean = ws?.send(m.toString()) ?: false

    // ---- PeerServer.Handler ----

    override fun onOpen(ws: PeerServer.Ws) {}

    override fun onText(ws: PeerServer.Ws, text: String) {
        ws.lastRx = System.currentTimeMillis()
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return ws.close()
        val t = m.optString("t")
        if (ws === this.ws) {
            when (t) {
                Proto.T.PING -> ws.send(msg(Proto.T.PONG, "ts" to m.opt("ts")).toString())
                Proto.T.PONG -> Unit
                Proto.T.BYE -> ws.close()
                "peer.forget" -> main.post { val g = guests(); g.remove(id); saveGuests(g); disconnect(); tv.changed() }
                "tv.move", "tv.click", "tv.scroll", "tv.key" -> main.post { input(t, m) }
            }
            return
        }
        when (t) {
            Proto.T.PAIR_START -> pairStart(ws, m)
            Proto.T.PAIR_REVEAL -> pairing?.takeIf { it.ws === ws }?.let { p ->
                val nonce = m.optString("nonce")
                if (p.nw.isNotEmpty() || !Regex("^[0-9a-f]{32}$").matches(nonce) || Proto.commitOf(nonce) != p.commit) { pairing = null; fail(ws, Proto.E.PAIR_REFUSED, "Nonce does not match"); tv.changed(); return }
                p.nw = nonce
                p.code = Proto.sasCode(myFp, p.nw, p.nm)
                tv.changed()
                tv.bringUp()
            }
            Proto.T.PAIR_CONFIRM -> pairing?.takeIf { it.ws === ws && it.code.isNotEmpty() }?.let { it.confirmed = true; finishPair() }
            Proto.T.PAIR_CANCEL -> { if (pairing?.ws === ws) { pairing = null; tv.changed() }; ws.close() }
            Proto.T.HELLO -> hello(ws, m)
            else -> fail(ws, "bad_message", "\"$t\" before welcome")
        }
    }

    override fun onClose(ws: PeerServer.Ws) {
        if (pairing?.ws === ws) { pairing = null; tv.changed() }
        if (ws === this.ws) {
            this.ws = null
            Log.i("TwinDeskTV", "phones: $name left")
            main.post { InputService.running?.trackpadEnd(); tv.phoneChanged() }
        }
    }

    // Nothing over HTTPS yet (the phone's files and screen come later).
    override fun onRequest(method: String, path: String, headers: Map<String, String>, body: InputStream, out: OutputStream, sock: Socket) {
        PeerServer.respond(out, 404)
    }

    private fun fail(ws: PeerServer.Ws, code: String, why: String) {
        ws.send(msg(Proto.T.ERROR, "code" to code, "message" to why).toString())
        ws.close()
    }

    // ---- pairing, as the phone hosts another (Peer.kt) ----

    private fun pairStart(ws: PeerServer.Ws, m: JSONObject) {
        val p = pairing
        if (p != null && p.ws !== ws) return fail(ws, Proto.E.BUSY, "Another pairing is in progress")
        if (m.optInt("v") != Proto.VERSION) return fail(ws, Proto.E.VERSION_MISMATCH, "Different TwinDesk version")
        val pid = m.optString("id")
        val commit = m.optString("commit")
        if (pid.isEmpty() || !Regex("^[0-9a-f]{64}$").matches(commit)) return fail(ws, "bad_message", "pair.start needs id and commit")
        val nm = Proto.randomHex(16)
        pairing = PairReq(ws, pid.take(64), m.optString("name").take(64).ifEmpty { "Phone" }, commit, nm)
        startTick()
        ws.send(msg(Proto.T.PAIR_NONCE, "nonce" to nm, "os" to Proto.OS).toString())
        tv.changed()
    }

    // The codes match (this TV's button), or Cancel.
    fun respondPair(allow: Boolean) {
        val p = pairing ?: return
        if (!allow) { pairing = null; fail(p.ws, Proto.E.PAIR_REFUSED, "Refused"); tv.changed(); return }
        if (p.code.isEmpty()) return
        p.allowed = true
        finishPair()
    }

    private fun finishPair() {
        val p = pairing ?: return
        tv.changed()
        if (!p.confirmed || !p.allowed) return
        val token = Proto.randomHex(32)
        val g = guests()
        g.put(p.id, JSONObject().put("name", p.name).put("tokenHash", Proto.sha256(token.toByteArray()).hex()).put("at", System.currentTimeMillis()))
        saveGuests(g)
        p.ws.send(msg(Proto.T.PAIR_OK, "token" to token, "macId" to tv.store.deviceId, "macName" to tv.store.deviceName, "os" to Proto.OS).toString())
        pairing = null
        Log.i("TwinDeskTV", "phones: paired with ${p.name}")
        tv.changed()
    }

    private fun hello(ws: PeerServer.Ws, m: JSONObject) {
        if (m.optInt("v") != Proto.VERSION) return fail(ws, Proto.E.VERSION_MISMATCH, "Different TwinDesk version")
        val pid = m.optString("id")
        val e = guests().optJSONObject(pid)
        val token = m.optString("token")
        if (e == null || token.isEmpty() || !java.security.MessageDigest.isEqual(Proto.sha256(token.toByteArray()).hex().toByteArray(), e.optString("tokenHash").toByteArray())) {
            return fail(ws, Proto.E.BAD_TOKEN, "Not paired with this TV")
        }
        // One phone at a time: a second one replaces the first.
        this.ws?.let { old -> if (old !== ws) { old.send(msg(Proto.T.ERROR, "code" to Proto.E.REPLACED, "message" to "Another phone connected").toString()); old.close() } }
        this.ws = ws
        startTick()
        id = pid
        name = m.optString("name").take(64).ifEmpty { e.optString("name") }
        e.put("name", name); val g = guests(); g.put(pid, e); saveGuests(g)
        ws.send(msg(Proto.T.WELCOME, "v" to Proto.VERSION, "macId" to tv.store.deviceId, "macName" to tv.store.deviceName, "os" to Proto.OS).toString())
        ws.send(msg("peer.key", "key" to Proto.randomHex(16)).toString())
        ws.send(msg("peer.info", "model" to Build.MODEL, "os" to Proto.OS, "caps" to jsonArray(listOf("tv", "trackpad"))).toString())
        Log.i("TwinDeskTV", "phones: $name connected")
        main.post { inputState(); tv.phoneChanged() }
    }

    // ---- the trackpad ----

    fun inputState() { send(msg("tv.state", "input" to (InputService.running != null))) }

    private fun input(t: String, m: JSONObject) {
        val s = InputService.running ?: return inputState()
        when (t) {
            "tv.move" -> s.nudge(m.optDouble("dx", 0.0).toFloat(), m.optDouble("dy", 0.0).toFloat())
            "tv.click" -> s.clickHere(m.optBoolean("long"))
            "tv.scroll" -> s.scrollHere(m.optDouble("dx", 0.0).toFloat(), m.optDouble("dy", 0.0).toFloat())
            "tv.key" -> s.press(m.optString("k"))
        }
    }
}
