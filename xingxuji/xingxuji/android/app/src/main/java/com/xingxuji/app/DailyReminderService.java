package com.xingxuji.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

public final class DailyReminderService extends Service {
    private static final String CHANNEL = "sx_reminder_service";
    private static final int ID = DailyReminderReceiver.TEST_ID + 2;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static DailyReminderService active;
    private static boolean starting;
    private final Runnable fire = this::updateAlarms;

    static void sync(Context context, boolean mayStart) {
        Context app = context.getApplicationContext();
        MAIN.post(() -> {
            if (active != null) {
                active.waitForNext();
                return;
            }
            if (!mayStart || starting || !hasWork(app)) return;
            try {
                starting = true;
                ContextCompat.startForegroundService(app, new Intent(app, DailyReminderService.class));
            } catch (RuntimeException failure) {
                starting = false;
                Log.w("XingxujiReminders", "The system did not start the reminder service", failure);
            }
        });
    }

    private static boolean hasWork(Context context) {
        return DailyReminderReceiver.nextPendingAt(context) != Long.MAX_VALUE
            && NotificationManagerCompat.from(context).areNotificationsEnabled()
            && DailyReminderReceiver.channelEnabled(context);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        starting = false;
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                manager.createNotificationChannel(new NotificationChannel(CHANNEL, "后台提醒状态", NotificationManager.IMPORTANCE_LOW));
            }
            ServiceCompat.startForeground(this, ID, new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("本地提醒运行中")
                .setContentText("待办和习惯会在设定时间提醒")
                .setContentIntent(DailyReminderReceiver.openApp(this))
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setSilent(true)
                .setOngoing(true)
                .build(), Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0);
        } catch (RuntimeException failure) {
            Log.w("XingxujiReminders", "The reminder service could not enter the foreground", failure);
            stopSelf();
            return START_NOT_STICKY;
        }
        active = this;
        updateAlarms();
        return START_STICKY;
    }

    private void updateAlarms() {
        try { DailyReminderReceiver.restore(this); }
        catch (RuntimeException failure) {
            Log.w("XingxujiReminders", "Could not refresh the background reminder alarm", failure);
        }
        waitForNext();
    }

    private void waitForNext() {
        MAIN.removeCallbacks(fire);
        if (!hasWork(this)) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            stopSelf();
            return;
        }
        long at = DailyReminderReceiver.nextPendingAt(this);
        if (at != Long.MAX_VALUE) MAIN.postDelayed(fire, Math.max(1_000, at - System.currentTimeMillis()));
    }

    @Override public void onTaskRemoved(Intent rootIntent) { updateAlarms(); }

    @Override public void onDestroy() {
        MAIN.removeCallbacks(fire);
        if (active == this) active = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
