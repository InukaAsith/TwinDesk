// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Android components around Core: the foreground service that keeps it running, the
// notification listener, notification buttons, start at boot, and the Quick Settings tile.
package com.twindesk.android

import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.service.quicksettings.TileService
import android.util.Log

class TwinService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        val core = Core.get(this)
        try {
            startForeground(Notify.ID_LINK, Notify.link(this, core), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } catch (e: Exception) {
            Log.w("TwinDesk", "foreground service: ${e.message}")
        }
        // Closed (Exit, or for a banking app) and Android started the service again by itself:
        // no "Ready to connect", it stops at once. Opening TwinDesk (Core.wake) clears this.
        if (closed(core)) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }
        if (!closed(core)) core.notifs.requestRebindSoon()
        core.widgets.changed() // back after Android ended the process: the home screen has a picture of before
    }

    private fun closed(core: Core) = core.store.flag("exited", false) || core.bank.pending

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int =
        if (closed(Core.get(this))) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(startId); START_NOT_STICKY } else START_STICKY

    // The phone's dark theme: the home screen widgets on Android 10 and 11 (Widgets.kt; nothing without one).
    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) = Core.get(this).widgets.changed()

    // Swiped away from Recents with General › Run in the background off: TwinDesk stops, as Exit does.
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        val core = Core.get(this)
        if (!core.background) exitTwinDesk(this, core)
    }

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    companion object {
        @Volatile var running = false
            private set

        fun start(ctx: Context) {
            Core.wake(ctx)
            runCatching { ctx.startForegroundService(Intent(ctx, TwinService::class.java)) }
                .onFailure { Log.w("TwinDesk", "start service: ${it.message}") }
        }

        // The ongoing notification follows the link.
        private var lastKey = ""
        fun refresh(ctx: Context) {
            if (!running) return // stopped (Exit): no notification without the service
            val core = Core.get(ctx)
            val key = listOf(core.host?.name, core.link.state, core.adb.wifiDebugging, core.files.activeLine(), core.hosts().firstOrNull { core.isNear(it.id) }?.id, QuickActions.key(core)).toString()
            if (key == lastKey) return
            lastKey = key
            ctx.getSystemService(NotificationManager::class.java).notify(Notify.ID_LINK, Notify.link(ctx, core))
        }
    }
}

class NotifListener : NotificationListenerService() {
    companion object {
        // Connected now: Do not disturb from the computer's Overview goes through it (DevCtl.kt).
        @Volatile var running: NotifListener? = null; private set
    }

    override fun onListenerDisconnected() {
        if (running === this) running = null
        runCatching { Core.get(this).notifs.requestRebind() } // still allowed: Android let go of it by itself (#675)
        runCatching { Core.get(this).changed() }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        runCatching { Core.get(this).notifs.posted(sbn) }
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        runCatching { Core.get(this).notifs.removed(sbn) }
    }

    // Allowed now (or Android started it again): the computer's media controls can see what plays.
    override fun onListenerConnected() {
        running = this
        runCatching { Core.get(this).nowPlaying.retry() }
        runCatching { Core.get(this).info.sendInfo(false) } // nothing when it said so already
        runCatching { Core.get(this).changed() }
    }
}

class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val core = Core.get(ctx)
        val arg = intent.getStringExtra("arg") ?: ""
        when (intent.action) {
            DISCONNECT -> core.disconnect()
            EXIT -> exitTwinDesk(ctx, core)
            CONNECT -> core.hosts().find { it.id == arg }?.let { core.connect(it) }
            SEND_CLIP -> ctx.startActivity(Intent(ctx, ClipActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            FCLIP_COPY -> core.fclip.fetch(arg, save = false)
            FCLIP_SAVE -> core.fclip.fetch(arg, save = true)
            ADB_ON -> core.adb.turnOn()
            SOUND_STOP -> core.sound.stop()
            TETHER_STOP -> core.tether.userStop()
            RING_STOP -> core.dev.stopRing()
            REZUME_DISMISS -> core.rezume.dismiss() // ReZume's notification: Dismiss
            PC_MEDIA -> core.pcMedia.control(arg.ifEmpty { "toggle" }) // the computer's media notification, or Play/Pause on ours
            LIBRARY -> core.library.button(arg) // the library's notification
            RING_PC -> core.dev.ask("ring")
            FILES_CANCEL -> core.files.cancel(arg) // a transfer's notification: Cancel
            FILES_PAUSE -> core.files.pause(arg) // … Pause (Send files): the rest waits on the Files page
            LOCK_PC -> core.dev.ask("lock")
            PLUGIN_ALLOW -> core.pluginPages.answer(arg, true) // a plugin's question (PluginPages.kt)
            PLUGIN_DENY -> core.pluginPages.answer(arg, false)
            PAIR_CODE -> {
                val code = android.app.RemoteInput.getResultsFromIntent(intent)?.getCharSequence("code")?.toString() ?: ""
                core.adb.sendPairCode(code)
            }
        }
    }

    companion object {
        const val DISCONNECT = "com.twindesk.android.DISCONNECT"
        const val CONNECT = "com.twindesk.android.CONNECT"
        const val SEND_CLIP = "com.twindesk.android.SEND_CLIP"
        const val FCLIP_COPY = "com.twindesk.android.FCLIP_COPY"
        const val FCLIP_SAVE = "com.twindesk.android.FCLIP_SAVE"
        const val ADB_ON = "com.twindesk.android.ADB_ON"
        const val PAIR_CODE = "com.twindesk.android.PAIR_CODE"
        const val EXIT = "com.twindesk.android.EXIT"
        const val SOUND_STOP = "com.twindesk.android.SOUND_STOP"
        const val TETHER_STOP = "com.twindesk.android.TETHER_STOP" // Internet over USB: Stop, Not now
        const val RING_STOP = "com.twindesk.android.RING_STOP"
        const val REZUME_DISMISS = "com.twindesk.android.REZUME_DISMISS"
        const val PC_MEDIA = "com.twindesk.android.PC_MEDIA"
        const val LIBRARY = "com.twindesk.android.LIBRARY"
        const val RING_PC = "com.twindesk.android.RING_PC"
        const val LOCK_PC = "com.twindesk.android.LOCK_PC"
        const val PLUGIN_ALLOW = "com.twindesk.android.PLUGIN_ALLOW"
        const val PLUGIN_DENY = "com.twindesk.android.PLUGIN_DENY"
        const val FILES_CANCEL = "com.twindesk.android.FILES_CANCEL"
        const val FILES_PAUSE = "com.twindesk.android.FILES_PAUSE"
    }
}

// A computer found this device on a USB cable and set up adb reverse to its port: connect through
// it. Only adb's shell can send this (the receiver requires DUMP, which apps don't get).
class WiredReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val id = intent.getStringExtra("host") ?: return
        val port = intent.getIntExtra("port", 0)
        if (port <= 0 || port > 65535) return
        if (!Core.get(ctx).background && !MainActivity.shown) return // Run in the background off: only while the app is open
        if (Core.get(ctx).bank.pending) return // closed for a banking app: only opening TwinDesk brings it back
        runCatching { TwinService.start(ctx) }
        Core.get(ctx).connectWired(id, port, intent.getStringExtra("nonce") ?: "", intent.getStringExtra("name")?.take(64) ?: "")
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        // General › Run in the background off: only when the app is opened.
        if (!Core.get(ctx).background) return
        if (Core.get(ctx).bank.pending) return // closed for a banking app: only opening TwinDesk brings it back
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) TwinService.start(ctx)
    }
}

// Quick Settings: wireless debugging on/off in one tap (the Mac's screen, input and sound use it).
// Switches it directly once the Mac granted the permission; until then it opens the setting.
class AdbTile : TileService() {
    override fun onStartListening() {
        val core = Core.get(this)
        qsTile?.apply {
            state = if (core.adb.wifiDebugging) android.service.quicksettings.Tile.STATE_ACTIVE else android.service.quicksettings.Tile.STATE_INACTIVE
            subtitle = if (core.adb.canEnable) null else tr("Tap to set up")
            updateTile()
        }
    }

    override fun onClick() {
        val core = Core.get(this)
        if (core.adb.canEnable) {
            core.adb.enable(!core.adb.wifiDebugging, byPerson = true) // the person's own switch: auto-off leaves it on
            core.adb.sendState()
            onStartListening()
            return
        }
        val i = Intent(android.provider.Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
            .putExtra(":settings:fragment_args_key", "toggle_adb_wireless").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (android.os.Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(android.app.PendingIntent.getActivity(this, 1, i, android.app.PendingIntent.FLAG_IMMUTABLE))
        else @Suppress("DEPRECATION") startActivityAndCollapse(i)
    }
}

// Quick Settings: send this phone's clipboard to the computer (Android lets only the app in
// front read it, so the tile opens a see-through activity for a moment).
class ClipTile : TileService() {
    override fun onClick() {
        val i = Intent(this, ClipActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (android.os.Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(android.app.PendingIntent.getActivity(this, 0, i, android.app.PendingIntent.FLAG_IMMUTABLE))
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(i)
        }
    }
}

// Quick Settings: straight to Files, to send or flick one.
class FilesTile : TileService() {
    override fun onClick() {
        val i = Intent(this, MainActivity::class.java).putExtra("tab", "Files").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (android.os.Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(android.app.PendingIntent.getActivity(this, 3, i, android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT))
        else @Suppress("DEPRECATION") startActivityAndCollapse(i)
    }
}

// Quick Settings: TwinDesk on or off in one tap. Off is Exit (below); on starts it again as opening the
// app does (Core.wake), without opening it. Where Android won't let a tile start the service, the app opens.
class PowerTile : TileService() {
    private fun on(core: Core) = TwinService.running && !core.store.flag("exited", false)

    override fun onStartListening() {
        val core = Core.get(this)
        val active = on(core)
        qsTile?.apply {
            state = if (active) android.service.quicksettings.Tile.STATE_ACTIVE else android.service.quicksettings.Tile.STATE_INACTIVE
            subtitle = if (active) tr("On") else tr("Off")
            updateTile()
        }
    }

    override fun onClick() {
        val core = Core.get(this)
        if (on(core)) {
            qsTile?.apply { state = android.service.quicksettings.Tile.STATE_INACTIVE; subtitle = tr("Off"); updateTile() }
            exitTwinDesk(this, core)
            return
        }
        Core.wake(this)
        val started = runCatching { startForegroundService(Intent(this, TwinService::class.java)) }.isSuccess
        if (started) {
            qsTile?.apply { state = android.service.quicksettings.Tile.STATE_ACTIVE; subtitle = tr("On"); updateTile() }
            return
        }
        val i = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (android.os.Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(android.app.PendingIntent.getActivity(this, 2, i, android.app.PendingIntent.FLAG_IMMUTABLE))
        else @Suppress("DEPRECATION") startActivityAndCollapse(i)
    }
}

// Exit: disconnect (so the computer hears it), stop the service and its notification, and end
// the process, so nothing reconnects or comes back until TwinDesk is opened again (or the phone
// restarts: BootReceiver).
fun exitTwinDesk(ctx: Context, core: Core) {
    core.store.setFlag("exited", true)
    core.disconnect()
    ctx.stopService(Intent(ctx, TwinService::class.java))
    ctx.getSystemService(NotificationManager::class.java).cancelAll()
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 600)
}
