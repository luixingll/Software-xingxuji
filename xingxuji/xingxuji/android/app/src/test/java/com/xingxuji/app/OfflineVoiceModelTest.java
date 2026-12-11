package com.xingxuji.app;

import static org.junit.Assert.*;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class OfflineVoiceModelTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test public void completeArchiveCreatesReadyMarker() throws IOException {
        File staging = temporary.newFolder();
        OfflineVoiceModel.extract(archive("am/final.mdl"), staging);
        assertTrue(new File(staging, "am/final.mdl").isFile());
        assertTrue(new File(staging, ".ready").isFile());
    }

    @Test public void incompleteArchiveStaysUnready() throws IOException {
        File staging = temporary.newFolder();
        assertThrows(IOException.class, () -> OfflineVoiceModel.extract(archive("README"), staging));
        assertFalse(new File(staging, ".ready").exists());
    }

    @Test public void extractionRejectsFilesOutsideStaging() throws IOException {
        File staging = temporary.newFolder();
        assertThrows(IOException.class, () -> OfflineVoiceModel.extract(archive("../escaped"), staging));
        assertFalse(new File(staging.getParentFile(), "escaped").exists());
    }

    @Test public void wrongLengthFailsVerification() throws IOException {
        assertThrows(IOException.class, () -> OfflineVoiceModel.verify(archive("am/final.mdl"), (phase, bytes) -> {}));
    }

    private File archive(String entry) throws IOException {
        File zip = temporary.newFile();
        try (ZipOutputStream stream = new ZipOutputStream(new FileOutputStream(zip))) {
            stream.putNextEntry(new ZipEntry(OfflineVoiceModel.MODEL + "/" + entry));
            stream.write(1);
            stream.closeEntry();
        }
        return zip;
    }
}
