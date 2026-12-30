// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General > Appearance > App icon: the launcher shows the icon of the one alias that is on (AndroidManifest.xml).
package com.twindesk.android

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.Image
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object AppIcon {
    class Look(val alias: String, val name: @Composable () -> String, val front: Int)

    // The first is the one TwinDesk comes with.
    val ALL = listOf(
        Look("MainActivity", { tr("Default") }, R.drawable.ic_launcher_fg),
        Look("IconGlass", { "Liquid Glass" }, R.drawable.ic_launcher_fg_glass),
        Look("IconFlat", { tr("Flat") }, R.drawable.ic_launcher_fg_flat),
        Look("IconFirst", { "3.6.4" }, R.drawable.ic_launcher_fg_first),
        Look("IconClassic", { tr("Classic") }, R.drawable.ic_launcher_fg_classic),
        Look("IconClassicLight", { tr("Classic Light") }, R.drawable.ic_launcher_fg_classic_light),
    )

    private fun part(alias: String) = ComponentName(BuildConfig.APPLICATION_ID, "com.twindesk.android.$alias")

    fun current(ctx: Context) = ALL.drop(1).firstOrNull {
        ctx.packageManager.getComponentEnabledSetting(part(it.alias)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    }?.alias ?: ALL[0].alias

    // The new one on first, then the others off: the launcher always has one.
    fun pick(ctx: Context, alias: String) {
        val pm = ctx.packageManager
        pm.setComponentEnabledSetting(part(alias), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
        for (l in ALL) if (l.alias != alias) pm.setComponentEnabledSetting(part(l.alias), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
    }
}

@Composable
fun AppIconCard() {
    val ctx = LocalContext.current
    var on by remember { mutableStateOf(AppIcon.current(ctx)) }
    MacCard(tr("App icon")) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            for (l in AppIcon.ALL) Column(
                Modifier.clickable { if (on != l.alias && runCatching { AppIcon.pick(ctx, l.alias) }.isSuccess) on = l.alias },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                // As a round launcher shows it: the middle 72 of its 108.
                Box(Modifier.border(2.dp, if (on == l.alias) pal.accent else Color.Transparent, CircleShape).padding(5.dp).size(60.dp).clip(CircleShape), contentAlignment = Alignment.Center) {
                    Image(painterResource(R.drawable.ic_launcher_bg), null, Modifier.requiredSize(90.dp))
                    Image(painterResource(l.front), null, Modifier.requiredSize(90.dp))
                }
                Text(l.name(), color = if (on == l.alias) pal.text else pal.muted, fontSize = 12.sp, fontWeight = if (on == l.alias) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.padding(top = 4.dp))
            }
        }
        Text(tr("Your launcher may take a moment to show it, or put it back in the app list"), color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp))
    }
}
