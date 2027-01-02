// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Connections: "When this phone isn't near" (Near.kt) and Contacts backup (ContactsDump.kt),
// each set here for one paired computer, all off at first.
package com.twindesk.android

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// A few choices side by side: the computers, or How near.
@Composable
private fun Chips(items: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((id, label) in items) FilterChip(selected = id == selected, onClick = { onPick(id) }, label = { Text(label, fontSize = 13.sp) })
    }
}

@Composable
fun NearCard(core: Core, v: Int) {
    val hosts = core.hosts()
    if (hosts.isEmpty()) return
    var picked by rememberSaveable { mutableStateOf("") }
    var advanced by rememberSaveable { mutableStateOf(false) }
    val h = hosts.find { it.id == picked } ?: hosts.find { it.id == core.host?.id } ?: hosts.first()
    val n = core.nearIf // none while everything is off
    val name = h.name
    val hold = n?.hold(h.id) == true
    val screen = n?.screen(h.id) == true
    val level = n?.level(h.id) ?: "network"
    val desk = n?.desk(h.id) ?: 0
    val connected = core.host?.id == h.id
    val out = n?.out
    val active = n?.active == true
    val here = n?.here == true
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { core.changed() }
    val allowed = core.ble.allowed()
    val needs = level != "network" && !allowed
    // Switching one on asks for Nearby devices if it needs it; what else is missing shows under Now.
    val switched = { on: Boolean -> if (on && needs) ask.launch(Ble.permissions()) }
    MacCard(tr("When this phone isn’t near")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        if (hosts.size > 1) Chips(hosts.map { it.id to it.name }, h.id) { picked = it }
        SwitchRow(tr("Hold notifications while I’m away"), tr("They wait on this phone. Back near, what’s still here goes to {name} without pop-ups", "name" to name), hold, first = hosts.size < 2) { core.nearSlot.made().setHold(h.id, it); switched(it) }
        SwitchRow(tr("Screen and control only while I’m near"), tr("Covers this phone’s screen, app windows, camera, typing and mouse, and texts and calls from {name}. Its photos, files and sound aren’t covered", "name" to name), screen) { core.nearSlot.made().setScreen(h.id, it); switched(it) }
        if (n != null && (hold || screen)) {
            MacRow(tr("How near"), when (level) {
                "desk" -> if (desk != 0) tr("Measured where you sit") else tr("Close to {name}. Measure where you sit for a better fit", "name" to name)
                "room" -> tr("In the room with {name}, by its Bluetooth signal", "name" to name)
                else -> tr("On the same network as {name}, wherever that reaches", "name" to name)
            })
            Chips(listOf("network" to tr("On the same network"), "room" to tr("In the same room"), "desk" to tr("At the desk")), level) { n.setLevel(h.id, it); if (it != "network" && !allowed) ask.launch(Ble.permissions()) }
            if (level != "network") MacRow(tr("Uses a little battery"), tr("It listens for {name}’s Bluetooth for a second or so, about once a minute, while connected. On the same network uses none", "name" to name))
            if (level != "network") {
                MacRow(tr("Advanced"), if (advanced) "" else tr("Looks every {n} min while the phone lies still", "n" to n.minutes), onClick = { advanced = !advanced })
                if (advanced) {
                    MacRow(tr("How often it looks"), tr("While the phone lies still. When it’s picked up it looks at once. Less often uses less battery, but if {name} is carried away, the phone notices later", "name" to name))
                    Chips(NearMeter.STILL_MINUTES.map { "$it" to tr("{n} min", "n" to it) }, "${n.minutes}") { n.setMinutes(it.toInt()) }
                }
            }
            if (level == "desk") MacRow(tr("Measure where I sit"), when {
                n.measuring -> tr("Measuring for 10 seconds. Keep the phone where it usually is")
                n.measureFailed -> tr("Couldn’t hear {name} well enough. Try again closer to it", "name" to name)
                !connected -> tr("Connect to {name} first", "name" to name)
                else -> tr("Sit at {name} with the phone where it usually is", "name" to name)
            }) { if (connected && !n.measuring) TextButton(onClick = { n.measure() }) { Text(tr("Measure"), color = pal.accent) } }
            if (connected && active && out != null) MacRow(tr("Now"), n.reason(out, name)) {
                if (needs) TextButton(onClick = { ask.launch(Ble.permissions()) }) { Text(tr("Allow"), color = pal.accent) }
                else if (here) TextButton(onClick = { n.imHere(false) }) { Text(tr("Stop"), color = pal.accent) }
                else if (!out.near) TextButton(onClick = { n.imHere(true) }) { Text(tr("I’m at this computer"), color = pal.accent) }
            }
            else if (level != "network" && !(core.bleOn && core.ble.radioOn)) MacRow(tr("Bluetooth is off"), tr("Until it’s on, this phone counts as away"))
            else if (needs) MacRow(tr("Nearby devices"), tr("Until it’s allowed, this phone counts as away")) {
                TextButton(onClick = { ask.launch(Ble.permissions()) }) { Text(tr("Allow"), color = pal.accent) }
            }
            if (screen && n.adbOpen) MacRow(tr("Wireless debugging is on"), tr("TwinDesk may not switch it off, so {name} can still open this phone’s screen through it. Turn it off in Developer options", "name" to name))
            else if (screen && n.adbHeld) MacRow(tr("Wireless debugging is off"), tr("It comes back on when this phone is near {name}", "name" to name))
        }
        if (connected && n?.lockWanted == true) MacRow(tr("{name} locks when this phone moves away", "name" to name), tr("Its own setting, General › Security there. It uses a little battery here: Bluetooth, about once a minute"))
    }
}

@Composable
fun ContactsBackupCard(core: Core, v: Int) {
    val ctx = LocalContext.current
    val hosts = core.hosts()
    if (hosts.isEmpty()) return
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { core.hub.permsChanged(); core.changed() }
    val allowed = ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
    val on = hosts.associate { it.id to core.hub.contactsOn(it.id) }
    MacCard(tr("Contacts backup")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        hosts.forEachIndexed { i, h ->
            SwitchRow(tr("Let {name} back up contacts", "name" to h.name), tr("All of them, into one file there (Messages on {name})", "name" to h.name), on[h.id] == true, first = i == 0) {
                core.hub.setContacts(h.id, it)
                if (it && !allowed) ask.launch(Manifest.permission.READ_CONTACTS)
            }
        }
        if (!allowed && on.values.any { it }) MacRow(tr("Contacts"), tr("Android’s Contacts permission is needed")) {
            TextButton(onClick = { ask.launch(Manifest.permission.READ_CONTACTS) }) { Text(tr("Allow"), color = pal.accent) }
        }
    }
}
