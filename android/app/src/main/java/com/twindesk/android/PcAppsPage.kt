// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Apps page: the connected computer's apps (PcApps.kt). Tap one to open it here, each window in
// a window of its own; touch and hold for Add to Home screen. Its open windows are listed above.
package com.twindesk.android

import android.widget.Toast
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun PcAppsPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change
    val pa = core.pcApps
    val host = core.host
    val name = host?.name ?: core.hosts().firstOrNull()?.name ?: tr("the computer")
    PageHead(tr("Apps"), tr("Open {name}’s apps on this phone, each in a window of its own. Touch and hold an app to add it to your home screen.", "name" to name))
    if (host == null || host.os == "ios" || host.os == "android") {
        Note(tr("Not connected. Connect to {name} from the Connection page.", "name" to name), "warn")
        return
    }
    LaunchedEffect(host.id) { if (!pa.asked) pa.refresh() }
    if (pa.message.isNotEmpty()) Note(pa.message, "warn")

    val open = pa.windows.filter { !it.popup }
    if (open.isNotEmpty()) MacCard(tr("Open windows")) {
        open.forEachIndexed { i, w ->
            val app = pa.app(w.id)
            MacRow(w.title.ifBlank { app?.name ?: w.id }, if (w.title.isNotBlank()) app?.name.orEmpty() else "", first = i == 0, onClick = { pa.open(w) }) {
                TextButton(onClick = { pa.close(w.wid) }) { Text(tr("Close"), color = pal.muted) }
            }
        }
    }

    var query by remember { mutableStateOf("") }
    val shown = pa.apps.filter { query.isBlank() || it.name.contains(query.trim(), ignoreCase = true) }
    MacCard(tr("Apps on {name}", "name" to name), action = { TextButton(onClick = { pa.refresh() }) { Text(tr("Refresh"), color = pal.accent) } }) {
        if (pa.apps.size > 12) OutlinedTextField(query, { query = it }, singleLine = true, placeholder = { Text(tr("Search")) },
            modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp))
        when {
            pa.loading && pa.apps.isEmpty() -> MacRow(tr("Loading…"), first = true)
            shown.isEmpty() && pa.apps.isNotEmpty() -> MacRow(tr("No app matches."), first = true)
            shown.isEmpty() -> MacRow(tr("No apps yet."), tr("Tap Refresh."), first = true)
            else -> Column(Modifier.padding(8.dp)) {
                for (row in shown.chunked(4)) Row(Modifier.fillMaxWidth()) {
                    for (a in row) AppTile(core, a, Modifier.weight(1f))
                    repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AppTile(core: Core, a: PcApps.App, modifier: Modifier) {
    val ctx = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    val icon = remember(a.icon) { PcApps.decodeIcon(a.icon)?.asImageBitmap() }
    Box(modifier) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                .combinedClickable(onClick = { core.pcApps.launch(a.id) }, onLongClick = { menu = true })
                .padding(vertical = 10.dp, horizontal = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (icon != null) Image(icon, a.name, Modifier.size(44.dp))
            else Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(pal.chip), contentAlignment = Alignment.Center) {
                Text(a.name.take(1).uppercase(), color = pal.text, fontSize = 18.sp)
            }
            Text(a.name, color = pal.text, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        }
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem(text = { Text(tr("Open")) }, onClick = { menu = false; core.pcApps.launch(a.id) })
            if (core.pcApps.canPin()) DropdownMenuItem(text = { Text(tr("Add to Home screen")) }, onClick = {
                menu = false
                if (!core.pcApps.pin(a)) Toast.makeText(ctx, tr("Your home screen doesn’t take shortcuts."), Toast.LENGTH_SHORT).show()
            })
        }
    }
}
