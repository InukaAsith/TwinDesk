// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the computer tells this phone to do comes two ways at once (native/engine/phoneinput.h, PhoneLine): on the connection, which has
// it all but waits behind a lost packet, and over TdStream, which may begin late or end. Both number it. Each is done once, in order,
// as soon as either brings it.
package com.twindesk.android

class InOrder<T>(private val act: (T) -> Unit) {
    private var next = 1L
    private val early = HashMap<Long, T>() // one before them went only on the connection, and isn't here yet

    // all: from the connection. What's missing before it there was refused on the way, and isn't done later either.
    @Synchronized fun take(n: Long, what: T, all: Boolean) {
        if (n < next) return
        if (all && n > next) { early.keys.removeAll { it <= n }; next = n }
        if (n > next) { if (early.size < MOST) early[n] = what; return } // without room the connection still brings it
        next++
        act(what)
        while (true) { act(early.remove(next) ?: return); next++ }
    }

    private companion object { const val MOST = 2000 }
}
