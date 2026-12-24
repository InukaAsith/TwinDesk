// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.tv

// The bridge can be ready for another feature, such as mirroring. An explicit Accessibility
// selection takes precedence over bridge readiness when deciding how to draw the pointer.
internal class PcInputRoute {
    private var choice = "auto"
    private var adbReady = false

    val usesAdb get() = choice == "adb" || (choice == "auto" && adbReady)
    val label get() = when {
        !usesAdb -> "Accessibility"
        adbReady -> "ADB"
        else -> "ADB (waiting)"
    }

    fun select(via: String) {
        if (via == "phone" || via == "adb" || via == "auto") choice = via
    }

    fun bridgeState(state: String) { adbReady = state == "ready" }

    fun accessibilityInput() {
        if (choice == "auto") adbReady = false
    }

    fun reset() { choice = "auto"; adbReady = false }
}
