// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifs.kt (#759): notification access granted, in either flattened form Android writes it.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotifsTest {
    private val pkg = "com.twindesk.android"
    private val cls = "com.twindesk.android.NotifListener"

    @Test
    fun longAndShortFormsBothCount() {
        assertTrue(listenerListed("$pkg/$cls", pkg, cls))
        assertTrue(listenerListed("$pkg/.NotifListener", pkg, cls))
        assertTrue(listenerListed("com.other/.Listener:$pkg/.NotifListener", pkg, cls))
    }

    @Test
    fun othersAndJunkDoNot() {
        assertFalse(listenerListed("", pkg, cls))
        assertFalse(listenerListed("com.other/.NotifListener", pkg, cls))
        assertFalse(listenerListed("$pkg/.OtherListener", pkg, cls))
        assertFalse(listenerListed("$pkg", pkg, cls))
        assertFalse(listenerListed(":$pkg/.NotifListenerExtra", pkg, cls))
    }
}
