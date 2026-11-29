package com.xingxuji.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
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
        DailyReminderReceiver.clearLegacy(getContext());
        DailyReminderReceiver.restoreFuture(getContext(), false);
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
        state.put("channelEnabled", DailyReminderReceiver.channelEnabled(getContext()));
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
                if (!allowed()) {
                    Intent settings = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                        : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri());
                    open(call, settings);
                    return;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !DailyReminderReceiver.channelEnabled(getContext())) {
                    open(call, new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                        .putExtra(Settings.EXTRA_CHANNEL_ID, DailyReminderReceiver.CHANNEL));
                    return;
                }
            }
            call.resolve(status(false));
        } catch (RuntimeException failure) { fail(call, failure); }
    }

    @PermissionCallback private void permissionResult(PluginCall call) { status(call); }

    @PluginMethod public void openExactSettings(PluginCall call) {
        try {
            if (DailyReminderReceiver.exact(getContext())) call.resolve(status(false));
            else open(call, new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, packageUri()));
        } catch (RuntimeException failure) { fail(call, failure); }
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
            DailyReminderReceiver.postTest(context);
            boolean scheduled = false;
            if (DailyReminderReceiver.exact(context)) {
                JSONObject item = new JSONObject()
                    .put("id", DailyReminderReceiver.TEST_ID)
                    .put("at", System.currentTimeMillis() + 10_000)
                    .put("title", TITLE)
                    .put("body", "后台定时测试。Android 已触发提醒。");
                scheduled = DailyReminderReceiver.schedule(context, item);
                if (!scheduled) DailyReminderReceiver.cancel(context, DailyReminderReceiver.TEST_ID);
            }
            call.resolve(new JSObject().put("scheduled", scheduled));
        } catch (JSONException | RuntimeException failure) { fail(call, failure); }
    }

    @PluginMethod public void list(PluginCall call) {
        try {
            call.resolve(new JSObject().put("notifications", DailyReminderReceiver.entries(getContext(),
                Boolean.TRUE.equals(call.getBoolean("sent", false)))));
        } catch (RuntimeException failure) { fail(call, failure); }
    }

    @PluginMethod public void schedule(PluginCall call) {
        if (!canNotify(call)) return;
        try {
            JSONArray items = call.getArray("notifications");
            boolean precise = true;
            for (int i = 0; i < items.length(); i++) {
                if (!DailyReminderReceiver.schedule(getContext(), items.getJSONObject(i))) precise = false;
            }
            call.resolve(new JSObject().put("exact", precise));
        } catch (JSONException | RuntimeException failure) { fail(call, failure); }
    }

    @PluginMethod public void cancel(PluginCall call) {
        try {
            JSONArray items = call.getArray("notifications");
            for (int i = 0; i < items.length(); i++) DailyReminderReceiver.cancel(getContext(), items.getJSONObject(i).getInt("id"));
            call.resolve();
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
