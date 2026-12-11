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
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

final class OfflineVoiceModel {
    static final String MODEL = "vosk-model-small-cn-0.22";
    static final long BYTES = 43_898_754L;
    private static final String SHA256 = "3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba";
    private static final String DOWNLOAD = "https://alphacephei.com/vosk/models/" + MODEL + ".zip";
    private static final long MAX_UNPACKED = 120L * 1024 * 1024;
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
        File root = directory();
        return new File(root, ".ready").isFile() && new File(root, "am/final.mdl").isFile();
    }

    void install(Progress progress) throws Exception {
        if (installed()) return;
        ConnectivityManager connectivity = context.getSystemService(ConnectivityManager.class);
        NetworkCapabilities network = connectivity == null ? null
            : connectivity.getNetworkCapabilities(connectivity.getActiveNetwork());
        if (network == null || !network.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            throw new IOException("首次使用离线语音需要联网下载语音包。联网后请重试。");
        }
        ensureDirectory(support);
        if (support.getUsableSpace() < BYTES + MAX_UNPACKED) {
            throw new IOException("存储空间不足，请清理空间后重试。");
        }
        File archive = new File(support, MODEL + ".zip.part");
        File staging = new File(support, MODEL + ".installing");
        try {
            remove(staging);
            download(archive, progress);
            verify(archive, progress);
            progress.update("extracting", 0);
            extract(archive, staging);
            remove(directory());
            if (!staging.renameTo(directory())) throw new IOException("无法保存语音包。");
        } finally {
            cleanup(archive);
            cleanup(staging);
        }
        cleanup(new File(context.getNoBackupFilesDir(), "speech/" + MODEL));
    }

    private static void download(File archive, Progress progress) throws IOException {
        progress.update("downloading", 0);
        HttpURLConnection connection = (HttpURLConnection) new URL(DOWNLOAD).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(20_000);
        try {
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                throw new IOException("语音包下载失败，请检查网络后重试。");
            }
            try (InputStream input = connection.getInputStream(); FileOutputStream out = new FileOutputStream(archive)) {
                copy(input, BYTES, "downloading", progress, out, null);
            }
        } finally {
            connection.disconnect();
        }
    }

    static void verify(File archive, Progress progress) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        progress.update("verifying", 0);
        try (InputStream input = new FileInputStream(archive)) {
            copy(input, BYTES, "verifying", progress, null, digest);
        }
        StringBuilder hex = new StringBuilder();
        for (byte value : digest.digest()) {
            hex.append(Character.forDigit((value & 0xff) >>> 4, 16));
            hex.append(Character.forDigit(value & 15, 16));
        }
        if (!SHA256.contentEquals(hex)) {
            throw new IOException("语音包完整性校验失败，请重新下载。");
        }
    }

    private static void copy(InputStream input, long expected, String phase, Progress progress,
                             FileOutputStream output, MessageDigest digest) throws IOException {
        byte[] buffer = new byte[65536];
        long bytes = 0, reported = 0;
        for (int count; (count = input.read(buffer)) != -1;) {
            bytes += count;
            if (bytes > expected) throw new IOException("语音包大小不符，请重新下载。");
            if (output != null) output.write(buffer, 0, count);
            if (digest != null) digest.update(buffer, 0, count);
            if (bytes - reported >= 1024 * 1024) {
                progress.update(phase, bytes);
                reported = bytes;
            }
        }
        if (bytes != expected) throw new IOException("语音包下载不完整，请重新下载。");
        progress.update(phase, bytes);
    }

    static void extract(File archive, File staging) throws IOException {
        ensureDirectory(staging);
        String prefix = staging.getCanonicalPath() + File.separator;
        long total = 0;
        try (ZipInputStream zip = new ZipInputStream(new FileInputStream(archive))) {
            byte[] buffer = new byte[65536];
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                String name = entry.getName();
                if (name.equals(MODEL + "/") && entry.isDirectory()) continue;
                if (!name.startsWith(MODEL + "/")) throw new IOException("语音包目录无效。");
                File target = new File(staging, name.substring(MODEL.length() + 1));
                if (!target.getCanonicalPath().startsWith(prefix)) throw new IOException("语音包目录无效。");
                if (entry.isDirectory()) {
                    ensureDirectory(target);
                    continue;
                }
                ensureDirectory(target.getParentFile());
                try (FileOutputStream out = new FileOutputStream(target)) {
                    for (int count; (count = zip.read(buffer)) != -1;) {
                        total += count;
                        if (total > MAX_UNPACKED) throw new IOException("语音包解压大小异常。");
                        out.write(buffer, 0, count);
                    }
                }
            }
        }
        if (!new File(staging, "am/final.mdl").isFile() || !new File(staging, ".ready").createNewFile()) {
            throw new IOException("未能解压完整语音包。");
        }
    }

    void delete() throws IOException {
        remove(directory());
        remove(new File(support, MODEL + ".zip.part"));
        remove(new File(support, MODEL + ".installing"));
        remove(new File(context.getNoBackupFilesDir(), "speech/" + MODEL));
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
