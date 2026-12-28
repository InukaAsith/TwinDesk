// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders on the Files page (PhoneDrive.kt, docs/drive.md).
package com.twindesk.android

import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.DocumentsContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import java.io.File

internal fun treeFile(tree: Uri): File? {
    val id = runCatching { DocumentsContract.getTreeDocumentId(tree) }.getOrNull() ?: return null
    val vol = id.substringBefore(':')
    val rest = id.substringAfter(':', "")
    val base = when {
        vol == "primary" -> Environment.getExternalStorageDirectory()
        Regex("[0-9A-Fa-f-]+").matches(vol) -> File("/storage/$vol")
        else -> return null
    }
    return if (rest.isEmpty()) base else File(base, rest)
}

// How it is: what's wrong first, then what it waits for, then what it did.
private fun line(d: PhoneDrive, id: String, on: Boolean, core: Core): Pair<String, String> {
    val s = d.state(id)
    return when {
        !on -> tr("Off") to "muted"
        !FsBrowse.allowed() -> tr("Requires All files access") to "bad"
        s.error == SyncEngine.GONE -> tr("The folder is missing") to "bad"
        s.error == SyncEngine.FULL -> tr("Not enough storage") to "bad"
        s.error == SyncEngine.MANY -> tr("Too many files") to "bad"
        s.error.isNotEmpty() -> tr("Couldn’t sync: {error}", "error" to s.error) to "bad"
        core.host == null -> tr("Waiting for a computer") to "muted"
        d.waiting == "ble" -> tr("Waiting for Wi-Fi or USB") to "muted"
        d.waiting == "wifi" -> tr("Waiting for Wi-Fi") to "muted"
        d.waiting == "charge" -> tr("Waiting for the charger") to "muted"
        d.waiting == "saver" -> tr("Waiting: Battery Saver is on") to "muted"
        d.waiting == "old" -> tr("Update TwinDesk on the computer") to "muted"
        s.moving > 0 -> tr("{count} left", "count" to s.moving) to ""
        s.scanning -> tr("Checking files…") to ""
        s.connected -> tr("Synced") to "good"
        else -> tr("Off on {name}", "name" to (core.host?.name ?: "")) to "muted"
    }
}

private fun last(s: PhoneDrive.State): String {
    val files = trCount(s.files, "file")
    return if (s.lastSync <= 0) files else files + ". " + tr("Last sync {when}", "when" to android.text.format.DateUtils.getRelativeTimeSpanString(s.lastSync).toString())
}

@Composable
internal fun DriveCards(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val d = core.phoneDrive
    val ctx = LocalContext.current
    var problem by remember { mutableStateOf("") }
    var edit by rememberSaveable { mutableStateOf("") } // the folder whose settings are open
    val pickMain = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { u ->
        val f = u?.let(::treeFile) ?: return@rememberLauncherForActivityResult
        problem = d.problem(f, "")
        if (problem.isEmpty()) d.setDriveFolder(f)
    }
    val pickShare = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { u ->
        val f = u?.let(::treeFile) ?: return@rememberLauncherForActivityResult
        problem = d.problem(f)
        if (problem.isEmpty()) d.newFolder(f, listOfNotNull(core.host?.id)).let { d.save(it); edit = it.id }
    }

    MacCard(tr("TwinDesk Drive")) {
        @Suppress("UNUSED_EXPRESSION") v
        if (!PhoneDrive.supported) { MacRow(tr("TwinDesk Drive"), tr("Requires Android 11"), first = true, icon = Ico.folder); return@MacCard }
        SwitchRow(tr("TwinDesk Drive"), tr("One folder, the same on this phone and your computers"), d.driveOn, first = true, icon = Ico.folder) {
            problem = if (it) d.problem(d.driveFolder, "") else ""
            if (problem.isEmpty()) d.setDrive(it)
            if (it && !FsBrowse.allowed()) core.hub.askHere("files")
        }
        if (d.driveOn) {
            MacRow(tr("Folder"), core.share.shown(d.driveFolder)) {
                if (d.customFolder) AppSecondary(tr("Default")) { problem = d.problem(File(Environment.getExternalStorageDirectory(), "TwinDesk Drive"), ""); if (problem.isEmpty()) d.setDriveFolder(null) }
                AppSecondary(tr("Choose…")) { pickMain.launch(null) }
            }
            StateRows(core, v, "", true)
        }
    }
    if (!PhoneDrive.supported) return
    if (problem.isNotEmpty()) Note(problem, "warn")

    val folders = d.folders()
    val offers = d.offers()
    MacCard(tr("Synced folders")) {
        @Suppress("UNUSED_EXPRESSION") v
        for ((i, o) in offers.withIndex()) {
            MacRow(o.name, tr("Shared by {name}", "name" to (core.host?.name ?: "")), first = i == 0, icon = Ico.folder) {
                AppPrimary(tr("Add")) { d.accept(o)?.let { edit = it.id }; if (!FsBrowse.allowed()) core.hub.askHere("files") }
                AppSecondary(tr("Decline")) { d.decline(o) }
            }
        }
        for ((i, f) in folders.withIndex()) {
            MacRow(f.name, core.share.shown(f.folder), first = i == 0 && offers.isEmpty(), onClick = { edit = if (edit == f.id) "" else f.id }, icon = Ico.folder) {
                val (text, kind) = line(d, f.id, f.on, core)
                Pill(text, kind)
            }
            if (edit == f.id) FolderSettings(core, v, f) { edit = "" }
        }
        if (folders.size < PhoneDrive.MAX) MacRow(tr("Sync a folder"), tr("Such as the camera’s or Documents, with the computers you pick"), first = offers.isEmpty() && folders.isEmpty(), icon = Ico.rezume) {
            AppSecondary(tr("Choose…")) { if (!FsBrowse.allowed()) core.hub.askHere("files") else pickShare.launch(null) }
        }
    }

    if (d.driveOn || folders.any { it.on }) MacCard(tr("When to sync")) {
        @Suppress("UNUSED_EXPRESSION") v
        if (!FsBrowse.allowed()) MacRow(tr("All files access"), tr("Syncing can’t read or write files without it"), first = true) { AppPrimary(tr("Allow")) { core.hub.askHere("files") } }
        SwitchRow(tr("Only on Wi-Fi"), tr("Never on mobile data. USB works too."), d.wifiOnly, first = FsBrowse.allowed()) { d.setWifiOnly(it) }
        SwitchRow(tr("Only while charging"), tr("Otherwise files arrive while the screen is on"), d.chargeOnly) { d.setChargeOnly(it) }
        MacRow(tr("Sync now"), tr("Checks every folder for changes")) { AppSecondary(tr("Sync now")) { d.syncNow() } }
    }
}

// State, conflicts and the trash of one folder ('' = TwinDesk Drive).
@Composable
private fun StateRows(core: Core, v: Int, id: String, on: Boolean) {
    @Suppress("UNUSED_EXPRESSION") v
    val d = core.phoneDrive
    val s = d.state(id)
    var conflicts by remember(id) { mutableStateOf<List<File>?>(null) }
    var trash by remember(id) { mutableStateOf<List<SyncEngine.Trashed>?>(null) }
    val (text, kind) = line(d, id, on, core)
    MacRow(tr("Status"), last(s)) {
        if (s.error == SyncEngine.GONE) AppSecondary(tr("Start again")) { d.startAgain(id) }
        Pill(text, kind)
    }
    if (s.skipped > 0) MacRow(tr("Left out"), tr("{count} names this phone can’t store", "count" to s.skipped))
    if (s.conflicts > 0) {
        MacRow(tr("Conflicts"), tr("Changed in two places at once. Both versions are kept: delete the one you don’t need.")) {
            AppSecondary(if (conflicts == null) tr("Show") else tr("Hide")) { if (conflicts != null) conflicts = null else d.conflicts(id) { conflicts = it.take(50) } }
        }
        conflicts?.forEach { MacRow(it.name, core.share.shown(it.parentFile ?: it)) }
    }
    if (on && FsBrowse.allowed()) {
        MacRow(tr("Trash"), tr("Files computers replaced or deleted, kept 30 days")) {
            AppSecondary(if (trash == null) tr("Show") else tr("Hide")) { if (trash != null) trash = null else d.trash(id) { trash = it.take(100) } }
        }
        trash?.let { l ->
            if (l.isEmpty()) MacRow(tr("The trash is empty"), "")
            for (t in l) MacRow(t.rel, FileClip.size(t.size) + ", " + android.text.format.DateUtils.getRelativeTimeSpanString(t.at)) {
                AppSecondary(tr("Restore")) { d.restore(id, t) { d.trash(id) { trash = it.take(100) } } }
            }
            if (l.isNotEmpty()) MacRow(tr("Empty the trash"), tr("Deletes these files for good")) { AppSecondary(tr("Empty"), pal.bad) { d.emptyTrash(id) { trash = emptyList() } } }
        }
    }
}

@Composable
private fun FolderSettings(core: Core, v: Int, f: PhoneDrive.Def, close: () -> Unit) {
    @Suppress("UNUSED_EXPRESSION") v
    val d = core.phoneDrive
    SwitchRow(tr("Sync this folder"), "", f.on) { d.save(f.copy(on = it)) }
    StateRows(core, v, f.id, f.on)
    for (h in core.hosts()) SwitchRow(tr("With {name}", "name" to h.name), "", f.with(h.id)) { on ->
        val now = f.devices ?: core.hosts().map { it.id }
        d.save(f.copy(devices = if (on) (now + h.id).distinct() else now - h.id))
    }
    for ((m, label) in listOf(SyncMode.BOTH to tr("Both ways"), SyncMode.SEND to tr("Phone to computer only"), SyncMode.RECEIVE to tr("Computer to phone only"))) {
        MacRow(label, "", onClick = { d.save(f.copy(mode = m)) }) { RadioButton(f.mode == m, onClick = { d.save(f.copy(mode = m)) }) }
    }
    if (f.mode != SyncMode.BOTH) SwitchRow(
        tr("Also remove deleted files"),
        if (f.mode == SyncMode.SEND) tr("Off: files deleted on the phone stay on the computer") else tr("Off: files deleted on the computer stay on the phone"),
        f.removes,
    ) { d.save(f.copy(removes = it)) }
    var ignore by remember(f.id, f.ignore) { mutableStateOf(f.ignore) }
    MacRow(tr("Leave out"), tr("One pattern per line, as in .gitignore. Such as *.mp4 or /Private/")) {
        if (ignore != f.ignore) AppPrimary(tr("Save")) { d.save(f.copy(ignore = ignore)) }
    }
    OutlinedTextField(ignore, { ignore = it.take(4000) }, Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp), placeholder = { Text("*.mp4") }, minLines = 2, maxLines = 6)
    MacRow(tr("Stop syncing"), tr("The files stay on both devices")) { AppSecondary(tr("Remove"), pal.bad) { d.remove(f.id); close() } }
}
