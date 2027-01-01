// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// PadLane.kt's packets are the input lane's: shared/test/inputlane-vectors.json, which the computers' ends are held to as well.
package com.twindesk.android

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

class PadLaneTest {
    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test fun vectors() {
        val o = JSONObject(File("../../shared/test/inputlane-vectors.json").readText())
        val keys = listOf("host", "guest").associateWith { PadWire.key(o.getString("key"), it) }
        assertEquals(o.getString("hostTx"), hex(keys["host"]!!))
        assertEquals(o.getString("guestTx"), hex(keys["guest"]!!))
        val all = o.getJSONArray("packets")
        for (i in 0 until all.length()) {
            val p = all.getJSONObject(i)
            val key = keys[p.getString("role")]!!
            val wire = hex(p.getString("wire"))
            assertEquals(p.getString("wire"), hex(PadWire.seal(key, p.getInt("type"), p.getLong("seq"), hex(p.getString("body")))))
            val got = PadWire.open(key, wire, wire.size)!!
            assertEquals(p.getLong("seq"), got.seq)
            assertEquals(p.getString("body"), hex(got.body))
            wire[wire.size - 1] = (wire.last() + 1).toByte()
            assertEquals(null, PadWire.open(key, wire, wire.size))
        }
    }

    @Test fun states() {
        assertEquals("0120ff7f01800040000080ff", hex(PadWire.state(PadState(0xe001, 1.0, -1.0, 0.5, 0.0, 0.5, 2.0)))) // no bits 14 and 15 without the motion
        val m = PadWire.state(PadState(0xe001), PadMotion(doubleArrayOf(1.0, -1.0, 9000.0), doubleArrayOf(0.0, 1.0, 0.0), 1.0, 0.0))
        assertEquals("01e000000000000000000000" + "1000f0ffff7f" + "000000200000" + "7f070000", hex(m))
        assertEquals("ffffffff", hex(PadWire.state(PadState(), PadMotion(DoubleArray(3), DoubleArray(3)))).takeLast(8))
    }

    @Test fun both() {
        val s = PadState(1, 0.2, 0.0, -0.9).with(PadState(2, -0.5, 0.1, 0.3, 0.0, 1.0))
        assertEquals(PadState(3, -0.5, 0.1, -0.9, 0.0, 1.0), s)
        assertTrue(s.pressed(PadState()))
        assertFalse(s.copy(lx = 0.1).pressed(s))
    }

    // A computer's end: it answers a ping, and gets the state now and twice more.
    @Test fun lane() {
        val key = "ab".repeat(32)
        val here = InetAddress.getLoopbackAddress()
        DatagramSocket(0, here).use { pc ->
            pc.soTimeout = 3000
            val l = PadLane()
            try {
                assertFalse(l.start(here, pc.localPort, "short"))
                assertTrue(l.start(here, pc.localPort, key))
                val d = DatagramPacket(ByteArray(1500), 1500)
                var pads = 0
                var put = false
                while (pads < 3) {
                    pc.receive(d)
                    val m = PadWire.open(PadWire.key(key, "guest"), d.data, d.length)!!
                    if (m.type == PadWire.PING) PadWire.seal(PadWire.key(key, "host"), PadWire.PONG, m.seq, m.body).let { pc.send(DatagramPacket(it, it.size, here, l.port)) }
                    else { assertEquals(PadWire.PAD, m.type); assertArrayEquals(byteArrayOf(7, 0, 0, 0) + PadWire.state(PadState(5)), m.body); pads++ }
                    if (!put) { put = true; l.put(7, PadWire.state(PadState(5))) }
                }
                for (i in 0 until 100) if (!l.up) Thread.sleep(10)
                assertTrue(l.up)
            } finally { l.close() }
        }
    }
}
