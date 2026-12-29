// This phone's own player: its queue, and the parts of a song that came (LibraryQueue.kt).
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class LibraryQueueTest {
    private fun id(n: Int) = n.toString(16).padStart(20, '0')
    private val l = List(40) { id(it) }

    @Test fun mixedAndBack() {
        val q = LibraryQueue(); q.set(l, 5); q.mix(true, Random(1))
        assertNotEquals(l, q.ids); assertEquals(id(5), q.id); assertEquals(l.toSet(), q.ids.toSet()); assertEquals(l, q.order()!!.map { q.ids[it] })
        assertTrue(q.add(listOf(id(99)), true)); assertEquals(id(99), q.ids[q.at + 1]); assertTrue(q.take(q.ids.indexOf(id(30)), id(30)))
        q.mix(false); assertEquals(l.take(6) + id(99) + (l.drop(6) - id(30)), q.ids); assertEquals(id(5), q.id); assertNull(q.order())
        q.mix(true, Random(2)); val o = LibraryQueue(); o.set(q.ids, q.at, true, q.order()); o.mix(false); assertEquals(l.take(6) + id(99) + (l.drop(6) - id(30)), o.ids)
        o.set(l, 0, true, listOf(1, 1)); o.mix(false); assertEquals("a wrong order is none", l, o.ids)
    }

    @Test fun onwards() {
        val q = LibraryQueue(); assertFalse(q.next(true)); assertEquals("", q.id)
        q.set(l.take(3), 9); assertEquals(2, q.at); assertFalse(q.next(false)); q.repeat("x"); assertEquals("off", q.repeat)
        q.repeat("all"); assertEquals(l.take(2), q.after(5)); assertTrue(q.next(true)); assertEquals(0, q.at)
        q.repeat("one"); assertTrue(q.next(true)); assertEquals(0, q.at); assertTrue(q.next(false)); assertEquals(1, q.at); assertTrue(q.after(5).isEmpty())
        assertFalse(q.take(1, id(1))); assertFalse(q.take(0, id(7))); assertTrue(q.take(0, id(0))); assertEquals(id(1), q.id); assertFalse(q.go(8)); assertFalse(q.prev())
        q.set(listOf("../x", id(0xabc).uppercase(), id(4)), 0); assertEquals(listOf(id(4)), q.ids)
        q.set(List(5000) { id(it) }, 0); assertFalse(q.add(listOf(id(1)), false)); q.clear(true); assertEquals(listOf(id(0)), q.ids); q.clear(false); assertEquals("", q.id)
    }

    @Test fun parts() {
        val p = Parts(); assertEquals(0, p.missing(0, 100)); assertEquals(100, p.hole(0, 100))
        p.add(0, 10); p.add(50, 60); assertEquals(10, p.until(0)); assertEquals(20, p.until(20)); assertEquals(60, p.until(55)); assertEquals(10, p.missing(0, 100)); assertEquals(50, p.hole(10, 100)); assertEquals(60, p.missing(52, 100))
        p.add(60, 100); assertEquals("then what was left out", 10, p.missing(70, 100)); p.add(5, 55); assertTrue(p.whole(100)); assertEquals(-1, p.missing(40, 100)); assertFalse(Parts().whole(0))
        val a = Random(3); val q = Parts(); val had = BooleanArray(300)
        repeat(60) { val f = a.nextInt(300); val t = minOf(300, f + a.nextInt(20)); q.add(f.toLong(), t.toLong()); for (i in f until t) had[i] = true; for (i in 0 until 300) { var e = i; while (e < 300 && had[e]) e++; assertEquals(e.toLong(), q.until(i.toLong())) } }
    }
}
