package com.xingxuji.app;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class DailyReminderReceiver extends BroadcastReceiver {
    static final String CHANNEL = "sx_daily_reminders";
    static final int FIRST_ID = 27_000_000;
    static final int TEST_ID = FIRST_ID + 1024;
    private static final int IMMEDIATE_TEST_ID = TEST_ID + 1;
    private static final long RETENTION = 2 * 86_400_000L;
    private static final String FIRE = "com.xingxuji.app.DAILY_REMINDER";
    private static final String TAG = "XingxujiReminders";

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("daily_reminders_v1", Context.MODE_PRIVATE);
    }

    static boolean exact(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static boolean channelEnabled(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "待办和习惯提醒", NotificationManager.IMPORTANCE_HIGH));
        return manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    private static PendingIntent alarm(Context context, int id, int flags) {
        Intent intent = new Intent(context, DailyReminderReceiver.class).setAction(FIRE).putExtra("id", id);
        return PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_IMMUTABLE | flags);
    }

    private static JSONObject find(Context context, String key) {
        String stored = store(context).getString(key, null);
        if (stored == null) return null;
        try { return new JSONObject(stored); }
        catch (JSONException invalid) { store(context).edit().remove(key).apply(); return null; }
    }

    static synchronized JSONArray entries(Context context, boolean sent) {
        JSONArray results = new JSONArray();
        long cutoff = System.currentTimeMillis() - RETENTION;
        for (String key : store(context).getAll().keySet()) {
            JSONObject item = find(context, key);
            if (item == null) continue;
            if (item.optLong("at") < cutoff) {
                cancel(context, item.optInt("id"));
            } else if (item.optBoolean("sent") == sent) {
                results.put(item);
            }
        }
        return results;
    }

    static synchronized void cancel(Context context, int id) {
        if (id < FIRST_ID || id > TEST_ID) return;
        PendingIntent pending = alarm(context, id, PendingIntent.FLAG_NO_CREATE);
        if (pending != null) {
            context.getSystemService(AlarmManager.class).cancel(pending);
            pending.cancel();
        }
        store(context).edit().remove(Integer.toString(id)).apply();
    }

    static synchronized boolean schedule(Context context, JSONObject item) throws JSONException {
        int id = item.getInt("id");
        long at = item.getLong("at");
        if (id < FIRST_ID || id > TEST_ID || at <= 0) throw new JSONException("Invalid reminder");
        boolean precise = exact(context);
        JSONObject extra = item.optJSONObject("extra");
        if (extra != null) extra.put("exact", precise);
        item.put("sent", false);
        String key = Integer.toString(id);
        store(context).edit().putString(key, item.toString()).apply();
        PendingIntent pending = alarm(context, id, PendingIntent.FLAG_UPDATE_CURRENT);
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        long trigger = Math.max(at, System.currentTimeMillis() + 100);
        try {
            if (precise) {
                try { manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending); }
                catch (SecurityException revoked) {
                    precise = false;
                    if (extra != null) extra.put("exact", false);
                    store(context).edit().putString(key, item.toString()).apply();
                    manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending);
                }
            } else {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending);
            }
            return precise;
        } catch (RuntimeException error) {
            cancel(context, id);
            throw error;
        }
    }

    static void postTest(Context context) {
        String body = "即时测试。Android 已收到通知请求。";
        post(context, IMMEDIATE_TEST_ID, "星序集 · 本地提醒", body, body);
    }

    private static void post(Context context, int id, String title, String body, String details) {
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationManagerCompat.from(context).notify(id, new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(details))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(content)
            .build());
    }

    private static synchronized void deliver(Context context, int id) throws JSONException {
        String key = Integer.toString(id);
        JSONObject item = find(context, key);
        if (item == null || item.optBoolean("sent")) return;
        if (item.getLong("at") > System.currentTimeMillis()) return;
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled() || !channelEnabled(context)) {
            cancel(context, id);
            return;
        }
        String body = item.getString("body");
        post(context, id, item.getString("title"), body, item.optString("details", body));
        item.put("sent", true);
        store(context).edit().putString(key, item.toString()).apply();
    }

    static synchronized void clearLegacy(Context context) {
        SharedPreferences old = context.getSharedPreferences("NOTIFICATION_STORE", Context.MODE_PRIVATE);
        SharedPreferences.Editor edit = old.edit();
        for (String key : old.getAll().keySet()) {
            int id;
            try { id = Integer.parseInt(key); } catch (NumberFormatException ignored) { continue; }
            if (id < FIRST_ID || id > TEST_ID) continue;
            Intent previous = new Intent().setClassName(context, "com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher");
            int flags = PendingIntent.FLAG_NO_CREATE;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent pending = PendingIntent.getBroadcast(context, id, previous, flags);
            if (pending != null) {
                context.getSystemService(AlarmManager.class).cancel(pending);
                pending.cancel();
            }
            edit.remove(key);
        }
        edit.apply();
    }

    static synchronized void restoreFuture(Context context, boolean discardPast) {
        JSONArray pending = entries(context, false);
        for (int i = 0; i < pending.length(); i++) {
            JSONObject item = pending.optJSONObject(i);
            if (item == null) continue;
            try {
                if (item.getLong("at") > System.currentTimeMillis()) schedule(context, item);
                else if (discardPast) cancel(context, item.getInt("id"));
            } catch (JSONException | RuntimeException failure) {
                Log.w(TAG, "Could not restore a pending local reminder", failure);
            }
        }
    }

    @Override public void onReceive(Context context, Intent intent) {
        try {
            if (FIRE.equals(intent.getAction())) {
                deliver(context, intent.getIntExtra("id", -1));
            } else {
                clearLegacy(context);
                restoreFuture(context, Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())
                    || Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction()));
            }
        } catch (JSONException | RuntimeException failure) {
            Log.w(TAG, "Could not deliver or restore the local reminder", failure);
        }
    }
}
