// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TV app's one object: discovery, the session (Link) and what it carries (Screen, Sound, Files, the
// cursor and keyboard through InputService). To the computers this is a phone (os android) that says
// caps ['tv'] in phone.info: they show it as a TV with only these pages (shared/ui/ui-kinds.js).
//   Nothing runs while it isn't used: discovery only while the app is on screen or a session is up, the
//   foreground service (TvService) only while connected, and a quiet session pings every five minutes.
package com.twindesk.tv

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.WindowManager
import com.twindesk.android.Proto
import com.twindesk.android.jsonArray
import com.twindesk.android.msg
import org.json.JSONObject

class Tv private constructor(val ctx: Context) : Link.Events {
    companion object {
        @SuppressLint("StaticFieldLeak") @Volatile private var one: Tv? = null
        fun get(c: Context): Tv = one ?: synchronized(this) { one ?: Tv(c.applicationContext).also { one = it } }
        private const val RETRY_MS = 3000L
        private const val RECONNECT_MS = 90_000L
        private const val BOOT_RECONNECT_MS = 180_000L
    }

    private val main = Handler(Looper.getMainLooper())
    val store = Store(ctx)
    val link = Link(store, this)
    val screen = Screen(this)
    val mirror = TvMirror(this)
    val sound = Sound(this)
    val camera = Camera(this)
    val files = Files(this)
    val phones = Phones(this)
    val discovery = Discovery(ctx, { store.deviceId to store.deviceName }, ::changed, ::onInvite, { phones.port })
    private val watchers = mutableSetOf<() -> Unit>()
    private var shown = 0 // activities on screen
    val isShown get() = shown > 0
    @Volatile var inputAsked = false; private set // the computer's cursor came over and the service is off
    @Volatile private var pointerAt = 0L
    private var retryUntil = 0L
    private var retryHost: Host? = null
    private var recoverHostId: String? = null
    private var watchingNetwork = false
    private var autoTried = false
    private val connectivity = ctx.getSystemService(ConnectivityManager::class.java)
    private val networkWatch = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { main.post { if (watchingNetwork) { link.wake(); changed() } } }
        override fun onLost(network: Network) { main.post { if (watchingNetwork) { link.wake(); changed() } } }
    }
    private val retry = Runnable { retryConnection() }
    val reconnecting get() = retryHost != null

    private val pcInputRoute = PcInputRoute()
    val pcUsesAdb get() = pcInputRoute.usesAdb
    val pcInputLabel get() = pcInputRoute.label
    val inputReport = linkedMapOf<String, String>()
    var scrollPage: ((Float, Float, Int, Int, Boolean) -> Boolean)? = null
    private val redraw = Runnable { for (w in watchers.toList()) w() }
    private fun redrawSoon() { main.removeCallbacks(redraw); main.post(redraw) } // several changes at once draw once

    fun reportInput(kind: String, result: String) {
        if (inputReport.put(kind, result) == result) return
        redrawSoon()
    }

    fun resetInputReport() { inputReport.clear(); changed() }

    private fun updateInputRoute(update: PcInputRoute.() -> Unit) {
        val prior = pcUsesAdb
        val priorLabel = pcInputLabel
        pcInputRoute.update()
        if (pcUsesAdb != prior) {
            if (pcUsesAdb) InputService.running?.useAdbPointer()
            resetInputReport()
        } else if (pcInputLabel != priorLabel) changed()
    }

    val networkLabel: String
        get() {
            val active = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
            return when {
                active == null -> tr("Offline")
                active.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> tr("Ethernet")
                active.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> tr("Wi-Fi")
                active.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> tr("VPN")
                else -> tr("Connected")
            }
        }

    init {
        I18n.init(ctx, store)
        link.busyHere = { screen.viewing || mirror.on || mirror.wanted || sound.playing || camera.viewing || files.busy || System.currentTimeMillis() - pointerAt < 15000 }
    }

    fun setLanguage(code: String) {
        I18n.choose(code, store)
        changed()
    }

    // ---- the UI ----

    fun watch(w: () -> Unit) { watchers.add(w) }
    fun unwatch(w: () -> Unit) { watchers.remove(w) }

    fun changed() {
        redrawSoon()
        link.nudge()
    }

    // An activity came on screen (or went): discovery runs while one is, or while connected.
    fun shown(on: Boolean) {
        shown = (shown + if (on) 1 else -1).coerceAtLeast(0)
        if (on) {
            phones.start()
            startDiscovery()
            autoConnect()
        } else idleCheck()
        changed()
    }

    private fun startDiscovery() {
        if (!watchingNetwork) {
            watchingNetwork = runCatching { connectivity.registerDefaultNetworkCallback(networkWatch) }.isSuccess
        }
        discovery.start()
        link.wake()
    }

    fun connectAfterBoot(): Boolean {
        if (!store.connectAfterBoot) return false
        return reconnectLastHost()
    }

    // Reconnect to the last paired computer in the background (boot, or TvService restarted by the system).
    fun reconnectLastHost(): Boolean {
        if (link.connected || link.state == "connecting" || reconnecting) return true
        if (link.state != "idle" || link.pair != null) return false
        val host = store.hosts().firstOrNull() ?: return false
        startDiscovery()
        recoverHostId = host.id
        retryHost = host
        retryUntil = SystemClock.elapsedRealtime() + BOOT_RECONNECT_MS
        connectLatest(host)
        changed()
        return true
    }

    // Nothing on screen and nothing connected: discovery and the phones' host stop.
    private fun idleCheck() {
        if (shown > 0 || link.connected || link.state == "connecting" || reconnecting || link.pair != null || phones.connected || phones.pairing != null) return
        discovery.stop()
        phones.stop()
        if (watchingNetwork) {
            watchingNetwork = false
            runCatching { connectivity.unregisterNetworkCallback(networkWatch) }
        }
    }

    // A phone came or went (Phones.kt): the service keeps the app alive while one is connected.
    fun phoneChanged() {
        if (phones.connected) TvService.start(ctx)
        else if (!link.connected) { TvService.stop(ctx); idleCheck() }
        changed()
    }

    // A phone's pairing code is ready: the app comes to the front to show it.
    fun bringUp() {
        if (shown > 0) return
        runCatching { ctx.startActivity(android.content.Intent(ctx, MainActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    // The last computer, when the app opens: at its last address at once (discovery corrects it later).
    private fun autoConnect() {
        if (autoTried || reconnecting || !store.autoConnect || link.state != "idle" || link.pair != null) return
        val h = store.hosts().firstOrNull() ?: return
        autoTried = true
        connect(h)
    }

    fun connect(h: Host) {
        clearRetry()
        connectLatest(h)
    }

    private fun connectLatest(h: Host) {
        discovery.found[h.id]?.let { f -> if (f.address != h.address || f.port != h.port) { h.address = f.address; h.port = f.port; store.putHost(h) } }
        link.connect(h)
    }

    private fun clearRetry() {
        main.removeCallbacks(retry)
        retryHost = null
        retryUntil = 0L
        recoverHostId = null
    }

    private fun retryConnection() {
        val h = retryHost ?: return
        if (SystemClock.elapsedRealtime() >= retryUntil || link.state != "idle" || link.pair != null) {
            clearRetry()
            if (!link.connected && !phones.connected) TvService.stop(ctx)
            idleCheck()
            changed()
        } else connectLatest(h)
    }

    fun pair(f: Found) { clearRetry(); link.startPairing(f.address, f.port, f.name) }

    fun disconnect() {
        clearRetry()
        link.disconnect()
    }

    fun forget(id: String) {
        if (link.host?.id == id) disconnect()
        store.forgetHost(id)
        changed()
    }

    fun send(m: JSONObject): Boolean = link.send(m)

    // A computer clicked this TV in its list (invite): a paired one connects, an unknown one is shown first.
    private fun onInvite(f: Found) {
        val h = store.hosts().find { it.id == f.id } ?: return changed()
        if (!link.connected || link.host?.id != h.id) main.post { connect(h) }
    }

    // ---- the session ----

    override fun onChange() = changed()

    override fun onWelcome(host: Host) {
        main.post {
            clearRetry()
            // A successful session satisfies auto-connect. A boot timeout leaves the first launch free to try.
            autoTried = true
            recoverHostId = host.id
            discovery.clearInvite(host.id)
            send(info())
            inputChanged(force = true)
            sound.sendPolicy()
            files.onWelcome()
            TvService.start(ctx)
            changed()
        }
    }

    // What the computer knows of this device: a phone's phone.info with caps ['tv'] (and its screen, for
    // the cursor's crossing and Extend's size).
    @Suppress("DEPRECATION")
    private fun info(): JSONObject {
        val dm = DisplayMetrics()
        (ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(dm)
        return msg(Proto.T.PHONE_INFO, "model" to Build.MODEL, "maker" to Build.MANUFACTURER, "release" to Build.VERSION.RELEASE, "sdk" to Build.VERSION.SDK_INT,
            "display" to JSONObject().put("w", dm.widthPixels).put("h", dm.heightPixels).put("rot", 0).put("dpi", dm.densityDpi),
            "app" to BuildConfig.VERSION_NAME, "caps" to jsonArray(listOf("tv", "mirror.native")), "platform" to "tv")
    }

    // phone.input {on, via: phone}: the computer's mouse and keyboard come through InputService. A computer
    // set to reach TVs through ADB (phone.input.via {tv}) keeps its own choice.
    private var told: String? = null
    fun inputChanged(force: Boolean = false) {
        val on = InputService.running != null
        if (on) inputAsked = false
        if (link.connected && (force || told != "$on")) { told = "$on"; send(msg(Proto.T.PHONE_INPUT, "on" to on, "via" to "phone")) }
        if (phones.connected) phones.inputState()
        changed()
    }

    override fun onMessage(m: JSONObject) {
        val t = m.optString("t")
        main.post {
            if (screen.onMessage(t, m) || mirror.onMessage(t, m) || sound.onMessage(t, m) || camera.onMessage(t, m) || files.onMessage(t, m)) return@post
            when (t) {
                Proto.T.PAIR_SYNC -> onSync(m)
                Proto.T.ADB_BRIDGE -> updateInputRoute { bridgeState(m.optString("state")) }
                Proto.T.PHONE_IN -> {
                    updateInputRoute { accessibilityInput() }
                    val s = InputService.running ?: return@post
                    pointerAt = System.currentTimeMillis()
                    val x = m.optDouble("x", 0.0).toFloat()
                    val y = m.optDouble("y", 0.0).toFloat()
                    when (val a = m.optString("a")) {
                        "d", "m", "u" -> { if (a == "u") reportInput("Click", "Received"); s.touch(a, x, y) }
                        "s" -> { reportInput("Wheel", "Received"); s.scroll(x, y, m.optDouble("h", 0.0), m.optDouble("v", 0.0)) }
                        "k" -> {
                            val down = m.optInt("d") == 1
                            if (down) reportInput("Keyboard", "Received")
                            s.key(down, m.optInt("k"), m.optInt("m"))
                        }
                    }
                }
                Proto.T.PHONE_POINTER -> {
                    pointerAt = System.currentTimeMillis()
                    if (!pcUsesAdb && m.optBoolean("on", true)) reportInput("Pointer", "Received")
                    InputService.running?.pointer(m.optBoolean("on", true), m.optInt("x"), m.optInt("y"), highlight = !pcUsesAdb)
                }
                Proto.T.PHONE_INPUT_ASK -> if (InputService.running == null) { inputAsked = true; changed() } else inputChanged(force = true)
                Proto.T.PHONE_INPUT_VIA -> {
                    val via = m.optString("via")
                    if (m.optBoolean("tv")) updateInputRoute { select(via) }
                    else if (via != "phone") inputChanged(force = true) // only Accessibility here
                }
            }
        }
    }

    override fun onClosed(host: Host, code: String?) {
        main.post {
            told = null
            updateInputRoute { reset() }
            screen.onClosed()
            mirror.onClosed()
            sound.stop()
            camera.onClosed()
            files.onClosed()
            InputService.running?.hidePointer()
            val now = SystemClock.elapsedRealtime()
            val retryable = link.state == "idle" && recoverHostId == host.id &&
                code !in setOf("local", Proto.E.BAD_TOKEN, Proto.E.RELEASED, Proto.E.REPLACED, Proto.E.ASLEEP)
            if (retryable && retryUntil == 0L) retryUntil = now + if (store.connectAfterBoot) RECONNECT_MS else Proto.PHONE_GRACE_MS
            if (retryable && now < retryUntil) {
                retryHost = host
                main.removeCallbacks(retry)
                main.postDelayed(retry, RETRY_MS)
            } else {
                clearRetry()
                if (!phones.connected) TvService.stop(ctx)
                idleCheck()
            }
            changed()
        }
    }

    // The system WebView's major version (0: unknown). The picture and sound pages need 72 or later
    // (viewer.js); TVs on Android 7 to 9 often keep the one they shipped with until it's updated in the
    // Play Store (Android System WebView).
    val webView: Int by lazy {
        runCatching {
            val name = if (Build.VERSION.SDK_INT >= 26) android.webkit.WebView.getCurrentWebViewPackage()?.versionName
            else listOf("com.google.android.webview", "com.android.webview", "com.android.chrome").firstNotNullOfOrNull { p ->
                runCatching { @Suppress("DEPRECATION") ctx.packageManager.getPackageInfo(p, 0).versionName }.getOrNull()
            }
            name?.substringBefore('.')?.toIntOrNull() ?: 0
        }.getOrDefault(0)
    }
    val webViewOk get() = webView == 0 || webView >= 72

    // ---- values shared with the computer (pair.sync), as the phone app's PairSync ----

    val RES = listOf(720 to "720p", 1080 to "1080p", 1440 to "1440p", 2160 to "4K", 0 to "Original")
    val PACE = listOf("fast" to "Fast", "smooth" to "Smooth", "steady" to "Steady")

    private fun onSync(m: JSONObject) {
        fun adopt(k: String, v: Any?) {
            if (v == null || v == JSONObject.NULL) return
            if (k == "res" && RES.any { it.first.toString() == v.toString() }) store.setValue("res", v.toString())
            if (k == "pace" && PACE.any { it.first == v.toString() }) store.setValue("pace", v.toString())
        }
        if (m.has("key")) adopt(m.optString("key"), m.opt("value"))
        m.optJSONObject("all")?.let { all ->
            all.optJSONObject("values")?.let { vals -> for (k in vals.keys()) adopt(k, vals.opt(k)) }
            all.optJSONObject("audio")?.let { a -> if (a.has("out") && a.optBoolean("out") != store.sound) { store.sound = a.optBoolean("out"); sound.sendPolicy() } }
        }
        // Their out is our in: the computer's Audio › send.
        if (m.optString("feature") == "audio" && m.optString("dir") == "out" && m.optBoolean("on") != store.sound) { store.sound = m.optBoolean("on"); sound.sendPolicy() }
        changed()
    }

    fun setValue(key: String, v: Any) {
        store.setValue(key, v.toString())
        send(msg(Proto.T.PAIR_SYNC, "key" to key, "value" to v))
        changed()
    }

    fun setSound(on: Boolean) {
        store.sound = on
        send(msg(Proto.T.PAIR_SYNC, "feature" to "audio", "dir" to "in", "on" to on))
        sound.sendPolicy()
        changed()
    }

    fun setVolume(v: Int) {
        store.volume = v
        sound.volume()
        changed()
    }

    // The Accessibility settings, where the person switches TwinDesk TV on.
    fun openInputSettings() {
        runCatching { ctx.startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
