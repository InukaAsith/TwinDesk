// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.tv

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PcInputRouteTest {
    @Test fun defaultsToAccessibilityUntilTheBridgeIsReady() {
        val route = PcInputRoute()
        route.bridgeState("connecting")
        assertFalse(route.usesAdb)
        route.bridgeState("ready")
        assertTrue(route.usesAdb)
        route.bridgeState("off")
        assertFalse(route.usesAdb)
    }

    @Test fun explicitAccessibilityWinsEvenWithAnAdbConnection() {
        val route = PcInputRoute()
        route.bridgeState("ready")
        route.select("phone")
        assertFalse(route.usesAdb)
        route.bridgeState("ready")
        assertFalse(route.usesAdb)
    }

    @Test fun explicitAdbSuppressesEnhancementsWhileItConnects() {
        val route = PcInputRoute()
        route.select("adb")
        route.bridgeState("connecting")
        assertTrue(route.usesAdb)
        route.accessibilityInput()
        assertTrue(route.usesAdb)
    }

    @Test fun receivedAccessibilityInputAndReconnectClearTheInferredRoute() {
        val route = PcInputRoute()
        route.bridgeState("ready")
        route.accessibilityInput()
        assertFalse(route.usesAdb)
        route.select("adb")
        route.reset()
        assertFalse(route.usesAdb)
    }
}
