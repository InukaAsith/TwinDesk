// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.util.Random

class InOrderTest {
    // Two ways with holes, repeats and delays of their own; the connection has every one.
    @Test fun `each once and in order, whichever way is first`() {
        for (seed in 1L..200L) {
            val r = Random(seed)
            val did = ArrayList<Long>()
            val order = InOrder<Long> { did += it }
            val quick = (1L..300L).filter { r.nextInt(10) > 0 }.iterator() // a long one went only on the connection
            var slow = 1L
            while (slow <= 300) {
                if (quick.hasNext() && r.nextInt(3) > 0) quick.next().let { order.take(it, it, false); if (r.nextInt(5) == 0) order.take(it, it, false) }
                else { order.take(slow, slow, true); slow++ }
            }
            assertEquals((1L..300L).toList(), did)
        }
    }

    @Test fun `one that was refused holds up none after it, and isn't done late`() {
        val did = ArrayList<Long>()
        val order = InOrder<Long> { did += it }
        order.take(1, 1, true)
        order.take(3, 3, false); order.take(5, 5, false)
        order.take(4, 4, true) // 2 and 3 never came on the connection
        order.take(2, 2, false)
        assertEquals(listOf(1L, 4L, 5L), did)
    }

    @Test fun `every word is as long as the computer makes it`() {
        fun b(vararg x: Int) = ByteArray(x.size) { x[it].toByte() }
        val words = listOf(
            b(0) + ByteArray(13), b(1, 0, 0, 0, 2, 65, 66), b(2) + ByteArray(31), b(3) + ByteArray(20), b(4, 1), b(5), b(6), b(7), b(8, 1),
            b(9) + ByteArray(9) + b(0, 0, 1, 0) + ByteArray(256), b(10, 1), b(11), b(12, 0, 1, 2, 3, 4, 5, 2, 65, 66, 0, 3, 7, 8, 9), b(13, 0, 1, 0, 2, 5, 6),
            b(14, 0, 1), b(15), b(16, 1, 65), b(17), b(18, 1), b(19), b(20), b(21, 1, 2, 3, 4), b(22, 0, 0, 0, 1, 47),
        )
        val i = DataInputStream(ByteArrayInputStream(words.reduce { x, y -> x + y }))
        for (w in words) assertArrayEquals(w, PhoneWords.next(i))
        assertEquals(-1, i.read())
    }
}
