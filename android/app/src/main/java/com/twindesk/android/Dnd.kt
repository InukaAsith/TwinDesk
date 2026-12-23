// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This phone's Do Not Disturb, for a computer that follows it (Notifications › Follow the phone's Do
// Not Disturb there, docs/phone-state.md): whether it's on goes with phone.info (dnd) and with every
// notification, and a call it keeps silent is marked (call.state quiet), so only the calls it lets
// ring pop up on the computer. Reading it needs no permission.
package com.twindesk.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.service.notification.NotificationListenerService

// What is decided from what was read (tests: DndTest).
object DndRules {
    // NotificationManager.INTERRUPTION_FILTER_*: 0 unknown, 1 all (off), 2 priority, 3 none, 4 alarms.
    fun on(filter: Int) = filter > 1

    // Who may call in Priority mode, and what is known of this caller.
    data class Policy(val calls: Boolean, val senders: Int, val repeat: Boolean) // senders: 0 any, 1 contacts, 2 starred
    data class Caller(val contact: Boolean, val starred: Boolean, val again: Boolean)

    // Whether a SIM call rings. system: Android's own answer (matchesCallFilter), when it gave one.
    // What can't be known counts as silent: Do Not Disturb is on.
    fun rings(filter: Int, system: Boolean?, policy: Policy?, caller: Caller): Boolean = when {
        !on(filter) -> true
        filter != 2 -> false
        system != null -> system
        policy == null -> false
        policy.repeat && caller.again -> true
        !policy.calls -> false
        else -> when (policy.senders) { 0 -> true; 1 -> caller.contact; 2 -> caller.starred; else -> false }
    }
}

class Dnd(private val ctx: Context) {
    private val nm get() = ctx.getSystemService(NotificationManager::class.java)
    val filter: Int get() = runCatching { nm.currentInterruptionFilter }.getOrDefault(0)
    val on get() = DndRules.on(filter)
    // The connected computer follows it (dnd.follow): only then is a change told at once, and what comes marked.
    @Volatile var followed = false

    // The last callers, for "repeat callers" (a second call within 15 minutes) where Android isn't asked.
    private val calls = LinkedHashMap<String, Long>()

    // A SIM call from `number` ringing now: does Do Not Disturb let it?
    @SuppressLint("NewApi", "MissingPermission")
    fun rings(number: String, now: Long = System.currentTimeMillis()): Boolean {
        val f = filter
        if (!DndRules.on(f)) return true
        val system = if (Build.VERSION.SDK_INT >= 33 && number.isNotEmpty()) runCatching { nm.matchesCallFilter(Uri.fromParts("tel", number, null)) }.getOrNull() else null
        val p = if (runCatching { nm.isNotificationPolicyAccessGranted }.getOrDefault(false)) runCatching { nm.notificationPolicy }.getOrNull() else null
        val policy = p?.let {
            DndRules.Policy(
                it.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_CALLS != 0, it.priorityCallSenders,
                it.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_REPEAT_CALLERS != 0,
            )
        }
        val again = synchronized(calls) {
            calls.values.removeAll { now - it > 15 * 60000L }
            val was = calls[number]
            if (number.isNotEmpty() && was == null) calls[number] = now
            was != null && now - was > 5000 // this same call is reported more than once
        }
        val (contact, starred) = if (system == null && policy != null) contact(number) else false to false
        return DndRules.rings(f, system, policy, DndRules.Caller(contact, starred, again))
    }

    // A call in an app, by its notification: Android's own answer for it (its app may be let through).
    fun appRings(key: String): Boolean {
        if (!on) return true
        val l = NotifListener.running ?: return false
        return runCatching {
            val r = NotificationListenerService.Ranking()
            l.currentRanking.getRanking(key, r) && r.matchesInterruptionFilter()
        }.getOrDefault(false)
    }

    private fun contact(number: String): Pair<Boolean, Boolean> {
        if (number.isEmpty() || ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return false to false
        return runCatching {
            ctx.contentResolver.query(
                Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number)),
                arrayOf(ContactsContract.PhoneLookup.STARRED), null, null, null,
            )?.use { c -> var any = false; var star = false; while (c.moveToNext()) { any = true; if (c.getInt(0) == 1) star = true }; any to star }
        }.getOrNull() ?: (false to false)
    }
}
