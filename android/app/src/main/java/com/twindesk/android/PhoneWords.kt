// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The words on PhoneServer.kt's third socket (native/engine/scrcpy.cpp, "what it's told"), one after the other without anything between
// them: how long each is follows from what it says.
package com.twindesk.android

import java.io.DataInputStream

object PhoneWords {
    private val PLAIN = mapOf(0 to 13, 2 to 31, 3 to 20, 4 to 1, 5 to 0, 6 to 0, 7 to 0, 8 to 1, 10 to 1, 11 to 0, 14 to 2, 15 to 0, 17 to 0, 18 to 1, 19 to 0, 20 to 0, 21 to 4)

    // The next one, whole.
    fun next(i: DataInputStream): ByteArray {
        var b = byteArrayOf(i.readByte())
        fun more(n: Int) {
            require(n in 0..(1 shl 20)) { "too long" }
            val at = b.size
            b = b.copyOf(at + n)
            i.readFully(b, at, n)
        }
        fun told(size: Int): Int { // as many as its last `size` bytes say
            more(size)
            return b.takeLast(size).fold(0) { n, x -> n shl 8 or (x.toInt() and 255) }
        }
        when (val what = b[0].toInt() and 255) {
            1, 22 -> more(told(4))
            9 -> { more(9); more(told(4)) }
            12 -> { more(6); more(told(1)); more(told(2)) }
            13 -> { more(2); more(told(2)) }
            16 -> more(told(1))
            else -> more(PLAIN[what] ?: throw IllegalStateException("unknown word $what"))
        }
        return b
    }
}
