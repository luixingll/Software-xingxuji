package com.xingxuji.app;

import android.app.ActivityManager;
import android.content.Context;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.PowerManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.BufferedReader;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "ModelDevice")
public class ModelDevicePlugin extends Plugin {
    @PluginMethod
    public void mediaNetwork(PluginCall call) {
        ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkCapabilities capabilities = manager == null ? null : manager.getNetworkCapabilities(manager.getActiveNetwork());
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject state = new JSObject();
        state.put("wifi", capabilities != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI));
        state.put("lowPower", power != null && power.isPowerSaveMode());
        call.resolve(state);
    }
    private Transfer active;

    private static class Transfer {
        volatile boolean paused;
        volatile HttpURLConnection connection;

        void pause() {
            paused = true;
            HttpURLConnection request = connection;
            if (request != null) request.disconnect();
        }
    }

    @PluginMethod
    public void hashArchive(PluginCall call) {
        String relative = call.getString("path", "");
        if (!relative.matches("\\.archive-tmp/[a-fA-F0-9-]{36}\\.db")) {
            call.reject("Invalid snapshot database path");
            return;
        }
        new Thread(() -> {
            File root = getContext().getExternalFilesDir(null);
            if (root == null) { call.reject("Archive directory is unavailable"); return; }
            try (FileInputStream stream = new FileInputStream(new File(root, "Documents/" + relative))) {
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] chunk = new byte[256 * 1024];
                int count;
                while ((count = stream.read(chunk)) != -1) digest.update(chunk, 0, count);
                StringBuilder hex = new StringBuilder(64);
                for (byte value : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", value & 255));
                JSObject result = new JSObject();
                result.put("sha256", hex.toString());
                call.resolve(result);
            } catch (Exception error) { call.reject("无法校验快照文件。", error); }
        }, "xingxuji-archive-hash").start();
    }

    static File modelDirectory(Context context) throws IOException {
        File base = new File(context.getNoBackupFilesDir(), "archive-models");
        if (!base.isDirectory() && !base.mkdirs()) throw new IOException("Model directory");
        return base;
    }

    private File modelDirectory() throws IOException { return modelDirectory(getContext()); }

    @PluginMethod
    public void capacity(PluginCall call) {
        ActivityManager manager = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        if (manager == null) {
            call.reject("无法读取设备内存。");
            return;
        }
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        manager.getMemoryInfo(memory);
        File base;
        try { base = modelDirectory(); }
        catch (IOException failure) {
            call.reject("无法打开模型文件夹。");
            return;
        }
        boolean arm64 = false;
        for (String abi : Build.SUPPORTED_64_BIT_ABIS) arm64 |= "arm64-v8a".equals(abi);
        JSObject data = new JSObject();
        data.put("freeBytes", base.getUsableSpace());
        data.put("ramBytes", memory.totalMem);
        data.put("supported", arm64);
        data.put("directory", Uri.fromFile(base).toString());
        call.resolve(data);
    }

    static boolean supportsModel(String id) {
        return "qwen35-08b-q4km".equals(id) || "qwen3-17b-q4km".equals(id) || "qwen35-2b-q4km".equals(id);
    }

    @PluginMethod
    public synchronized void downloadModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        if (active != null || !supportsModel(modelId)) {
            call.reject("无法启动模型下载，请稍后再试。");
            return;
        }
        Transfer transfer = new Transfer();
        active = transfer;
        new Thread(() -> runDownload(call, modelId, transfer), "xingxuji-model-download").start();
    }

    @PluginMethod
    public synchronized void pauseModel(PluginCall call) {
        if (active != null) active.pause();
        call.resolve();
    }

    @Override
    protected synchronized void handleOnDestroy() {
        if (active != null) active.pause();
        super.handleOnDestroy();
    }

    static JSONObject modelEntry(Context context, String modelId) throws Exception {
        StringBuilder raw = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                context.getAssets().open("public/model-manifest.json"), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) raw.append(line);
        }
        JSONArray models = new JSONObject(raw.toString()).getJSONArray("models");
        for (int index = 0; index < models.length(); index++) {
            JSONObject model = models.getJSONObject(index);
            if (modelId.equals(model.getString("id"))) return model;
        }
        throw new IOException("Unknown model");
    }

    private void runDownload(PluginCall call, String modelId, Transfer transfer) {
        String sha256 = null;
        try {
            JSONObject model = modelEntry(getContext(), modelId);
            File partial = new File(modelDirectory(), modelId + ".gguf.part");
            long total = model.getLong("file_size_bytes");
            long prefix = partial.length();
            if (prefix > total) throw new IOException("Invalid cached size");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            if (prefix > 0) hashPrefix(partial, prefix, digest, transfer, null);
            String[] sources = {model.optString("android_download_url"), model.getString("download_url")};
            for (String source : sources) {
                if (transfer.paused) break;
                if (!source.startsWith("https://modelscope.cn/models/unsloth/") &&
                        !source.startsWith("https://huggingface.co/unsloth/")) continue;
                try {
                    downloadFrom(source, partial, total, transfer, digest);
                    if (partial.length() == total) {
                        sha256 = hex(digest.digest());
                        break;
                    }
                } catch (IOException failure) {
                    // Each source provides the same SHA-256-checked artifact.
                }
            }
        } catch (Exception failure) {
            // Report a user-facing error without exposing redirected download URLs.
        } finally {
            synchronized (this) { active = null; }
        }
        if (sha256 != null) call.resolve(new JSObject().put("sha256", sha256));
        else if (transfer.paused) call.resolve();
        else call.reject("暂时无法连接模型下载源，请检查网络后重试。");
    }

    @PluginMethod
    public void hashModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        new Thread(() -> {
            try {
                long total = modelEntry(getContext(), modelId).getLong("file_size_bytes");
                File file = new File(modelDirectory(), modelId + ".gguf");
                if (file.length() != total) throw new IOException("Invalid model size");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                hashPrefix(file, total, digest, null, modelId);
                call.resolve(new JSObject().put("sha256", hex(digest.digest())));
            } catch (Exception failure) {
                call.reject("无法校验模型文件，请重新下载。");
            }
        }, "xingxuji-model-hash").start();
    }

    private void hashPrefix(File file, long length, MessageDigest digest, Transfer transfer, String modelId) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long readBytes = 0;
        long lastProgress = 0;
        try (InputStream input = new FileInputStream(file)) {
            while (readBytes < length) {
                if (transfer != null && transfer.paused) return;
                int count = input.read(buffer, 0, (int) Math.min(buffer.length, length - readBytes));
                if (count < 0) throw new IOException("Incomplete model file");
                digest.update(buffer, 0, count);
                readBytes += count;
                if (modelId != null && (readBytes - lastProgress >= 4 * 1024 * 1024 || readBytes == length)) {
                    notifyListeners("modelHashProgress", new JSObject().put("modelId", modelId).put("bytes", readBytes));
                    lastProgress = readBytes;
                }
            }
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder(bytes.length * 2);
        for (byte item : bytes) value.append(String.format(Locale.ROOT, "%02x", item & 0xff));
        return value.toString();
    }

    private void downloadFrom(String source, File partial, long total, Transfer transfer, MessageDigest digest) throws IOException {
        long offset = partial.length();
        if (offset == total || transfer.paused) return;
        if (offset > total) throw new IOException("Invalid cached size");
        HttpURLConnection connection = (HttpURLConnection) new URL(source).openConnection();
        transfer.connection = connection;
        try {
            if (transfer.paused) return;
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(15000);
            connection.setRequestProperty("Range", "bytes=" + offset + "-");
            connection.setRequestProperty("Accept-Encoding", "identity");
            int status = connection.getResponseCode();
            String range = "bytes " + offset + "-" + (total - 1) + "/" + total;
            if (!(status == 206 && range.equals(connection.getHeaderField("Content-Range"))
                    || status == 200 && offset == 0)) throw new IOException("Invalid download range");
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial, true)) {
                byte[] buffer = new byte[64 * 1024];
                while (!transfer.paused && offset < total) {
                    int read = input.read(buffer, 0, (int) Math.min(buffer.length, total - offset));
                    if (read < 0) throw new IOException("Incomplete model download");
                    output.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    offset += read;
                }
            }
        } finally {
            transfer.connection = null;
            connection.disconnect();
        }
    }
}
