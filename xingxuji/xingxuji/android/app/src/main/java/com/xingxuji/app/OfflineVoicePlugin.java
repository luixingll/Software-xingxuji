package com.xingxuji.app;

import android.Manifest;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

@CapacitorPlugin(name = "OfflineVoice", permissions = {
    @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO})
})
public class OfflineVoicePlugin extends Plugin {
    private static final int SAMPLE_RATE = 16000;
    private static final String MODEL = "vosk-model-small-cn-0.22";
    private Recording active;

    private static final class Recording {
        volatile boolean stopped;
        AudioRecord recorder;

        synchronized void stop() {
            stopped = true;
            if (recorder != null && recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                try { recorder.stop(); }
                catch (IllegalStateException ignored) { }
            }
        }
    }

    @PluginMethod
    public synchronized void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("麦克风权限未开启");
            return;
        }
        if (active != null) {
            call.reject("正在结束上一段录音。");
            return;
        }
        Recording recording = new Recording();
        active = recording;
        new Thread(() -> recognize(call, recording), "xingxuji-offline-voice").start();
    }

    @PluginMethod
    public synchronized void stop(PluginCall call) {
        if (active != null) active.stop();
        call.resolve();
    }

    @Override
    protected synchronized void handleOnPause() {
        if (active != null) active.stop();
        super.handleOnPause();
    }

    private void recognize(PluginCall call, Recording recording) {
        String transcript = "";
        String error = null;
        try {
            transcript = recognizeRecording(recording);
        } catch (Exception | LinkageError failure) {
            if (!recording.stopped) error = "无法启动本机语音转写，请检查麦克风后重试。";
        } finally {
            synchronized (recording) {
                if (recording.recorder != null) {
                    recording.stop();
                    recording.recorder.release();
                    recording.recorder = null;
                }
            }
            synchronized (this) { active = null; }
        }
        if (error != null) {
            call.reject(error);
        } else {
            JSObject value = new JSObject();
            value.put("text", transcript);
            call.resolve(value);
        }
    }

    @android.annotation.SuppressLint("MissingPermission")
    private String recognizeRecording(Recording recording) throws Exception {
        File root = extractModel();
        if (recording.stopped) return "";
        StringBuilder transcript = new StringBuilder();
        try (Model model = new Model(root.getPath()); Recognizer decoder = new Recognizer(model, SAMPLE_RATE)) {
            int minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (minimum <= 0) throw new IOException("Audio buffer unavailable");
            AudioRecord recorder = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(minimum, 8192));
            synchronized (recording) {
                recording.recorder = recorder;
                if (recording.stopped) return "";
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) throw new IOException("Microphone unavailable");
                recorder.startRecording();
            }
            notifyListeners("voiceStarted", new JSObject());
            short[] samples = new short[2048];
            long deadline = SystemClock.elapsedRealtime() + 60000;
            while (!recording.stopped && SystemClock.elapsedRealtime() < deadline) {
                int count = recorder.read(samples, 0, samples.length);
                if (count < 0) {
                    if (recording.stopped) break;
                    throw new IOException("Microphone read failed");
                }
                if (count > 0 && decoder.acceptWaveForm(samples, count)) appendText(transcript, decoder.getResult());
            }
            appendText(transcript, decoder.getFinalResult());
        }
        return transcript.toString();
    }

    private static void appendText(StringBuilder transcript, String json) throws Exception {
        String text = new JSONObject(json).optString("text").replaceAll("\\s+", "");
        if (text.isEmpty()) return;
        if (transcript.length() > 0) transcript.append("，");
        transcript.append(text);
    }

    private File extractModel() throws IOException {
        File support = new File(getContext().getNoBackupFilesDir(), "speech");
        File root = new File(support, MODEL);
        File ready = new File(root, ".ready");
        if (ready.isFile()) return root;
        String prefix = root.getCanonicalPath() + File.separator;
        try (ZipInputStream zip = new ZipInputStream(getContext().getAssets().open("speech/" + MODEL + ".zip"))) {
            byte[] buffer = new byte[65536];
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                File target = new File(support, entry.getName());
                if (target.equals(root) && entry.isDirectory()) continue;
                if (!target.getCanonicalPath().startsWith(prefix)) throw new IOException("Invalid speech asset");
                File directory = entry.isDirectory() ? target : target.getParentFile();
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Speech directory");
                if (entry.isDirectory()) continue;
                try (FileOutputStream file = new FileOutputStream(target)) {
                    for (int count; (count = zip.read(buffer)) != -1;) file.write(buffer, 0, count);
                }
            }
        }
        if (!new File(root, "am/final.mdl").isFile()) throw new IOException("Incomplete speech asset");
        if (!ready.createNewFile() && !ready.isFile()) throw new IOException("Speech marker");
        return root;
    }
}
