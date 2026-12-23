// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive and Shared folders on the phone (docs/drive.md): the plain rules, the same as the
// computers' shared/drive.js (keep the two in step; SyncVectorsTest checks them against it). An entry of
// the index is {p, s, m, h, d, v, by} on the wire. Here it has three fields more, never sent:
//   u  what is on disk here isn't what v says and the others weren't told (a change here in a folder that
//      only receives; a file kept here although it was deleted there)
//   x  not here, and the others weren't told (deleted here where deletions don't go across)
//   pm the mtime the others are told instead of m, so that this phone's version wins a conflict in a
//      folder that only sends (the computer then keeps its own as the conflict copy)
// Nothing here touches a file or Android.
package com.twindesk.android

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

enum class SyncMode(val id: String) {
    BOTH("both"), SEND("send"), RECEIVE("receive");
    companion object { fun of(id: String?) = entries.firstOrNull { it.id == id } ?: BOTH }
}

enum class Ver { EQ, GT, LT, CC }

data class SyncEntry(
    val p: String, val s: Long, val m: Long, val h: String, val d: Boolean,
    val v: Map<String, Long>, val by: String,
    val u: Boolean = false, val x: Boolean = false, val pm: Long = 0L,
) {
    val live get() = !d && !x
    val told get() = if (pm > 0) pm else m // the mtime the others know

    fun wire(): JSONObject = JSONObject().put("p", p).put("s", s).put("m", told).put("h", h).put("d", d)
        .put("v", JSONObject().also { o -> for ((k, n) in v) o.put(k, n) }).put("by", by)

    fun stored(): JSONObject = wire().put("m", m).apply {
        if (u) put("u", true)
        if (x) put("x", true)
        if (pm > 0) put("pm", pm)
    }

    companion object {
        fun stored(o: JSONObject): SyncEntry? {
            val u = o.optBoolean("u")
            val e = SyncRules.entry(o, emptyVersion = u) ?: return null
            return e.copy(u = u, x = o.optBoolean("x"), pm = o.optLong("pm"))
        }
    }
}

object SyncRules {
    const val TMP_DIR = ".twindesk"
    const val MAX_DEPTH = 32
    const val MAX_REL = 1024
    const val MAX_FILES = 100000
    private const val SAFE = 9007199254740991L // JavaScript's largest exact integer

    private val IGNORE = listOf(
        Regex("^\\.twindesk$"), Regex("^\\.DS_Store$"), Regex("^\\._"), Regex("^Thumbs\\.db$", RegexOption.IGNORE_CASE),
        Regex("^desktop\\.ini$", RegexOption.IGNORE_CASE), Regex("^Icon\\r$"), Regex("^~\\$"), Regex("^\\.~lock\\..*#$"),
        Regex("\\.(crdownload|part|partial|download)$", RegexOption.IGNORE_CASE), Regex("^\\.Trash"),
        Regex("^\\\$RECYCLE\\.BIN$", RegexOption.IGNORE_CASE), Regex("^System Volume Information$", RegexOption.IGNORE_CASE),
        Regex("^\\.fseventsd$"), Regex("^\\.Spotlight-V100$"),
    )
    fun ignored(name: String) = IGNORE.any { it.containsMatchIn(name) }

    // Android's own: a photo still being written, one in the gallery's bin, thumbnails.
    private val PHONE = Regex("^\\.(pending-|trashed-|thumbnails$)")
    fun phoneClutter(rel: String) = rel.split('/').any { PHONE.containsMatchIn(it) }

    fun nfc(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFC)

    // A path from another device, checked; null when bad.
    fun cleanRel(rel: Any?): String? {
        if (rel !is String || rel.isEmpty() || rel.length > MAX_REL) return null
        val n = nfc(rel)
        if (n.startsWith("/") || n.contains('\\') || n.contains('\u0000')) return null
        val parts = n.split('/')
        if (parts.size > MAX_DEPTH) return null
        for (p in parts) if (p.isEmpty() || p == "." || p == ".." || ignored(p)) return null
        return n
    }

    // Names this phone's storage can't hold (255 bytes each).
    fun holdable(rel: String) = rel.split('/').all { it.toByteArray(Charsets.UTF_8).size <= 255 }

    private fun safeInt(v: Any?): Long? {
        if (v !is Number) return null
        if (v is Long || v is Int) return v.toLong().takeIf { it in -SAFE..SAFE }
        val d = v.toDouble()
        return if (d.isNaN() || d.isInfinite() || d != Math.floor(d) || Math.abs(d) > SAFE.toDouble()) null else d.toLong()
    }

    fun cleanV(v: Any?): Map<String, Long> {
        val out = LinkedHashMap<String, Long>()
        if (v !is JSONObject) return out
        for (k in v.keys()) {
            val c = safeInt(v.opt(k))
            if (k.length > 64 || c == null || c < 1) continue
            out[k] = c
            if (out.size >= 64) break
        }
        return out
    }

    fun cmp(a: Map<String, Long>, b: Map<String, Long>): Ver {
        var gt = false
        var lt = false
        for ((k, x) in a) { val y = b[k] ?: 0L; if (x > y) gt = true else if (x < y) lt = true }
        for ((k, y) in b) if (k !in a && y > 0) lt = true
        return if (gt && lt) Ver.CC else if (gt) Ver.GT else if (lt) Ver.LT else Ver.EQ
    }

    fun merge(a: Map<String, Long>, b: Map<String, Long>): Map<String, Long> =
        LinkedHashMap(a).also { o -> for ((k, c) in b) o[k] = maxOf(o[k] ?: 0L, c) }

    // The winner of a conflict between two files: the same answer on every device.
    fun wins(am: Long, aby: String, bm: Long, bby: String) = if (am != bm) am > bm else aby > bby

    // An entry from another device, checked (null when bad).
    fun entry(o: JSONObject?, emptyVersion: Boolean = false): SyncEntry? {
        if (o == null) return null
        val p = cleanRel(o.opt("p")) ?: return null
        val v = cleanV(o.opt("v"))
        if (v.isEmpty() && !emptyVersion) return null
        val d = o.opt("d") == true
        val h = if (d) "" else (o.opt("h") as? String)?.takeIf { HASH.matches(it) } ?: return null
        val s = if (d) 0L else safeInt(o.opt("s"))?.takeIf { it >= 0 } ?: return null
        val m = (o.opt("m") as? Number)?.toDouble()?.takeIf { !it.isNaN() && !it.isInfinite() && it > 0 }?.let { Math.floor(it).toLong() } ?: 0L
        return SyncEntry(p, s, m, h, d, v, (o.opt("by") as? String)?.take(64) ?: "")
    }
    private val HASH = Regex("[0-9a-f]{64}")

    fun entries(a: JSONArray?, max: Int = Int.MAX_VALUE): List<SyncEntry> =
        (0 until minOf(a?.length() ?: 0, max)).mapNotNull { entry(a!!.optJSONObject(it)) }

    // "report.docx" -> "report (conflict from Pixel 2026-12-14 1530).docx"
    fun conflictName(rel: String, who: String, t: Long): String {
        val dir = rel.substringBeforeLast('/', "")
        val base = rel.substringAfterLast('/')
        val dot = base.lastIndexOf('.')
        val (stem, ext) = if (dot > 0) base.substring(0, dot) to base.substring(dot) else base to ""
        val name = "$stem (conflict from ${who.ifEmpty { "another device" }.replace(Regex("[/\\\\:]"), "_").take(40)} ${SimpleDateFormat("yyyy-MM-dd HHmm", Locale.ROOT).format(Date(t))})$ext"
        return if (dir.isEmpty()) name else "$dir/$name"
    }
    private val CONFLICT = Regex(" \\(conflict from .+ \\d{4}-\\d\\d-\\d\\d \\d{4}\\)(\\.[^/]*)?$")
    fun isConflictCopy(rel: String) = CONFLICT.containsMatchIn(rel)
}

// What isn't synced in a folder, one pattern per line, as in a .gitignore: # a comment, ! back in, a
// trailing / folders only, a / at the start or in the middle from the folder's top, * ? [a-z] within a
// name, ** across folders. Upper and lower case are the same, as on the phone's storage. A file in a folder
// left out can't be taken back in.
class SyncIgnore(text: String) {
    private class Rule(val re: Regex, val dirOnly: Boolean, val back: Boolean)
    private val rules = text.lines().take(500).mapNotNull(::rule)
    val empty get() = rules.isEmpty()

    private fun rule(raw: String): Rule? {
        var l = raw.trimEnd('\r')
        while (l.endsWith(" ") && !l.endsWith("\\ ")) l = l.dropLast(1)
        if (l.isEmpty() || l.startsWith("#") || l.length > 500) return null
        val back = l.startsWith("!")
        if (back) l = l.drop(1)
        val dirOnly = l.endsWith("/")
        l = l.trimEnd('/')
        if (l.isEmpty()) return null
        val anchored = l.contains('/')
        l = l.trimStart('/')
        val b = StringBuilder(if (anchored) "^" else "^(?:.*/)?")
        var i = 0
        while (i < l.length) {
            val c = l[i]
            when {
                l.startsWith("**/", i) && (i == 0 || l[i - 1] == '/') -> { b.append("(?:.*/)?"); i += 3; continue }
                l.startsWith("/**", i) && i + 3 == l.length -> { b.append("/.+"); i += 3; continue }
                c == '*' -> { b.append("[^/]*"); while (i + 1 < l.length && l[i + 1] == '*') i++ }
                c == '?' -> b.append("[^/]")
                c == '[' -> {
                    val end = l.indexOf(']', if (i + 1 < l.length && (l[i + 1] == '!' || l[i + 1] == '^')) i + 3 else i + 2)
                    if (end < 0) b.append("\\[") else {
                        var set = l.substring(i + 1, end)
                        val not = set.startsWith("!") || set.startsWith("^")
                        if (not) set = set.drop(1)
                        b.append(if (not) "[^/" else "[").append(set.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]").replace("&", "\\&").replace("^", "\\^")).append(']')
                        i = end
                    }
                }
                c == '\\' && i + 1 < l.length -> { i++; b.append(Regex.escape(l[i].toString())) }
                else -> b.append(Regex.escape(c.toString()))
            }
            i++
        }
        val re = runCatching { Regex(b.append('$').toString(), setOf(RegexOption.IGNORE_CASE)) }.getOrNull() ?: return null
        return Rule(re, dirOnly, back)
    }

    private fun one(rel: String, dir: Boolean): Boolean {
        var out = false
        for (r in rules) if ((!r.dirOnly || dir) && r.back == out && r.re.matches(rel)) out = !r.back
        return out
    }

    // rel (a folder: dir) isn't synced, on its own or through a folder it is in.
    fun matches(rel: String, dir: Boolean = false): Boolean {
        if (rules.isEmpty()) return false
        var i = rel.indexOf('/')
        while (i > 0) { if (one(rel.substring(0, i), true)) return true; i = rel.indexOf('/', i + 1) }
        return one(rel, dir)
    }
}
