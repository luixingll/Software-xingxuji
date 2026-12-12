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
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

@CapacitorPlugin(name = "ArchiveEngine")
public class ArchiveEnginePlugin extends Plugin {
    private final Handler scheduler = new Handler(Looper.getMainLooper());
    private final Runnable idleRelease = this::releaseWhenIdle;
    private static final long IDLE_TIMEOUT_MS = 120_000;
    private ArchiveEngineWorker worker;
    private Run active;

    private static final class Run {
        private String interruption;
    }

    @PluginMethod
    public synchronized void parse(PluginCall call) {
        String modelId = call.getString("modelId", "");
        String prompt = call.getString("prompt", "");
        if (!ModelDevicePlugin.supportsModel(modelId) || prompt.isEmpty() || prompt.length() > 20_000
            || !Boolean.FALSE.equals(call.getBoolean("enable_thinking"))) {
            call.reject("本机解析参数无效。");
            return;
        }
        if (active != null) {
            call.reject("上一条解析尚未结束，请稍候。");
            return;
        }
        Run run = new Run();
        scheduler.removeCallbacks(idleRelease);
        active = run;
        new Thread(() -> complete(call, modelId, prompt, run), "xingxuji-archive-engine").start();
    }

    @PluginMethod
    public synchronized void cancel(PluginCall call) {
        if (active != null) interrupt(active, "解析已取消。");
        call.resolve();
    }

    @PluginMethod
    public synchronized void release(PluginCall call) {
        if (active != null) {
            call.reject("请先停止解析，再更换模型。");
            return;
        }
        closeWorker();
        call.resolve();
    }

    @Override
    protected synchronized void handleOnStop() {
        stopEngine();
        super.handleOnStop();
    }

    @Override
    protected synchronized void handleOnDestroy() {
        stopEngine();
        super.handleOnDestroy();
    }

    private void stopEngine() {
        if (active != null) interrupt(active, "解析已取消。");
        else closeWorker();
    }

    private synchronized void releaseWhenIdle() {
        if (active == null) closeWorker();
    }

    private void closeWorker() {
        scheduler.removeCallbacks(idleRelease);
        if (worker != null) {
            worker.close();
            worker = null;
        }
    }

    private synchronized void interrupt(Run run, String reason) {
        if (active != run || run.interruption != null) return;
        run.interruption = reason;
        closeWorker();
    }

    private synchronized ArchiveEngineWorker workerFor(Run run, String modelId, File model) throws IOException {
        if (run.interruption != null) throw new IOException(run.interruption);
        if (worker != null && (!worker.modelId.equals(modelId) || !worker.isRunning())) closeWorker();
        if (worker == null) worker = new ArchiveEngineWorker(getContext(), modelId, model);
        return worker;
    }

    private void complete(PluginCall call, String modelId, String prompt, Run run) {
        String output = null;
        String error = null;
        Runnable timeout = () -> interrupt(run, "本机解析超时，请尝试缩短输入。");
        scheduler.postDelayed(timeout, 180_000);
        try {
            JSONObject metadata = ModelDevicePlugin.modelEntry(getContext(), modelId);
            File model = new File(ModelDevicePlugin.modelDirectory(getContext()), modelId + ".gguf");
            String expected = metadata.getString("sha256") + ":" + metadata.getLong("file_size_bytes");
            if (!model.isFile() || model.length() != metadata.getLong("file_size_bytes")
                || !expected.equals(readText(new FileInputStream(model + ".verified"), 256))) {
                throw new IOException("模型校验标记无效");
            }
            output = workerFor(run, modelId, model).complete(prompt);
        } catch (Exception failure) {
            error = "本机模型解析失败，请检查模型校验状态和可用内存。";
        } finally {
            scheduler.removeCallbacks(timeout);
            synchronized (this) {
                if (run.interruption != null) error = run.interruption;
                if (error == null) scheduler.postDelayed(idleRelease, IDLE_TIMEOUT_MS);
                else closeWorker();
                active = null;
            }
        }
        if (error != null) call.reject(error);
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
