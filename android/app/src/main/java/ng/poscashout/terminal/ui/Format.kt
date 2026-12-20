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

/** ISO-8601 from the server -> unix seconds. */
fun parseIso(iso: String): Long = runCatching {
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.parse(iso.take(19))!!.time / 1000
}.getOrDefault(0L)

/** unix seconds -> "20 Dec 2026, 14:05" in Lagos time. */
fun formatEpoch(seconds: Long): String =
    SimpleDateFormat("d MMM yyyy, HH:mm", Locale.UK).apply { timeZone = TimeZone.getTimeZone("Africa/Lagos") }.format(java.util.Date(seconds * 1000))

/** Start of today in Lagos, as unix seconds. */
fun startOfTodayLagos(): Long {
    val cal = java.util.Calendar.getInstance(TimeZone.getTimeZone("Africa/Lagos"))
    cal.set(java.util.Calendar.HOUR_OF_DAY, 0); cal.set(java.util.Calendar.MINUTE, 0); cal.set(java.util.Calendar.SECOND, 0); cal.set(java.util.Calendar.MILLISECOND, 0)
    return cal.timeInMillis / 1000
}
