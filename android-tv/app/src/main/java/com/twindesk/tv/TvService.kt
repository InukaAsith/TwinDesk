// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keeps the session (and the computer's sound) going while another app is on the TV: a foreground service,
// only while connected (Tv.onWelcome starts it, the session's end stops it).
package com.twindesk.tv

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class TvService : Service() {
    companion object {
        fun start(c: Context) { runCatching { if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(Intent(c, TvService::class.java)) else c.startService(Intent(c, TvService::class.java)) } }
        fun stop(c: Context) { runCatching { c.stopService(Intent(c, TvService::class.java)) } }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel("session", "Connection", NotificationManager.IMPORTANCE_MIN))
        val tv = Tv.get(this)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        @Suppress("DEPRECATION")
        val n = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "session") else Notification.Builder(this).setPriority(Notification.PRIORITY_MIN))
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Connected to ${tv.link.host?.name ?: "your computer"}")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE) else startForeground(1, n)
        if (!tv.link.connected && tv.link.state != "connecting") stopSelf()
        return START_NOT_STICKY
    }
}
