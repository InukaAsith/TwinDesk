// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's terminal (core/engine/phoneterm.h, docs/protocol.md term.*): the Terminal page, and the terminal itself, full screen
// (TermActivity). term.html draws it and types into it; here is who it talks to. The shells run on the computer and
// stay there: this app only remembers what it called them, so one opened again, or a session that was gone for a
// while, goes on where it was. One page has them at a time (attach).
package com.twindesk.android

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.Toast
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONArray
import org.json.JSONObject

class Term(core: Core) : Feature(core) {
    private val main = Handler(Looper.getMainLooper())
    // What the computer said of its terminal (term.can). Null: it can't show one here (an older TwinDesk).
    @Volatile var can: JSONObject? = null; private set
    // Its page is there for a computer that says it has one, and stays in front through a lost connection.
    val offered get() = can != null || page != null
    private var ids = listOf<String>() // the shells open there, as this app calls them
    private var of = "" // whose
    @Volatile private var page: WebHost? = null
    private var full = false

    override fun onWelcome(host: Host) { main.post { if (of != host.id) { of = host.id; ids = emptyList() }; can = null; state() } }
    override fun onClosed() { main.post { can = null; asking = false; state(); core.changed() } }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("term.")) return false
        main.post {
            if (t == "term.can") { can = m; asking = false; state(); core.changed(); return@post }
            val p = page
            if (p != null) p.post(m)
            // Nobody looks: what's drawn is kept there, and the program must not wait for this phone.
            else if (t == "term.out") core.send(msg("term.ack", "id" to m.str("id", 40), "n" to length(m.optString("d"))))
            else if (t == "term.end") ids = ids - m.str("id", 40)
        }
        return true
    }
    private fun length(b64: String) = b64.length / 4 * 3 - b64.takeLast(2).count { it == '=' }

    private fun state(again: Boolean = false) {
        val p = page ?: return
        val host = core.host
        p.post(JSONObject().put("t", "tui.state").put("connected", host != null).put("name", host?.name ?: "").put("ids", JSONArray(ids))
            .put("full", full).put("light", light(p.view.context)).put("size", core.store.prefsString("term.size", "13").toIntOrNull() ?: 13).put("keys", core.store.flag("term.keys", false)).put("again", again)
            .apply {
                val c = can ?: return@apply
                ssh()
                put("can", c)
            })
    }

    // This page has the shells now, not the one before it.
    fun attach(h: WebHost, full: Boolean) {
        page = h
        this.full = full
        h.outbound = { m -> main.post { if (page === h) from(h, m) } }
        state(again = true)
    }
    fun detach(h: WebHost) { if (page === h) page = null }

    private fun from(h: WebHost, m: JSONObject) {
        val t = m.optString("t")
        val ctx = h.view.context
        when {
            t.startsWith("term.") -> core.send(m)
            t == "tui.ids" -> ids = m.optJSONArray("ids")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()
            t == "tui.size" -> core.store.setPrefsString("term.size", m.optInt("size", 13).toString())
            t == "tui.keys" -> core.store.setFlag("term.keys", m.optBoolean("open")) // all the rows of keys
            t == "tui.copy" -> ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("TwinDesk", m.optString("text")))
            t == "tui.paste" -> {
                val text = runCatching { ctx.getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString() }.getOrNull()
                if (!text.isNullOrEmpty()) h.post(JSONObject().put("t", "tui.paste").put("text", text.take(500_000)))
            }
            // Another terminal app (Termius, ConnectBot, JuiceSSH …): the ssh link each of them takes.
            t == "tui.ssh" -> if (!openSsh(ctx, can?.optJSONObject("ssh") ?: return)) h.post(JSONObject().put("t", "tui.nossh"))
        }
    }

    // For another terminal app: {user, host, port}, where the computer runs an SSH server and has an address here.
    fun ssh(): JSONObject? {
        val s = can?.optJSONObject("ssh") ?: return null
        val host = core.host ?: return null
        // Through USB or Bluetooth the computer's address here is this phone's own.
        s.put("host", (listOf(host.address) + host.tail).firstOrNull { it.isNotEmpty() && it != "127.0.0.1" && it != "localhost" } ?: "")
        return s.takeIf { it.optString("host").isNotEmpty() && it.optString("user").isNotEmpty() }
    }
    fun command(s: JSONObject): String { // as term.js's
        val at = "${s.optString("user")}@${s.optString("host")}"
        val port = s.optInt("port", 22)
        return "ssh " + (if (port != 22) "-p $port " else "") + (if (at.all { it.isLetterOrDigit() || it in "_.@:%-" }) at else "'" + at.replace("'", "'\\''") + "'")
    }
    fun openSsh(ctx: Context, s: JSONObject): Boolean {
        val at = s.optString("host").let { if (it.contains(':')) "[$it]" else it }
        val u = Uri.parse("ssh://${Uri.encode(s.optString("user"))}@$at:${s.optInt("port", 22)}")
        return runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
    }

    // The page's switch: on, the person at the computer is asked; off, this phone may no longer.
    @Volatile var asking = false; private set
    fun allow(on: Boolean) {
        if (core.send(msg("term.allow", "on" to on))) asking = on
        core.changed()
    }

    companion object {
        fun light(ctx: Context): Boolean {
            Look.load(ctx)
            return when (Look.theme) {
                "light" -> true
                "dark" -> false
                else -> ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK != Configuration.UI_MODE_NIGHT_YES
            }
        }
        // Its page, in the theme's colour before it is drawn. onFull: its Full screen.
        fun host(ctx: Context, core: Core, onFull: () -> Unit): WebHost {
            var h: WebHost? = null
            return WebHost(ctx, "term.html", core) { ev, _ ->
                when (ev) {
                    "full" -> onFull()
                    "keyboard" -> h?.keyboard(true)
                    "keyboardOff" -> h?.keyboard(false)
                }
            }.also { h = it; it.view.setBackgroundColor(if (light(ctx)) android.graphics.Color.WHITE else android.graphics.Color.rgb(11, 11, 13)) }
        }
    }
}

// The Terminal page, as the Deck's: Open Terminal (full screen), this phone's switch, and what another terminal app needs.
@Composable
fun TermPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change
    val t = core.term
    val ctx = LocalContext.current
    val name = core.host?.name ?: ""
    val c = t.can
    PageHead(tr("Terminal"), tr("The computer’s terminal on the phone"))
    if (c == null) { Text(tr("Waiting for {name}…", "name" to name), color = pal.muted); return }
    if (!c.optBoolean("on")) {
        MacCard { MacRow(tr("Terminal is off on {name}", "name" to name), tr("Turn it on in TwinDesk on {name}: General › Modules › Terminal.", "name" to name), first = true) }
        return
    }
    Button(
        onClick = { ctx.startActivity(Intent(ctx, TermActivity::class.java)) }, shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = pal.onAccent),
        modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp).height(52.dp),
    ) {
        Icon(Ico.terminal, null, modifier = Modifier.size(18.dp))
        Text(tr("Open Terminal"), fontSize = 16.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp))
    }
    val allowed = c.optBoolean("allowed")
    MacCard(tr("Settings")) {
        SwitchRow(tr("Terminal on {name}", "name" to name), when {
            t.asking -> tr("{name} is asking whether this phone may use its terminal. It asks only once.", "name" to name)
            allowed -> tr("Ready")
            else -> tr("Off")
        }, allowed || t.asking, first = true, enabled = !t.asking) { t.allow(it) }
    }
    val ssh = t.ssh()
    if (ssh == null) {
        if (c.optJSONObject("ssh") == null) Note(tr("For another terminal app, turn on an SSH server on {name}.", "name" to name))
        return
    }
    val copy = { ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("TwinDesk", t.command(ssh))) }
    MacCard("SSH") {
        MacRow(tr("Copy the ssh command"), t.command(ssh), first = true) { TextButton({ copy() }) { Text(tr("Copy"), color = pal.accent) } }
        MacRow(tr("Open in another terminal app")) {
            TextButton({ if (!t.openSsh(ctx, ssh)) { copy(); Toast.makeText(ctx, tr("No app here opens ssh links. The command is copied."), Toast.LENGTH_LONG).show() } }) { Text(tr("Open"), color = pal.accent) }
        }
    }
}

// Full screen: without the system's bars, its keys right over the phone's keyboard. Back, or the same button, leaves it.
class TermActivity : ComponentActivity() {
    private var host: WebHost? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        val h = Term.host(this, Core.get(this)) { finish() }
        host = h
        val frame = FrameLayout(this).apply { setBackgroundColor(if (Term.light(context)) android.graphics.Color.rgb(242, 242, 246) else android.graphics.Color.rgb(23, 23, 26)) }
        frame.addView(h.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(frame) { v, ins ->
            val b = ins.getInsets(WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(frame)
    }

    override fun onStart() {
        super.onStart()
        host?.let { Core.get(this).term.attach(it, full = true) }
    }

    override fun onStop() {
        super.onStop()
        host?.let { Core.get(this).term.detach(it) }
    }

    override fun onDestroy() {
        host?.destroy()
        host = null
        super.onDestroy()
    }
}
