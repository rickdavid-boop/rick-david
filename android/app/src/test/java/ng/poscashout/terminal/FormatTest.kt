package ng.poscashout.terminal

import ng.poscashout.terminal.data.Receipt
import ng.poscashout.terminal.device.ReceiptLayout
import ng.poscashout.terminal.ui.formatTime
import ng.poscashout.terminal.ui.naira
import ng.poscashout.terminal.ui.parseKobo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FormatTest {
    @Test fun parsesNairaToKobo() {
        assertEquals(500000L, parseKobo("5000"))
        assertEquals(500050L, parseKobo("5,000.50"))
        assertEquals(1L, parseKobo("0.01"))
        assertEquals(10L, parseKobo("0.1"))
    }

    @Test fun rejectsBadAmounts() {
        assertNull(parseKobo(""))
        assertNull(parseKobo("0"))
        assertNull(parseKobo("-5"))
        assertNull(parseKobo("1.005"))
        assertNull(parseKobo("abc"))
        assertNull(parseKobo("1.2.3"))
    }

    @Test fun formatsNaira() {
        assertEquals("₦5,000.00", naira(500000))
        assertEquals("₦0.30", naira(30))
        assertEquals("₦1,234,567.89", naira(123456789))
    }

    @Test fun formatsLagosTime() {
        assertEquals("20 Dec 2026, 14:05", formatTime("2026-12-20T13:05:00.000Z"))
    }

    @Test fun receiptLinesFit58mmPaper() {
        val r = Receipt("CASH WITHDRAWAL", "CO-20261220-ABCDEFGHJK", listOf("Customer" to "Chidi E***", "Phone" to "0802***2222"), 500000, "20 Dec 2026, 14:05")
        val lines = ReceiptLayout.lines(r, "CUSTOMER COPY").flatMap { it.split("\n") }
        assertTrue(lines.joinToString("\n"), lines.all { it.length <= ReceiptLayout.WIDTH })
        assertTrue(lines.any { it.startsWith("AMOUNT") && it.endsWith("₦5,000.00") })
    }
}
