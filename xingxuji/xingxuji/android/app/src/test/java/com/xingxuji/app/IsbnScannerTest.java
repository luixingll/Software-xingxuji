package com.xingxuji.app;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class IsbnScannerTest {
    @Test
    public void acceptsBookBarcodesWithValidCheckDigits() {
        assertTrue(IsbnScannerActivity.isBookIsbn("9787521758399"));
        assertTrue(IsbnScannerActivity.isBookIsbn("9791090636071"));
    }

    @Test
    public void rejectsOtherBarcodesAndInvalidBookNumbers() {
        assertFalse(IsbnScannerActivity.isBookIsbn("6901234567892"));
        assertFalse(IsbnScannerActivity.isBookIsbn("9787521758390"));
        assertFalse(IsbnScannerActivity.isBookIsbn("978752175839951000"));
        assertFalse(IsbnScannerActivity.isBookIsbn(null));
    }
}
