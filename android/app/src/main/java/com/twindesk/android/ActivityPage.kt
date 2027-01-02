// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (as on the computers, shared/ui/ui-timeline.js): what was copied both ways, the computer's
// notifications shown here, and files sent and received, newest first, with a filter. Built only from
// what TwinDesk already keeps (History.kt, Files.recent): nothing more is recorded for it, and with the
// module off (General › Modules) the page isn't there. On a phone a copied item is copied again with a tap; on a
// tablet a tap shows it beside the list.
package com.twindesk.android

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

private data class Act(val at: Long, val kind: String, val title: String, val text: String, val dir: String = "", val times: Int = 1) {
    val key: String get() = "$kind:$at"
}

@Composable
internal fun ActivityPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change
    val name = core.host?.name ?: core.hosts().firstOrNull()?.name ?: tr("the computer")
    var kind by rememberSaveable { mutableStateOf("all") }
    // Its own switch: off, nothing is read or listed (History isn't opened for it).
    var on by rememberSaveable { mutableStateOf(core.store.flag("activity.on", true)) }
    PageHead(tr("Activity"), tr("Clipboard, notifications and files, newest first."), master = on) { on = it; core.store.setFlag("activity.on", it); core.changed() }
    if (!on) {
        MacCard { MacRow(tr("Off. Nothing is read or listed."), "", first = true) }
        return
    }
    val clips = core.history.clip().map { Act(it.at, "clip", if (it.dir == "in") tr("Copied on {name}", "name" to name) else tr("Copied here"), it.text, it.dir) }
    val notifs = core.history.notifs().map { Act(it.at, "notif", listOf(it.app, it.title).filter { s -> s.isNotEmpty() }.joinToString(": "), it.text) }
    val lines = core.files.recent.toList()
    val stamps = core.files.recentAt.toList()
    val files = lines.mapIndexedNotNull { i, s -> stamps.getOrNull(i)?.let { Act(it, "file", s, "") } }
    val all = (clips + notifs + files).sortedByDescending { it.at }
    val opts = listOf("all" to tr("All"), "clip" to tr("Clipboard"), "notif" to tr("Notifications"), "file" to tr("Files"))
    val list = remember(all, kind) { folded(if (kind == "all") all else all.filter { it.kind == kind }).take(200) }
    Choice(opts, kind, Modifier.padding(bottom = 6.dp)) { kind = it }
    if (list.isEmpty()) {
        MacCard(modifier = Modifier.padding(top = 10.dp)) { Empty(listOf(Ico.clipboard, Ico.activity, Ico.files), tr("Nothing yet"), tr("Keep history on Clipboard or Notifications to keep it after TwinDesk closes")) }
        return
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // A tablet: the picked one beside the list, whole. A phone: a tap copies it.
        if (maxWidth < 660.dp) { ActList(list, null) { if (it.kind == "clip") core.clip.copyAgain(Clip.Item(it.dir, it.text)) }; return@BoxWithConstraints }
        var sel by rememberSaveable { mutableStateOf("") }
        val open = list.firstOrNull { it.key == sel } ?: list.first()
        Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
            Box(Modifier.weight(1f)) { ActList(list, open.key) { sel = it.key } }
            ActDetail(core, open, Modifier.padding(top = 38.dp).width(minOf(this@BoxWithConstraints.maxWidth * 0.4f, 380.dp)))
        }
    }
}

// The same thing several times in a row: once, with how many.
private fun folded(l: List<Act>): List<Act> {
    val out = ArrayList<Act>()
    for (e in l) {
        val last = out.lastOrNull()
        if (last != null && last.kind == e.kind && last.title == e.title && last.text == e.text) out[out.lastIndex] = last.copy(times = last.times + 1) else out += e
    }
    return out
}

private fun Act.icon() = when (kind) { "clip" -> Ico.clipboard; "notif" -> Ico.bell; else -> Ico.files }
// What it is first: the words copied, then where from; a notification's app and title, then its text.
private fun Act.head() = (if (kind == "clip") text.trim().replace(Regex("\\s+"), " ").take(200) else title).ifEmpty { text }
private fun Act.sub() = (if (kind == "clip") title else text.replace('\n', ' ')).let { if (times > 1) (if (it.isEmpty()) "" else "$it ") + "×$times" else it }

@Composable
private fun ActList(list: List<Act>, picked: String?, tap: (Act) -> Unit) {
    val time = DateFormat.getTimeInstance(DateFormat.SHORT)
    // Now (the last hour), today, then each day.
    val day = java.text.SimpleDateFormat("yyyyMMdd", java.util.Locale.ROOT)
    val now = System.currentTimeMillis(); val today = day.format(Date(now))
    val locale = I18n.locale()
    val groups = remember(list) {
        list.groupBy { val d = day.format(Date(it.at)); if (now - it.at < 3_600_000L) "now" else d }.toList()
    }
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        for ((g, items) in groups) {
            Text(when (g) { "now" -> tr("Now"); today -> tr("Today"); else -> DateFormat.getDateInstance(DateFormat.LONG, locale).format(Date(items[0].at)) },
                color = pal.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, top = 12.dp, bottom = 8.dp))
            items.forEachIndexed { i, e ->
                val on = picked == e.key
                val t = if (on || i == 0) 24.dp else 6.dp
                val b = if (on || i == items.lastIndex) 24.dp else 6.dp
                Row(
                    Modifier.padding(bottom = 3.dp).fillMaxWidth().clip(RoundedCornerShape(topStart = t, topEnd = t, bottomStart = b, bottomEnd = b))
                        .background(if (on) pal.accentSoft else pal.card)
                        .then(if (picked != null || e.kind == "clip") Modifier.clickable { tap(e) } else Modifier)
                        .heightIn(min = 68.dp).padding(horizontal = 14.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Tile(e.icon(), emptyList(), 36)
                    Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                        Text(e.head(), color = pal.text, fontSize = 15.5.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val sub = e.sub()
                        if (sub.isNotEmpty()) Text(sub, color = pal.muted, fontSize = 13.5.sp, lineHeight = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    Text(time.format(Date(e.at)), color = pal.muted, fontSize = 12.sp)
                    if (picked == null && e.kind == "clip") Icon(copyIco, tr("Copy"), tint = pal.muted, modifier = Modifier.padding(start = 10.dp).size(20.dp))
                }
            }
        }
    }
}

// The picked one: its text, when, and Copy, Share and Open (a link).
@Composable
private fun ActDetail(core: Core, e: Act, modifier: Modifier) {
    val ctx = LocalContext.current
    val body = e.text.ifEmpty { e.title }
    Column(modifier.clip(RoundedCornerShape(28.dp)).background(pal.card).padding(18.dp)) {
        SelectionContainer {
            Text(body.take(4000), color = pal.text, fontSize = 15.sp, lineHeight = 22.sp,
                modifier = Modifier.fillMaxWidth().heightIn(min = 150.dp, max = 320.dp).clip(RoundedCornerShape(20.dp)).background(pal.chip).verticalScroll(rememberScrollState()).padding(16.dp))
        }
        Text(e.title.ifEmpty { e.head() }, color = pal.text, fontSize = 18.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 14.dp))
        Text(DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, I18n.locale()).format(Date(e.at)), color = pal.muted, fontSize = 13.5.sp, modifier = Modifier.padding(top = 2.dp, bottom = 16.dp))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            HeroButton(tr("Copy"), copyIco, true, Modifier.fillMaxWidth()) {
                if (e.kind == "clip") core.clip.copyAgain(Clip.Item(e.dir, e.text))
                else ctx.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("TwinDesk", body))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                HeroButton(tr("Share"), null, false, Modifier.weight(1f)) {
                    runCatching { ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, body), null)) }
                }
                if (LINK.matches(body.trim())) HeroButton(tr("Open"), null, false, Modifier.weight(1f)) { openLink(ctx, body) }
            }
        }
    }
}
