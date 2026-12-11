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
import java.io.IOException;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;

@CapacitorPlugin(name = "OfflineVoice", permissions = {
    @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO})
})
public class OfflineVoicePlugin extends Plugin {
    private static final int SAMPLE_RATE = 16000;
    private OfflineVoiceModel voiceModel;
    private String phase = "missing";
    private long bytes;
    private boolean installing;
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

    @Override
    public void load() {
        voiceModel = new OfflineVoiceModel(getContext());
        phase = voiceModel.installed() ? "ready" : "missing";
    }

    private JSObject modelState() {
        JSObject result = new JSObject();
        result.put("phase", phase);
        result.put("bytes", bytes);
        result.put("total", OfflineVoiceModel.BYTES);
        return result;
    }

    private synchronized void progress(String nextPhase, long nextBytes) {
        phase = nextPhase;
        bytes = nextBytes;
        notifyListeners("voiceModelProgress", modelState());
    }

    @PluginMethod
    public synchronized void modelStatus(PluginCall call) {
        call.resolve(modelState());
    }

    @PluginMethod
    public synchronized void downloadModel(PluginCall call) {
        if (installing || active != null) {
            call.reject("语音包或语音输入正在使用。");
            return;
        }
        if (voiceModel.installed()) {
            call.resolve(modelState());
            return;
        }
        installing = true;
        progress("downloading", 0);
        new Thread(() -> {
            String error = null;
            try { voiceModel.install(this::progress); }
            catch (IOException failure) {
                String detail = failure.getMessage();
                error = detail != null && detail.matches(".*[\\u4e00-\\u9fff].*")
                    ? detail : "无法下载语音包，请联网后重试。";
            }
            catch (Exception failure) { error = "无法校验语音包，请重新下载。"; }
            synchronized (this) {
                installing = false;
                progress(error == null ? "ready" : "missing", 0);
                if (error == null) call.resolve(modelState());
                else call.reject(error);
            }
        }, "xingxuji-voice-model").start();
    }

    @PluginMethod
    public synchronized void deleteModel(PluginCall call) {
        if (installing || active != null) {
            call.reject("请在下载或录音结束后删除语音包。");
            return;
        }
        try {
            voiceModel.delete();
            progress("missing", 0);
            call.resolve(modelState());
        } catch (IOException failure) {
            progress(voiceModel.installed() ? "ready" : "missing", 0);
            call.reject("无法删除语音包，请重试。");
        }
    }

    @PluginMethod
    public synchronized void start(PluginCall call) {
        if (installing || !voiceModel.installed()) {
            call.reject("请先联网下载离线语音包。");
            return;
        }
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
        File root = voiceModel.directory();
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

}
