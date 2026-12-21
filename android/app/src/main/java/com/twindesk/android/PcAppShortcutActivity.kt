// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's app pinned to the home screen (PcApps.pin): opens it there, connecting to that
// computer first when it isn't the one connected; its window then opens here (AppWindowActivity).
// No window of its own: it says what happens and goes. Only a pin this app made (signed) opens anything.
package com.twindesk.android

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity

class PcAppShortcutActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val host = intent.getStringExtra("host").orEmpty()
        val app = intent.getStringExtra("app").orEmpty()
        val core = Core.get(this)
        if (intent.action == ACTION && host.isNotEmpty() && app.isNotEmpty() && core.pcApps.signed(host, app, intent.getStringExtra("sig").orEmpty())) {
            TwinService.start(this)
            val note = core.pcApps.openFromShortcut(host, app)
                ?: tr("Opening {app}…", "app" to intent.getStringExtra("name").orEmpty())
            Toast.makeText(applicationContext, note, Toast.LENGTH_SHORT).show()
        }
        finish()
    }

    companion object {
        const val ACTION = "com.twindesk.android.OPEN_PC_APP"
    }
}
