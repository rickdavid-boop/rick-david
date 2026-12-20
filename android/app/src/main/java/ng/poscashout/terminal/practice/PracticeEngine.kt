package ng.poscashout.terminal.practice

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import ng.poscashout.terminal.data.KeyValueStore
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.toByteString
import java.security.SecureRandom

/**
 * PRACTICE MODE. Everything runs on this phone with pretend money: no server,
 * no internet, no real bank. Transfers go only to the built-in "Practice Bank",
 * whose accounts exist only inside this app, so you can watch a transfer arrive.
 *
 * Practice QR codes and receipts use their own prefixes, so the real app and server
 * refuse them, and practice mode refuses real ones.
 */
class PracticeEngine(private val store: KeyValueStore, private val now: () -> Long = { System.currentTimeMillis() / 1000 }) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val random = SecureRandom()

    @Serializable data class RequestQr(val v: Int = 1, val k: String, val m: Long, val n: String, val ts: Long)

    @Serializable data class ReceiptQr(val v: Int = 1, val k: String, val m: Long, val n: String, val ref: String, val ts: Long)

    @Serializable data class Pending(val nonce: String, val kind: String, val amount: Long, val qr: String, val ts: Long)

    @Serializable
    data class Txn(
        val ref: String,
        /** RECEIVED, PAID, TRANSFER, TOPUP */
        val type: String,
        /** C cash withdrawal, P goods/services, T transfer, A added money */
        val kind: String,
        val amount: Long,
        val fee: Long,
        val ts: Long,
        val balanceAfter: Long,
        val accountNumber: String? = null,
    )

    /** An account at the pretend Practice Bank. */
    @Serializable data class BankAccount(val accountNumber: String, val balance: Long, val credits: List<BankCredit>)

    @Serializable data class BankCredit(val ref: String, val amount: Long, val ts: Long, val balanceAfter: Long)

    @Serializable
    data class State(
        val balance: Long = START_BALANCE,
        val pending: List<Pending> = emptyList(),
        val usedReceipts: List<String> = emptyList(),
        val txns: List<Txn> = emptyList(),
        val bank: List<BankAccount> = emptyList(),
    )

    @Synchronized
    fun state(): State = store.get(KEY)?.let { runCatching { json.decodeFromString<State>(it) }.getOrNull() } ?: State()

    @Synchronized
    private fun save(s: State) = store.put(KEY, json.encodeToString(s.copy(txns = s.txns.take(500), usedReceipts = s.usedReceipts.takeLast(1000))))

    @Synchronized
    fun reset() = store.put(KEY, null)

    private fun nonce() = ByteArray(12).also(random::nextBytes).toByteString().base64Url().trimEnd('=')
    private fun ref(prefix: String) = "$prefix-PRACTICE-" + (1..6).map { ALPHABET[random.nextInt(ALPHABET.length)] }.joinToString("")
    private fun b64(s: String) = s.encodeToByteArray().toByteString().base64Url().trimEnd('=')

    /** Same fee rules as the real defaults, so practice feels like the real thing. */
    fun fee(kind: String, amount: Long): Long = when (kind) {
        KIND_CASH -> (amount * 50 / 10_000).coerceIn(50_00, 200_00)
        KIND_TRANSFER -> when {
            amount <= 5_000_00 -> 10_00
            amount <= 50_000_00 -> 25_00
            else -> 50_00
        }
        else -> 0
    }

    @Synchronized
    fun addMoney(amount: Long): Txn {
        require(amount in 1..MAX_AMOUNT) { "Enter an amount up to ₦10,000,000" }
        val s = state()
        val txn = Txn(ref("ADD"), "TOPUP", "A", amount, 0, now(), s.balance + amount)
        save(s.copy(balance = s.balance + amount, txns = listOf(txn) + s.txns))
        return txn
    }

    // ---- receive (agent side) ------------------------------------------------------

    @Synchronized
    fun createRequest(kind: String, amount: Long): Pending {
        require(kind == KIND_CASH || kind == KIND_GOODS) { "Unknown payment type" }
        require(amount in 1..MAX_AMOUNT) { "Enter an amount up to ₦10,000,000" }
        val r = RequestQr(k = kind, m = amount, n = nonce(), ts = now())
        val p = Pending(r.n, kind, amount, QR_PREFIX + b64(json.encodeToString(r)), r.ts)
        val s = state()
        save(s.copy(pending = listOf(p) + s.pending.take(49)))
        return p
    }

    @Synchronized
    fun cancel(nonce: String) {
        val s = state()
        save(s.copy(pending = s.pending.filterNot { it.nonce == nonce }))
    }

    sealed interface Result {
        data class Ok(val txn: Txn) : Result
        data class Refused(val reason: String) : Result
    }

    /** Scan the practice receipt shown by the other phone. Same checks the real app makes. */
    @Synchronized
    fun acceptReceipt(token: String, expected: Pending): Result {
        val t = token.trim()
        if (!t.startsWith(RECEIPT_PREFIX)) {
            return Result.Refused(if (t.startsWith("POSRCPT1")) "That is a REAL receipt. Practice mode only accepts practice receipts." else "This is not a practice receipt.")
        }
        val r = runCatching { json.decodeFromString<ReceiptQr>(t.removePrefix(RECEIPT_PREFIX).decodeBase64()!!.utf8()) }.getOrNull()
            ?: return Result.Refused("Damaged receipt.")
        val s = state()
        if (r.ref in s.usedReceipts) return Result.Refused("ALREADY USED: this receipt was accepted before. Do not pay again.")
        if (s.pending.none { it.nonce == r.n }) return Result.Refused("This receipt is not for a QR code shown on this phone.")
        if (r.n != expected.nonce) return Result.Refused("This receipt is for a different QR code than the one on screen.")
        if (r.k != expected.kind || r.m != expected.amount) return Result.Refused("Amount does not match the QR code.")
        return Result.Ok(credit(s, expected, r.ref))
    }

    /** One phone only: pretend a customer paid the QR on screen. */
    @Synchronized
    fun simulateCustomerPaid(expected: Pending): Txn {
        val s = state()
        require(s.pending.any { it.nonce == expected.nonce }) { "This QR code was already paid or cancelled." }
        return credit(s, expected, ref(if (expected.kind == KIND_CASH) "QC" else "QP"))
    }

    private fun credit(s: State, p: Pending, reference: String): Txn {
        val credit = if (p.kind == KIND_CASH) p.amount + fee(KIND_CASH, p.amount) * 60 / 100 else p.amount - minOf(p.amount * 50 / 10_000, 1_000_00)
        val txn = Txn(reference, "RECEIVED", p.kind, p.amount, 0, now(), s.balance + credit)
        save(s.copy(balance = s.balance + credit, pending = s.pending.filterNot { it.nonce == p.nonce }, usedReceipts = s.usedReceipts + reference, txns = listOf(txn) + s.txns))
        return txn
    }

    // ---- pay (customer side) --------------------------------------------------------

    data class Preview(val qr: String, val kind: String, val amount: Long, val fee: Long, val total: Long)

    fun preview(qr: String): Preview {
        val t = qr.trim()
        require(!t.startsWith("POSPAY1:")) { "That is a REAL payment QR. Practice mode can only pay practice QR codes." }
        require(t.startsWith(QR_PREFIX)) { "This is not a practice payment QR code." }
        val r = runCatching { json.decodeFromString<RequestQr>(t.removePrefix(QR_PREFIX).decodeBase64()!!.utf8()) }.getOrNull()
            ?: throw IllegalArgumentException("Damaged QR code.")
        val fee = fee(r.k, r.m)
        return Preview(t, r.k, r.m, fee, r.m + fee)
    }

    /** Pay a practice QR. Returns the practice receipt the other phone scans. */
    @Synchronized
    fun pay(p: Preview): Pair<Txn, String> {
        val r = json.decodeFromString<RequestQr>(p.qr.removePrefix(QR_PREFIX).decodeBase64()!!.utf8())
        val s = state()
        require(s.balance >= p.total) { "Not enough practice money. Tap \"Add practice money\"." }
        val reference = ref(if (r.k == KIND_CASH) "QC" else "QP")
        val txn = Txn(reference, "PAID", r.k, r.m, p.fee, now(), s.balance - p.total)
        save(s.copy(balance = s.balance - p.total, txns = listOf(txn) + s.txns))
        return txn to RECEIPT_PREFIX + b64(json.encodeToString(ReceiptQr(k = r.k, m = r.m, n = r.n, ref = reference, ts = txn.ts)))
    }

    // ---- transfer to the Practice Bank ----------------------------------------------------

    @Synchronized
    fun transfer(accountNumber: String, amount: Long): Txn {
        require(Regex("^\\d{10}$").matches(accountNumber)) { "Account number must be 10 digits" }
        require(amount in 1..MAX_AMOUNT) { "Enter an amount up to ₦10,000,000" }
        val fee = fee(KIND_TRANSFER, amount)
        val s = state()
        require(s.balance >= amount + fee) { "Not enough practice money. Tap \"Add practice money\"." }
        val reference = ref("TR")
        val ts = now()
        val acct = s.bank.firstOrNull { it.accountNumber == accountNumber } ?: BankAccount(accountNumber, 0, emptyList())
        val newBal = acct.balance + amount
        val updated = acct.copy(balance = newBal, credits = (listOf(BankCredit(reference, amount, ts, newBal)) + acct.credits).take(100))
        val txn = Txn(reference, "TRANSFER", KIND_TRANSFER, amount, fee, ts, s.balance - amount - fee, accountNumber)
        save(s.copy(balance = s.balance - amount - fee, txns = listOf(txn) + s.txns, bank = listOf(updated) + s.bank.filterNot { it.accountNumber == accountNumber }))
        return txn
    }

    @Serializable data class TransferSlip(val v: Int = 1, val a: String, val m: Long, val ref: String, val ts: Long)

    /** QR the sending phone shows, so the receiving phone can put the transfer in its own Practice Bank. */
    fun transferSlip(t: Txn): String = SLIP_PREFIX + b64(json.encodeToString(TransferSlip(a = t.accountNumber!!, m = t.amount, ref = t.ref, ts = t.ts)))

    /** Receiving phone: scan a transfer slip to see the money arrive in its Practice Bank. Each slip works once. */
    @Synchronized
    fun receiveTransferSlip(token: String): BankAccount {
        val t = token.trim()
        require(t.startsWith(SLIP_PREFIX)) { "This is not a practice transfer slip. On the sending phone, open the transfer and show its slip QR." }
        val slip = runCatching { json.decodeFromString<TransferSlip>(t.removePrefix(SLIP_PREFIX).decodeBase64()!!.utf8()) }.getOrNull()
            ?: throw IllegalArgumentException("Damaged slip.")
        require(Regex("^\\d{10}$").matches(slip.a) && slip.m in 1..MAX_AMOUNT) { "Damaged slip." }
        val s = state()
        require(s.bank.none { a -> a.credits.any { it.ref == slip.ref } }) { "ALREADY RECEIVED: this transfer is already in $BANK_NAME on this phone." }
        val acct = s.bank.firstOrNull { it.accountNumber == slip.a } ?: BankAccount(slip.a, 0, emptyList())
        val newBal = acct.balance + slip.m
        val updated = acct.copy(balance = newBal, credits = (listOf(BankCredit(slip.ref, slip.m, now(), newBal)) + acct.credits).take(100))
        save(s.copy(bank = listOf(updated) + s.bank.filterNot { it.accountNumber == slip.a }))
        return updated
    }

    fun bankAccount(accountNumber: String): BankAccount? = state().bank.firstOrNull { it.accountNumber == accountNumber }

    companion object {
        const val BANK_NAME = "Practice Bank"
        const val START_BALANCE = 100_000_00L
        const val MAX_AMOUNT = 10_000_000_00L
        const val QR_PREFIX = "PRACTICEPAY1:"
        const val RECEIPT_PREFIX = "PRACTICERCPT1:"
        const val SLIP_PREFIX = "PRACTICEXFER1:"
        const val KIND_CASH = "C"
        const val KIND_GOODS = "P"
        const val KIND_TRANSFER = "T"
        private const val KEY = "practice_state"
        private const val ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    }
}
