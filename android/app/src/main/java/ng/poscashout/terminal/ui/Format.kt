package ng.poscashout.terminal.ui

import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

private val ngn: NumberFormat = NumberFormat.getNumberInstance(Locale.US).apply {
    minimumFractionDigits = 2
    maximumFractionDigits = 2
}

/** kobo -> "₦12,345.00" */
fun naira(kobo: Long): String = "₦" + ngn.format(kobo / 100.0)

/** "12,345.50" -> 1234550 kobo, or null if invalid. */
fun parseKobo(input: String): Long? {
    val cleaned = input.replace(",", "").replace("₦", "").trim()
    if (cleaned.isEmpty()) return null
    val d = cleaned.toBigDecimalOrNull() ?: return null
    if (d.signum() <= 0 || d.scale() > 2) return null
    return d.movePointRight(2).toLong()
}

/** ISO-8601 from the server -> "20 Dec 2026, 14:05" in Lagos time. */
fun formatTime(iso: String?): String {
    if (iso == null) return ""
    return runCatching {
        val parser = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
        val date = parser.parse(iso.take(19))!!
        SimpleDateFormat("d MMM yyyy, HH:mm", Locale.UK).apply { timeZone = TimeZone.getTimeZone("Africa/Lagos") }.format(date)
    }.getOrDefault(iso)
}
