// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's contacts for the computer's Contacts backup (shared/contacts-backup.js makes the .vcf
// there): every field as it is, a page at a time. The computer asks contacts.dump {ref, after}, `after`
// the last contact it has (0: from the start); the answer is {ref, items, next, done}, the first one with `total` and `stamp`
// too ({ref, same: true} alone when the computer sent that very stamp: nothing changed), under
// PAGE_CHARS whatever the photos weigh, so a large book never holds up the session.
package com.twindesk.android

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds as K
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

class ContactsDump(private val ctx: Context) {
    companion object {
        const val T = "contacts.dump"
        const val PAGE_CHARS = 256 * 1024
        private const val PAGE_MAX = 200
        private const val PHOTO_BYTES = 150 * 1024
        private const val PHOTO_SIDE = 512

        // Android's number types as vCard's (none for Other and a label of one's own, which goes as it is).
        fun phoneTypes(type: Int): List<String> = when (type) {
            K.Phone.TYPE_HOME -> listOf("home")
            K.Phone.TYPE_MOBILE -> listOf("cell")
            K.Phone.TYPE_WORK -> listOf("work")
            K.Phone.TYPE_FAX_WORK -> listOf("work", "fax")
            K.Phone.TYPE_FAX_HOME -> listOf("home", "fax")
            K.Phone.TYPE_OTHER_FAX -> listOf("fax")
            K.Phone.TYPE_PAGER -> listOf("pager")
            K.Phone.TYPE_WORK_PAGER -> listOf("work", "pager")
            K.Phone.TYPE_WORK_MOBILE -> listOf("work", "cell")
            K.Phone.TYPE_COMPANY_MAIN -> listOf("work")
            K.Phone.TYPE_CAR -> listOf("car")
            K.Phone.TYPE_ISDN -> listOf("isdn")
            else -> emptyList()
        }
        // Emails' and addresses' types: 1 home, 2 work (3 other, 0 a label of one's own; an email's 4 mobile).
        fun placeTypes(type: Int): List<String> = when (type) { 1 -> listOf("home"); 2 -> listOf("work"); else -> emptyList() }
    }

    // What changes when any contact does: the newest change's time, and how many there are (one deleted).
    fun stamp(): String = ctx.contentResolver.query(
        ContactsContract.Contacts.CONTENT_URI, arrayOf(ContactsContract.Contacts.CONTACT_LAST_UPDATED_TIMESTAMP), null, null,
        "${ContactsContract.Contacts.CONTACT_LAST_UPDATED_TIMESTAMP} DESC",
    )?.use { c -> "${if (c.moveToFirst()) c.getLong(0) else 0}-${c.count}" }.orEmpty()

    fun page(after: Long): JSONObject {
        val cr = ctx.contentResolver
        val total = if (after > 0) 0 else cr.query(ContactsContract.Contacts.CONTENT_URI, arrayOf(ContactsContract.Contacts._ID), null, null, null)?.use { it.count } ?: error("contacts")
        val ids = ArrayList<Long>()
        val people = HashMap<Long, JSONObject>()
        cr.query(
            ContactsContract.Contacts.CONTENT_URI,
            arrayOf(ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME_PRIMARY, ContactsContract.Contacts.PHOTO_ID),
            "${ContactsContract.Contacts._ID} > ?", arrayOf(after.toString()), "${ContactsContract.Contacts._ID} ASC",
        )?.use { c ->
            while (c.moveToNext() && ids.size < PAGE_MAX) {
                val id = c.getLong(0)
                ids += id
                people[id] = JSONObject().put("name", c.getString(1) ?: "").put("hasPhoto", !c.isNull(2))
            }
        } ?: error("contacts")
        val more = ids.size == PAGE_MAX
        if (ids.isNotEmpty()) details(ids, people)

        val items = JSONArray()
        var size = 0
        var last = after
        var all = true
        for (id in ids) {
            val o = people[id] ?: continue
            if (o.optBoolean("hasPhoto")) photo(id)?.let { o.put("photo", it) }
            o.remove("hasPhoto")
            val n = o.toString().length
            if (items.length() > 0 && size + n > PAGE_CHARS) { all = false; break }
            items.put(o)
            size += n
            last = id
        }
        return JSONObject().put("items", items).put("next", last).put("total", total).put("done", all && !more)
    }

    private fun details(ids: List<Long>, people: Map<Long, JSONObject>) {
        val d = ContactsContract.Data.CONTENT_URI
        val kinds = listOf(
            K.StructuredName.CONTENT_ITEM_TYPE, K.Nickname.CONTENT_ITEM_TYPE, K.Phone.CONTENT_ITEM_TYPE, K.Email.CONTENT_ITEM_TYPE,
            K.StructuredPostal.CONTENT_ITEM_TYPE, K.Organization.CONTENT_ITEM_TYPE, K.Event.CONTENT_ITEM_TYPE, K.Note.CONTENT_ITEM_TYPE, K.Website.CONTENT_ITEM_TYPE,
        )
        ctx.contentResolver.query(
            d, arrayOf(ContactsContract.Data.CONTACT_ID, ContactsContract.Data.MIMETYPE, "data1", "data2", "data3", "data4", "data5", "data6", "data7", "data8", "data9", "data10"),
            "${ContactsContract.Data.CONTACT_ID} IN (${ids.joinToString(",")}) AND ${ContactsContract.Data.MIMETYPE} IN (${kinds.joinToString(",") { "?" }})",
            kinds.toTypedArray(), "${ContactsContract.Data.CONTACT_ID}, ${ContactsContract.Data.IS_SUPER_PRIMARY} DESC, ${ContactsContract.Data._ID}",
        )?.use { c ->
            fun s(i: Int) = c.getString(i + 1)?.trim().orEmpty() // data<i>
            fun type() = c.getString(3)?.toIntOrNull() ?: -1 // data2
            while (c.moveToNext()) {
                val o = people[c.getLong(0)] ?: continue
                fun add(k: String, v: JSONObject) {
                    val a = o.optJSONArray(k) ?: JSONArray().also { o.put(k, it) }
                    if ((0 until a.length()).none { a.getJSONObject(it).toString() == v.toString() }) a.put(v) // the same from two accounts
                }
                fun typed(v: String, types: List<String>) = JSONObject().put("v", v).put("types", jsonArray(types)).apply { if (type() == 0 && s(3).isNotEmpty()) put("label", s(3)) }
                when (c.getString(1)) {
                    K.StructuredName.CONTENT_ITEM_TYPE -> if (!o.has("n")) o.put("n", JSONObject().put("given", s(2)).put("family", s(3)).put("prefix", s(4)).put("middle", s(5)).put("suffix", s(6)))
                    K.Nickname.CONTENT_ITEM_TYPE -> if (s(1).isNotEmpty() && !o.has("nick")) o.put("nick", s(1))
                    K.Phone.CONTENT_ITEM_TYPE -> if (s(1).isNotEmpty()) add("nums", typed(s(1), phoneTypes(type())))
                    K.Email.CONTENT_ITEM_TYPE -> if (s(1).isNotEmpty()) add("emails", typed(s(1), placeTypes(type())))
                    K.StructuredPostal.CONTENT_ITEM_TYPE -> if (s(1).isNotEmpty()) add("addrs", typed(s(1), placeTypes(type()))
                        .put("street", s(4)).put("pobox", s(5)).put("ext", s(6)).put("city", s(7)).put("region", s(8)).put("zip", s(9)).put("country", s(10)))
                    K.Organization.CONTENT_ITEM_TYPE -> if (!o.has("org") && (s(1) + s(4) + s(5)).isNotEmpty()) o.put("org", JSONObject().put("company", s(1)).put("title", s(4)).put("dept", s(5)))
                    K.Event.CONTENT_ITEM_TYPE -> if (type() == K.Event.TYPE_BIRTHDAY && s(1).isNotEmpty()) o.put("bday", s(1))
                    K.Note.CONTENT_ITEM_TYPE -> if (s(1).isNotEmpty()) o.put("note", listOf(o.optString("note"), s(1)).filter { it.isNotEmpty() }.distinct().joinToString("\n"))
                    K.Website.CONTENT_ITEM_TYPE -> if (s(1).isNotEmpty()) add("urls", JSONObject().put("v", s(1)))
                }
            }
        } ?: error("contacts")
    }

    // The contact's picture as a JPEG in base64: as it's kept when that is small, else up to PHOTO_SIDE px.
    private fun photo(id: Long): String? = runCatching {
        val uri = ContentUris.withAppendedId(ContactsContract.Contacts.CONTENT_URI, id)
        val raw = ContactsContract.Contacts.openContactPhotoInputStream(ctx.contentResolver, uri, true)?.use { it.readBytes() } ?: return null
        if (raw.size <= PHOTO_BYTES && raw.size > 3 && raw[0] == 0xFF.toByte() && raw[1] == 0xD8.toByte()) return Base64.encodeToString(raw, Base64.NO_WRAP)
        val b = BitmapFactory.Options().apply { inJustDecodeBounds = true }.let { o ->
            BitmapFactory.decodeByteArray(raw, 0, raw.size, o)
            val k = maxOf(o.outWidth, o.outHeight) / PHOTO_SIDE
            BitmapFactory.decodeByteArray(raw, 0, raw.size, BitmapFactory.Options().apply { inSampleSize = Integer.highestOneBit(maxOf(1, k)) })
        } ?: return null
        val k = minOf(1f, PHOTO_SIDE.toFloat() / maxOf(b.width, b.height))
        val small = if (k < 1f) Bitmap.createScaledBitmap(b, (b.width * k).toInt().coerceAtLeast(1), (b.height * k).toInt().coerceAtLeast(1), true) else b
        val out = ByteArrayOutputStream()
        small.compress(Bitmap.CompressFormat.JPEG, 85, out)
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrNull()
}
