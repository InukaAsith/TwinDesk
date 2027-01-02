// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins' pages on this phone (shared/plugin-phone.js, docs/plugins.md). A plugin runs on the computer, never here: it gives
// the phone a page of its own, whose files come over the session and stay in this app's cache by version. The page opens
// full screen in a web view that reaches nothing but those files: no network, no files of the phone, no other page. What it
// asks (TwinDesk.call) goes to the plugin on the computer, to the few things the plugin offers a phone.
// Only when the computer offers one; nothing is loaded or kept in memory before a page is opened.
package com.twindesk.android

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color as AColor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class PluginPages(core: Core) : Feature(core) {
    class Page(val id: String, val name: String, val title: String, val desc: String, val color: Color, val icon: ImageVector, val html: String, val ver: String, val files: List<Pair<String, Int>>, val uses: Set<String>, val away: Boolean, val raw: JSONObject)

    companion object {
        const val T = "plugin.ph"
        private val ID = Regex("[a-z][a-z0-9-]{1,39}")
        private val PART = Regex("[\\w@+-][\\w@+. -]*")
        private const val MAX = 8 * 1024 * 1024
        private const val KEEP = 2 * 1024 * 1024
        private val AWAY = setOf("away.json", "state.json", "kept")
        val USES = setOf("notify", "voice", "record", "motion", "clipboard", "share", "open") // shared/plugin-model.js PHONE_USES
        // A path inside the plugin's folder, and nowhere else.
        fun path(p: String) = p.length in 1..200 && p.split('/').all { PART.matches(it) }

        // One page of the computer's offer, or null when it isn't as it should be.
        fun parse(o: JSONObject): Page? {
            val id = o.str("p", 40)
            val html = o.str("html", 200)
            val ver = o.str("ver", 40)
            val list = o.optJSONArray("files") ?: return null
            val files = (0 until list.length()).map { i -> list.optJSONArray(i).let { (it?.optString(0) ?: "") to (it?.optInt(1, -1) ?: -1) } }
            if (!ID.matches(id) || !ver.matches(Regex("[0-9a-f]{8,40}")) || files.size !in 1..200 || files.any { !path(it.first) || it.second < 0 } || files.none { it.first == html }) return null
            if (files.sumOf { it.second.toLong() } > MAX) return null
            val icon = o.optJSONObject("icon")
            val line = icon?.str("line", 2000).orEmpty()
            val fill = icon?.str("fill", 2000).orEmpty()
            val color = o.str("color", 9).takeIf { it.matches(Regex("#[0-9a-fA-F]{6}")) }?.let { Color(AColor.parseColor(it)) } ?: Color(0xFF7C5CFF)
            return Page(id, o.str("name", 60), o.str("title", 40), o.str("desc", 200), color, runCatching { icon64(id, line, fill) }.getOrNull() ?: Ico.plugins, html, ver, files, o.optJSONArray("uses").let { u -> (0 until (u?.length() ?: 0)).map { u!!.optString(it) }.filter { it in USES }.toSet() }, o.optBoolean("away"), o)
        }

        // The plugin's own drawing, on 64 × 64.
        private fun icon64(id: String, line: String, fill: String): ImageVector? {
            if (line.isEmpty() && fill.isEmpty()) return null
            return ImageVector.Builder("plugin-$id", 24.dp, 24.dp, 64f, 64f).apply {
                if (line.isNotEmpty()) addPath(PathParser().parsePathString(line).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = 4.5f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
                if (fill.isNotEmpty()) addPath(PathParser().parsePathString(fill).toNodes(), fill = SolidColor(Color.Black))
            }.build()
        }
    }

    private val main = Handler(Looper.getMainLooper())

    // ---- the computer away ----
    // A plugin that can (phone.away) opens as it was, read-only: its page, the last state and what the page asked to keep
    // (TwinDesk.phone.keep) are beside its files in the cache. Written when its page closes; read once, as TwinDesk starts.
    class Saved(val page: Page, val host: String, val name: String)
    var saved by mutableStateOf<List<Saved>>(emptyList()); private set // main thread
    private var from: Host? = null // the computer of this session, and since when (main thread)
    private var since = 0L
    private var last: Pair<Page, String>? = null // the open page's newest state (main thread)
    init {
        core.bg.execute {
            val l = root.listFiles().orEmpty().mapNotNull { d ->
                runCatching { JSONObject(File(d, "away.json").readText()).let { o -> Saved(parse(o.getJSONObject("page"))!!, o.getString("host"), o.getString("name")) } }.getOrNull()?.takeIf { it.page.id == d.name && missing(it.page).isEmpty() }
            }
            if (l.isNotEmpty()) main.post { saved = l; core.changed() }
        }
    }
    fun savedFrom(id: String) = saved.firstOrNull { it.page.id == id }?.name ?: ""
    // Its page opened with its computer there: from now on it can open without. Another computer's copy goes first.
    private fun remember(p: Page) {
        val h = from ?: return
        if (!p.away) return
        val was = saved.firstOrNull { it.page.id == p.id }
        if (was != null && was.host == h.id && was.page.ver == p.ver && was.name == h.name) return
        saved = saved.filter { it.page.id != p.id } + Saved(p, h.id, h.name)
        core.bg.execute {
            val d = File(root, p.id)
            if (was == null || was.host != h.id) { File(d, "kept").deleteRecursively(); File(d, "state.json").delete() }
            runCatching { d.mkdirs(); File(d, "away.json").writeText(JSONObject().put("page", p.raw).put("host", h.id).put("name", h.name).toString()) }
        }
    }
    private fun keepState() {
        val (p, s) = last ?: return
        last = null
        if (saved.any { it.page.id == p.id }) core.bg.execute { runCatching { val f = File(root, "${p.id}/state.json"); val t = File(f.path + ".part"); t.writeText(s); t.renameTo(f) } }
    }
    fun savedState(id: String, done: (String) -> Unit) = core.bg.execute { done(runCatching { File(root, "$id/state.json").readText() }.getOrDefault("null")) }
    private fun drop(l: List<Saved>) {
        if (l.isEmpty()) return
        saved = saved - l.toSet()
        core.bg.execute { for (x in l) { val d = File(root, x.page.id); File(d, "away.json").delete(); File(d, "state.json").delete(); File(d, "kept").deleteRecursively() } }
    }
    // A computer forgotten here: nothing of it stays.
    fun forget(host: String) { main.post { drop(saved.filter { it.host == host }) } }
    private fun keptFile(id: String, key: String) = File(root, "$id/kept/" + java.security.MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) })
    // At most 2 MB each and 8 MB in all: the ones kept longest ago go.
    @Synchronized fun keep(id: String, key: String, v: String): Boolean {
        val f = keptFile(id, key)
        if (v.isEmpty()) { f.delete(); return true }
        if (v.length > KEEP) return false
        return runCatching {
            f.parentFile?.mkdirs(); val t = File(f.path + ".part"); t.writeText(v); val ok = t.renameTo(f)
            var left = 4L * KEEP
            for (x in f.parentFile?.listFiles().orEmpty().sortedByDescending { it.lastModified() }) { left -= x.length(); if (left < 0 && x != f) x.delete() }
            ok
        }.getOrDefault(false)
    }
    @Synchronized fun kept(id: String, key: String): String = runCatching { keptFile(id, key).readText() }.getOrDefault("")

    // What the computer offers, and of it what shows here: all, less what was removed from this phone (General › Plugins).
    // Away, the ones that can open without it.
    var offered by mutableStateOf<List<Page>>(emptyList()); private set // written on the main thread
    private var off by mutableStateOf(core.store.prefsString("plugins.off", "").split(',').filter { it.isNotEmpty() }.toSet())
    val pages get() = (if (core.host != null) offered else saved.map { it.page }).filter { it.id !in off }
    fun shown(id: String) = id !in off
    // Each as a page of its own in the bar, More and the sidebar, in place of the one Plugins page (Settings › Modules, Arrange).
    var tabs by mutableStateOf(core.store.flag("plugins.tabs", false)); private set
    fun asTabs(on: Boolean) { if (tabs == on) return; tabs = on; core.store.setFlag("plugins.tabs", on); core.changed() }
    // Removed: its page, what it kept here and its notifications go. The plugin on the computer stays as it is.
    fun setShown(id: String, on: Boolean) {
        off = if (on) off - id else off + id
        core.store.setPrefsString("plugins.off", off.joinToString(","))
        if (!on) { Notify.cancelPluginAll(core.ctx, id); saved = saved.filter { it.page.id != id }; core.bg.execute { File(root, id).deleteRecursively(); kept(id).delete() } }
        core.changed()
    }
    private class Ask(val done: (JSONObject) -> Unit)
    private val asks = ConcurrentHashMap<Int, Ask>()
    private val seq = AtomicInteger()
    @Volatile private var open: Pair<String, (String) -> Unit>? = null // the page on the screen, and where its state goes

    override fun onWelcome(host: Host) { main.post { from = host; since = android.os.SystemClock.elapsedRealtime() } }

    override fun onClosed() {
        for (q in asks.keys.toList()) asks.remove(q)?.done?.invoke(JSONObject().put("e", "disconnected"))
        Notify.cancelPlugin(core.ctx) // nobody there hears an answer now; it asks again once back
        main.post {
            keepState()
            // What that computer no longer has, or no longer lets this phone use. Not after a moment there: its plugins start one by one.
            from?.let { h -> if (android.os.SystemClock.elapsedRealtime() - since > 60000) drop(saved.filter { s -> s.host == h.id && offered.none { it.id == s.page.id } }) }
            from = null; offered = emptyList(); scene = null; due = null; light = null; core.changed()
        }
    }

    override fun onMessage(t: String, m: JSONObject): Boolean {
        if (t != T) return false
        when (m.optString("k")) {
            "pages" -> { val l = m.optJSONArray("pages").objs().take(40).mapNotNull(::parse); main.post { offered = l; scenes(m.optJSONArray("scenes").objs()); core.changed() } }
            "a" -> asks.remove(m.optInt("q", -1))?.done?.invoke(m)
            "ask", "notify" -> main.post { note(m) }
            "unask" -> Notify.cancelPlugin(core.ctx, "${m.str("p", 40)}/${m.optInt("i")}")
            "state" -> open?.let { (id, to) ->
                if (id == m.optString("p")) {
                    val s = m.opt("s")?.toString() ?: "null"
                    to(s)
                    main.post { offered.firstOrNull { it.id == id && it.away }?.let { last = it to s } }
                }
            }
        }
        return true
    }

    // ---- scenes for flicked files ---- (phone.scene in the manifest; docs/flick.md, FlickScene.kt)
    // The computer's own choice of animation, drawn here too. Its files come once for each version; until they're here, and
    // with none offered, TwinDesk's own light is drawn.
    class Scene(val page: Page, val data: Any?, val light: Int?)
    var scene: Scene? = null; private set // main thread; set once its files are here
    private fun scenes(l: List<JSONObject>) {
        scene = null; due = null; light = null
        val o = l.firstOrNull() ?: return
        val p = parse(o) ?: return
        val look = o.optJSONObject("look") ?: return
        val hex = look.str("light", 9).ifEmpty { (look.opt("data") as? JSONObject)?.optString("colour").orEmpty() }
        val s = Scene(p, look.opt("data"), hex.takeIf { it.matches(Regex("#[0-9a-fA-F]{6}")) }?.let { AColor.parseColor(it) })
        light = s.light
        due = s
        again()
    }
    private var due: Scene? = null // what the computer draws with, its files here or not
    private var fetching: Scene? = null
    // Not here yet (over Bluetooth alone they don't come, or it broke off): asked for again at each flick.
    fun again() {
        val s = due ?: return
        if (scene != null || fetching === s || !core.flickIn.on || core.host == null || core.link.ble) return
        fetching = s
        fetch(s.page, {}) { e -> main.post { if (fetching === s) fetching = null; if (e.isEmpty() && core.host != null && due === s) scene = s } }
    }
    var light: Int? = null; private set // the colour it lights up in

    // A notification of a plugin that says it uses them; a question has two buttons.
    private fun note(m: JSONObject) {
        val p = pages.firstOrNull { it.id == m.optString("p") && "notify" in it.uses } ?: return
        val ask = m.optString("k") == "ask"
        Notify.plugin(core.ctx, "${p.id}/${m.optInt("i")}", p, core.host?.name ?: "", m.str("title", 100), m.str("text", 600),
            if (ask) m.str("yes", 24).ifEmpty { tr("Allow") } to m.str("no", 24).ifEmpty { tr("Deny") } else null)
    }

    // Its buttons (ActionReceiver): "<plugin>/<question>".
    fun answer(tag: String, ok: Boolean) {
        val (p, i) = tag.split('/').takeIf { it.size == 2 } ?: return
        // Allow only on an unlocked phone. Android 12 and later ask for the unlock themselves (Notify.plugin).
        if (ok && core.ctx.getSystemService(android.app.KeyguardManager::class.java)?.isDeviceLocked == true) return
        if (core.send(msg(T, "k" to "asked", "p" to p, "i" to (i.toIntOrNull() ?: return), "ok" to ok))) Notify.cancelPlugin(core.ctx, tag)
    }

    // What a page keeps here (TwinDesk.phone.store), one small file for each plugin.
    private fun kept(id: String) = File(core.ctx.filesDir, "plugin-store/$id.json")
    @Synchronized fun get(id: String, key: String): String = runCatching { JSONObject(kept(id).readText()).optString(key, "") }.getOrDefault("")
    @Synchronized fun set(id: String, key: String, v: String): Boolean {
        val o = runCatching { JSONObject(kept(id).readText()) }.getOrDefault(JSONObject())
        if (v.isEmpty()) o.remove(key) else o.put(key, v)
        val t = o.toString()
        if (key.length > 100 || t.length > 256 * 1024) return false
        return runCatching { val f = kept(id); f.parentFile?.mkdirs(); val tmp = File(f.path + ".part"); tmp.writeText(t); tmp.renameTo(f) }.getOrDefault(false)
    }

    // Something of the plugin there. done: {d} or {e}, once, on any thread.
    fun ask(m: JSONObject, ms: Long = 60000, done: (JSONObject) -> Unit) {
        val q = seq.incrementAndGet()
        asks[q] = Ask(done)
        if (!core.send(m.put("q", q))) { asks.remove(q)?.done?.invoke(JSONObject().put("e", "disconnected")); return }
        core.bg.schedule({ asks.remove(q)?.done?.invoke(JSONObject().put("e", "no answer")) }, ms, TimeUnit.MILLISECONDS)
    }

    fun show(id: String, onState: (String) -> Unit) { open = id to onState; core.send(msg(T, "k" to "open", "p" to id)) }
    fun hide(id: String) { if (open?.first == id) { keepState(); open = null; core.send(msg(T, "k" to "close", "p" to id)) } }

    private val root get() = File(core.ctx.cacheDir, "plugin-pages")
    fun dir(p: Page) = File(root, "${p.id}/${p.ver}")
    // The page's files here, whole: null while some are missing.
    private fun missing(p: Page) = p.files.filter { (f, n) -> File(dir(p), f).length() != n.toLong() || !File(dir(p), f).isFile }

    // Fetches what is missing, one after the other. done: "" or why not; on any thread.
    fun fetch(p: Page, progress: (Float) -> Unit, done: (String) -> Unit) {
        core.bg.execute {
            val want = missing(p)
            val total = want.sumOf { it.second.toLong() }.coerceAtLeast(1)
            var got = 0L
            fun next(i: Int) {
                if (i >= want.size) {
                    // The versions before it go.
                    File(root, p.id).listFiles()?.forEach { if (it.name != p.ver && it.name !in AWAY) it.deleteRecursively() }
                    main.post { remember(p) }
                    return done("")
                }
                val (f, size) = want[i]
                val buf = java.io.ByteArrayOutputStream(size)
                fun part() {
                    ask(msg(T, "k" to "get", "p" to p.id, "f" to f, "at" to buf.size()), 30000) { a ->
                        val d = a.optJSONObject("d")
                        val b = d?.let { runCatching { Base64.decode(it.optString("data"), Base64.DEFAULT) }.getOrNull() }
                        if (b == null || d.optInt("size", -1) != size || (b.isEmpty() && size > 0) || buf.size() + b.size > size) return@ask done(a.str("e", 300).ifEmpty { "changed" })
                        buf.write(b); got += b.size
                        progress(got.toFloat() / total)
                        if (buf.size() < size) return@ask part()
                        val to = File(dir(p), f)
                        val ok = runCatching { to.parentFile?.mkdirs(); val tmp = File(to.path + ".part"); tmp.writeBytes(buf.toByteArray()); tmp.renameTo(to) }.getOrDefault(false)
                        if (!ok) return@ask done("no space")
                        next(i + 1)
                    }
                }
                part()
            }
            next(0)
        }
    }
}

// The page: the plugins on the computer that have something for the phone.
@Composable
fun PluginsPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change
    val ctx = LocalContext.current
    val name = core.host?.name ?: core.pluginPages.pages.firstOrNull()?.let { core.pluginPages.savedFrom(it.id) } ?: ""
    PageHead(tr("Plugins"), if (core.host != null) tr("From the plugins on {name}. They run there.", "name" to name) else tr("{name} isn’t connected. These open as they were, read-only.", "name" to name))
    for (p in core.pluginPages.pages) {
        Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(pal.card).clickable { PluginActivity.open(ctx, p.id) }.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)).background(p.color), contentAlignment = Alignment.Center) { Icon(p.icon, null, tint = Color.White, modifier = Modifier.size(26.dp)) }
            Column(Modifier.padding(start = 14.dp).weight(1f)) {
                Text(p.title, color = pal.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (p.desc.isNotEmpty()) Text(p.desc, color = pal.muted, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
    if (core.host != null && core.link.ble) Text(tr("They open while this phone and {name} are on Wi-Fi.", "name" to name), color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp))
}

class PluginActivity : ComponentActivity() {
    companion object {
        fun open(ctx: Context, id: String) = ctx.startActivity(Intent(ctx, PluginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("id", id))
    }

    private var web: PluginWeb? = null
    var away by mutableStateOf(false) // the page on the screen opened without its computer
    var recording by mutableStateOf(0L) // since when the page has the microphone; 0: it hasn't
    private var picked: ValueCallback<Array<Uri>>? = null
    private val pick = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { l -> picked?.onReceiveValue(l.toTypedArray()); picked = null }

    private var asked: ((Boolean) -> Unit)? = null
    private val permit = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> asked?.invoke(ok); asked = null }
    // The microphone, asked for the first time.
    fun microphone(done: (Boolean) -> Unit) { if (PageSound.allowed(this)) done(true) else { asked?.invoke(false); asked = done; permit.launch(android.Manifest.permission.RECORD_AUDIO) } }

    private var spoken: ((String) -> Unit)? = null
    private val listen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        spoken?.invoke(r.data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty()); spoken = null
    }
    // One sentence, by the phone's own speech service (its window asks for the microphone, not this app).
    fun voice(done: (String?) -> Unit) {
        spoken?.invoke(""); spoken = done
        val i = Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        if (runCatching { listen.launch(i) }.isFailure) { spoken = null; done(null) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val core = Core.get(this)
        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { web?.goBack { if (!it) finish() } ?: finish() }
        })
        val id = intent?.getStringExtra("id").orEmpty()
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContent {
            Theme {
                val v by core.version.collectAsState()
                @Suppress("UNUSED_EXPRESSION") v
                val page = core.pluginPages.pages.firstOrNull { it.id == id }
                var at by remember { mutableStateOf(0f) }
                var why by remember { mutableStateOf("") }
                var ready by remember { mutableStateOf<PluginPages.Page?>(null) }
                var again by remember { mutableStateOf(0) }
                // Gone for a moment (the network changed), the page stays; back in a new version, it opens anew.
                val there = core.host != null
                LaunchedEffect(page?.ver, there, again) {
                    if (page == null) return@LaunchedEffect
                    why = ""
                    if (ready?.ver == page.ver) { web?.back(); return@LaunchedEffect }
                    core.pluginPages.fetch(page, { at = it }) { e -> runOnUiThread { if (e.isEmpty()) ready = page else why = e } }
                }
                LaunchedEffect(there, page == null) { if (!there || page == null) web?.noMic(tr("The computer didn’t answer.")) }
                Column(Modifier.fillMaxSize().background(pal.content)) {
                    // Opened without its computer: said above it, until that one is back.
                    if (ready != null && away) Text(tr("As it was on {name}. Read-only until it’s connected.", "name" to core.pluginPages.savedFrom(id)), color = pal.muted, fontSize = 13.sp,
                        modifier = Modifier.fillMaxWidth().background(pal.card).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(horizontal = 16.dp, vertical = 8.dp))
                Box(Modifier.fillMaxSize().then(if (ready != null && away) Modifier.consumeWindowInsets(WindowInsets.safeDrawing.only(WindowInsetsSides.Top)) else Modifier)) {
                    val r = ready
                    if (r != null) {
                        val dark = pal.content.luminance() < 0.5f
                        LaunchedEffect(dark) { WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !dark }
                        val accent = pal.accent.toArgb()
                        androidx.compose.runtime.key(r.ver) {
                            AndroidView(modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), factory = { c ->
                                PluginWeb(c, this@PluginActivity, core, r, dark, accent) { cb -> picked?.onReceiveValue(null); picked = cb; pick.launch("image/*") }.also { web = it }.view
                            })
                            DisposableEffect(Unit) { onDispose { web?.destroy(); web = null } }
                        }
                    }
                    if (recording != 0L) Recording(recording, Modifier.align(Alignment.TopCenter)) { web?.endMic() }
                    if (page == null || r == null) Column(Modifier.align(Alignment.Center).padding(32.dp).clip(RoundedCornerShape(16.dp)).background(pal.card).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(when {
                            page == null && core.host == null -> tr("Waiting for the computer…")
                            page == null -> tr("This plugin is off on {name}.", "name" to (core.host?.name ?: ""))
                            why == "wifi" -> tr("It opens while this phone and {name} are on Wi-Fi.", "name" to (core.host?.name ?: ""))
                            why == "not allowed" -> tr("{name} doesn’t allow this phone to use it.", "name" to (core.host?.name ?: ""))
                            why.isNotEmpty() -> tr("It couldn’t be opened. Try again.")
                            else -> tr("Opening {name}…", "name" to page.title)
                        }, color = pal.text, fontSize = 15.sp)
                        if (page != null && why.isEmpty()) Box(Modifier.padding(top = 14.dp).fillMaxWidth(0.6f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(pal.line)) { Box(Modifier.fillMaxWidth(at.coerceIn(0f, 1f)).height(4.dp).background(pal.accent)) }
                        Row(Modifier.padding(top = 8.dp)) {
                            TextButton({ finish() }) { Text(tr("Close"), color = pal.accent) }
                            if (page != null && why.isNotEmpty()) TextButton({ again++ }) { Text(tr("Try again"), color = pal.accent) }
                        }
                    }
                }
                }
            }
        }
    }

    // Its state comes only while it is on the screen.
    override fun onStart() { super.onStart(); web?.back() }
    override fun onStop() { web?.away(); super.onStop() }
}

// Over the page while it has the microphone; a tap ends it.
@Composable
private fun Recording(since: Long, modifier: Modifier, end: () -> Unit) {
    var s by remember { mutableStateOf(0L) }
    LaunchedEffect(since) { while (true) { s = (android.os.SystemClock.elapsedRealtime() - since) / 1000; kotlinx.coroutines.delay(500) } }
    Row(modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top)).padding(top = 8.dp).clip(RoundedCornerShape(18.dp)).background(Color(0xFFC62828)).clickable { end() }.padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(9.dp).clip(RoundedCornerShape(5.dp)).background(Color.White))
        Text("${tr("Recording")} · ${String.format(java.util.Locale.ROOT, "%d:%02d", s / 60, s % 60)} · ${tr("Stop")}", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp))
    }
}

private val none get() = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
// Every request of a plugin's page ends here: its own files, or nothing.
internal fun pluginFile(page: PluginPages.Page, dir: File, bridge: () -> ByteArray, u: Uri, head: String = ""): WebResourceResponse {
    if ("${u.scheme}://${u.host}" != "https://${page.id}.plugin.invalid" || u.port != -1) return none
    val f = u.path.orEmpty().removePrefix("/")
    val headers = mapOf("Content-Security-Policy" to "default-src 'self' blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'", "Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff")
    if (f == "@bridge.js") return WebResourceResponse("text/javascript", "utf-8", 200, "OK", headers, ByteArrayInputStream(bridge()))
    if (page.files.none { it.first == f }) return none
    var data = runCatching { File(dir, f).readBytes() }.getOrNull() ?: return none
    val type = when (f.substringAfterLast('.').lowercase()) {
        "html" -> "text/html"; "js", "mjs" -> "text/javascript"; "css" -> "text/css"; "json" -> "application/json"; "svg" -> "image/svg+xml"
        "png" -> "image/png"; "jpg", "jpeg" -> "image/jpeg"; "webp" -> "image/webp"; "gif" -> "image/gif"; "woff2" -> "font/woff2"; "woff" -> "font/woff"; "ttf" -> "font/ttf"; "txt", "md" -> "text/plain"
        else -> "application/octet-stream"
    }
    if (f == page.html) data = data.toString(Charsets.UTF_8).let { h -> val i = Regex("<head[^>]*>", RegexOption.IGNORE_CASE).find(h)?.range?.last?.plus(1) ?: 0; h.substring(0, i) + head + "<script src=\"/@bridge.js\"></script>" + h.substring(i) }.toByteArray()
    return WebResourceResponse(type, if (type.startsWith("text/") || type.endsWith("json") || type.endsWith("xml")) "utf-8" else null, 200, "OK", headers, ByteArrayInputStream(data))
}

// One plugin's page in a web view.
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
private class PluginWeb(private val ctx: Context, private val act: PluginActivity, private val core: Core, private val page: PluginPages.Page, private val dark: Boolean, private val accent: Int, private val choose: (ValueCallback<Array<Uri>>) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val origin = "https://${page.id}.plugin.invalid" // answered here, never asked of a network
    private val dir = core.pluginPages.dir(page)
    @Volatile private var gone = false
    @Volatile private var away = core.host == null // opened from what this phone kept; ends as the computer is back
    init { act.away = away }
    private var motion: Motion? = null
    // assets/web/plugin-bridge.js, the same on iPhone, told how the app looks.
    private val bridge: ByteArray by lazy {
        val look = JSONObject().put("dark", dark).put("accent", "#%06x".format(accent and 0xFFFFFF)).put("os", "android").put("name", Build.MODEL).put("away", away).put("can", org.json.JSONArray(page.uses.filter { it != "record" || PageSound.there(ctx) }))
        "window.__tdLook=$look;\n".toByteArray() + ctx.assets.open("web/plugin-bridge.js").use { it.readBytes() }
    }

    // ---- the microphone ---- (TwinDesk.phone.record; PageSound.kt). Only after a tap in the page, one at a time, on the main thread.
    private var mic: PageSound? = null
    private var micFor = 0 // the page's question that waits for the sound; 0: none
    private var touched = 0L
    private fun record(i: Int, a: JSONObject) {
        if (!a.optBoolean("tap") && android.os.SystemClock.elapsedRealtime() - touched > 5000) return js(i, "record: only after a tap", "null")
        if (away || core.host == null) return js(i, tr("The computer didn’t answer."), "null")
        if (!PageSound.there(ctx)) return js(i, tr("Couldn’t record"), "null")
        if (micFor != 0) return js(i, PageSound.taken, "null")
        micFor = i
        act.microphone { ok ->
            if (micFor != i) return@microphone // stopped while it was asked
            if (!ok) return@microphone noMic(tr("Allow TwinDesk to use the microphone in this phone’s settings."))
            if (gone || !shown || core.host == null) return@microphone noMic(tr("Couldn’t record"))
            fun sound(b: ByteArray, type: String) = JSONObject().put("audio", Base64.encodeToString(b, Base64.NO_WRAP)).put("type", type).toString()
            lateinit var s: PageSound
            s = PageSound(act.applicationContext, if (a.optBoolean("parts")) { b -> val v = sound(b, "audio/aac"); main.post { if (mic === s) js(-4, "", v) } } else null) { b, why ->
                val v = if (b != null) sound(b, "audio/mp4") else "null"
                main.post { if (mic === s) { mic = null; micFor = 0; act.recording = 0; js(i, why, v) } }
            }
            mic = s
            act.recording = android.os.SystemClock.elapsedRealtime()
            s.start()
        }
    }
    // The page gets what there is.
    fun endMic() { val m = mic; if (m != null) m.stop() else noMic(tr("Couldn’t record")) }
    // What there is goes, and the page hears why.
    fun noMic(why: String) {
        val i = micFor
        if (i == 0) return
        mic?.cancel(why)
        mic = null; micFor = 0; act.recording = 0
        js(i, why, "null")
    }

    @SuppressLint("ClickableViewAccessibility") // it only looks; the page gets every touch
    val view: WebView = WebView(ctx).apply {
        setOnTouchListener { _, e -> if (e.actionMasked == android.view.MotionEvent.ACTION_DOWN || e.actionMasked == android.view.MotionEvent.ACTION_UP) touched = android.os.SystemClock.elapsedRealtime(); false }
        layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = true // the pictures the person picks
        settings.domStorageEnabled = false
        settings.databaseEnabled = false
        settings.setGeolocationEnabled(false)
        settings.setSupportMultipleWindows(false)
        settings.setSupportZoom(false)
        settings.textZoom = 100
        setBackgroundColor(if (dark) AColor.rgb(18, 18, 18) else AColor.WHITE)
        overScrollMode = WebView.OVER_SCROLL_NEVER
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true // it stays on its page
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse = pluginFile(page, dir, { bridge }, r.url)
            override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail): Boolean { gone = true; (v.context as? android.app.Activity)?.finish(); return true }
        }
        webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean { choose(cb); return true }
        }
        addJavascriptInterface(Bridge(), "TDPlugin")
        loadUrl("$origin/${page.html}")
    }

    private inner class Bridge {
        @JavascriptInterface fun ready() { main.post { back() } }
        @JavascriptInterface fun call(i: Int, op: String, args: String) {
            val a = runCatching { JSONObject(args) }.getOrDefault(JSONObject())
            if (op.startsWith("@")) { main.post { if (!gone) own(i, op, a) }; return }
            if (away) return js(i, tr("Read-only until {name} is connected.", "name" to core.pluginPages.savedFrom(page.id)), "null")
            core.pluginPages.ask(msg(PluginPages.T, "k" to "call", "p" to page.id, "op" to op.take(60), "a" to a)) { r ->
                val e = if (r.has("e")) when (val x = r.str("e", 300)) {
                    "wifi" -> tr("This works while both devices are on Wi-Fi.")
                    "disconnected", "no answer", "off" -> tr("The computer didn’t answer.")
                    else -> x
                } else ""
                js(i, e, if (r.has("d")) r.opt("d").let { if (it is String) JSONObject.quote(it) else it.toString() } else "null")
            }
        }
    }

    // The phone's own things. What its manifest doesn't name is refused.
    private fun own(i: Int, op: String, a: JSONObject) {
        fun ok(v: String = "true") = js(i, "", v)
        val need = when (op) { "@copy", "@paste" -> "clipboard"; "@share" -> "share"; "@open" -> "open"; "@voice" -> "voice"; "@motion" -> "motion"; "@record", "@stopRecord" -> "record"; else -> "" }
        if (need.isNotEmpty() && need !in page.uses) return js(i, "phone.uses: $need", "null")
        // Kept for when the computer is away: also as the page goes off the screen.
        if (op == "@keep" || op == "@kept") { core.bg.execute {
            if (op == "@kept") ok(JSONObject().put("v", core.pluginPages.kept(page.id, a.str("key", 200))).toString())
            else if (page.away && !away && core.pluginPages.keep(page.id, a.str("key", 200), a.optString("v"))) ok() else js(i, if (page.away) "not kept" else "phone.away", "null")
        }; return }
        if (!shown) return js(i, "not on the screen", "null")
        when (op) {
            "@haptic" -> { view.performHapticFeedback(when (a.optString("kind")) {
                "heavy" -> android.view.HapticFeedbackConstants.LONG_PRESS
                "good" -> if (Build.VERSION.SDK_INT >= 30) android.view.HapticFeedbackConstants.CONFIRM else android.view.HapticFeedbackConstants.VIRTUAL_KEY
                "bad" -> if (Build.VERSION.SDK_INT >= 30) android.view.HapticFeedbackConstants.REJECT else android.view.HapticFeedbackConstants.LONG_PRESS
                else -> android.view.HapticFeedbackConstants.VIRTUAL_KEY
            }); ok() }
            "@awake" -> { view.keepScreenOn = a.optBoolean("on"); ok() }
            "@turn" -> { act.requestedOrientation = when (a.optString("how")) { "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT; "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE; else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }; ok() }
            "@copy" -> { ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(page.title, a.str("text", 400_000))); ok() }
            "@paste" -> ok(JSONObject().put("text", ctx.getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString()?.take(400_000).orEmpty()).toString())
            "@share" -> { runCatching { act.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, a.str("title", 200)).putExtra(Intent.EXTRA_TEXT, a.str("text", 100_000)), null)) }; ok() }
            "@open" -> { val u = Uri.parse(a.str("url", 2000)); if (u.scheme != "https" || u.host.isNullOrEmpty()) return js(i, "an https address", "null"); runCatching { act.startActivity(Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)) }; ok() }
            "@voice" -> act.voice { t -> if (t == null) js(i, tr("This phone has no speech service."), "null") else ok(JSONObject().put("text", t).toString()) }
            "@motion" -> { motion?.stop(); motion = if (a.optBoolean("on")) Motion(ctx) { m -> js(-2, "", m) }.also { it.start() } else null; ok() }
            "@record" -> record(i, a)
            "@stopRecord" -> { endMic(); ok() }
            "@get" -> ok(JSONObject().put("v", core.pluginPages.get(page.id, a.str("key", 100))).toString())
            "@set" -> if (core.pluginPages.set(page.id, a.str("key", 101), a.optString("v"))) ok() else js(i, "full", "null")
            "@close" -> { ok(); act.finish() }
            else -> js(i, "no $op", "null")
        }
    }
    // The page's own way back, or false: then it closes.
    fun goBack(done: (Boolean) -> Unit) { if (gone) done(false) else view.evaluateJavascript("window.__td?__td.back():false") { done(it == "true") } }
    private var shown = false

    private fun js(i: Int, e: String, v: String) { main.post { if (!gone) view.evaluateJavascript("__td($i,${JSONObject.quote(e)},$v)", null) } }
    fun back() {
        if (gone) return
        shown = true; view.onResume()
        if (away && core.host == null) return core.pluginPages.savedState(page.id) { s -> if (away) js(-1, "", s) }
        if (away) { away = false; act.away = false; js(-3, "", "false") }
        core.pluginPages.show(page.id) { s -> js(-1, "", s) }
    }
    fun away() { shown = false; noMic(tr("Couldn’t record")); motion?.stop(); motion = null; core.pluginPages.hide(page.id); if (!gone) view.onPause() }
    fun destroy() { shown = false; noMic(""); motion?.stop(); motion = null; core.pluginPages.hide(page.id); gone = true; view.stopLoading(); (view.parent as? ViewGroup)?.removeView(view); view.destroy() }
}
