package com.xingxuji.app;

import java.util.concurrent.Future;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Keep native initialization, decoding and disposal on one worker. Only model weights are reused. */
final class VoiceEngine<T> implements AutoCloseable {
    interface Task<T> { String run(T engine) throws Exception; }

    private final ScheduledThreadPoolExecutor worker = new ScheduledThreadPoolExecutor(1,
        runnable -> new Thread(runnable, "xingxuji-speech-engine"));
    private final Supplier<T> factory;
    private final Consumer<T> dispose;
    private final long idleMillis;
    private T engine;
    private ScheduledFuture<?> expiry;

    VoiceEngine(Supplier<T> factory, Consumer<T> dispose, long idleMillis) {
        this.factory = factory;
        this.dispose = dispose;
        this.idleMillis = idleMillis;
        worker.setRemoveOnCancelPolicy(true);
        worker.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }

    Future<String> submit(Task<T> task) {
        return worker.submit(() -> {
            if (expiry != null) expiry.cancel(false);
            try {
                if (engine == null) engine = factory.get();
                String text = task.run(engine);
                if (!worker.isShutdown()) expiry = worker.schedule(this::release, idleMillis, TimeUnit.MILLISECONDS);
                return text;
            } catch (Exception | Error failure) {
                release();
                throw failure;
            }
        });
    }

    private void release() {
        if (expiry != null) expiry.cancel(false);
        expiry = null;
        T previous = engine;
        engine = null;
        if (previous != null) dispose.accept(previous);
    }

    void unload(Runnable after) {
        worker.execute(() -> {
            release();
            after.run();
        });
    }

    @Override public void close() {
        worker.execute(this::release);
        worker.shutdown();
    }
}
