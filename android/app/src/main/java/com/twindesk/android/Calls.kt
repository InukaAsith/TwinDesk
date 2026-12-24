// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls on the computer (Hub.kt): the phone's call state as it changes (call.state), Answer,
// Decline, End and Call from there (call.do), the call history and contacts. Made only while
// Calls is on; the one receiver it has is registered then and gone with it. Hold and the keypad go
// through CallCompanion.kt (allowed over wireless debugging once); Silence mutes the ringer for
// this call only. A number with * or # (a code: *#06#, call forwarding) is never dialed from the
// computer: the phone's dialer opens with it, to be tapped there.
// Calls in apps (WhatsApp, Instagram, Messenger, Telegram, Signal…): their call notification
// (CallStyle, or category call with Answer/Decline/Hang up buttons) is the call; Answer, Decline and
// End press its buttons. Shown while the phone line itself is idle. Its sound goes where the app
// sends it: the phone, or this computer when it's the phone's Bluetooth headset.
package com.twindesk.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.net.Uri
import android.os.Bundle
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Phone as P
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import android.app.Notification
import android.app.PendingIntent
import android.service.notification.StatusBarNotification

class Calls(private val hub: Hub, private val core: Core) {
    private val ctx = core.ctx
    private var registered = false

    // The call now: idle | ringing | offhook (answered or dialing), who, which way, since when.
    private var state = "idle"
    private var number = ""
    private var dir = ""
    private var since = 0L
    // Dialed from the computer: its number, for the call that follows.
    private var dialed = ""
    private var dialedAt = 0L
    // Silence: the ringer muted for this ringing call (put back when it stops ringing).
    private var silenced = false

    // A call in an app, from its notification (appPosted).
    private class AppCall(val key: String, val pkg: String, val app: String, val who: String, val ringing: Boolean,
                          val answer: PendingIntent?, val decline: PendingIntent?, val hangUp: PendingIntent?, val since: Long, val dir: String)
    @Volatile private var appCall: AppCall? = null

    // The phone's own dialer and in-call screens: their notifications are the SIM's call, seen above.
    private val telephony = setOf("com.android.server.telecom", "com.android.incallui", "com.samsung.android.incallui",
        "com.google.android.dialer", "com.android.dialer", "com.samsung.android.dialer", "com.android.phone", "com.miui.voip", "com.android.contacts")

    private fun action(n: Notification, extra: String, title: Regex): PendingIntent? {
        @Suppress("DEPRECATION") (n.extras.get(extra) as? PendingIntent)?.let { return it }
        return n.actions?.firstOrNull { title.containsMatchIn(it.title?.toString().orEmpty()) }?.actionIntent
    }

    // From Notifs: a call notification of an app. True: it's a call shown by Calls (not sent as a notification).
    fun appPosted(sbn: StatusBarNotification, appName: String, title: String): Boolean {
        val n = sbn.notification ?: return false
        if (n.category != Notification.CATEGORY_CALL || sbn.packageName in telephony) return false
        val dialer = runCatching { ctx.getSystemService(TelecomManager::class.java).defaultDialerPackage }.getOrNull()
        if (sbn.packageName == dialer) return false
        val answer = action(n, "android.answerIntent", Regex("answer|accept|ответ|принять|接听|cevapla|atender", RegexOption.IGNORE_CASE))
        val decline = action(n, "android.declineIntent", Regex("decline|reject|dismiss|отклон|拒绝|reddet|recusar", RegexOption.IGNORE_CASE))
        val hangUp = action(n, "android.hangUpIntent", Regex("hang ?up|end|leave|заверш|挂断|kapat|desligar|encerrar", RegexOption.IGNORE_CASE))
        val callType = n.extras.getInt("android.callType", 0) // CallStyle: 1 incoming, 2 ongoing, 3 screening
        val ringing = if (callType != 0) callType == 1 || callType == 3 else answer != null
        if (answer == null && decline == null && hangUp == null) return false // no way to act on it: a plain notification
        val was = appCall?.takeIf { it.key == sbn.key }
        val now = System.currentTimeMillis()
        val since = if (was != null && was.ringing == ringing) was.since else now
        val dir = was?.dir ?: if (ringing) "in" else "out"
        appCall = AppCall(sbn.key, sbn.packageName, appName, title, ringing, answer, decline, hangUp, since, dir)
        if (state == "idle") report()
        return true
    }

    fun appRemoved(key: String) {
        if (appCall?.key != key) return
        appCall = null
        if (state == "idle") report()
    }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val s = i.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
            // Only with the call log allowed (Android sends it twice then: once with, once without).
            @Suppress("DEPRECATION") val n = i.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER) ?: ""
            changed(s, n)
        }
    }

    fun start() {
        if (registered || !hub.granted(Manifest.permission.READ_PHONE_STATE)) return
        registered = true
        CallCompanion.onChange = { report() }
        ctx.registerReceiver(receiver, IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED))
        // A call already going: the computer shows it too.
        @Suppress("DEPRECATION")
        val now = runCatching { ctx.getSystemService(TelephonyManager::class.java).callState }.getOrDefault(TelephonyManager.CALL_STATE_IDLE)
        state = "idle"
        when (now) {
            TelephonyManager.CALL_STATE_RINGING -> changed(TelephonyManager.EXTRA_STATE_RINGING, "")
            TelephonyManager.CALL_STATE_OFFHOOK -> changed(TelephonyManager.EXTRA_STATE_OFFHOOK, "")
            else -> report()
        }
    }

    fun stop() {
        if (registered) runCatching { ctx.unregisterReceiver(receiver) }
        registered = false
        CallCompanion.onChange = null
        unsilence()
        state = "idle"
    }

    private fun changed(s: String, n: String) {
        val st = when (s) { TelephonyManager.EXTRA_STATE_RINGING -> "ringing"; TelephonyManager.EXTRA_STATE_OFFHOOK -> "offhook"; else -> "idle" }
        val now = System.currentTimeMillis()
        if (st == state) {
            if (n.isEmpty() || n == number) return
            number = n // the second broadcast, with the number
        } else {
            when (st) {
                "ringing" -> { dir = "in"; number = n; since = now }
                "offhook" -> {
                    if (state == "idle") { dir = "out"; number = if (now - dialedAt < 60000) dialed else "" }
                    since = now
                }
            }
            if (state == "ringing") unsilence()
            state = st
        }
        report()
    }

    private fun report() {
        val ac = appCall
        if (state == "idle" && ac != null) {
            core.send(msg(Proto.T.CALL_STATE, "state" to (if (ac.ringing) "ringing" else "offhook"), "number" to "", "name" to ac.who, "dir" to ac.dir, "since" to ac.since,
                "held" to false, "silenced" to false, "can" to jsonArrayOf(), "app" to ac.app, "pkg" to ac.pkg,
                "quiet" to if (ac.ringing && core.dnd.followed && !core.dnd.appRings(ac.key)) true else null))
            return
        }
        val st = state; val d = dir; val at = since
        // Without the call log Android leaves the number out; the companion has it.
        val n = number.ifEmpty { if (st != "idle") CallCompanion.number().also { number = it } else "" }
        val companion = st != "idle" && CallCompanion.current() != null
        val can = mutableListOf<String>()
        if (st == "ringing") can += "silence"
        if (st == "offhook" && companion) { can += "dtmf"; if (CallCompanion.canHold()) can += "hold" }
        val held = st == "offhook" && companion && CallCompanion.held()
        val sil = silenced
        hub.run {
            val who = if (n.isNotEmpty()) lookup(n) else null
            core.send(msg(Proto.T.CALL_STATE, "state" to st, "number" to n, "name" to (who?.first ?: ""), "photo" to who?.second, "dir" to d, "since" to at,
                "held" to held, "silenced" to sil, "can" to jsonArray(can),
                "quiet" to if (st == "ringing" && core.dnd.followed && !core.dnd.rings(n)) true else null)) // Do Not Disturb keeps it silent (Dnd.kt)
        }
    }

    // call.do from the computer.
    @SuppressLint("MissingPermission")
    fun act(m: JSONObject) {
        val a = m.str("a", 20)
        val telecom = ctx.getSystemService(TelecomManager::class.java)
        val ac = appCall
        if (state == "idle" && ac != null && a in setOf("answer", "end", "silence")) { // a call in an app: its own buttons
            val r = runCatching {
                val pi = when (a) { "answer" -> ac.answer; "end" -> if (ac.ringing) ac.decline ?: ac.hangUp else ac.hangUp ?: ac.decline; else -> ac.decline }
                (pi ?: error(a)).send()
            }
            core.send(msg(Proto.T.CALL_DONE, "a" to a, "ok" to r.isSuccess, "error" to r.exceptionOrNull()?.message))
            return
        }
        val r = runCatching {
            when (a) {
                "dial" -> {
                    val n = m.str("number", 60).filter { it.isDigit() || it in "+*#,;" }
                    if (n.isEmpty()) error("number")
                    // A code, not a number: the dialer opens with it and it's tapped on the phone.
                    if (n.any { it == '*' || it == '#' }) { openDialer(n); core.send(msg(Proto.T.CALL_DONE, "a" to a, "ok" to true, "onPhone" to true)); return }
                    if (!hub.granted(Manifest.permission.CALL_PHONE)) error("dial")
                    dialed = n
                    dialedAt = System.currentTimeMillis()
                    val extras = Bundle()
                    sim(m.str("sim", 200))?.let { extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, it) }
                    telecom.placeCall(Uri.fromParts("tel", n, null), extras)
                }
                "answer" -> {
                    if (!CallCompanion.answer()) {
                        if (!hub.granted(Manifest.permission.ANSWER_PHONE_CALLS)) error("answer")
                        @Suppress("DEPRECATION") telecom.acceptRingingCall()
                    }
                }
                "end" -> {
                    if (!CallCompanion.end()) {
                        if (!hub.granted(Manifest.permission.ANSWER_PHONE_CALLS)) error("answer")
                        @Suppress("DEPRECATION") if (!telecom.endCall()) error("end")
                    }
                }
                "hold" -> if (!CallCompanion.hold(m.optBoolean("on"))) error("hold")
                "dtmf" -> {
                    val k = m.str("key", 1).firstOrNull()?.takeIf { it.isDigit() || it == '*' || it == '#' } ?: error("key")
                    if (!CallCompanion.dtmf(k)) error("dtmf")
                }
                "silence" -> {
                    if (state != "ringing") error("silence")
                    // The dialer's own when Android allows it; else the ringer muted until the call stops ringing.
                    if (runCatching { telecom.silenceRinger() }.isFailure && !silenced) {
                        ctx.getSystemService(AudioManager::class.java).adjustStreamVolume(AudioManager.STREAM_RING, AudioManager.ADJUST_MUTE, 0)
                    }
                    silenced = true
                    report()
                }
                // The phone's microphone (its sound stays on the phone); over Bluetooth the computer mutes its own.
                "mute" -> ctx.getSystemService(AudioManager::class.java).isMicrophoneMute = m.optBoolean("on")
                else -> error("unknown")
            }
        }
        core.send(msg(Proto.T.CALL_DONE, "a" to a, "ok" to r.isSuccess, "error" to r.exceptionOrNull()?.message))
    }

    private fun unsilence() {
        if (!silenced) return
        silenced = false
        runCatching { ctx.getSystemService(AudioManager::class.java).adjustStreamVolume(AudioManager.STREAM_RING, AudioManager.ADJUST_UNMUTE, 0) }
    }

    // The phone's dialer with a code in it, to tap there: straight away when Android lets this open
    // a screen (TwinDesk on screen, or allowed over other apps), else a notification that opens it.
    private fun openDialer(n: String) {
        val i = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", n, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (android.provider.Settings.canDrawOverlays(ctx) || MainActivity.shown) {
            if (runCatching { ctx.startActivity(i) }.isSuccess) return
        }
        Notify.dial(ctx, n, i)
    }

    // The SIMs calls can go out on, when there's more than one: [{id, label}] for the computer's Call.
    @SuppressLint("MissingPermission")
    fun sims(): JSONArray {
        val out = JSONArray()
        if (!hub.granted(Manifest.permission.READ_PHONE_STATE)) return out
        val telecom = ctx.getSystemService(TelecomManager::class.java)
        val all = runCatching { telecom.callCapablePhoneAccounts }.getOrNull().orEmpty()
        if (all.size < 2) return out
        all.forEachIndexed { i, h ->
            val label = runCatching { telecom.getPhoneAccount(h)?.label?.toString() }.getOrNull().orEmpty().ifBlank { "SIM ${i + 1}" }
            out.put(JSONObject().put("id", h.id).put("label", label.take(40)))
        }
        return out
    }

    @SuppressLint("MissingPermission")
    private fun sim(id: String): android.telecom.PhoneAccountHandle? {
        if (id.isEmpty() || !hub.granted(Manifest.permission.READ_PHONE_STATE)) return null
        return runCatching { ctx.getSystemService(TelecomManager::class.java).callCapablePhoneAccounts.firstOrNull { it.id == id } }.getOrNull()
    }

    // The newest calls (needs the call log).
    fun log(n: Int): JSONArray {
        val out = JSONArray()
        if (!hub.granted(Manifest.permission.READ_CALL_LOG)) return out
        val names = HashMap<String, String>()
        ctx.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION),
            null, null, "${CallLog.Calls.DATE} DESC",
        )?.use { c ->
            while (c.moveToNext() && out.length() < n.coerceIn(1, 300)) {
                val num = c.getString(0) ?: ""
                val name = c.getString(1)?.takeIf { it.isNotBlank() } ?: names.getOrPut(num) { lookup(num, photo = false)?.first ?: "" }
                val type = when (c.getInt(2)) {
                    CallLog.Calls.INCOMING_TYPE, CallLog.Calls.ANSWERED_EXTERNALLY_TYPE -> "in"
                    CallLog.Calls.OUTGOING_TYPE -> "out"
                    CallLog.Calls.MISSED_TYPE -> "missed"
                    CallLog.Calls.REJECTED_TYPE -> "rejected"
                    CallLog.Calls.BLOCKED_TYPE -> "blocked"
                    CallLog.Calls.VOICEMAIL_TYPE -> "voicemail"
                    else -> "in"
                }
                out.put(JSONObject().put("number", num).put("name", name).put("type", type).put("at", c.getLong(3)).put("dur", c.getLong(4)))
            }
        }
        return out
    }

    // Contacts with phone numbers, matching q (all when empty), one entry per person.
    fun contacts(q: String): JSONArray {
        val out = JSONArray()
        if (!hub.granted(Manifest.permission.READ_CONTACTS)) return out
        val uri = if (q.isBlank()) P.CONTENT_URI else Uri.withAppendedPath(P.CONTENT_FILTER_URI, Uri.encode(q.trim()))
        val people = LinkedHashMap<Long, JSONObject>()
        ctx.contentResolver.query(uri, arrayOf(P.CONTACT_ID, P.DISPLAY_NAME, P.NUMBER, P.TYPE, P.LABEL, P.STARRED), null, null, "${P.DISPLAY_NAME} COLLATE NOCASE")?.use { c ->
            while (c.moveToNext() && people.size < 3000) {
                val id = c.getLong(0)
                val n = c.getString(2) ?: continue
                val o = people.getOrPut(id) { JSONObject().put("name", c.getString(1) ?: n).put("starred", c.getInt(5) == 1).put("numbers", JSONArray()) }
                val nums = o.getJSONArray("numbers")
                val clean = n.filter { it.isDigit() || it == '+' }
                if ((0 until nums.length()).any { nums.getJSONObject(it).optString("n").filter { ch -> ch.isDigit() || ch == '+' } == clean }) continue
                val label = P.getTypeLabel(ctx.resources, c.getInt(3), c.getString(4) ?: "").toString()
                nums.put(JSONObject().put("n", n).put("label", label))
            }
        }
        people.values.forEach { out.put(it) }
        return out
    }

    // A number's contact: (name, small photo as a data: URL).
    private fun lookup(n: String, photo: Boolean = true): Pair<String, String?>? {
        if (!hub.granted(Manifest.permission.READ_CONTACTS)) return null
        return runCatching {
            ctx.contentResolver.query(
                Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(n)),
                arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME, ContactsContract.PhoneLookup.PHOTO_THUMBNAIL_URI), null, null, null,
            )?.use { c ->
                if (!c.moveToFirst()) return@use null
                val name = c.getString(0) ?: ""
                val pic = if (photo) c.getString(1)?.let { thumb(Uri.parse(it)) } else null
                name to pic
            }
        }.getOrNull()
    }

    private fun thumb(uri: Uri): String? = runCatching {
        val b = Bitmaps.decode(ctx.contentResolver, uri, Bitmaps.ICON) ?: return null
        val s = Bitmap.createScaledBitmap(b, 96, 96, true)
        val out = ByteArrayOutputStream()
        s.compress(Bitmap.CompressFormat.JPEG, 80, out)
        "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrNull()
}

private fun jsonArrayOf() = JSONArray()
