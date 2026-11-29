package com.xingxuji.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OngoingFocus")
public class OngoingFocusPlugin extends Plugin {
    private static final String CHANNEL = "focus_timer";
    private static final int ID = 4203;

    @Override
    public void load() {
        NotificationManagerCompat.from(getContext()).cancel(ID);
    }

    @PluginMethod
    public void show(PluginCall call) {
        Context context = getContext();
        NotificationManagerCompat notifications = NotificationManagerCompat.from(context);
        Long when = call.getLong("when");
        boolean countdown = Boolean.TRUE.equals(call.getBoolean("countdown", false));
        long now = System.currentTimeMillis();
        if (when == null || when <= 0 || countdown && when <= now || !notifications.areNotificationsEnabled()) {
            resolve(call, false);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "专注计时", NotificationManager.IMPORTANCE_LOW));
            if (manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) {
                resolve(call, false);
                return;
            }
        }
        boolean rest = "rest".equals(call.getString("segment"));
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(context, ID, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder notice = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(rest ? "星序集 · 休息计时" : "星序集 · 专注计时")
            .setContentText(countdown ? "剩余时间" : "已专注时长")
            .setWhen(when)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(countdown)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setOngoing(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(content);
        if (countdown) notice.setTimeoutAfter(when - now);
        try {
            notifications.notify(ID, notice.build());
            resolve(call, true);
        } catch (RuntimeException error) {
            resolve(call, false);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        NotificationManagerCompat.from(getContext()).cancel(ID);
        call.resolve();
    }

    private void resolve(PluginCall call, boolean shown) {
        JSObject result = new JSObject();
        result.put("shown", shown);
        call.resolve(result);
    }
}
