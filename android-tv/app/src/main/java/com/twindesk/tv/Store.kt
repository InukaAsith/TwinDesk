// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the TV remembers: its identity, the computers it paired with and its settings.
package com.twindesk.tv

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import com.twindesk.android.Proto
import org.json.JSONArray
import org.json.JSONObject

// A paired computer (it hosts the session, as for a phone).
data class Host(
    val id: String,
    var name: String,
    val os: String,
    var address: String,
    var port: Int,
    val fp: String,
    val token: String,
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("name", name).put("os", os)
        .put("address", address).put("port", port).put("fp", fp).put("token", token)

    companion object {
        fun from(o: JSONObject) = Host(
            o.getString("id"), o.optString("name", "Computer"), o.optString("os", "mac"),
            o.optString("address"), o.optInt("port", Proto.PORT), o.getString("fp"), o.getString("token"),
        )
    }
}

class Store(private val ctx: Context) {
    private val prefs = ctx.getSharedPreferences("twindesk-tv", Context.MODE_PRIVATE)

    val deviceId: String = prefs.getString("deviceId", null) ?: Proto.randomHex(16).also {
        prefs.edit().putString("deviceId", it).apply()
    }

    // The TV's name as people know it (Settings › Device preferences › About › Device name).
    val deviceName: String
        get() = (if (Build.VERSION.SDK_INT >= 25) Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME) else null)?.takeIf { it.isNotBlank() }
            ?: Build.MODEL

    @Synchronized fun hosts(): List<Host> = runCatching {
        val a = JSONArray(prefs.getString("hosts", "[]"))
        (0 until a.length()).mapNotNull { runCatching { Host.from(a.getJSONObject(it)) }.getOrNull() }
    }.getOrDefault(emptyList())

    // The newest first: the one Connect goes to when the app opens.
    @Synchronized fun putHost(h: Host) {
        val list = listOf(h) + hosts().filter { it.id != h.id }
        prefs.edit().putString("hosts", JSONArray(list.take(10).map { it.json() }).toString()).apply()
    }

    @Synchronized fun forgetHost(id: String) {
        prefs.edit().putString("hosts", JSONArray(hosts().filter { it.id != id }.map { it.json() }).toString()).apply()
    }

    // The computer's sound here (audio m2w): on, as a TV is a speaker; the computer still decides to send it.
    var sound: Boolean
        get() = prefs.getBoolean("sound", true)
        set(v) = prefs.edit().putBoolean("sound", v).apply()

    // Screen › Mirror or Extend: what Show screen starts with.
    var mode: String
        get() = prefs.getString("mode", "mirror") ?: "mirror"
        set(v) = prefs.edit().putString("mode", v).apply()

    // Values shared with the computer (pair.sync {key, value}, as the phone's): res, the picture's
    // Resolution (0: the screen's own, 720, 1080, 1440, 2160), and pace, its Smoothness (fast, smooth, steady).
    fun value(key: String, def: String): String = prefs.getString("value.$key", def) ?: def
    fun setValue(key: String, v: String) = prefs.edit().putString("value.$key", v).apply()

    // Sound › Volume, 0 to 100 (the page's own volume, over the TV's).
    var volume: Int
        get() = prefs.getInt("volume", 100)
        set(v) = prefs.edit().putInt("volume", v.coerceIn(0, 100)).apply()

    // General › Language: "" follows the TV's system language.
    var language: String
        get() = prefs.getString("language", "") ?: ""
        set(v) = prefs.edit().putString("language", v).apply()

    // Open the computer's screen here when it starts sharing to this TV: on.
    var autoShow: Boolean
        get() = prefs.getBoolean("autoShow", true)
        set(v) = prefs.edit().putBoolean("autoShow", v).apply()

    // Connect to the last computer when the app opens: on.
    var autoConnect: Boolean
        get() = prefs.getBoolean("autoConnect", true)
        set(v) = prefs.edit().putBoolean("autoConnect", v).apply()

    // First-launch prompt to allow background keep-alive (ignore battery optimizations).
    var bgSetupAsked: Boolean
        get() = prefs.getBoolean("bgSetupAsked", false)
        set(v) = prefs.edit().putBoolean("bgSetupAsked", v).apply()

    var connectAfterBoot: Boolean
        get() = prefs.getBoolean("connectAfterBoot", false)
        set(v) {
            prefs.edit().putBoolean("connectAfterBoot", v).apply()
            // Off: Android doesn't start the app at boot at all.
            runCatching {
                ctx.packageManager.setComponentEnabledSetting(ComponentName(ctx, BootReceiver::class.java),
                    if (v) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, PackageManager.DONT_KILL_APP)
            }
        }

    var hoverOutline: Boolean
        get() = prefs.getBoolean("hoverOutline", false)
        set(v) = prefs.edit().putBoolean("hoverOutline", v).apply()

    var focusFollowsPointer: Boolean
        get() = prefs.getBoolean("focusFollowsPointer", false)
        set(v) = prefs.edit().putBoolean("focusFollowsPointer", v).apply()

    var reverseWheel: Boolean
        get() = prefs.getBoolean("reverseWheel", false)
        set(v) = prefs.edit().putBoolean("reverseWheel", v).apply()

    // The wheel over a row moves the row sideways, not the page.
    var wheelSideways: Boolean
        get() = prefs.getBoolean("wheelSideways", false)
        set(v) = prefs.edit().putBoolean("wheelSideways", v).apply()

    var wheelSpeed: String
        get() = value("wheelSpeed", "normal")
        set(v) = setValue("wheelSpeed", v)

    var outlineColor: String
        get() = value("outlineColor", "blue")
        set(v) = setValue("outlineColor", v)

    var outlineWidth: String
        get() = value("outlineWidth", "normal")
        set(v) = setValue("outlineWidth", v)

    fun shortcut(index: Int): String = value("shortcut.$index", "")
    fun setShortcut(index: Int, action: String) = setValue("shortcut.$index", action)
}
