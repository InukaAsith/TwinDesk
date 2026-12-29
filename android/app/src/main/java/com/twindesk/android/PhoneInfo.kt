// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac shows about the phone (its sidebar tile and Phone page): model, Android version,
// battery, the screen, the wallpaper's colours and, when Android lets us read it, a small copy
// of the wallpaper itself. The phone's apps for the Mac's app windows (phone.apps), and the state
// of wireless debugging, which the Mac's screen, input and app windows go through (adb.state).
package com.twindesk.android

import android.Manifest
import android.app.KeyguardManager
import android.app.WallpaperManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.hardware.display.DisplayManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.os.UserManager
import android.provider.Settings
import android.util.Base64
import android.view.Display
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.NetworkInterface

class PhoneInfo(core: Core) : Feature(core) {
    companion object {
        // debug.log: DebugLog.kt; dnd: this says when it's in Do Not Disturb (Dnd.kt);
        // near: Near.kt
        val CAPS = listOf("mirror.native", "debug.log", "dnd", "near", "profiles")
    }
    private var battery: Int? = null
    private var charging = false
    private var wallpaper: String? = null // data URL, made once per wallpaper change
    private var lastSent = ""

    init {
        core.ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
                val b = if (level >= 0 && scale > 0) level * 100 / scale else null
                val ch = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1).let { it == BatteryManager.BATTERY_STATUS_CHARGING || it == BatteryManager.BATTERY_STATUS_FULL }
                if (b != battery || ch != charging) {
                    battery = b
                    charging = ch
                    sendInfo(false)
                }
            }
        }, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        @Suppress("DEPRECATION")
        core.ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                wallpaper = null
                sendInfo(true)
            }
        }, IntentFilter(Intent.ACTION_WALLPAPER_CHANGED))
        core.ctx.getSystemService(DisplayManager::class.java).registerDisplayListener(object : DisplayManager.DisplayListener {
            override fun onDisplayAdded(id: Int) {}
            override fun onDisplayRemoved(id: Int) {}
            override fun onDisplayChanged(id: Int) { if (id == Display.DEFAULT_DISPLAY) sendInfo(false) }
        }, Handler(Looper.getMainLooper()))
    }

    // Do Not Disturb switched on or off: told at once, but only to a computer that asked (dnd.follow, Dnd.kt).
    private val dndChanged = object : BroadcastReceiver() { override fun onReceive(c: Context, i: Intent) = sendInfo(false) }
    private fun followDnd(on: Boolean) {
        if (on == core.dnd.followed) return
        core.dnd.followed = on
        if (on) {
            core.ctx.registerReceiver(dndChanged, IntentFilter(android.app.NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED))
            sendInfo(false) // as it is now, if that isn't what it had
        } else runCatching { core.ctx.unregisterReceiver(dndChanged) }
    }
    override fun onClosed() = followDnd(false)
    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != "dnd.follow") return false
        followDnd(m.optBoolean("on"))
        return true
    }

    override fun onWelcome(host: Host) {
        followDnd(false)
        lastSent = ""
        // The Mac takes a peer that never says otherwise for an older viewer of its screen (and
        // starts sharing): say at once that the phone isn't watching its screen (MacSound tells
        // whether it plays the Mac's sound).
        if (!core.screen.viewing) core.send(msg("screen.policy", "accept" to false))
        sendInfo(true)
    }

    fun display(): JSONObject? {
        val d = core.ctx.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY) ?: return null
        val mode = d.mode
        val rot = d.rotation
        val (w, h) = if (rot % 2 == 0) mode.physicalWidth to mode.physicalHeight else mode.physicalHeight to mode.physicalWidth
        return JSONObject().put("w", w).put("h", h).put("rot", rot).put("dpi", core.ctx.resources.displayMetrics.densityDpi)
    }

    private fun colors(): List<String> {
        val wc = runCatching { WallpaperManager.getInstance(core.ctx).getWallpaperColors(WallpaperManager.FLAG_SYSTEM) }.getOrNull() ?: return emptyList()
        return listOfNotNull(wc.primaryColor, wc.secondaryColor, wc.tertiaryColor).map { "#%06x".format(it.toArgb() and 0xffffff) }
    }

    // The wallpaper image needs storage access on most Android versions; without it the Mac uses the colours.
    private fun wallpaperImage(): String? {
        wallpaper?.let { return it }
        val allowed = Build.VERSION.SDK_INT >= 30 && android.os.Environment.isExternalStorageManager() ||
            core.ctx.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        if (!allowed) return null
        return runCatching {
            @Suppress("MissingPermission")
            val dr: Drawable = WallpaperManager.getInstance(core.ctx).drawable ?: return null
            val src = (dr as? BitmapDrawable)?.bitmap ?: Bitmap.createBitmap(dr.intrinsicWidth.coerceAtLeast(1), dr.intrinsicHeight.coerceAtLeast(1), Bitmap.Config.ARGB_8888).also {
                val c = Canvas(it); dr.setBounds(0, 0, c.width, c.height); dr.draw(c)
            }
            val h = 360
            val w = (src.width * h / src.height.coerceAtLeast(1)).coerceIn(1, 1000)
            val small = Bitmap.createScaledBitmap(src, w, h, true)
            val out = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.JPEG, 72, out)
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        }.getOrNull()?.also { wallpaper = it }
    }

    fun sendInfo(withWallpaper: Boolean) {
        if (!core.link.connected) return
        core.bg.execute {
            val m = msg(
                Proto.T.PHONE_INFO, "model" to Build.MODEL, "maker" to Build.MANUFACTURER.replaceFirstChar { it.uppercase() },
                "release" to Build.VERSION.RELEASE, "sdk" to Build.VERSION.SDK_INT, "battery" to battery, "charging" to charging,
                "colors" to jsonArray(colors()), "display" to display(), "dnd" to core.dnd.on,
                "listener" to if (core.notifs.allowedButUnbound) "unbound" else "", // the computer gives the access again (shared/listenerfix.js)
                // This app's version and what it can do that older ones can't (the computer picks by them).
                "app" to BuildConfig.VERSION_NAME, "caps" to jsonArray(CAPS + if (PhoneDrive.supported && core.moduleOn("files")) listOf("drive") else emptyList()),
            )
            val key = m.toString()
            if (withWallpaper && !core.link.ble) wallpaperImage()?.let { m.put("wallpaper", it) } // too big for Bluetooth
            if (!withWallpaper && key == lastSent) return@execute
            lastSent = key
            core.send(m)
        }
    }
}

class Apps(core: Core) : Feature(core) {
    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != Proto.T.PHONE_APPS_LIST) return false
        // The other profiles' only when the computer's Apps page asks for them, never with the list it gets on connecting.
        if (m.optBoolean("profiles")) core.bg.execute { core.send(msg(Proto.T.PHONE_APPS, "profiles" to jsonArray(if (core.link.ble) emptyList() else runCatching { profiles() }.getOrDefault(emptyList())))) }
        else core.bg.execute { core.send(msg(Proto.T.PHONE_APPS, "apps" to jsonArray(list()))) }
        return true
    }

    private fun list(): List<JSONObject> {
        val pm = core.ctx.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val seen = mutableSetOf<String>()
        return pm.queryIntentActivities(main, 0).mapNotNull { ri ->
            val pkg = ri.activityInfo.packageName
            if (pkg == core.ctx.packageName || !seen.add(pkg)) return@mapNotNull null
            JSONObject().put("id", pkg).put("name", ri.loadLabel(pm).toString().take(100)).put("icon", if (core.link.ble) "" else icon(ri.loadIcon(pm)))
        }
    }

    // The apps of this person's other profiles (a work profile, cloned apps) that Android shows a launcher:
    // their names and icons for the computer, which opens them with their user's number.
    private fun profiles(): List<JSONObject> {
        val la = core.ctx.getSystemService(LauncherApps::class.java) ?: return emptyList()
        val um = core.ctx.getSystemService(UserManager::class.java)
        return la.profiles.filter { it != Process.myUserHandle() }.take(8).mapNotNull { u ->
            val seen = mutableSetOf<String>()
            val apps = runCatching { la.getActivityList(null, u) }.getOrDefault(emptyList()).mapNotNull { a ->
                val pkg = a.applicationInfo.packageName
                if (pkg == core.ctx.packageName || !seen.add(pkg)) return@mapNotNull null
                JSONObject().put("id", pkg).put("name", a.label.toString().take(100)).put("icon", icon(a.getIcon(0)))
            }
            val quiet = runCatching { um.isQuietModeEnabled(u) }.getOrDefault(false)
            JSONObject().put("user", u.hashCode()).put("quiet", quiet).put("apps", jsonArray(apps)) // a UserHandle's hash code is its number
        }
    }

    private fun icon(d: Drawable): String = runCatching {
        val size = 96
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        d.setBounds(0, 0, size, size)
        d.draw(c)
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrDefault("")
}

// Wireless debugging: the Mac pairs with it once (the code from Developer options), then grants
// this app WRITE_SECURE_SETTINGS over adb, so after that we can switch it on by ourselves when
// the Mac asks (adb.enable) — after a reboot or on a new network — without anyone opening Settings.
class Adb(core: Core) : Feature(core) {
    companion object { const val AUTO_OFF_MS = 2 * 60 * 1000L }
    private val cr get() = core.ctx.contentResolver
    private val main = Handler(Looper.getMainLooper())

    // Connected, and wireless debugging is off even after we tried to switch it on: the app asks
    // the person to turn it on (MIUI and HyperOS switch it off on every Wi-Fi change, screen lock or
    // reboot, and may refuse to let us switch it back).
    @Volatile var off = false; private set
    // The computer's side of wireless debugging (adb.bridge): needsPair, connecting, ready…
    @Volatile var bridge = ""; private set
    @Volatile var bridgeMessage = ""; private set
    @Volatile var canPair = false; private set // the computer has been looking a while: its pairing may really be gone
    // Xiaomi: “USB debugging (Security settings)” is off, so the computer's touches and keys are refused.
    @Volatile var inputBlocked = false; private set
    @Volatile var viewed = false; private set // the computer shows this phone's screen or an app (scrcpy) now
    // This phone's camera running on the computer (the Camera page): which one, why it stopped, and
    // whether the computer's Virtual camera takes it (adb.bridge's camera).
    data class Camera(val on: Boolean = false, val facing: String? = null, val error: String = "", val virtual: Boolean = false)
    @Volatile var camera = Camera(); private set
    val paired get() = bridge == "ready"
    // The computer reached wireless debugging here before: its pairing stays (Settings lists it),
    // so while it reconnects (after MIUI switches wireless debugging off on a screen lock, at a new
    // port) there's nothing to set up. Its "needsPair" (adb refused its key), or not finding it for
    // a while (canPair), asks again.
    private fun knownKey() = core.host?.let { "adb.known.${it.id}" }
    val known get() = knownKey()?.let { core.store.flag(it, false) } ?: false
    // Whether the computer uses wireless debugging now (adb.bridge need): its screen, mouse, keyboard
    // and sound may all go through Native instead. A computer from before it never says: needed, as
    // it always was. Kept for each computer, so connecting switches it on only for one that uses it.
    @Volatile private var need: Boolean? = null
    private fun needKey(id: String) = "adb.need.$id"
    fun neededBy(h: Host) = core.store.flag(needKey(h.id), true)
    val needed get() = need ?: core.host?.let { neededBy(it) } ?: true
    val setupNeeded get() = (!paired && (!known || bridge == "needsPair" || canPair)) || inputBlocked
    @Volatile var pairing = false; private set // a code went to the computer, waiting for the answer
    private var nsd: android.net.nsd.NsdManager.DiscoveryListener? = null
    @Volatile private var pairPort = 0 // our own "Pair device with pairing code" port, from mDNS
    // Our own wireless debugging port (it changes every time it's switched on), from mDNS here: the
    // computer connects to it straight away instead of waiting for its own mDNS, which misses
    // phones often enough (MIUI, One UI) that it used to look like the pairing was gone.
    private var connectNsd: android.net.nsd.NsdManager.DiscoveryListener? = null
    @Volatile private var connectPort = 0

    // check() switched it on and waits 2 s to see if it stayed on. Android switches it straight back
    // off on a network it doesn't trust: starting over on that change would switch it on again at
    // once, on and off without end.
    private var trying = false

    // Auto-off (General › Allow › "Turn off wireless debugging when disconnected", off until switched
    // on): wireless debugging is the phone's widest door, so once the computer has been gone for
    // AUTO_OFF_MS (not a brief drop: a computer's restart reconnects within seconds) it's switched
    // off here, but only when TwinDesk switched it on (`ours`): switched on by the person (Settings,
    // the Quick Settings tile, the home screen shortcut) it stays on. Connecting switches it back on
    // (Core.connect, check()). Its own Handler: check() clears everything posted on `main`.
    private val autoOff = Handler(Looper.getMainLooper())
    val autoOffEnabled get() = core.store.flag("adb.autoOff", false)
    fun setAutoOff(on: Boolean) {
        core.store.setFlag("adb.autoOff", on)
        if (on) scheduleAutoOff() else autoOff.removeCallbacksAndMessages(null)
        core.changed()
    }
    private var ours: Boolean
        get() = core.store.flag("adb.ours", false)
        set(v) = core.store.setFlag("adb.ours", v)
    private var ourWriteAt = 0L // when enable() last wrote the setting: its own change, not the person's
    private var seenOn = false // wireless debugging as the observer last saw it
    private fun scheduleAutoOff() {
        autoOff.removeCallbacksAndMessages(null)
        if (!autoOffEnabled || !canEnable || !ours || core.link.connected) return
        autoOff.postDelayed({
            if (autoOffEnabled && ours && !core.link.connected && wifiDebugging && enable(false)) sendState()
        }, AUTO_OFF_MS)
    }

    init {
        // Off (after a reboot, by the person, MIUI on a lock): not ours any more. Switched on by
        // someone else than enable(): the person's, it stays on.
        seenOn = wifiDebugging
        if (!seenOn) ours = false
        val obs = object : ContentObserver(main) {
            override fun onChange(selfChange: Boolean) {
                val on = wifiDebugging
                if (!on) ours = false
                else if (!seenOn && SystemClock.elapsedRealtime() - ourWriteAt > 3000) ours = false
                seenOn = on
                sendState()
                if (!trying || wifiDebugging) check()
            }
        }
        cr.registerContentObserver(Settings.Global.getUriFor("adb_wifi_enabled"), false, obs)
        cr.registerContentObserver(Settings.Global.getUriFor(Settings.Global.DEVELOPMENT_SETTINGS_ENABLED), false, obs)
        cr.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ADB_ENABLED), false, obs)
        // MIUI and HyperOS switch it off on a screen lock and switch it straight back off if we
        // turn it on while locked: turn it on again once the phone is unlocked.
        core.ctx.registerReceiver(object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) = check()
        }, IntentFilter().apply { addAction(Intent.ACTION_USER_PRESENT); addAction(Intent.ACTION_SCREEN_ON) })
    }

    private val unlocked get() = core.ctx.getSystemService(PowerManager::class.java)?.isInteractive != false &&
        core.ctx.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked != true

    val devOptions get() = Settings.Global.getInt(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
    // Wireless debugging only runs while USB debugging is on, and MIUI switches that off too.
    private val usbReach get() = core.link.wired && Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) == 1
    val wifiDebugging get() = Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) == 1 && Settings.Global.getInt(cr, "adb_wifi_enabled", 0) == 1
    val canEnable get() = core.ctx.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") == PackageManager.PERMISSION_GRANTED
    val isHotspotActive get(): Boolean = runCatching {
        val ifaces = NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
        ifaces.any { it.name.startsWith("ap") || it.name.startsWith("swlan") || it.name.startsWith("rndis") || it.name.startsWith("tether") }
    }.getOrDefault(false)

    // On a Wi-Fi network: Android keeps wireless debugging off without one, and switches it straight
    // back off if we switch it on. A Wi-Fi Direct group or a hotspot isn't one (not a network here).
    val onWifiNetwork get() = runCatching {
        val cm = core.ctx.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
    }.getOrDefault(true)

    // Where the computer reaches this phone for wireless debugging: its Wi-Fi address, or on its own
    // hotspot (no Wi-Fi network here) the hotspot's, which a computer joined to it reaches.
    fun address(): String = runCatching {
        val ifaces = NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
        val hotspot = listOf("ap", "swlan", "rndis", "tether")
        val preferredPrefixes = if (onWifiNetwork) listOf("wlan", "eth") + hotspot else hotspot + listOf("wlan", "eth")
        for (prefix in preferredPrefixes) {
            val addr = ifaces.filter { it.name.startsWith(prefix) }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }?.hostAddress
            if (!addr.isNullOrEmpty()) return addr
        }
        ifaces.flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }?.hostAddress
    }.getOrNull() ?: ""

    fun sendState() {
        val on = wifiDebugging
        if (on && core.link.connected) watchConnectPort() else { stopConnectWatch(); connectPort = 0 }
        val hotspot = isHotspotActive
        core.send(msg(Proto.T.ADB_STATE, "devOptions" to devOptions, "wifi" to on, "canEnable" to canEnable, "address" to address(), "full" to BuildConfig.NOTIF_LISTENER, "port" to connectPort, "net" to onWifiNetwork, "hotspot" to hotspot))
        core.changed()
    }

    // Settings › Developer options with Wireless debugging highlighted (when we may not switch it ourselves).
    fun openSettings() {
        val i = android.content.Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
            .putExtra(":settings:fragment_args_key", "toggle_adb_wireless")
            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { core.ctx.startActivity(i) }
    }

    // One tap: switch it on here if allowed, else open the setting.
    fun turnOn() {
        if (!enable(true)) openSettings()
        sendState()
    }

    // byPerson: the Quick Settings tile and the home screen shortcut, the person's own switch (auto-off
    // leaves it on); TwinDesk's own (connecting, the computer asking, Turn on in this app) is `ours`.
    fun enable(on: Boolean, byPerson: Boolean = false): Boolean {
        if (!canEnable || on && !onWifiNetwork || on && !byPerson && core.nearIf?.keepsAdbOff == true) return false // away from the computer (Near.kt)
        val was = wifiDebugging
        ourWriteAt = SystemClock.elapsedRealtime()
        val ok = runCatching {
            if (on) Settings.Global.putInt(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 1)
            // Android forgets a computer's pairing after 7 days without a connection (the default
            // "adb authorization timeout"); 0 keeps it.
            if (on) runCatching { Settings.Global.putLong(cr, "adb_allowed_connection_time", 0L) }
            // Its pairings stay while it's off: switching it back on is all a reconnect needs.
            if (on) Settings.Global.putInt(cr, Settings.Global.ADB_ENABLED, 1)
            Settings.Global.putInt(cr, "adb_wifi_enabled", if (on) 1 else 0)
        }.isSuccess
        if (ok) {
            if (!on || byPerson) ours = false
            else if (!was) { ours = true; scheduleAutoOff() } // a connect that doesn't happen: off again too
        }
        return ok
    }

    // Is wireless debugging on while we're connected? If not: switch it on if we may (a few times:
    // MIUI may switch it off again just after an unlock), and if it is still off, ask (the app's
    // dialog and a notification, both open the setting). Locked: wait for the unlock. Without a
    // Wi-Fi network nobody can switch it on: nothing to ask (the computer says so).
    fun check(tries: Int = 3) {
        main.removeCallbacksAndMessages(null)
        trying = false
        // Not asked either while the computer reaches adb anyway (#239: a Pixel on the USB cable, its
        // wireless debugging off, was asked again and again): paired is its adb answering now, and
        // on the cable with USB debugging on, that's the way it goes.
        if (!core.link.connected || wifiDebugging || !onWifiNetwork || !needed || paired || usbReach || core.nearIf?.keepsAdbOff == true) return settle(false) // not used there: nothing to ask
        if (!unlocked) return
        trying = enable(true)
        main.postDelayed({
            trying = false
            if (!core.link.connected || wifiDebugging) settle(false)
            else if (canEnable && tries > 1) check(tries - 1)
            else settle(true)
        }, 2000)
    }

    private fun settle(isOff: Boolean) {
        if (isOff == off) return
        off = isOff
        if (isOff) Notify.adbOff(core.ctx, core.host?.name ?: tr("your computer")) else Notify.cancelAdbOff(core.ctx)
        core.changed()
    }

    // The computer that dialed us: its apps window through wireless debugging too (ReZume's phone apps).
    fun sessionStarted() {
        need = null
        sendState()
    }

    override fun onWelcome(host: Host) {
        need = null
        autoOff.removeCallbacksAndMessages(null)
        // Wireless debugging only works on Wi-Fi; switch it on for the Mac if we may, else ask.
        sendState()
        main.post { check() }
    }

    override fun onClosed() {
        viewed = false
        camera = Camera()
        stopConnectWatch()
        main.post { check() }
        scheduleAutoOff()
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            Proto.T.ADB_ENABLE -> { enable(m.optBoolean("on", true)); sendState() }
            Proto.T.ADB_BRIDGE -> {
                val was = bridge
                bridge = m.optString("state")
                bridgeMessage = m.optString("message")
                canPair = m.optBoolean("canPair", false)
                inputBlocked = m.optBoolean("inputBlocked", false)
                viewed = m.optBoolean("viewed", false)
                camera = m.optJSONObject("camera")?.let { c ->
                    Camera(c.optBoolean("on"), c.optString("facing").takeIf { it == "back" || it == "front" }, c.optString("error"), c.optBoolean("virtual"))
                } ?: Camera()
                if (pairing && bridge != "connecting") {
                    pairing = false
                    if (bridge == "ready") Notify.pairResult(core.ctx, tr("Paired with {name}", "name" to (core.host?.name ?: tr("your computer"))), tr("Screen, input and sound available."), false)
                    else if (bridge == "needsPair") Notify.pairResult(core.ctx, tr("Pairing didn’t work"), bridgeMessage.ifEmpty { tr("Try a new code.") }, true)
                }
                if (bridge == "ready" && was != "ready") stopPortSearch()
                if (m.has("need")) {
                    val n = m.optBoolean("need", true)
                    val before = needed
                    need = n
                    core.host?.let { core.store.setFlag(needKey(it.id), n) }
                    if (n && !before) main.post { check() } // wanted now (an ADB pick, Set Up): switch it on
                    else if (!n && off) settle(false)
                }
                knownKey()?.let { k -> if (bridge == "ready") core.store.setFlag(k, true) else if (bridge == "needsPair") core.store.setFlag(k, false) }
                core.changed()
            }
            else -> return false
        }
        return true
    }

    // ---- pairing from the phone: the code typed in TwinDesk's notification goes to the computer ----

    // "Pair device with pairing code" is open (or about to be): ask for the code in a notification
    // (typing it there keeps Settings' dialog open), and look for our own pairing port meanwhile.
    fun askForCode() {
        findPairPort()
        Notify.pairCode(core.ctx, core.host?.name ?: tr("your computer"))
    }

    // The Screen page's Show and Close: this phone's screen in a window on the computer (it opens
    // it over wireless debugging, moving to Wi-Fi first when on Bluetooth), or its windows there closed.
    fun showOnComputer(open: Boolean) {
        core.send(msg(Proto.T.PHONE_MIRROR, "open" to open))
    }

    // The Camera page: this phone's camera running on the computer (back or front; another facing
    // while it runs switches it there), or stopped. Over wireless debugging, like the screen.
    fun cameraOnComputer(open: Boolean, facing: String = "back") {
        core.send(msg(Proto.T.PHONE_CAMERA, "open" to open, "facing" to facing))
    }

    fun sendPairCode(code: String) {
        val digits = code.filter { it.isDigit() }
        if (digits.length != 6) return Notify.pairResult(core.ctx, tr("The pairing code has six digits"), tr("Type the code Settings shows."), true)
        if (!core.link.connected) return Notify.pairResult(core.ctx, tr("Not connected"), tr("Connect to your computer in TwinDesk first."), true)
        pairing = true
        core.send(msg(Proto.T.ADB_PAIR, "code" to digits, "port" to pairPort))
        Notify.pairResult(core.ctx, tr("Pairing…"), tr("Sent to {name}", "name" to (core.host?.name ?: tr("your computer"))), false, progress = true)
        core.changed()
    }

    private fun findPairPort() {
        if (nsd != null) return
        nsd = watchOwn("_adb-tls-pairing._tcp", { nsd = null }) { pairPort = it }
    }

    private fun watchConnectPort() {
        if (connectNsd != null) return
        connectNsd = watchOwn("_adb-tls-connect._tcp", { connectNsd = null }) { port ->
            if (port != connectPort) {
                connectPort = port
                main.post { sendState() }
            }
        }
    }

    private fun stopConnectWatch() {
        val l = connectNsd ?: return
        connectNsd = null
        runCatching { core.ctx.getSystemService(android.net.nsd.NsdManager::class.java).stopServiceDiscovery(l) }
    }

    // Look for one of our own wireless debugging services over mDNS (this device's address).
    private fun watchOwn(type: String, failed: () -> Unit, found: (Int) -> Unit): android.net.nsd.NsdManager.DiscoveryListener? {
        val mgr = core.ctx.getSystemService(android.net.nsd.NsdManager::class.java) ?: return null
        val me = address()
        val l = object : android.net.nsd.NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { failed() }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onServiceLost(info: android.net.nsd.NsdServiceInfo) {}
            override fun onServiceFound(info: android.net.nsd.NsdServiceInfo) {
                @Suppress("DEPRECATION")
                runCatching {
                    mgr.resolveService(info, object : android.net.nsd.NsdManager.ResolveListener {
                        override fun onResolveFailed(i: android.net.nsd.NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(i: android.net.nsd.NsdServiceInfo) {
                            val host = i.host?.hostAddress ?: ""
                            if (me.isEmpty() || host == me) found(i.port)
                        }
                    })
                }
            }
        }
        return runCatching { mgr.discoverServices(type, android.net.nsd.NsdManager.PROTOCOL_DNS_SD, l); l }.getOrElse { null }
    }

    private fun stopPortSearch() {
        val l = nsd ?: return
        nsd = null
        runCatching { core.ctx.getSystemService(android.net.nsd.NsdManager::class.java).stopServiceDiscovery(l) }
    }
}
