package com.xingxuji.app;

import android.os.Bundle;
import android.os.Environment;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(OngoingFocusPlugin.class);
        registerPlugin(DailyRemindersPlugin.class);
        registerPlugin(ModelDevicePlugin.class);
        registerPlugin(ArchiveEnginePlugin.class);
        registerPlugin(OfflineVoicePlugin.class);
        registerPlugin(IsbnScannerPlugin.class);
        registerPlugin(PrivacyBiometricPlugin.class);
        super.onCreate(state);
    }

    @Override
    public File getDatabasePath(String name) {
        if (!"xingxujiSQLite.db".equals(name)) return super.getDatabasePath(name);
        File documents = getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
        return documents == null ? super.getDatabasePath(name) : new File(documents, "xingxuji.db");
    }
}
