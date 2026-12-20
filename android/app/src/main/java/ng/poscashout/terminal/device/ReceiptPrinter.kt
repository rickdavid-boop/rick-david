package ng.poscashout.terminal.device

import ng.poscashout.terminal.data.Receipt
import ng.poscashout.terminal.ui.naira

/**
 * Hardware-neutral printer interface. Each terminal brand ships its own printer
 * SDK (Sunmi: printer service AIDL / printerlibrary, PAX: NeptuneLite IPrinter,
 * Nexgo: SmartPOS Printer, Topwise: AIDL printer). Add one class per brand that
 * implements this interface and return it from [ReceiptPrinter.detect].
 */
interface ReceiptPrinter {
    val name: String
    val isAvailable: Boolean
    suspend fun print(receipt: Receipt, copyLabel: String): Result<Unit>

    companion object {
        /** Pick the printer for the device the app is running on. */
        fun detect(): ReceiptPrinter {
            val maker = android.os.Build.MANUFACTURER.lowercase()
            return when {
                // "sunmi" in maker -> SunmiPrinter(context)
                // "pax" in maker -> PaxPrinter(context)
                else -> NoPrinter
            }.also { android.util.Log.i("ReceiptPrinter", "manufacturer=$maker printer=${it.name}") }
        }
    }
}

/** Devices without a supported printer: the receipt is shown on screen only. */
object NoPrinter : ReceiptPrinter {
    override val name = "none"
    override val isAvailable = false
    override suspend fun print(receipt: Receipt, copyLabel: String) =
        Result.failure<Unit>(UnsupportedOperationException("No printer driver for this device yet"))
}

/** Plain-text layout for 58 mm thermal printers (32 characters per line). */
object ReceiptLayout {
    const val WIDTH = 32

    fun lines(r: Receipt, copyLabel: String): List<String> = buildList {
        add(center(r.title))
        add(center(copyLabel))
        add("-".repeat(WIDTH))
        r.lines.forEach { (k, v) -> add(pair(k, v)) }
        add("-".repeat(WIDTH))
        add(pair("AMOUNT", naira(r.amount)))
        add("-".repeat(WIDTH))
        add(pair("Ref", r.reference))
        add(pair("Time", r.time))
        add("")
        add(center("Thank you"))
    }

    private fun center(s: String) = s.take(WIDTH).let { " ".repeat((WIDTH - it.length) / 2) + it }
    private fun pair(k: String, v: String): String {
        val gap = WIDTH - k.length - v.length
        return if (gap >= 1) k + " ".repeat(gap) + v else "$k\n${v.padStart(WIDTH)}"
    }
}
