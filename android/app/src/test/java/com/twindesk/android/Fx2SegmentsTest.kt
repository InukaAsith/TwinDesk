// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fx2.kt's segments (docs/protocol.md "Resuming inside a file") are the computers' (shared/fx2-engine.js,
// shared/partials.js): the numbers here are what those give.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test
import java.security.MessageDigest

class Fx2SegmentsTest {
    private val mb = 1024L * 1024

    @Test
    fun sizesAndCounts() {
        val want = listOf(
            Triple(8 * mb + 1, 4194304L, 3), Triple(30 * mb + 7, 4194304L, 8), Triple(8192 * mb, 4194304L, 2048),
            Triple(8192 * mb + 1, 5242880L, 1639), Triple(100000 * mb + 5, 51380224L, 2041),
        )
        for ((size, seg, n) in want) {
            assertEquals(seg, Fx2.segSize(size))
            assertEquals(n, Fx2.segCount(size))
            assertEquals(size, (0 until n).sumOf { Fx2.segBytes(size, it) })
        }
    }

    @Test
    fun onlyWhatIsMissing() {
        fun r(size: Long, have: Set<Int>) = Fx2.runs(size, have).map { listOf(it.i.toLong(), it.off, it.len) }
        assertEquals(listOf(listOf(0L, 0L, 4194304L), listOf(3L, 12582912L, 8388608L), listOf(5L, 20971520L, 4194304L), listOf(7L, 29360128L, 2097159L)), r(30 * mb + 7, setOf(1, 2, 6)))
        assertEquals(listOf(0L, 7L, 14L, 21L), Fx2.runs(100 * mb, emptySet()).map { it.i.toLong() }) // a new file: 4 long ranges
        assertEquals(emptyList<Fx2.Range>(), Fx2.runs(30 * mb, (0..7).toSet()))
    }

    @Test
    fun sameIdAsTheComputers() = assertEquals("a5325f79b5c8622cdb1212d57dc9e510", Fx2.fileId("b1", "Photos/a é.mov"))

    // Segment by segment, however the bytes are cut.
    @Test
    fun hashes() {
        val size = 9 * mb + 3
        val all = ByteArray(size.toInt()) { (it * 31 + it / 977).toByte() }
        fun sha(from: Long, n: Long) = MessageDigest.getInstance("SHA-256").apply { update(all, from.toInt(), n.toInt()) }.digest().hex()
        val got = sortedMapOf<Int, String>()
        val h = Fx2.Hasher(size, Fx2.Range(0, 0, size, Fx2.segSize(size))) { i, hex -> got[i] = hex }
        var at = 0
        while (at < all.size) { val n = minOf(777_777, all.size - at); h.update(all, at, n); at += n }
        assertEquals((0..2).associateWith { sha(it * 4 * mb, Fx2.segBytes(size, it)) }, got.toMap())
        val whole = mutableListOf<String>()
        val w = Fx2.Hasher(size, Fx2.Range(0, 0, size)) { _, hex -> whole.add(hex) }
        w.update(all, 0, all.size)
        assertEquals(listOf(sha(0, size)), whole)
    }
}
