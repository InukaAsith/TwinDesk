// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's terminal (native/engine/phoneterm.h, docs/protocol.md term.*): the Terminal page, and full screen
// (TermActivity). term.html draws it and types into it; here is who it talks to. The shells run on the computer and
// stay there: this app only remembers what it called them, so a page opened again, or a session that was gone for a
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
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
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
    override fun onClosed() { main.post { can = null; state(); core.changed() } }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (!t.startsWith("term.")) return false
        main.post {
            if (t == "term.can") { can = m; state(); core.changed(); return@post }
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
                val ssh = c.optJSONObject("ssh")
                // Through USB or Bluetooth the computer's address here is this phone's own.
                if (ssh != null && host != null) ssh.put("host", (listOf(host.address) + host.tail).firstOrNull { it.isNotEmpty() && it != "127.0.0.1" && it != "localhost" } ?: "")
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
            t == "tui.ssh" -> {
                val s = can?.optJSONObject("ssh") ?: return
                val at = s.optString("host").let { if (it.contains(':')) "[$it]" else it }
                val u = Uri.parse("ssh://${Uri.encode(s.optString("user"))}@$at:${s.optInt("port", 22)}")
                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.onFailure { h.post(JSONObject().put("t", "tui.nossh")) }
            }
        }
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

// The Terminal page: the whole page is the terminal. resumed: counts the app's coming to the front, when the shells are
// taken back from full screen.
@Composable
fun TermPage(core: Core, resumed: Int) {
    val ctx = LocalContext.current
    val h = remember { Term.host(ctx, core) { ctx.startActivity(Intent(ctx, TermActivity::class.java)) } }
    LaunchedEffect(resumed, pal) { core.term.attach(h, full = false) }
    DisposableEffect(Unit) { onDispose { core.term.detach(h); h.destroy() } }
    AndroidView({ h.view.also { v -> (v.parent as? ViewGroup)?.removeView(v) } }, Modifier.fillMaxSize())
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
