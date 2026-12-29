// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Updates.kt version compare, as shared/updates.js (shared/test/updates.js): the release tag and
// the connected computer's version are read with it.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdatesTest {
    @Test
    fun downloadTimeoutDoesNotLimitWholeCall() {
        assertEquals(20_000, Updates.http.callTimeoutMillis)
        assertEquals(0, Updates.downloadHttp.callTimeoutMillis)
        assertEquals(30_000, Updates.downloadHttp.readTimeoutMillis)
    }

    @Test
    fun pickApkNeverPicksTheTvAsset() {
        fun assets(vararg names: String) = org.json.JSONArray(names.map {
            org.json.JSONObject().put("name", it).put("browser_download_url", "https://example.invalid/$it")
        })
        val tv = "TwinDesk-TV-3.6.3.apk"
        val standard = "TwinDesk-3.6.3.apk"
        val full = "TwinDesk-3.6.3-full.apk"
        for (order in listOf(arrayOf(tv, standard, full), arrayOf(full, tv, standard), arrayOf(standard, full, tv))) {
            assertEquals(standard, Updates.pickApk(assets(*order), false)?.name)
            assertEquals(full, Updates.pickApk(assets(*order), true)?.name)
        }
        assertEquals(null, Updates.pickApk(assets(tv), false))
    }

    @Test
    fun preReleasesOrderPartByPart() {
        val ordered = listOf("2.5.0-alpha", "2.5.0-alpha.1", "2.5.0-alpha.beta", "2.5.0-beta", "2.5.0-beta.2", "2.5.0-beta.10", "2.5.0-rc.1", "2.5.0")
        for (i in 1 until ordered.size) {
            assertTrue("${ordered[i]} follows ${ordered[i - 1]}", Updates.compare(ordered[i], ordered[i - 1]) > 0)
            assertTrue(Updates.compare(ordered[i - 1], ordered[i]) < 0)
        }
    }

    @Test
    fun buildMetadataCountsForNothing() {
        assertEquals(0, Updates.compare("v2.4.0+build.10", "2.4.0+build.2"))
    }

    @Test
    fun notAVersionComparesEqual() {
        // No version at all, trailing junk included: neither newer nor older (and no throw on a
        // number too big for an Int, which the connected computer could claim as its version).
        for (invalid in listOf("2.4.0junk", "2.4.0-beta..1", "2.4.0-", "2.4.0.1.2", "2.4.0-beta.01", "99999999999999999999.0")) {
            assertEquals(invalid, 0, Updates.compare(invalid, "2.4.0"))
            assertEquals(invalid, 0, Updates.compare("2.4.0", invalid))
        }
    }
}
