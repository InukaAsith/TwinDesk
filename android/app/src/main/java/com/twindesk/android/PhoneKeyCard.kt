// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Unlock: unlock this phone from a computer (PhoneKey.kt). The switch, Accessibility when it's missing, the
// computers, and typing the screen lock (and the app lock) in for one of them.
package com.twindesk.android

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

@Composable
internal fun PhoneKeyCard(core: Core) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value
    val k = core.phoneKey
    var adding by remember { mutableStateOf(false) }
    MacCard(tr("Unlock this phone from a computer")) {
        SwitchRow(tr("Unlock with a computer’s fingerprint"), when {
            !k.supported -> tr("Needs the full TwinDesk app. Install it from the computer’s Phone page")
            !k.secure -> tr("Set up a screen lock on this phone first")
            else -> tr("Touch ID on a Mac or Windows Hello on a PC opens this phone’s screen lock")
        }, k.on, first = true, enabled = k.on || k.supported && k.secure) { k.on = it }
        if (k.on) {
            if (!core.input.on) MacRow(tr("Accessibility"), tr("Lets TwinDesk enter it on the lock screen. Turn TwinDesk on there")) {
                ChipButton({ core.input.openSettings() }, Modifier) { Text(tr("Open"), color = pal.text, maxLines = 1) }
            }
            val h = core.host
            if (h != null) {
                val has = k.has(h.id)
                val t = k.there
                MacRow(h.name, when {
                    k.busy -> tr("Confirm on {name}…", "name" to h.name)
                    has -> tr("Can unlock this phone") + " · " + k.code(h.id)
                    t == null -> tr("Update TwinDesk on {name}", "name" to h.name)
                    !t.can -> tr("{name} has no Touch ID or Windows Hello set up", "name" to h.name)
                    !t.on -> tr("On {name}, turn on Unlock with a fingerprint in Mirroring", "name" to h.name)
                    else -> tr("Not added yet")
                }) {
                    if (has) ChipButton({ k.forget(h.id) }, Modifier) { Text(tr("Remove"), color = pal.text, maxLines = 1) }
                    if (!k.busy && t != null && t.on && t.can) ChipButton({ adding = true }, Modifier) { Text(if (has) tr("Change") else tr("Add"), color = pal.text, maxLines = 1) }
                }
                if (k.hasApp(h.id)) MacRow(tr("App lock"), if (k.learning) tr("Now open an app that’s locked") else tr("If yours isn’t recognized, find it once")) {
                    ChipButton({ k.learn() }, Modifier) { Text(tr("Find"), color = pal.text, maxLines = 1) }
                }
            }
            for ((id, name) in k.hosts()) if (id != h?.id) MacRow(name, tr("Can unlock this phone") + " · " + k.code(id)) {
                ChipButton({ k.forget(id) }, Modifier) { Text(tr("Remove"), color = pal.text, maxLines = 1) }
            }
        }
        if (k.note.isNotEmpty()) Text(k.note, color = pal.muted, fontSize = 12.5.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    }
    if (adding) PhoneKeyDialog({ adding = false }) { screen, app -> adding = false; k.start(screen, app) }
}

// Two steps: the screen lock, then the app lock (skipped by most). Never in a screenshot or on a mirrored screen.
@Composable
private fun PhoneKeyDialog(close: () -> Unit, done: (LockSecret, LockSecret?) -> Unit) {
    var screen by remember { mutableStateOf<LockSecret?>(null) }
    var kind by remember { mutableStateOf(LockSecret.Kind.PIN) }
    var text by remember { mutableStateOf("") }
    val first = screen == null
    val now = LockSecret(kind, text)
    AlertDialog(
        onDismissRequest = close,
        properties = DialogProperties(dismissOnClickOutside = false, securePolicy = SecureFlagPolicy.SecureOn),
        containerColor = pal.card,
        title = { Text(if (first) tr("This phone’s screen lock") else tr("App lock (optional)"), color = pal.text) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (first) tr("Stays on this phone, encrypted with a key only the computer’s fingerprint opens.") else tr("For apps your phone’s maker locks with a PIN of their own."), color = pal.muted, fontSize = 13.5.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for ((x, label) in listOf(LockSecret.Kind.PIN to "PIN", LockSecret.Kind.PASSWORD to tr("Password"), LockSecret.Kind.PATTERN to tr("Pattern")))
                        TextButton({ kind = x; text = "" }) { Text(label, color = if (kind == x) pal.accent else pal.muted, maxLines = 1) }
                }
                if (kind == LockSecret.Kind.PATTERN) PatternPad(text) { text = it }
                else OutlinedTextField(text, { t -> text = if (kind == LockSecret.Kind.PIN) t.filter { it in '0'..'9' }.take(17) else t.take(64) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = if (kind == LockSecret.Kind.PIN) KeyboardType.NumberPassword else KeyboardType.Password))
            }
        },
        confirmButton = {
            Row {
                if (!first) TextButton({ done(screen!!, screen) }) { Text(tr("Same as the screen"), color = pal.accent) }
                TextButton({ if (first) { screen = now; text = "" } else done(screen!!, now.takeIf { text.isNotEmpty() }) }, enabled = now.valid || !first && text.isEmpty()) {
                    Text(if (first) tr("Next") else if (text.isEmpty()) tr("Skip") else tr("Add"), color = if (now.valid || !first && text.isEmpty()) pal.accent else pal.muted)
                }
            }
        },
        dismissButton = { TextButton(close) { Text(tr("Cancel"), color = pal.muted) } },
    )
}

// Android's nine dots. dots: "1" top left … "9" bottom right, in order; a dot jumped over counts, as on the lock screen.
@Composable
private fun PatternPad(dots: String, set: (String) -> Unit) {
    val line = pal.accent; val dot = pal.muted
    var finger by remember { mutableStateOf<Offset?>(null) }
    val label = tr("Pattern")
    fun at(c: Char, w: Float) = Offset(w * ((c - '1') % 3 * 2 + 1) / 6f, w * ((c - '1') / 3 * 2 + 1) / 6f)
    Canvas(Modifier.fillMaxWidth().aspectRatio(1f).semantics { contentDescription = label }.pointerInput(Unit) {
        awaitEachGesture {
            var s = ""
            fun hit(p: Offset) {
                val w = size.width.toFloat()
                finger = p
                val c = ('1'..'9').firstOrNull { (at(it, w) - p).getDistance() < w / 9 } ?: return
                val next = patternAdd(s, c)
                if (next != s) { s = next; set(s) }
            }
            val d = awaitFirstDown(); d.consume(); set(""); hit(d.position)
            drag(d.id) { it.consume(); hit(it.position) }
            finger = null
        }
    }) {
        val w = size.width
        dots.zipWithNext { a, b -> drawLine(line, at(a, w), at(b, w), 6.dp.toPx(), StrokeCap.Round) }
        finger?.let { f -> dots.lastOrNull()?.let { drawLine(line.copy(alpha = 0.5f), at(it, w), f, 6.dp.toPx(), StrokeCap.Round) } }
        for (c in '1'..'9') drawCircle(if (c in dots) line else dot, (if (c in dots) 10 else 7).dp.toPx(), at(c, w))
    }
}

internal fun patternAdd(s: String, c: Char): String {
    if (c in s) return s
    val last = s.lastOrNull() ?: return "$c"
    val (a, b) = (last - '1') to (c - '1')
    val row = a / 3 + b / 3; val col = a % 3 + b % 3
    val mid = if (row % 2 == 0 && col % 2 == 0) '1' + (row / 2 * 3 + col / 2) else c // the dot exactly between them
    return if (mid != c && mid != last && mid !in s) s + mid + c else s + c
}
