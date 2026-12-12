package com.xingxuji.app;

import static org.junit.Assert.*;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class OfflineVoiceModelTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test public void onlyResumeAtRequestedOffset() throws Exception {
        assertTrue(OfflineVoiceModel.resume(206, "bytes 2-4/5", 2, 5));
        assertFalse(OfflineVoiceModel.resume(200, null, 2, 5));
        assertThrows(IOException.class, () -> OfflineVoiceModel.resume(206, "bytes 1-4/5", 2, 5));
        assertThrows(IOException.class, () -> OfflineVoiceModel.resume(404, null, 0, 5));
    }

    @Test public void verifyChecksLengthHashAndProgress() throws Exception {
        File file = temporary.newFile();
        OfflineVoiceModel.Part part = new OfflineVoiceModel.Part("test", 3,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        long[] position = {0};
        OfflineVoiceModel.Progress update = (phase, bytes) -> {
            assertEquals("verifying", phase);
            position[0] = bytes;
        };
        assertFalse(OfflineVoiceModel.verify(file, part, 10, update));
        Files.write(file.toPath(), "abc".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertTrue(OfflineVoiceModel.verify(file, part, 10, update));
        assertEquals(13, position[0]);
        Files.write(file.toPath(), "abd".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        assertFalse(OfflineVoiceModel.verify(file, part, 10, update));
    }
}
