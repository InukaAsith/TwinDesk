// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's bottom bar: the pages as line icons, the open one a pill in the accent with its name. No Core and no
// network: the window passes the labels it already has.
package com.twindesk.android

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// One destination. The window passes the label it already resolved.
internal data class BottomDest(
    val label: String,
    val icon: ImageVector,
    val selected: Boolean,
    val dot: Boolean,
    val onClick: () -> Unit,
)

// The floating bar and, when [search] is set, the round button beside it (the same insets as the phone).
@Composable
internal fun PhoneBottomChrome(dests: List<BottomDest>, search: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 10.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        PhoneBottomBar(dests)
        if (search != null) {
            Spacer(Modifier.width(10.dp))
            search()
        }
    }
}

// The open page's button is a pill in the accent with its name; the others show their icon, their name spoken. The
// name gets what the icons leave (each at least 44dp); with too many pages for that, the row scrolls to the open one.
@Composable
private fun RowScope.PhoneBottomBar(dests: List<BottomDest>) {
    BoxWithConstraints(
        Modifier.weight(1f).height(66.dp).clip(RoundedCornerShape(33.dp)).background(pal.chip)
            .onHold { NavOrder.open.value = true }.padding(horizontal = 8.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        val room = maxWidth - 44.dp * (dests.size - 1)
        val scroll = room < 96.dp
        val at = dests.indexOfFirst { it.selected }.coerceAtLeast(0)
        val state = remember(at, scroll) { ScrollState(if (scroll && at > 2) Int.MAX_VALUE / 4 else 0) }
        Row(Modifier.selectableGroup().then(if (scroll) Modifier.horizontalScroll(state) else Modifier.fillMaxWidth()), verticalAlignment = Alignment.CenterVertically) {
            for (d in dests) BottomDestItem(d, if (scroll) 140.dp else room, if (scroll) Modifier.width(48.dp) else Modifier.weight(1f))
        }
    }
}

@Composable
private fun BottomDestItem(dest: BottomDest, most: Dp, slot: Modifier) {
    val fg = if (dest.selected) pal.onAccent else pal.text
    Row(
        (if (dest.selected) Modifier.widthIn(max = most) else slot).height(50.dp).clip(RoundedCornerShape(25.dp))
            .background(if (dest.selected) pal.accent else Color.Transparent)
            .selectable(selected = dest.selected, role = Role.Tab, onClick = dest.onClick)
            .padding(horizontal = if (dest.selected) 16.dp else 0.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
    ) {
        Box {
            Icon(dest.icon, if (dest.selected) null else dest.label, tint = fg, modifier = Modifier.size(24.dp))
            if (dest.dot && !dest.selected) Box(Modifier.align(Alignment.TopEnd).offset(x = 4.dp, y = (-2).dp)) { Dot(pal.good, 7) }
        }
        if (dest.selected) Text(dest.label, color = fg, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp))
    }
}
