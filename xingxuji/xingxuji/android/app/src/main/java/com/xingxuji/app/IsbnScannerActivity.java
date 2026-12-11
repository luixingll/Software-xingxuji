package com.xingxuji.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.Image;
import android.os.Bundle;
import android.util.Size;
import android.view.View;
import android.widget.Button;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.CameraState;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.core.TorchState;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.lifecycle.Lifecycle;
import com.google.android.gms.tasks.Task;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;

public class IsbnScannerActivity extends AppCompatActivity {
    static final String ISBN = "isbn";
    static final String ERROR = "error";

    private PreviewView previewView;
    private ImageAnalysis analysis;
    private BarcodeScanner scanner;
    private Executor mainExecutor;
    private boolean cameraRequested;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        var bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);
        setContentView(R.layout.isbn_scanner);
        View root = findViewById(R.id.isbn_scan_root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets safe = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(root);
        findViewById(R.id.isbn_scan_close).setOnClickListener(view -> finish());
        previewView = findViewById(R.id.isbn_scan_preview);
        mainExecutor = ContextCompat.getMainExecutor(this);
        var cameraPermission = registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            if (granted) openCamera();
            else fail(R.string.isbn_scan_permission);
        });
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            openCamera();
        } else if (state == null) {
            cameraPermission.launch(Manifest.permission.CAMERA);
        }
    }

    private void openCamera() {
        if (cameraRequested || isFinishing() || isDestroyed()) return;
        cameraRequested = true;
        var cameraProvider = ProcessCameraProvider.getInstance(this);
        cameraProvider.addListener(() -> {
            if (isFinishing() || isDestroyed()) return;
            try {
                bindCamera(cameraProvider.get());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                fail(R.string.isbn_scan_unavailable);
            } catch (ExecutionException | RuntimeException failure) {
                fail(R.string.isbn_scan_unavailable);
            }
        }, mainExecutor);
    }

    @ExperimentalGetImage
    private void bindCamera(ProcessCameraProvider provider) {
        scanner = BarcodeScanning.getClient(new BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_EAN_13)
            .build());
        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());
        ResolutionSelector resolution = new ResolutionSelector.Builder()
            .setResolutionStrategy(new ResolutionStrategy(new Size(1280, 720),
                ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
            .build();
        analysis = new ImageAnalysis.Builder()
            .setResolutionSelector(resolution)
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build();
        analysis.setAnalyzer(mainExecutor, this::readFrame);
        Camera camera = provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
        camera.getCameraInfo().getCameraState().observe(this, state -> {
            CameraState.StateError error = state.getError();
            if (error != null && error.getType() == CameraState.ErrorType.CRITICAL) {
                fail(R.string.isbn_scan_unavailable);
            }
        });
        if (camera.getCameraInfo().hasFlashUnit()) configureTorch(camera);
    }

    private void configureTorch(Camera camera) {
        Button torch = findViewById(R.id.isbn_scan_torch);
        torch.setVisibility(View.VISIBLE);
        var torchState = camera.getCameraInfo().getTorchState();
        torchState.observe(this, state -> torch.setText(state == TorchState.ON
            ? R.string.isbn_scan_torch_off : R.string.isbn_scan_torch_on));
        torch.setOnClickListener(view ->
            camera.getCameraControl().enableTorch(!Integer.valueOf(TorchState.ON).equals(torchState.getValue())));
    }

    @ExperimentalGetImage
    private void readFrame(ImageProxy frame) {
        Image image = frame.getImage();
        if (image == null || !isResumed()) {
            frame.close();
            return;
        }
        try {
            InputImage input = InputImage.fromMediaImage(image, frame.getImageInfo().getRotationDegrees());
            scanner.process(input).addOnCompleteListener(mainExecutor, task -> finishFrame(frame, task));
        } catch (RuntimeException failure) {
            frame.close();
            fail(R.string.isbn_scan_unavailable);
        }
    }

    private void finishFrame(ImageProxy frame, Task<List<Barcode>> task) {
        try {
            if (!isResumed()) return;
            if (!task.isSuccessful()) {
                fail(R.string.isbn_scan_unavailable);
                return;
            }
            for (Barcode barcode : task.getResult()) {
                String value = barcode.getRawValue();
                if (isBookIsbn(value)) {
                    setResult(RESULT_OK, new Intent().putExtra(ISBN, value));
                    finish();
                    return;
                }
            }
        } finally {
            frame.close();
        }
    }

    private boolean isResumed() {
        return !isFinishing() && getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    static boolean isBookIsbn(String value) {
        if (value == null || !value.matches("97[89][0-9]{10}")) return false;
        int sum = 0;
        for (int i = 0; i < value.length(); i++) {
            sum += (value.charAt(i) - '0') * (i % 2 == 0 ? 1 : 3);
        }
        return sum % 10 == 0;
    }

    private void fail(int message) {
        if (isFinishing() || isDestroyed()) return;
        setResult(RESULT_CANCELED, new Intent().putExtra(ERROR, getString(message)));
        finish();
    }

    @Override
    protected void onDestroy() {
        if (analysis != null) analysis.clearAnalyzer();
        if (scanner != null) scanner.close();
        super.onDestroy();
    }
}
