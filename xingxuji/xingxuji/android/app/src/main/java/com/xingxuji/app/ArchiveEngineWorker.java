package com.xingxuji.app;

import android.content.Context;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.SystemClock;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class ArchiveEngineWorker {
    private static final int REQUEST_TIMEOUT_MS = 180_000;
    private static final int MAX_RESPONSE_BYTES = 128 * 1024;
    private final File socket;
    private final Process process;
    final String modelId;

    ArchiveEngineWorker(Context context, String modelId, File model) throws IOException {
        this.modelId = modelId;
        socket = File.createTempFile("ae-", ".sock", context.getCacheDir());
        if (!socket.delete()) throw new IOException("Archive socket path unavailable");
        File binaries = new File(context.getApplicationInfo().nativeLibraryDir);
        ProcessBuilder command = new ProcessBuilder(new File(binaries, "libarchive-engine.so").getPath(),
            "--host", socket.getPath(), "--offline", "--no-ui", "--no-slots", "--model", model.getPath(),
            "--ctx-size", "4096", "--parallel", "1", "--threads", "4", "--n-gpu-layers", "0",
            "--reasoning", "off", "--cache-ram", "0", "--no-warmup", "--poll", "0");
        command.environment().put("LD_LIBRARY_PATH", binaries.getPath());
        command.directory(binaries).redirectOutput(new File("/dev/null")).redirectError(new File("/dev/null"));
        process = command.start();
    }

    boolean isRunning() {
        try { process.exitValue(); return false; }
        catch (IllegalThreadStateException running) { return true; }
    }

    void close() {
        // SIGKILL avoids waiting for model startup or an in-flight generation to finish.
        if (android.os.Build.VERSION.SDK_INT >= 26) process.destroyForcibly();
        else process.destroy();
        socket.delete();
    }

    String complete(String prompt) throws IOException, JSONException {
        long deadline = SystemClock.elapsedRealtime() + REQUEST_TIMEOUT_MS;
        awaitReady(deadline);
        int remaining = (int) Math.max(1, deadline - SystemClock.elapsedRealtime());
        JSONObject params = new JSONObject()
            .put("prompt", prompt).put("n_predict", 512).put("temperature", 0.1).put("top_p", 0.9)
            .put("cache_prompt", true).put("stream", false)
            .put("stop", new JSONArray().put("<|im_end|>").put("<|im_start|>"))
            .put("json_schema", new JSONObject().put("type", "object"));
        Response response = request("/completion", params.toString(), remaining);
        if (response.status != 200) throw new IOException("Archive inference failed");
        String output = new JSONObject(response.body).getString("content").trim();
        if (output.isEmpty()) throw new IOException("Empty archive result");
        return output;
    }

    private void awaitReady(long deadline) throws IOException {
        while (isRunning() && SystemClock.elapsedRealtime() < deadline) {
            try {
                if (request("/health", null, 1_000).status == 200) return;
            } catch (ConnectionUnavailable | SocketTimeoutException notReady) {
                // Loading may temporarily delay the socket or its readiness response.
            }
            SystemClock.sleep(80);
        }
        throw new IOException("Archive engine not ready");
    }

    private Response request(String path, String json, int timeout) throws IOException {
        try (LocalSocket connection = new LocalSocket()) {
            try { connection.connect(new LocalSocketAddress(socket.getPath(), LocalSocketAddress.Namespace.FILESYSTEM)); }
            catch (IOException failure) { throw new ConnectionUnavailable(failure); }
            connection.setSoTimeout(timeout);
            byte[] body = json == null ? new byte[0] : json.getBytes(StandardCharsets.UTF_8);
            String headers = (json == null ? "GET " : "POST ") + path + " HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n";
            if (json != null) headers += "Content-Type: application/json\r\nContent-Length: " + body.length + "\r\n";
            OutputStream out = connection.getOutputStream();
            out.write((headers + "\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(body);
            out.flush();
            return readResponse(new BufferedInputStream(connection.getInputStream()));
        }
    }

    private static final class ConnectionUnavailable extends IOException {
        ConnectionUnavailable(IOException failure) { super(failure); }
    }

    static final class Response {
        final int status;
        final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    static Response readResponse(InputStream input) throws IOException {
        String statusLine = readLine(input);
        if (!statusLine.matches("HTTP/1\\.[01] [0-9]{3}( .*)?")) throw new IOException("Invalid archive status");
        int status = Integer.parseInt(statusLine.substring(9, 12));
        int length = -1;
        for (int count = 0; count < 32; count++) {
            String line = readLine(input);
            if (line.isEmpty()) {
                if (length < 0 || length > MAX_RESPONSE_BYTES) throw new IOException("Invalid archive response length");
                byte[] bytes = new byte[length];
                new DataInputStream(input).readFully(bytes);
                return new Response(status, new String(bytes, StandardCharsets.UTF_8));
            }
            if (line.regionMatches(true, 0, "Content-Length:", 0, 15)) {
                try { length = Integer.parseInt(line.substring(15).trim()); }
                catch (NumberFormatException failure) { throw new IOException("Invalid archive response length", failure); }
            }
        }
        throw new IOException("Too many archive response headers");
    }

    private static String readLine(InputStream input) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        while (line.size() < 2048) {
            int value = input.read();
            if (value == -1) break;
            if (value == '\n') {
                byte[] bytes = line.toByteArray();
                int size = bytes.length;
                if (size > 0 && bytes[size - 1] == '\r') size--;
                return new String(bytes, 0, size, StandardCharsets.US_ASCII);
            }
            line.write(value);
        }
        throw new IOException("Invalid archive response header");
    }
}
