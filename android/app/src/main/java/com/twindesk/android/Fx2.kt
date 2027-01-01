// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2 (docs/protocol.md "fx2", the computers' shared/fx2-engine.js): the computer's files
// engine has a server of its own (welcome {fx2: {port}}, fxPlain.fx2Port when unencrypted). A file up
// to 8 MB goes as one range, a bigger one as 4 ranges at once, each a request of its own:
//   PUT|GET /twindesk/fx2/<id>?i=&off=&len=&total=, the fx token in x-twindesk-fx.
// Each side hashes each range (SHA-256) while it streams; file.end carries the sender's ({fx2: [hex]},
// sha256 = SHA-256 of the hashes joined by ','). Files.kt sends and receives with it; anything wrong
// before a byte went: that file, and the rest of the session's, go the fx way.
// A file that can go on where it stopped (docs/protocol.md "Resuming inside a file") is cut into segments
// of segSize(size) bytes, each hashed on its own; its ranges are whole segments (&seg=), and only the
// ones the receiver hasn't got go.
package com.twindesk.android

import android.net.Uri
import org.json.JSONArray
import java.security.MessageDigest

object Fx2 {
    private const val ONE_RANGE_MAX = 8L * 1024 * 1024
    private const val RANGES = 4
    private const val ALIGN = 1024L * 1024

    // seg: 0, or the segments' size (i is then the first segment's number)
    data class Range(val i: Int, val off: Long, val len: Long, val seg: Long = 0)

    fun big(size: Long) = size > ONE_RANGE_MAX // smaller ones start over: a single request
    fun segSize(size: Long): Long = maxOf(4 * ALIGN, (size + 2048 * ALIGN - 1) / (2048 * ALIGN) * ALIGN)
    fun segCount(size: Long): Int = ((size + segSize(size) - 1) / segSize(size)).toInt()
    fun segBytes(size: Long, i: Int): Long = minOf(segSize(size), size - i * segSize(size))

    // What still has to go: whole segments in a row, none longer than a quarter of it.
    // small: cut to about 16 MB, so what hasn't begun can change its way while the file goes (FastWifi.kt).
    fun runs(size: Long, have: Set<Int>, small: Boolean = false): List<Range> {
        val seg = segSize(size)
        val n = segCount(size)
        val quarter = maxOf(1, (n - have.size + RANGES - 1) / RANGES)
        val max = if (small) minOf(quarter, maxOf(1, (16 * ALIGN / seg).toInt())) else quarter
        val out = mutableListOf<Range>()
        var i = 0
        while (i < n) {
            if (i in have) { i++; continue }
            var e = i
            while (e < n && e - i < max && e !in have) e++
            out.add(Range(i, i * seg, minOf(size, e * seg) - i * seg, seg))
            i = e
        }
        return out
    }

    // Segments as [[first, last]…] in messages, and back (anything odd in it: none).
    fun pack(have: Collection<Int>): JSONArray {
        val out = JSONArray()
        var a = -1
        var b = -1
        for (i in have.sorted()) {
            if (a >= 0 && i == b + 1) { b = i; continue }
            if (a >= 0) out.put(JSONArray().put(a).put(b))
            a = i; b = i
        }
        if (a >= 0) out.put(JSONArray().put(a).put(b))
        return out
    }
    fun unpack(ranges: JSONArray?, size: Long): Set<Int> {
        val out = linkedSetOf<Int>()
        val n = segCount(size)
        if (ranges == null || ranges.length() > n) return emptySet()
        var at = -1
        for (k in 0 until ranges.length()) {
            val r = ranges.optJSONArray(k) ?: return emptySet()
            val a = r.optInt(0, -1)
            val b = r.optInt(1, -1)
            if (a <= at || b < a || b >= n) return emptySet()
            for (i in a..b) out.add(i)
            at = b
        }
        return out
    }

    // The sender's id for a file: the same whenever the rest of its batch goes (root: the first batch's id).
    fun fileId(root: String, rel: String): String =
        MessageDigest.getInstance("SHA-256").digest("$root\u0000$rel".toByteArray()).hex().take(32)

    // Hashes a range as it streams: whole, or segment by segment (on(segment, hash) as each one ends).
    class Hasher(private val size: Long, r: Range, private val on: (Int, String) -> Unit) {
        private val md = MessageDigest.getInstance("SHA-256")
        private val seg = r.seg
        private var i = r.i
        private var left = if (seg == 0L) r.len else segBytes(size, i)
        fun update(b: ByteArray, off: Int, n: Int) {
            var o = off
            var rest = n
            while (rest > 0) {
                val k = minOf(rest.toLong(), left).toInt()
                md.update(b, o, k)
                o += k; rest -= k; left -= k
                if (left > 0) return
                on(i++, md.digest().hex()) // (digest() starts it over)
                left = if (seg == 0L || i >= segCount(size)) Long.MAX_VALUE else segBytes(size, i)
            }
        }
    }

    // The same plan as the engine's: the computer refuses a range that isn't one of it.
    fun plan(size: Long): List<Range> {
        if (size <= ONE_RANGE_MAX) return listOf(Range(0, 0, size))
        val step = ((size + RANGES * ALIGN - 1) / (RANGES * ALIGN)) * ALIGN
        val out = mutableListOf<Range>()
        var off = 0L
        var i = 0
        while (off < size) {
            out.add(Range(i++, off, minOf(step, size - off)))
            off += step
        }
        return out
    }

    fun path(id: String, r: Range, total: Long) = "${Proto.FX2_PATH}${Uri.encode(id)}?i=${r.i}&off=${r.off}&len=${r.len}&total=$total${if (r.seg > 0) "&seg=${r.seg}" else ""}"

    // file.end's sha256 for a file that went this way.
    fun joined(hashes: List<String>): String =
        MessageDigest.getInstance("SHA-256").digest(hashes.joinToString(",").toByteArray(Charsets.US_ASCII)).hex()

    // file.end {fx2} is the sender's hashes, in range order, and they're ours.
    fun same(theirs: JSONArray?, ours: List<String>): Boolean {
        if (theirs == null || theirs.length() != ours.size) return false
        for (i in ours.indices) if (theirs.optString(i).lowercase() != ours[i]) return false
        return true
    }
}
