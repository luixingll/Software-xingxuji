package com.xingxuji.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class ArchiveEngineWorkerTest {
    @Test
    public void acceptsPreviewAndExistingAndroidModelsOnly() {
        assertEquals(true, ModelDevicePlugin.supportsModel("qwen35-08b-q4km"));
        assertEquals(true, ModelDevicePlugin.supportsModel("qwen3-17b-q4km"));
        assertEquals(true, ModelDevicePlugin.supportsModel("qwen35-2b-q4km"));
        assertEquals(false, ModelDevicePlugin.supportsModel("qwen25-15b-q4km"));
        assertEquals(false, ModelDevicePlugin.supportsModel("../qwen3-17b-q4km"));
    }

    @Test
    public void decodesChineseFromByteLength() throws IOException {
        String body = "{\"content\":\"大理\"}";
        int size = body.getBytes(StandardCharsets.UTF_8).length;
        ArchiveEngineWorker.Response response = read("200 OK", size, body);
        assertEquals(200, response.status);
        assertEquals(body, response.body);
    }

    @Test
    public void returnsLoadingStatusBeforeEngineIsReady() throws IOException {
        assertEquals(503, read("503 Service Unavailable", 2, "{}").status);
    }

    @Test
    public void rejectsOversizedAndIncompleteResponses() {
        assertThrows(IOException.class, () -> read("200 OK", 128 * 1024 + 1, ""));
        assertThrows(IOException.class, () -> read("200 OK", 3, "{}"));
    }

    private static ArchiveEngineWorker.Response read(String status, int size, String body) throws IOException {
        String response = "HTTP/1.1 " + status + "\r\ncontent-length: " + size + "\r\nConnection: close\r\n\r\n" + body;
        return ArchiveEngineWorker.readResponse(new ByteArrayInputStream(response.getBytes(StandardCharsets.UTF_8)));
    }
}
