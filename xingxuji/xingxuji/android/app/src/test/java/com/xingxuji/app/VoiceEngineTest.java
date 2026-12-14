package com.xingxuji.app;

import static org.junit.Assert.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

public class VoiceEngineTest {
    @Test public void reuseWhileWarmAndReleaseAfterLastStream() throws Exception {
        AtomicInteger loads = new AtomicInteger();
        AtomicInteger releases = new AtomicInteger();
        CountDownLatch finished = new CountDownLatch(1);
        CountDownLatch entered = new CountDownLatch(1);
        try (VoiceEngine<Integer> cache = new VoiceEngine<>(loads::incrementAndGet,
                id -> releases.incrementAndGet(), 90000)) {
            cache.submit(id -> "").get(3, TimeUnit.SECONDS);
            Future<String> first = cache.submit(id -> {
                entered.countDown();
                if (!finished.await(3, TimeUnit.SECONDS)) fail("release blocked stream");
                return "一" + id;
            });
            assertTrue(entered.await(3, TimeUnit.SECONDS));
            Future<String> second = cache.submit(id -> "二" + id);
            CountDownLatch unloaded = new CountDownLatch(1);
            cache.unload(unloaded::countDown);
            assertEquals(0, releases.get());
            finished.countDown();
            assertEquals("一1", first.get(3, TimeUnit.SECONDS));
            assertEquals("二1", second.get(3, TimeUnit.SECONDS));
            assertTrue(unloaded.await(3, TimeUnit.SECONDS));
            assertEquals(1, releases.get());
            assertEquals("2", cache.submit(String::valueOf).get(3, TimeUnit.SECONDS));
        }
    }

    @Test public void releaseOnIdleAndRebuildAfterFailure() throws Exception {
        CountDownLatch idle = new CountDownLatch(1);
        AtomicInteger loads = new AtomicInteger();
        try (VoiceEngine<Integer> cache = new VoiceEngine<>(loads::incrementAndGet,
                id -> { if (id == 2) idle.countDown(); }, 50)) {
            Future<String> failed = cache.submit(id -> { throw new IllegalStateException(); });
            assertThrows(ExecutionException.class, () -> failed.get(3, TimeUnit.SECONDS));
            assertEquals("2", cache.submit(String::valueOf).get(3, TimeUnit.SECONDS));
            assertTrue(idle.await(3, TimeUnit.SECONDS));
            assertEquals("3", cache.submit(String::valueOf).get(3, TimeUnit.SECONDS));
        }
    }
}
