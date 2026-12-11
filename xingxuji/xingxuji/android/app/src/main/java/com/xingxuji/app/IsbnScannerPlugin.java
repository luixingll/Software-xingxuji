package com.xingxuji.app;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "IsbnScanner")
public class IsbnScannerPlugin extends Plugin {
    @PluginMethod
    public void scan(PluginCall call) {
        startActivityForResult(call, new Intent(getContext(), IsbnScannerActivity.class), "scanResult");
    }

    @ActivityCallback
    private void scanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (data != null && data.hasExtra(IsbnScannerActivity.ERROR)) {
            call.reject(data.getStringExtra(IsbnScannerActivity.ERROR));
            return;
        }
        JSObject response = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            response.put("isbn", data.getStringExtra(IsbnScannerActivity.ISBN));
        }
        call.resolve(response);
    }
}
