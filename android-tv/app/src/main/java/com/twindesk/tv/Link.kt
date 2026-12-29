// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TV's side of the session, as the phone app's Link.kt without Bluetooth, the cable or resume: a WSS
// client with the computer's certificate pinned, pairing as the initiator (the TV shows the 6-digit code,
// the computer the same), hello as a phone (os android), pings, and quiet links (shared/quiet.js): while
// nothing plays or moves here and the computer is idle too, one ping every five minutes instead of every second.
package com.twindesk.tv

import android.util.Log
import com.twindesk.android.Proto
import com.twindesk.android.hex
import com.twindesk.android.msg
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

private const val QUIET_IDLE = "idle"
private const val QUIET_ACTIVE_MS = 15000L
private const val QUIET_PING_MS = 5 * 60 * 1000L
private const val QUIET_TIMEOUT_MS = 11 * 60 * 1000L

data class PairState(
    val phase: String, // connecting | starting | code | waiting | failed
    val address: String,
    val port: Int,
    val name: String,
    val code: String = "",
    val error: String = "",
)

class Link(private val store: Store, private val events: Events) {
    interface Events {
        fun onChange()
        fun onWelcome(host: Host)
        fun onMessage(m: JSONObject)
        fun onClosed(host: Host, code: String?)
    }

    @Volatile var state = "idle"; private set // idle | connecting | connected | failed
    @Volatile var message = ""; private set
    @Volatile var pair: PairState? = null; private set
    @Volatile var host: Host? = null; private set
    @Volatile var rttMs: Long? = null; private set
    val connected get() = state == "connected"

    private val exec = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "tv-link").apply { isDaemon = true } }
    @Volatile private var ws: WebSocket? = null
    private var mode = "" // session | pair
    private var nw = ""
    @Volatile private var seenFp = ""
    private var lastRx = 0L
    private var lastCode: String? = null
    private var pinger: ScheduledFuture<*>? = null
    private var helloTimer: ScheduledFuture<*>? = null
    private var helloSent = false
    @Volatile private var parting = false
    @Volatile var fxToken = ""; private set // fast files (Files.kt): welcome {fx}
    @Volatile private var endpoint: Pair<String, Int>? = null

    // Quiet links.
    @Volatile var busyHere: () -> Boolean = { false }
    @Volatile private var peerIdle = false
    @Volatile private var saidIdle = false
    @Volatile private var lastUse = 0L
    @Volatile private var wokeAt = 0L
    @Volatile private var quietSince = 0L
    private var quietPing = 0L
    private var quietEnd = 0L
    @Volatile private var probeAt = 0L
    private var probed = false

    private fun run(block: () -> Unit) = exec.execute { try { block() } catch (e: Exception) { Log.e("TwinDeskTV", "link", e) } }

    fun wake() { wokeAt = System.currentTimeMillis(); if (pinger != null) run { beat() } }
    fun nudge() { if (pinger != null) run { if (connected) sayIdle(System.currentTimeMillis()) } }

    fun connect(h: Host) = run {
        parting = false
        if (ws != null && host?.id == h.id && (state == "connecting" || state == "connected")) return@run
        closeSocket()
        pair = null
        host = h
        open("session", h.address, h.port, h.fp)
        setState("connecting", "")
    }

    fun disconnect() {
        parting = true
        run {
            if (connected || helloSent) raw(msg(Proto.T.BYE))
            closeSocket()
            setState("idle", "")
        }
    }

    fun startPairing(address: String, port: Int, name: String) = run {
        parting = false
        closeSocket()
        host = null
        pair = PairState("connecting", address, port, name)
        open("pair", address, port, null)
        events.onChange()
    }

    fun confirmCode() = run {
        val p = pair ?: return@run
        if (p.phase != "code" || mode != "pair") return@run
        raw(msg(Proto.T.PAIR_CONFIRM))
        pair = p.copy(phase = "waiting")
        events.onChange()
    }

    fun cancelPairing() = run {
        val p = pair ?: return@run
        if (mode == "pair" && p.phase != "failed") raw(msg(Proto.T.PAIR_CANCEL))
        pair = null
        if (mode == "pair") closeSocket()
        events.onChange()
    }

    fun send(m: JSONObject): Boolean {
        val w = ws ?: return false
        if (!connected) return false
        if (quietSince != 0L && probeAt == 0L) probeAt = System.currentTimeMillis()
        return w.send(m.toString())
    }

    fun queued(): Long = ws?.queueSize() ?: 0

    // The session's address and port, and an HTTPS client pinned to it (fast files).
    fun endpoint(): Pair<String, Int>? = if (connected) endpoint else null
    fun https(): OkHttpClient? = host?.fp?.let { client(it).newBuilder().readTimeout(30, TimeUnit.SECONDS).writeTimeout(30, TimeUnit.SECONDS).build() }
    fun httpsStream(): OkHttpClient? = host?.fp?.let { client(it).newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).writeTimeout(30, TimeUnit.SECONDS).build() }

    // ---- socket ----

    private fun open(m: String, address: String, port: Int, pinFp: String?) {
        mode = m
        nw = ""
        seenFp = ""
        lastCode = null
        endpoint = address to port
        val h = if (address.contains(':')) "[$address]" else address
        ws = client(pinFp).newWebSocket(Request.Builder().url("wss://$h:$port").build(), Listener())
    }

    // One set of threads for every connection, and one client for each pinned computer: retries and files used
    // to make their own each time. No connection is kept for later (each file opens its own, as before):
    // that's the 0. The minutes are also how often it looks again while one is in use, so never a short time.
    private val base by lazy {
        OkHttpClient.Builder()
            .dispatcher(Dispatcher().apply { maxRequestsPerHost = 64 }) // a session counts as a request while it lasts
            .connectionPool(ConnectionPool(0, 5, TimeUnit.MINUTES))
            .build()
    }
    private var pinned: Pair<String, OkHttpClient>? = null

    @Synchronized private fun client(pinFp: String?): OkHttpClient {
        pinned?.let { (fp, c) -> if (fp == pinFp) return c }
        return newClient(pinFp).also { if (pinFp != null) pinned = pinFp to it }
    }

    private fun newClient(pinFp: String?): OkHttpClient {
        val trust = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
            override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String?) {
                val fp = Proto.sha256(chain[0].encoded).hex()
                seenFp = fp
                if (pinFp != null && fp != pinFp) throw CertificateException("identity changed")
            }
            override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
        }
        val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        return base.newBuilder()
            .sslSocketFactory(ssl.socketFactory, trust)
            .hostnameVerifier { _, _ -> true }
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()
    }

    private inner class Listener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) = run { if (webSocket === ws) onOpen() }
        override fun onMessage(webSocket: WebSocket, text: String) = run { if (webSocket === ws) onText(text) }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = run {
            webSocket.close(1000, null)
            if (webSocket === ws) onClose(null)
        }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = run { if (webSocket === ws) onClose(null) }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = run {
            if (webSocket !== ws) return@run
            onClose(if (generateSequence(t) { it.cause }.any { it is CertificateException }) "identity" else t.message ?: "failed")
        }
    }

    private fun onOpen() {
        lastRx = System.currentTimeMillis()
        if (mode == "pair") {
            nw = Proto.randomHex(16)
            raw(msg(Proto.T.PAIR_START, "v" to Proto.VERSION, "id" to store.deviceId, "name" to store.deviceName, "os" to Proto.OS, "commit" to Proto.commitOf(nw), "tv" to 1))
            pair = pair?.copy(phase = "starting")
            events.onChange()
            return
        }
        hello()
    }

    private fun hello() {
        val h = host ?: return
        raw(msg(Proto.T.HELLO, "v" to Proto.VERSION, "id" to store.deviceId, "name" to store.deviceName, "os" to Proto.OS, "token" to h.token, "fx" to 1, "tv" to 1))
        helloSent = true
        helloTimer?.cancel(false)
        helloTimer = exec.schedule({ if (state != "connected") { message = "No answer"; ws?.cancel() } }, Proto.TIMEOUT_MS, TimeUnit.MILLISECONDS)
    }

    private fun onText(text: String) {
        val m = runCatching { JSONObject(text) }.getOrNull() ?: return
        lastRx = System.currentTimeMillis()
        when (m.optString("t")) {
            Proto.T.PAIR_NONCE -> return onNonce(m)
            Proto.T.PAIR_OK -> return onPairOk(m)
            Proto.T.PAIR_CANCEL -> return pairFailed("Pairing was cancelled on the computer.")
            Proto.T.WELCOME -> return onWelcome(m)
            Proto.T.ERROR -> return onError(m)
            Proto.T.PING -> { if (connected) raw(msg(Proto.T.PONG, "ts" to m.opt("ts"))); return }
            Proto.T.PONG -> { if (m.has("ts")) rttMs = maxOf(0, System.currentTimeMillis() - m.optLong("ts")); return }
            QUIET_IDLE -> { if (connected) { val was = peerIdle; peerIdle = m.optBoolean("on"); if (was != peerIdle) nudge() }; return }
        }
        if (connected) events.onMessage(m)
    }

    private fun onNonce(m: JSONObject) {
        val p = pair ?: return
        val nonce = m.optString("nonce")
        if (mode != "pair" || nw.isEmpty() || !Regex("^[0-9a-f]{32,128}$").matches(nonce) || nonce.length % 2 != 0) {
            return pairFailed("The computer sent an invalid pairing response.")
        }
        raw(msg(Proto.T.PAIR_REVEAL, "nonce" to nw))
        pair = p.copy(phase = "code", code = Proto.sasCode(seenFp, nw, nonce))
        events.onChange()
    }

    private fun onPairOk(m: JSONObject) {
        val p = pair ?: return
        if (mode != "pair" || p.phase != "waiting") return
        val token = m.optString("token")
        val id = m.optString("macId")
        if (token.isEmpty() || id.isEmpty()) return pairFailed("The computer sent an invalid pairing response.")
        val h = Host(id, m.optString("macName").take(64).ifEmpty { p.name }, m.optString("os", "mac"), p.address, p.port, seenFp, token)
        store.putHost(h)
        pair = null
        mode = "session"
        host = h
        setState("connecting", "")
        hello()
    }

    private fun onWelcome(m: JSONObject) {
        if (mode != "session" || connected) return
        helloTimer?.cancel(false)
        val h = host ?: return
        if (parting) { raw(msg(Proto.T.BYE)); ws?.close(1000, null); return }
        m.optString("macName").takeIf { it.isNotEmpty() }?.let { h.name = it.take(64) }
        store.putHost(h)
        rttMs = null
        fxToken = m.optString("fx").takeIf { Regex("^[0-9a-f]{32}$").matches(it) } ?: ""
        peerIdle = false
        saidIdle = false
        quietSince = 0L
        quietEnd = 0L
        probeAt = 0L
        probed = false
        lastUse = System.currentTimeMillis()
        pinger = exec.scheduleWithFixedDelay({ beat() }, Proto.PING_MS, Proto.PING_MS, TimeUnit.MILLISECONDS)
        setState("connected", "")
        events.onWelcome(h)
    }

    private fun idleHere(now: Long) = !runCatching { busyHere() }.getOrDefault(true) && now - maxOf(lastUse, wokeAt) >= QUIET_ACTIVE_MS

    private fun sayIdle(now: Long): Boolean {
        val mine = idleHere(now)
        if (mine != saidIdle) ws?.let { w -> if (w.send(msg(QUIET_IDLE, "on" to mine).toString())) saidIdle = mine }
        return mine
    }

    private fun beat() {
        if (!connected) return
        val w = ws ?: return
        val now = System.currentTimeMillis()
        val quietNow = sayIdle(now) && peerIdle
        if (quietNow && quietSince == 0L) quietSince = now
        if (!quietNow && quietSince != 0L) { quietSince = 0L; quietEnd = now; probeAt = 0L; probed = false }
        val rx = maxOf(lastRx, quietEnd)
        if (quietNow) {
            if (probeAt != 0L) { // something went out while quiet: is anyone there?
                if (rx >= probeAt) { probeAt = 0L; probed = false }
                else if (!probed) { probed = true; quietPing = now; w.send(msg(Proto.T.PING, "ts" to now).toString()); return }
                else if (now - probeAt > Proto.TIMEOUT_MS) { message = "Not responding"; w.cancel(); return }
                else return
            }
            if (now - rx > QUIET_TIMEOUT_MS) { message = "Not responding"; w.cancel() }
            else if (now - maxOf(quietPing, quietSince) >= QUIET_PING_MS) { quietPing = now; w.send(msg(Proto.T.PING, "ts" to now).toString()) }
            return
        }
        if (now - rx > Proto.TIMEOUT_MS) { message = "Not responding"; w.cancel() }
        else w.send(msg(Proto.T.PING, "ts" to now).toString())
    }

    private fun onError(m: JSONObject) {
        val code = m.optString("code")
        lastCode = code
        if (mode == "pair") return pairFailed(when (code) {
            Proto.E.PAIR_REFUSED -> "Pairing was refused."
            Proto.E.PAIR_TIMEOUT -> "Pairing timed out."
            Proto.E.BUSY -> "That computer is busy pairing with another device."
            Proto.E.VERSION_MISMATCH -> "That computer runs a different version of TwinDesk. Update both devices."
            else -> "Pairing failed ($code)."
        })
        val name = host?.name ?: "The computer"
        message = when (code) {
            Proto.E.BAD_TOKEN -> "$name forgot this TV. Pair again."
            Proto.E.BUSY -> m.optString("message").ifEmpty { "Busy with another device" }
            Proto.E.REPLACED -> m.optString("message").ifEmpty { "Another device connected" }
            Proto.E.RELEASED -> "Disconnected from $name"
            Proto.E.ASLEEP -> "$name is asleep"
            else -> "Closed ($code)"
        }
        if (code == Proto.E.BAD_TOKEN) host?.let { store.forgetHost(it.id) }
    }

    private fun pairFailed(error: String) {
        val p = pair ?: return
        pair = p.copy(phase = "failed", error = error, code = "")
        closeSocket()
        events.onChange()
    }

    private fun onClose(failure: String?) {
        pinger?.cancel(false)
        pinger = null
        helloTimer?.cancel(false)
        helloSent = false
        ws = null
        fxToken = ""
        quietSince = 0L
        if (mode == "pair") {
            val p = pair
            if (p != null && p.phase != "failed") pairFailed(if (p.phase == "connecting") "Couldn’t connect to ${p.address}${failure?.let { " ($it)" } ?: ""}." else "The connection closed.")
            return
        }
        val was = state
        if (failure == "identity") setState("failed", "${host?.name ?: "The computer"} looks different now. Forget it and pair again.")
        else {
            if (message.isEmpty() && failure != null) message = failure
            setState(if (was == "connected" || was == "connecting") "idle" else was, message)
        }
        host?.let { events.onClosed(it, lastCode) }
    }

    private fun closeSocket() {
        pinger?.cancel(false)
        pinger = null
        helloTimer?.cancel(false)
        helloSent = false
        val w = ws
        ws = null
        fxToken = ""
        val wasConnected = connected
        if (wasConnected) state = "idle"
        w?.close(1000, null)
        if (wasConnected) host?.let { events.onClosed(it, "local") }
    }

    private fun raw(m: JSONObject) { ws?.send(m.toString()) }

    private fun setState(s: String, msg: String) {
        state = s
        message = msg
        events.onChange()
    }
}
