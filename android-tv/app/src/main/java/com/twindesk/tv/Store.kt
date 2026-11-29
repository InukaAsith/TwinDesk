// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the TV remembers: its identity, the computers it paired with and its two settings.
package com.twindesk.tv

import android.content.Context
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

    // Connect to the last computer when the app opens: on.
    var autoConnect: Boolean
        get() = prefs.getBoolean("autoConnect", true)
        set(v) = prefs.edit().putBoolean("autoConnect", v).apply()
}
