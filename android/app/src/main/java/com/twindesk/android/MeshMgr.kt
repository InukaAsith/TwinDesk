// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mesh's computers, read only (shared/mesh-view.js): every computer of the connected computer's mesh on
// Overview › Computers, with whether it's connected and a laptop's battery, and the share sheet's list
// (ShareActivity: files sent on through the connected computer, shared/files-relay.js). A phone manages
// nothing in the mesh: no power, pairings, layout or unlock of other computers. It unlocks only the computer
// it's connected to, directly (Unlock.kt, TwinDesk Professional there). Mesh managers are computers.
//   mesh.ask → while Overview or the share sheet is on screen (every ASK_MS); mesh.view ← the whole mesh
// One-to-one computers (no mesh) never answer: no card.
package com.twindesk.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import org.json.JSONObject

class MeshMgr(core: Core) : Feature(core) {
    companion object {
        const val ASK = "mesh.ask"
        const val VIEW = "mesh.view"
        private const val ASK_MS = 30_000L
    }

    class Dev(val id: String, val name: String, val os: String, val self: Boolean, val online: Boolean, val battery: Int = -1, val charging: Boolean = false)

    @Volatile var view: JSONObject? = null; private set
    private var looking = 0
    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private val again: Runnable = object : Runnable {
        override fun run() {
            if (looking <= 0 || !core.link.connected) return
            core.send(msg(ASK))
            main.postDelayed(this, ASK_MS)
        }
    }

    // Overview (or the share sheet) came on screen / went: ask only while someone looks.
    fun look(on: Boolean) {
        looking += if (on) 1 else -1
        main.removeCallbacks(again)
        if (looking > 0) main.post(again)
    }

    override fun onWelcome(host: Host) { view = null; if (looking > 0) { main.removeCallbacks(again); main.post(again) } }
    override fun onClosed() { view = null }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != VIEW) return false
        view = m
        core.changed()
        return true
    }

    fun devices(): List<Dev> {
        val a = view?.optJSONArray("devices") ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { d ->
            Dev(d.str("id", 64), d.str("name", 64), d.str("os", 10), d.optBoolean("self"), d.optBoolean("online"),
                d.optInt("battery", -1).takeIf { it in 0..100 } ?: -1, d.optBoolean("charging"))
        }
    }
}

// Overview › Computers: every computer of the mesh, connected or not, and a laptop's battery.
@Composable
fun MeshCard(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change
    val mgr = core.mesh
    DisposableEffect(Unit) { mgr.look(true); onDispose { mgr.look(false) } }
    val devs = mgr.devices()
    if (devs.size < 2) return // one-to-one, or an older computer: the Computer card says it all
    MacCard(tr("Computers")) {
        devs.forEachIndexed { i, d ->
            val state = when {
                d.self -> tr("Connected to this phone")
                !d.online -> tr("Not connected")
                else -> tr("Connected")
            }
            MacRow(d.name, if (d.battery >= 0) state + ", " + batteryText(d.battery, d.charging) else state, i == 0)
        }
    }
}

// "Battery 42%" or "Battery 42%, charging": a laptop's, on Overview.
fun batteryText(level: Int, charging: Boolean): String =
    if (charging) tr("Battery {percent}%, charging", "percent" to level) else tr("Battery {percent}%", "percent" to level)
