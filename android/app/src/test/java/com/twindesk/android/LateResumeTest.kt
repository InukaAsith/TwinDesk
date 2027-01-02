// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LateResumeTest {
    private val now = 1_000_000L
    private val bluetoothOnly = near(onNet = false, bleOn = true, overBle = true)

    @Test fun aComputerSeenOnlyOverBluetoothIsTakenUpAfterTheWindow() {
        assertTrue(lateResumeDue(now, resumeUntil = now - 1, lateTried = 0, busy = false, near = bluetoothOnly))
    }

    @Test fun onlyOverBluetoothThereIsNoRetryWindow() {
        assertEquals(0L, lateResumeWindow(onNet = false))
        assertEquals(Proto.PHONE_GRACE_MS, lateResumeWindow(onNet = true))
    }

    @Test fun aReturnSlowsDownAndMoreSoUnseenWithTheScreenOff() {
        assertEquals(0L, returnWait(0, slow = true))
        assertEquals(2_000L, returnWait(1, slow = false))
        assertEquals(listOf(32_000L, 32_000L), listOf(5, 8).map { returnWait(it, slow = false) })
        assertEquals(listOf(32_000L, 64_000L, 256_000L, 256_000L), listOf(5, 6, 8, 20).map { returnWait(it, slow = true) })
    }

    @Test fun theGuardsHold() {
        assertFalse("within the grace window", lateResumeDue(now, now, 0, false, bluetoothOnly))
        assertFalse("tried a moment ago", lateResumeDue(now, 0, now - LATE_RESUME_MS + 1, false, bluetoothOnly))
        assertTrue("LATE_RESUME_MS after it", lateResumeDue(now, 0, now - LATE_RESUME_MS, false, bluetoothOnly))
        assertFalse("Bluetooth off", lateResumeDue(now, 0, 0, false, near(onNet = false, bleOn = false, overBle = true)))
        assertFalse("connected, connecting or pairing", lateResumeDue(now, 0, 0, true, bluetoothOnly))
    }
}
