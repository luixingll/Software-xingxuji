package com.xingxuji.app;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

@CapacitorPlugin(name = "ArchiveEngine")
public class ArchiveEnginePlugin extends Plugin {
    private final Handler scheduler = new Handler(Looper.getMainLooper());
    private Run active;

    private static final class Run {
        private Process process;
        private String interruption;

        synchronized void stop(String reason) {
            if (interruption == null) interruption = reason;
            if (process != null) process.destroy();
        }

        synchronized Process start(ProcessBuilder command) throws IOException {
            if (interruption != null) throw new IOException(interruption);
            process = command.start();
            return process;
        }

        synchronized String interruption() { return interruption; }
    }

    @PluginMethod
    public synchronized void parse(PluginCall call) {
        String modelId = call.getString("modelId", "");
        String prompt = call.getString("prompt", "");
        if (!modelId.matches("qwen35-(08b|2b)-q4km") || prompt.isEmpty() || prompt.length() > 20_000
            || !Boolean.FALSE.equals(call.getBoolean("enable_thinking"))) {
            call.reject("本机解析参数无效。");
            return;
        }
        if (active != null) {
            call.reject("上一条解析尚未结束，请稍候。");
            return;
        }
        Run run = new Run();
        active = run;
        new Thread(() -> complete(call, modelId, prompt, run), "xingxuji-archive-engine").start();
    }

    @PluginMethod
    public synchronized void cancel(PluginCall call) {
        if (active != null) active.stop("解析已取消。");
        call.resolve();
    }

    @Override
    protected synchronized void handleOnDestroy() {
        if (active != null) active.stop("解析已取消。");
        super.handleOnDestroy();
    }

    private void complete(PluginCall call, String modelId, String prompt, Run run) {
        File input = null;
        String output = null;
        String error = null;
        Runnable timeout = () -> run.stop("本机解析超时，请尝试缩短输入。");
        scheduler.postDelayed(timeout, 180_000);
        try {
            JSONObject metadata = ModelDevicePlugin.modelEntry(getContext(), modelId);
            File model = new File(ModelDevicePlugin.modelDirectory(getContext()), modelId + ".gguf");
            String expected = metadata.getString("sha256") + ":" + metadata.getLong("file_size_bytes");
            if (!model.isFile() || model.length() != metadata.getLong("file_size_bytes")
                || !expected.equals(readText(new FileInputStream(model + ".verified"), 256))) {
                throw new IOException("模型校验标记无效");
            }
            File binaries = new File(getContext().getApplicationInfo().nativeLibraryDir);
            input = File.createTempFile("archive-prompt", ".txt", getContext().getCacheDir());
            try (FileOutputStream file = new FileOutputStream(input)) {
                file.write(prompt.getBytes(StandardCharsets.UTF_8));
            }
            ProcessBuilder command = new ProcessBuilder(new File(binaries, "libarchive-engine.so").getPath(),
                "--offline", "--no-conversation", "--no-display-prompt", "--simple-io",
                "--model", model.getPath(), "--file", input.getPath(), "--threads", "4", "--ctx-size", "4096",
                "--n-predict", "512", "--temp", "0.1", "--top-p", "0.9", "--n-gpu-layers", "0",
                "--reasoning", "off", "--json-schema", "{\"type\":\"object\"}");
            command.environment().put("LD_LIBRARY_PATH", binaries.getPath());
            command.directory(binaries).redirectError(new File("/dev/null"));
            Process process = run.start(command);
            process.getOutputStream().close();
            output = readText(process.getInputStream(), 64 * 1024).trim();
            if (process.waitFor() != 0 || output.isEmpty()) throw new IOException("本机推理引擎退出");
        } catch (Exception failure) {
            error = "本机模型解析失败，请检查模型校验状态和可用内存。";
        } finally {
            scheduler.removeCallbacks(timeout);
            if (input != null) input.delete();
            synchronized (this) { active = null; }
        }
        if (run.interruption() != null) call.reject(run.interruption());
        else if (error != null) { run.stop(error); call.reject(error); }
        else call.resolve(new JSObject().put("text", output));
    }

    private static String readText(InputStream stream, int limit) throws IOException {
        try (InputStream input = stream; ByteArrayOutputStream result = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int count; (count = input.read(buffer)) != -1;) {
                if (result.size() + count > limit) throw new IOException("本机引擎输出超限");
                result.write(buffer, 0, count);
            }
            return new String(result.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
