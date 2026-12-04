package com.xingxuji.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "DailyReminders", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class DailyRemindersPlugin extends Plugin {
    private static final String TITLE = "星序集 · 本地提醒";
    private static final String BLOCKED = "请打开系统通知设置中的「待办和习惯提醒」类别。";

    @Override public void load() {
        try { DailyReminderReceiver.restore(getContext()); }
        catch (RuntimeException error) { android.util.Log.w("XingxujiReminders", "Could not restore the reminder schedule", error); }
    }

    @Override protected void handleOnResume() {
        DailyReminderService.sync(getContext(), true);
    }

    private boolean allowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    @PluginMethod public void status(PluginCall call) {
        try { call.resolve(status(false)); }
        catch (RuntimeException failure) { fail(call, failure); }
    }

    private JSObject status(boolean opened) {
        JSObject state = new JSObject();
        state.put("allowed", allowed());
        int importance = DailyReminderReceiver.channelImportance(getContext());
        state.put("channelEnabled", importance != NotificationManager.IMPORTANCE_NONE);
        state.put("canPopup", importance >= NotificationManager.IMPORTANCE_HIGH);
        state.put("exact", DailyReminderReceiver.exact(getContext()));
        state.put("opened", opened);
        return state;
    }

    @PluginMethod public void allowNotifications(PluginCall call) {
        try {
            if (!allowed() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                PermissionState state = getPermissionState("notifications");
                if (state == PermissionState.PROMPT || state == PermissionState.PROMPT_WITH_RATIONALE) {
                    requestPermissionForAlias("notifications", call, "permissionResult");
                    return;
                }
            }
            if (Boolean.TRUE.equals(call.getBoolean("openSettings", false))) {
                open(call, notificationSettingsIntent());
                return;
            }
            call.resolve(status(false));
        } catch (RuntimeException failure) { fail(call, failure); }
    }

    @PermissionCallback private void permissionResult(PluginCall call) { status(call); }

    private Intent notificationSettingsIntent() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O)
            return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri());
        String packageName = getContext().getPackageName();
        if (!allowed())
            return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName);
        if (DailyReminderReceiver.channelImportance(getContext()) >= NotificationManager.IMPORTANCE_HIGH
                && !DailyReminderReceiver.exact(getContext()))
            return new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, packageUri());
        return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            .putExtra(Settings.EXTRA_CHANNEL_ID, DailyReminderReceiver.CHANNEL);
    }

    private Uri packageUri() { return Uri.parse("package:" + getContext().getPackageName()); }

    private void open(PluginCall call, Intent intent) {
        getActivity().runOnUiThread(() -> {
            try { getActivity().startActivity(intent); call.resolve(status(true)); }
            catch (RuntimeException failure) { fail(call, failure); }
        });
    }

    @PluginMethod public void test(PluginCall call) {
        if (!canNotify(call)) return;
        try {
            Context context = getContext();
            JSONObject item = new JSONObject()
                .put("id", DailyReminderReceiver.TEST_ID)
                .put("at", System.currentTimeMillis() + 10_000)
                .put("title", TITLE)
                .put("body", "后台定时测试。Android 已触发提醒。");
            boolean exact = DailyReminderReceiver.scheduleTest(context, item);
            DailyReminderService.sync(context, true);
            call.resolve(new JSObject().put("scheduled", true).put("exact", exact));
        } catch (JSONException | RuntimeException failure) { fail(call, failure); }
    }

    @PluginMethod public void snapshot(PluginCall call) {
        try { call.resolve(JSObject.fromJSONObject(DailyReminderReceiver.snapshot(getContext()))); }
        catch (JSONException | RuntimeException failure) { fail(call, failure); }
    }

    @PluginMethod public void replace(PluginCall call) {
        try {
            JSONArray items = call.getArray("notifications");
            int expected = call.getInt("revision", -1);
            if (items == null || items.length() > 180) throw new JSONException("Invalid reminder plan");
            JSONObject result = DailyReminderReceiver.replace(getContext(), expected, items);
            if (!result.optBoolean("stale")) {
                boolean visible = getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
                DailyReminderService.sync(getContext(), visible);
            }
            call.resolve(JSObject.fromJSONObject(result));
        } catch (JSONException | RuntimeException failure) { fail(call, failure); }
    }

    private boolean canNotify(PluginCall call) {
        try {
            if (!allowed()) call.reject("请先在系统设置中允许星序集的通知。", "PERMISSION");
            else if (!DailyReminderReceiver.channelEnabled(getContext())) call.reject(BLOCKED, "CHANNEL_BLOCKED");
            else return true;
        } catch (RuntimeException failure) { fail(call, failure); }
        return false;
    }

    private void fail(PluginCall call, Exception error) {
        android.util.Log.w("XingxujiReminders", "Android reminder operation failed", error);
        call.reject("Android 无法处理这次本地通知，请重试。", "NATIVE_REMINDER_ERROR");
    }
}
