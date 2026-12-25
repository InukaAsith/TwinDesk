// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Clipboard and Notifications pages, laid out as on the computers (shared/ui-feed.js): at the top, two
// switches in a line, Share (this device's to the other) and Receive (the other's here), and the gear; below,
// what came and went, newest first, with Copy and Open. The gear opens the page's settings, with Back.
package com.twindesk.android

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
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

class FeedItem(val out: Boolean, val from: String, val title: String, val text: String, val at: Long, val copy: (() -> Unit)? = null)

internal val copyIco = lineIcon("copy", "M7 7h9.5v9.5H7z M13 7V3.5H3.5V13H7")
private val openIco = lineIcon("open", "M11 3.5h5.5V9 M16.5 3.5 9 11 M14 12v4.5H3.5V6H8")
internal val LINK = Regex("^(https?://|www\\.)\\S+$", RegexOption.IGNORE_CASE)

internal fun openLink(ctx: android.content.Context, text: String) {
    val u = text.trim().let { t -> if (t.startsWith("www.", true)) "https://$t" else t }
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

@Composable
internal fun FeedPage(
    title: String,
    desc: String,
    share: Pair<String, String>, shareOn: Boolean, setShare: (Boolean) -> Unit,
    receive: Pair<String, String>, receiveOn: Boolean, setReceive: (Boolean) -> Unit,
    items: List<FeedItem>,
    empty: String,
    onClear: (() -> Unit)?,
    onAll: (() -> Unit)?,
    notes: @Composable ColumnScope.() -> Unit = {},
    action: (@Composable () -> Unit)? = null,
    settings: @Composable ColumnScope.() -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    androidx.activity.compose.BackHandler(enabled = open) { open = false }
    AnimatedContent(open, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "feed") { inSettings ->
        Column {
            if (inSettings) {
                Row(Modifier.padding(bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.clip(RoundedCornerShape(50)).clickable { open = false }.padding(end = 12.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Ico.left, null, tint = pal.accent, modifier = Modifier.size(20.dp))
                        Text(tr("Back"), color = pal.accent, fontSize = 15.sp)
                    }
                    Text(tr("{page} settings", "page" to title), color = pal.text, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp))
                }
                settings()
            } else {
                PageHead(title, desc)
                notes()
                // The top: Share and Receive in a line, and the gear.
                MacCard {
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Ctl(share, shareOn, setShare, Modifier.weight(1f))
                        Box(Modifier.size(width = 0.5.dp, height = 40.dp).background(pal.line))
                        Ctl(receive, receiveOn, setReceive, Modifier.weight(1f).padding(start = 12.dp))
                        Box(Modifier.size(44.dp).clip(RoundedCornerShape(50)).clickable { open = true }, contentAlignment = Alignment.Center) {
                            Icon(Ico.general, tr("Settings"), tint = pal.text, modifier = Modifier.size(26.dp))
                        }
                    }
                }
                // What came and went: readable while sharing is off.
                MacCard(tr("Recent"), action = {
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        action?.invoke()
                        if (onAll != null && items.isNotEmpty()) Text(tr("All"), color = pal.accent, fontSize = 14.sp, modifier = Modifier.clickable(onClick = onAll))
                        if (onClear != null && items.isNotEmpty()) Text(tr("Clear"), color = pal.accent, fontSize = 14.sp, modifier = Modifier.clickable(onClick = onClear))
                    }
                }) {
                    if (items.isEmpty()) Text(empty, color = pal.muted, fontSize = 13.sp, modifier = Modifier.padding(16.dp))
                    else Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (it in items.take(40)) Bubble(it)
                    }
                }
            }
        }
    }
}

@Composable
private fun Ctl(label: Pair<String, String>, on: Boolean, set: (Boolean) -> Unit, modifier: Modifier) =
    Row(modifier.padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 6.dp)) {
            Text(label.first, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 2, lineHeight = 17.sp)
            Text(label.second, color = pal.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        MacSwitch(on, set)
    }

// One item, as Drop's bubbles: ours on the right in the accent's tint, theirs on the left.
@Composable
private fun Bubble(it: FeedItem) {
    val ctx = LocalContext.current
    val link = LINK.matches(it.text.trim())
    Box(Modifier.fillMaxWidth(), contentAlignment = if (it.out) Alignment.CenterEnd else Alignment.CenterStart) {
        Column(
            Modifier.widthIn(max = 520.dp).fillMaxWidth(0.86f)
                .clip(RoundedCornerShape(16.dp)).background(if (it.out) pal.accentSoft else pal.content)
                .padding(start = 12.dp, end = 6.dp, top = 8.dp, bottom = 4.dp),
        ) {
            Text(it.from, color = pal.muted, fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (it.title.isNotEmpty()) Text(it.title, color = pal.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp, end = 6.dp))
            if (it.text.isNotEmpty()) Text(it.text.trim(), color = pal.text, fontSize = 14.sp, maxLines = 6, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp, end = 6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(android.text.format.DateFormat.getTimeFormat(ctx).format(java.util.Date(it.at)), color = pal.faint, fontSize = 11.sp)
                Spacer(Modifier.weight(1f))
                if (link) Act(openIco, tr("Open")) {
                    openLink(ctx, it.text)
                }
                it.copy?.let { c -> Act(copyIco, tr("Copy"), c) }
            }
        }
    }
}

@Composable
private fun Act(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) =
    Box(Modifier.size(34.dp).clip(RoundedCornerShape(50)).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = pal.muted, modifier = Modifier.size(16.dp))
    }
