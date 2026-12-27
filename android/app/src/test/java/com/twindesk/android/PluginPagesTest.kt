package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginPagesTest {
    @Test fun onlyPathsInsideThePlugin() {
        for (p in listOf("ui/index.html", "ui/fonts/hand-0.woff2", "ui/a b.js")) assertTrue(p, PluginPages.path(p))
        for (p in listOf("", "../x", "ui/../../x", "/etc/x", "ui//x", "ui\\x", "ui/.x", "C:/x", "ui/x\u0000")) assertFalse(p, PluginPages.path(p))
    }
}
