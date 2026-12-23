// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A home screen widget's settings (Widgets.kt): shown as it's placed, and from the home screen's own
// Edit later (Android 12 and later; before that, place it again). The computer when several are paired,
// the look, and what it holds: what to send, the actions and their order.
// Exported because home screens open it: it takes nothing but the id of a widget that is ours, and only
// Save here changes anything.
package com.twindesk.android

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView

class WidgetConfigActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        setResult(RESULT_CANCELED, result) // left without Save: the home screen takes a new one away again
        val info = runCatching { AppWidgetManager.getInstance(this).getAppWidgetInfo(id) }.getOrNull()
        val kind = info?.provider?.takeIf { it.packageName == packageName }?.let { p -> Widgets.CLASSES.entries.firstOrNull { it.value.name == p.className }?.key }
        if (kind == null) return finish()
        enableEdgeToEdge()
        val core = Core.get(this)
        val new = !WidgetStore.has(this, id)
        val first = WidgetStore.load(this, id, kind)
        setContent {
            Theme {
                WidgetSettings(core, kind, first, new, cancel = { finish() }) { c ->
                    WidgetStore.save(this, id, c)
                    core.widgets.redraw(id)
                    setResult(RESULT_OK, result)
                    finish()
                }
            }
        }
    }
}

private fun title(k: WidgetKind) = when (k) {
    WidgetKind.PERF -> tr("PC performance"); WidgetKind.MEDIA -> tr("Now playing"); WidgetKind.SEND -> tr("Send to computer")
    WidgetKind.ACTIONS -> tr("Quick actions"); WidgetKind.UNLOCK -> tr("Unlock")
}

@Composable
private fun WidgetSettings(core: Core, kind: WidgetKind, first: WidgetConf, new: Boolean, cancel: () -> Unit, save: (WidgetConf) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value
    val hosts = core.hosts()
    var host by rememberSaveable { mutableStateOf(first.host) }
    var glass by rememberSaveable { mutableStateOf(first.glass) }
    var items by rememberSaveable { mutableStateOf(first.items.joinToString(",")) }
    val list = WidgetActs.parse(items)
    val conf = WidgetConf(host, glass, list)
    val set = { l: List<String> -> items = l.joinToString(",") }

    Column(Modifier.fillMaxSize().background(pal.content).safeDrawingPadding()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 14.dp)) {
            PageHead(title(kind), tr("Widget settings"))
            // As it will look, on something colourful so Glass shows.
            Box(Modifier.fillMaxWidth().padding(bottom = 16.dp).clip(RoundedCornerShape(22.dp))
                .background(Brush.linearGradient(listOf(Color(0xFF5E5CE6), Color(0xFF0A84FF), Color(0xFF30B0C7)))).padding(18.dp)) {
                val h = when (kind) { WidgetKind.PERF -> 180; WidgetKind.ACTIONS -> 180; WidgetKind.MEDIA -> 110; else -> 84 }
                val name = hosts.firstOrNull { host.isEmpty() || it.id == host }?.name ?: tr("Your computer")
                AndroidView({ FrameLayout(it) }, Modifier.fillMaxWidth().height(h.dp)) { f ->
                    val w = (f.width / f.resources.displayMetrics.density).toInt().takeIf { it > 0 } ?: (f.resources.configuration.screenWidthDp - 68)
                    f.removeAllViews()
                    runCatching { f.addView(WidgetDraw.draw(ctx, 0, WidgetDraw.example(ctx, kind, conf, name), WidgetDraw.colors(ctx), w, h, live = false).apply(ctx, f)) }
                }
            }
            if (hosts.size > 1 || host.isNotEmpty()) MacCard(tr("Computer")) {
                Pick(tr("Whichever is connected"), "", host.isEmpty(), true) { host = "" }
                for (h in hosts) Pick(h.name, "", host == h.id, false) { host = h.id }
            }
            MacCard(tr("Look")) {
                Pick(tr("Solid"), "", !glass, true) { glass = false }
                Pick(tr("Glass"), tr("Your wallpaper shows through"), glass, false) { glass = true }
            }
            if (kind == WidgetKind.PERF) Note(tr("Tap the widget to read the computer’s numbers. It asks for nothing by itself."))
            if (kind == WidgetKind.SEND) MacCard(tr("What to send")) {
                WidgetActs.SEND.forEachIndexed { i, id ->
                    SwitchRow(names(ctx, id, false).second, "", id in list, first = i == 0) { on -> set(WidgetActs.SEND.filter { if (it == id) on else it in list }) }
                }
            }
            if (kind == WidgetKind.ACTIONS) Actions(core, list, set)
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = cancel) { Text(tr("Cancel"), color = pal.accent) }
            Button(onClick = { save(conf) }, enabled = list.isNotEmpty() || (kind != WidgetKind.ACTIONS && kind != WidgetKind.SEND), shape = RoundedCornerShape(50),
                colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = Color.White)) { Text(if (new) tr("Add widget") else tr("Save"), fontWeight = FontWeight.SemiBold) }
        }
    }
}

@Composable
private fun Pick(label: String, hint: String, on: Boolean, first: Boolean, pick: () -> Unit) =
    MacRow(label, hint, first, onClick = pick) { RadioButton(selected = on, onClick = pick) }

// The chosen ones in their order, then the rest, the Deck's tiles among them while its computer is connected.
@Composable
private fun Actions(core: Core, list: List<String>, set: (List<String>) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val tiles = if (!core.moduleOn("deck") || !core.deck.offered) emptyList() else core.deck.spaces.filter { it.optString("kind") != "windows" }
        .flatMap { it.optJSONArray("pages").objs() }.flatMap { it.optJSONArray("tiles").objs() }
        .filter { t -> t.optJSONObject("action")?.let { it.optString("k") !in listOf("nav", "none", "slider", "widget") && core.deck.runs(it) } == true && WidgetActs.known(WidgetActs.TILE + t.optString("id")) }
    remember(core.deck.layout) { tiles.forEach { WidgetStore.setTile(ctx, WidgetActs.TILE + it.optString("id"), deckIcon(it), deckLabel(it, core.deck.platform)) }; 0 }
    MacCard(tr("Actions")) {
        if (list.isEmpty()) MacRow(tr("No actions chosen"), "", true)
        list.forEachIndexed { i, id ->
            MacRow(names(ctx, id, false).second, if (id.startsWith(WidgetActs.TILE)) tr("Deck") else "", i == 0) {
                if (i > 0) IconButton(onClick = { set(list.toMutableList().apply { add(i - 1, removeAt(i)) }) }) { Icon(Ico.left, tr("Earlier"), tint = pal.muted, modifier = Modifier.size(18.dp).rotate(90f)) }
                IconButton(onClick = { set(list - id) }) { Icon(Ico.minus, tr("Remove"), tint = pal.bad, modifier = Modifier.size(18.dp)) }
            }
        }
    }
    Note(tr("As many as fit are shown. Make the widget larger for more."))
    val rest = WidgetActs.ALL.filter { it !in list } + tiles.map { WidgetActs.TILE + it.optString("id") }.filter { it !in list }
    if (rest.isNotEmpty()) MacCard(tr("Add")) {
        rest.forEachIndexed { i, id ->
            val hint = when {
                id.startsWith(WidgetActs.TILE) -> tr("Deck")
                id == "wake" -> tr("While the computer sleeps, over the network")
                id == "mute" -> tr("Volume to 0 and back")
                else -> ""
            }
            MacRow(names(ctx, id, false).second, hint, i == 0) {
                IconButton(onClick = { if (list.size < WidgetActs.MAX) set(list + id) }) { Icon(Ico.plus, tr("Add"), tint = pal.accent, modifier = Modifier.size(18.dp)) }
            }
        }
    }
}
