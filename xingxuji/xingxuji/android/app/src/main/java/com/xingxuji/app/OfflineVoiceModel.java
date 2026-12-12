package com.xingxuji.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

final class OfflineVoiceModel {
    private static final String MODEL = "paraformer-zh-en-int8-v1";
    private static final String LEGACY = "vosk-model-small-cn-0.22";
    private static final String[] SOURCES = {
        "https://modelscope.cn/models/pengzhendong/sherpa-onnx-streaming-paraformer-bilingual-zh-en/resolve/master/",
        "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en/resolve/8e40c43232a1c5c66c82111efc5820d3accca11b/"
    };
    record Part(String name, long size, String sha256) {}
    static final Part[] PARTS = {
        new Part("encoder.int8.onnx", 165462184L, "81a70226a8934e6ed92aa1d4fc486b428b5398e2f2619ed4897b7294cab90e9a"),
        new Part("decoder.int8.onnx", 71664561L, "f3cca9f77bb9d93c8fcbfb63ae617b6b1ee96818df3aa3b151c40658fe38594f"),
        new Part("tokens.txt", 75756L, "59aba8873a2ed1e122c25fee421e25f283b63290efbde85c1f01a853d83cb6e6")
    };
    static final long BYTES = PARTS[0].size + PARTS[1].size + PARTS[2].size;
    private final Context context;
    private final File support;

    interface Progress {
        void update(String phase, long bytes);
    }

    OfflineVoiceModel(Context context) {
        this.context = context;
        support = new File(context.getFilesDir(), "speech");
    }

    File directory() {
        return new File(support, MODEL);
    }

    boolean installed() {
        if (!new File(directory(), ".ready").isFile()) return false;
        for (Part part : PARTS) if (new File(directory(), part.name).length() != part.size) return false;
        return true;
    }

    private File staging() { return new File(support, MODEL + ".installing"); }

    long downloaded() {
        long bytes = 0;
        for (Part part : PARTS) bytes += Math.min(part.size, new File(staging(), part.name).length());
        return bytes;
    }

    boolean hasFiles() {
        return directory().exists() || staging().exists() || new File(support, LEGACY).exists()
            || new File(context.getNoBackupFilesDir(), "speech/" + LEGACY).exists();
    }

    void install(Progress progress) throws Exception {
        if (installed()) return;
        ConnectivityManager connectivity = context.getSystemService(ConnectivityManager.class);
        NetworkCapabilities network = connectivity == null ? null
            : connectivity.getNetworkCapabilities(connectivity.getActiveNetwork());
        if (network == null || !network.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            throw new IOException("首次使用离线语音需要联网下载语音包。联网后请重试。");
        }
        ensureDirectory(staging());
        if (support.getUsableSpace() < BYTES - downloaded() + 1024 * 1024) {
            throw new IOException("存储空间不足，请清理空间后重试。");
        }
        long base = 0;
        for (Part part : PARTS) {
            File file = new File(staging(), part.name);
            if (file.length() > part.size) remove(file);
            for (int i = 0; i < SOURCES.length; i++) {
                try {
                    if (file.length() < part.size) download(SOURCES[i], part, file, base, progress);
                    if (!verify(file, part, base, progress)) {
                        remove(file);
                        throw new IOException("语音包校验不通过，请重新下载。");
                    }
                    break;
                } catch (IOException failure) {
                    if (i == SOURCES.length - 1) throw failure;
                }
            }
            base += part.size;
        }
        new File(staging(), ".ready").createNewFile();
        remove(directory());
        if (!staging().renameTo(directory())) throw new IOException("无法保存语音包。");
        cleanupLegacy();
    }

    static boolean resume(int code, String range, long offset, long size) throws IOException {
        if (code == HttpURLConnection.HTTP_OK) return false;
        if (code == HttpURLConnection.HTTP_PARTIAL && offset > 0 &&
            ("bytes " + offset + "-" + (size - 1) + "/" + size).equals(range)) return true;
        throw new IOException("语音包下载中断，请联网后重试。");
    }

    private static void download(String source, Part part, File file, long base, Progress progress) throws IOException {
        long offset = file.length();
        progress.update("downloading", base + offset);
        HttpURLConnection connection = (HttpURLConnection) new URL(source + part.name).openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("Accept-Encoding", "identity");
        if (offset > 0) connection.setRequestProperty("Range", "bytes=" + offset + "-");
        try {
            boolean append = resume(connection.getResponseCode(), connection.getHeaderField("Content-Range"), offset, part.size);
            if (!append) offset = 0;
            try (InputStream input = connection.getInputStream(); FileOutputStream out = new FileOutputStream(file, append)) {
                byte[] buffer = new byte[65536];
                long reported = offset;
                for (int n; (n = input.read(buffer)) != -1;) {
                    offset += n;
                    if (offset > part.size) throw new IOException("语音包大小异常。");
                    out.write(buffer, 0, n);
                    if (offset - reported >= 262144 || offset == part.size) {
                        progress.update("downloading", base + offset);
                        reported = offset;
                    }
                }
                if (offset != part.size) throw new IOException("下载中断，联网后可继续下载。");
            }
        } finally { connection.disconnect(); }
    }

    static boolean verify(File file, Part part, long base, Progress progress) throws Exception {
        if (file.length() != part.size) return false;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        progress.update("verifying", base);
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            long count = 0;
            for (int n; (n = input.read(buffer)) != -1;) {
                digest.update(buffer, 0, n);
                count += n;
                if (count % 1048576 == 0 || count == part.size) progress.update("verifying", base + count);
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : digest.digest()) {
            hex.append(Character.forDigit((value & 0xff) >>> 4, 16));
            hex.append(Character.forDigit(value & 15, 16));
        }
        return hex.toString().equals(part.sha256);
    }

    private void cleanupLegacy() {
        cleanup(new File(support, LEGACY));
        cleanup(new File(support, LEGACY + ".zip.part"));
        cleanup(new File(support, LEGACY + ".installing"));
        cleanup(new File(context.getNoBackupFilesDir(), "speech/" + LEGACY));
    }

    void delete() throws IOException {
        remove(directory());
        remove(staging());
        cleanupLegacy();
    }

    private static void ensureDirectory(File directory) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("无法创建语音包目录。");
    }

    private static void cleanup(File file) {
        try { remove(file); }
        catch (IOException ignored) { }
    }

    private static void remove(File file) throws IOException {
        if (!file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) remove(child);
        if (!file.delete() && file.exists()) throw new IOException("无法删除语音包文件。");
    }
}
