// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Build
import org.junit.Assert.assertEquals
import org.junit.Test

class InputAllAppsTest {
    @Test
    fun android12PlusOnLauncherOpensGlobalAllAppsDirectly() {
        val step = AllAppsPolicy.plan(
            sdkInt = Build.VERSION_CODES.S,
            activePackage = "com.motorola.launcher3",
            homePackage = "com.motorola.launcher3",
            smallestScreenWidthDp = 432,
            hasAllAppsActivity = false,
        )
        assertEquals(AllAppsPolicy.Step.GLOBAL_ALL_APPS, step)
    }

    @Test
    fun android15PhoneInsideAppReturnsHomeBeforeAllApps() {
        val step = AllAppsPolicy.plan(
            sdkInt = 35,
            activePackage = "com.android.settings",
            homePackage = "com.motorola.launcher3",
            smallestScreenWidthDp = 432,
            hasAllAppsActivity = false,
        )
        assertEquals(AllAppsPolicy.Step.HOME_THEN_ALL_APPS, step)
    }

    @Test
    fun android12PlusTabletInsideAppOpensGlobalAllAppsOverTaskbar() {
        val step = AllAppsPolicy.plan(
            sdkInt = 35,
            activePackage = "com.android.settings",
            homePackage = "com.motorola.launcher3",
            smallestScreenWidthDp = 720,
            hasAllAppsActivity = false,
        )
        assertEquals(AllAppsPolicy.Step.GLOBAL_ALL_APPS, step)
    }

    @Test
    fun olderAndroidWithAllAppsIntentUsesIntentAction() {
        val step = AllAppsPolicy.plan(
            sdkInt = Build.VERSION_CODES.R,
            activePackage = "com.android.settings",
            homePackage = "com.example.home",
            smallestScreenWidthDp = 400,
            hasAllAppsActivity = true,
        )
        assertEquals(AllAppsPolicy.Step.INTENT_ALL_APPS, step)
    }

    @Test
    fun olderAndroidWithoutAllAppsSupportFallsBackToHome() {
        val step = AllAppsPolicy.plan(
            sdkInt = Build.VERSION_CODES.R,
            activePackage = "com.android.settings",
            homePackage = "com.example.home",
            smallestScreenWidthDp = 400,
            hasAllAppsActivity = false,
        )
        assertEquals(AllAppsPolicy.Step.HOME_FALLBACK, step)
    }
}
