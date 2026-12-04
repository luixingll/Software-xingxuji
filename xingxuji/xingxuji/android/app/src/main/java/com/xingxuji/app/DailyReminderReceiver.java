package com.xingxuji.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.RingtoneManager;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class DailyReminderReceiver extends BroadcastReceiver {
    static final String CHANNEL = "sx_daily_reminders";
    static final int FIRST_ID = 27_000_000;
    static final int TEST_ID = FIRST_ID + 1024;
    private static final long RETENTION = 2 * 86_400_000L;
    private static final long GRACE = 6 * 60_000L;
    private static final String MIGRATED = "single_alarm";
    private static final String FIRE = "com.xingxuji.app.DAILY_REMINDER";
    private static final String FIRE_NEXT = "com.xingxuji.app.NEXT_DAILY_REMINDER";
    private static final String TAG = "XingxujiReminders";
    private static int revision;
    private static long armedAt;
    private static boolean armedExact;

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("daily_reminders_v1", Context.MODE_PRIVATE);
    }

    static boolean exact(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static int channelImportance(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return NotificationManager.IMPORTANCE_HIGH;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        if (channel == null) {
            channel = new NotificationChannel(CHANNEL, "待办和习惯提醒", NotificationManager.IMPORTANCE_HIGH);
            channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), Notification.AUDIO_ATTRIBUTES_DEFAULT);
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
        return channel.getImportance();
    }

    static boolean channelEnabled(Context context) {
        return channelImportance(context) != NotificationManager.IMPORTANCE_NONE;
    }

    static PendingIntent openApp(Context context) {
        Intent open = new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, FIRST_ID, open, PendingIntent.FLAG_IMMUTABLE);
    }

    private static List<JSONObject> read(Context context) {
        List<JSONObject> entries = new ArrayList<>();
        for (Object value : store(context).getAll().values()) {
            if (!(value instanceof String)) continue;
            try {
                JSONObject item = new JSONObject((String) value);
                if (item.optInt("id") >= FIRST_ID && item.optInt("id") <= TEST_ID && item.optLong("at") > 0) entries.add(item);
            } catch (JSONException invalid) { Log.w(TAG, "Invalid entry in reminder schedule"); }
        }
        return entries;
    }

    static synchronized JSONObject snapshot(Context context) throws JSONException {
        JSONArray pending = new JSONArray();
        JSONArray sent = new JSONArray();
        long cutoff = System.currentTimeMillis() - RETENTION;
        for (JSONObject item : read(context)) {
            if (item.optInt("id") == TEST_ID || item.optLong("at") < cutoff) continue;
            (item.optBoolean("sent") ? sent : pending).put(item);
        }
        return new JSONObject().put("revision", revision).put("pending", pending).put("sent", sent);
    }

    static synchronized JSONObject replace(Context context, int expected, JSONArray plan) throws JSONException {
        if (expected != revision) return new JSONObject().put("stale", true);
        SharedPreferences.Editor edit = store(context).edit();
        long cutoff = System.currentTimeMillis() - RETENTION;
        List<JSONObject> old = read(context);
        for (JSONObject item : old) {
            int id = item.getInt("id");
            if (id != TEST_ID && (!item.optBoolean("sent") || item.getLong("at") < cutoff))
                edit.remove(Integer.toString(id));
        }
        boolean changed = false;
        for (int i = 0; i < plan.length(); i++) {
            JSONObject item = plan.getJSONObject(i);
            int id = item.getInt("id");
            if (id < FIRST_ID || id >= TEST_ID || item.getLong("at") <= 0) throw new JSONException("Invalid reminder");
            item.put("sent", false);
            String key = Integer.toString(id);
            String row = item.toString();
            edit.putString(key, row);
            changed |= !row.equals(store(context).getString(key, null));
        }
        int previousCount = 0;
        for (JSONObject item : old) {
            if (item.optInt("id") == TEST_ID) continue;
            if (!item.optBoolean("sent")) previousCount++;
            if (item.optLong("at") < cutoff) changed = true;
        }
        if (changed || previousCount != plan.length()) persist(edit);
        return new JSONObject().put("exact", armNext(context));
    }

    static synchronized boolean scheduleTest(Context context, JSONObject item) throws JSONException {
        persist(store(context).edit().putString(Integer.toString(TEST_ID), item.toString()));
        return armNext(context);
    }

    private static void persist(SharedPreferences.Editor edit) {
        // Finish writing before acknowledging the plan. A recent-task swipe can kill the WebView.
        if (!edit.commit()) throw new IllegalStateException("Could not persist Android reminder schedule");
        revision++;
    }

    static synchronized long nextPendingAt(Context context) {
        long nextAt = Long.MAX_VALUE;
        for (JSONObject item : read(context)) {
            if (!item.optBoolean("sent")) nextAt = Math.min(nextAt, item.optLong("at"));
        }
        return nextAt;
    }

    private static boolean armNext(Context context) {
        long nextAt = nextPendingAt(context);
        boolean exact = exact(context);
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        Intent next = new Intent(context, DailyReminderReceiver.class).setAction(FIRE_NEXT);
        if (nextAt == Long.MAX_VALUE) {
            cancelAlarm(context, 0, next, PendingIntent.FLAG_IMMUTABLE);
            armedAt = 0;
            return exact;
        }
        if (armedAt == nextAt && armedExact == exact) return exact;
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0, next, PendingIntent.FLAG_IMMUTABLE);
        long trigger = Math.max(nextAt, System.currentTimeMillis() + 100);
        if (exact) {
            try { manager.setAlarmClock(new AlarmManager.AlarmClockInfo(trigger, openApp(context)), alarm); }
            catch (SecurityException revoked) { exact = false; }
        }
        if (!exact) manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, alarm);
        armedAt = nextAt;
        armedExact = exact;
        return exact;
    }

    private static void post(Context context, int id, String title, String body, String details) {
        NotificationManagerCompat.from(context).notify(id, new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(details))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
            .build());
    }

    private static void deliverDue(Context context) {
        long now = System.currentTimeMillis();
        boolean canNotify = NotificationManagerCompat.from(context).areNotificationsEnabled() && channelEnabled(context);
        List<JSONObject> entries = read(context);
        entries.sort(Comparator.comparingLong(item -> item.optLong("at")));
        SharedPreferences.Editor edit = store(context).edit();
        boolean changed = false;
        for (JSONObject item : entries) {
            long at = item.optLong("at");
            if (at > now) break;
            int id = item.optInt("id");
            String key = Integer.toString(id);
            if (at < now - RETENTION || !item.optBoolean("sent") && (now - at > GRACE || !canNotify)) {
                edit.remove(key);
                changed = true;
                continue;
            }
            if (item.optBoolean("sent")) continue;
            try {
                String body = item.getString("body");
                post(context, id, item.getString("title"), body, item.optString("details", body));
                item.put("sent", true).put("sentAt", System.currentTimeMillis());
                edit.putString(key, item.toString());
            } catch (JSONException | RuntimeException failure) {
                Log.w(TAG, "Could not post the local reminder", failure);
                edit.remove(key);
            }
            changed = true;
        }
        if (changed) persist(edit);
    }

    private static void cancelAlarm(Context context, int id, Intent intent, int flags) {
        PendingIntent pending = PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_NO_CREATE | flags);
        if (pending == null) return;
        context.getSystemService(AlarmManager.class).cancel(pending);
        pending.cancel();
    }

    private static void migrate(Context context) {
        if (store(context).getBoolean(MIGRATED, false)) return;
        for (JSONObject item : read(context)) {
            cancelAlarm(context, item.optInt("id"), new Intent(context, DailyReminderReceiver.class).setAction(FIRE),
                PendingIntent.FLAG_IMMUTABLE);
        }
        SharedPreferences old = context.getSharedPreferences("NOTIFICATION_STORE", Context.MODE_PRIVATE);
        SharedPreferences.Editor edit = old.edit();
        for (String key : old.getAll().keySet()) {
            int id;
            try { id = Integer.parseInt(key); } catch (NumberFormatException ignored) { continue; }
            if (id < FIRST_ID || id > TEST_ID) continue;
            Intent previous = new Intent().setClassName(context, "com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher");
            int flags = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            cancelAlarm(context, id, previous, flags);
            edit.remove(key);
        }
        edit.apply();
        persist(store(context).edit().putBoolean(MIGRATED, true));
    }

    static synchronized void restore(Context context) {
        migrate(context);
        armedAt = 0;
        try { deliverDue(context); }
        finally { armNext(context); }
    }

    @Override public void onReceive(Context context, Intent intent) {
        try { restore(context); }
        catch (RuntimeException failure) {
            Log.w(TAG, "Could not deliver or restore the local reminder", failure);
        }
        DailyReminderService.sync(context, false);
    }
}
