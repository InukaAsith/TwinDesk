// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// When the encoder may have the next picture (EncodeGate.kt): not sooner than the frame rate says, and not while it still works on a
// few. An encoder that can't keep up would queue them, and each would be that much older once it's out; so it gets the newest instead,
// as soon as it's ready for one.
package com.twindesk.android

import java.util.ArrayDeque

class EncodePace(fps: Int) {
    private val period = 1_000_000L / fps.coerceIn(1, 240)
    private var due = Long.MIN_VALUE / 2
    private val inside = ArrayDeque<Long>() // when each went in
    private var most = ((AHEAD + period - 1) / period).toInt().coerceIn(2, 4)
    private var any = false // has one come out yet?

    // 0: now; else so many us until it's worth asking again.
    @Synchronized fun wait(now: Long): Long {
        // A screen's own rhythm shakes a little: a picture just before its time is that time's.
        val early = due - period / 4 - now
        if (early > 0) return early
        if (inside.size < most) return 0
        // Nothing for so long: it keeps some back until more come, as some do. It may have one more then.
        val since = now - inside.peekLast()!!
        if (since < (if (any) STUCK else START)) return 1000
        if (any && most < 6) most++
        inside.pollFirst()
        return 0
    }
    @Synchronized fun went(at: Long) {
        due = maxOf(due, at - period) + period
        inside.addLast(at)
    }
    // at: as it went in. One before it that never came was left out by the encoder.
    @Synchronized fun came(at: Long) {
        any = true
        while (inside.isNotEmpty() && inside.peekFirst()!! <= at) inside.pollFirst()
    }

    private companion object {
        const val AHEAD = 24_000L // us of pictures inside at once: encoders work on more than one at a time
        const val STUCK = 60_000L
        const val START = 500_000L // the first takes longer
    }
}
