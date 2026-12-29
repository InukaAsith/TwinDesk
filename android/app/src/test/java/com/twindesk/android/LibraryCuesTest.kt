// A video's subtitles, and the blocks kept of it (LibraryCues.kt).
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryCuesTest {
    @Test fun subtitles() {
        val c = LibraryCues("\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>¿Qué</i> tal?\r\nBien\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\n{\\an8}Arriba\r\n\r\n3\r\nx --> y\r\nno\r\n\r\n4\r\n00:00:09,000 --> 00:00:08,000\r\nal revés")
        assertEquals(2, c.all.size); assertEquals("", c.at(0.5)); assertEquals("¿Qué tal?\nBien", c.at(1.0)); assertEquals("¿Qué tal?\nBien\nArriba", c.at(2.2)); assertEquals("Arriba", c.at(3.0)); assertEquals("", c.at(4.0))
        val v = LibraryCues("WEBVTT\n\nNOTE hola\n\n01:02.5 --> 01:03.000 line:0\nA &amp; B &lt;3\n\n1:00:00.000 --> 1:00:01.000\nTarde"); assertEquals("A & B <3", v.at(62.7)); assertEquals("Tarde", v.at(3600.5)); assertEquals(0, LibraryCues("").all.size)
    }
    @Test fun blocks() {
        val b = FilmBlocks(6, 3, 100); assertEquals(0, b.next(0)); assertNull("only the first, until its size is known", b.next(0)); assertTrue(b.size(1050)); assertEquals(false, b.size(9)); assertEquals(11, b.count); assertEquals(50, b.length(10)); assertEquals(100, b.length(9))
        b.have(0, b.room(0)); assertEquals(listOf(1, 2, null), List(3) { b.next(0) }); b.missed(1); assertEquals(1, b.next(0))
        for (i in 1..5) b.have(i, b.room(0)); assertEquals(6, (0..5).map { b.place(it) }.toSet().size)
        b.place(0) // read again: used last
        val p = b.room(3); b.have(6, p); assertNull("the one used the longest ago went", b.place(1)); assertNotEquals(null, b.place(0))
        for (i in 3..5) assertNotEquals("never what is about to be read", null, b.place(i)); assertEquals(8, b.next(8)); assertEquals(9, b.next(8)); assertEquals(10, b.next(8)); assertNull(b.next(8))
    }
}
