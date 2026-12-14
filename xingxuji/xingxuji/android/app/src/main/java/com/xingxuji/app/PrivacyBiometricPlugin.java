package com.xingxuji.app;

import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PrivacyBiometric")
public class PrivacyBiometricPlugin extends Plugin {
    private CancellationSignal pending;

    private boolean enrolled() {
        if (Build.VERSION.SDK_INT < 29) return false;
        BiometricManager manager = getContext().getSystemService(BiometricManager.class);
        if (manager == null) return false;
        int state = Build.VERSION.SDK_INT >= 30
            ? manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            : manager.canAuthenticate();
        return state == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", enrolled());
        call.resolve(result);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT < 29 || !enrolled() || pending != null) {
                call.reject("Biometric unavailable");
                return;
            }
            CancellationSignal session = new CancellationSignal();
            pending = session;
            try {
                BiometricPrompt.Builder builder = new BiometricPrompt.Builder(getActivity())
                    .setTitle("星序集 · 隐私验证")
                    .setNegativeButton("取消", getActivity().getMainExecutor(), (dialog, which) -> {
                        if (pending != session) return;
                        pending = null;
                        call.reject("Cancelled");
                    });
                if (Build.VERSION.SDK_INT >= 30)
                    builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG);
                builder.build().authenticate(session, getActivity().getMainExecutor(),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            if (pending != session) return;
                            pending = null;
                            call.resolve();
                        }
                        @Override
                        public void onAuthenticationError(int code, CharSequence message) {
                            if (pending != session) return;
                            pending = null;
                            call.reject("Authentication failed");
                        }
                    });
            } catch (RuntimeException e) {
                pending = null;
                call.reject("Biometric unavailable");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (pending != null) pending.cancel();
        pending = null;
    }
}
