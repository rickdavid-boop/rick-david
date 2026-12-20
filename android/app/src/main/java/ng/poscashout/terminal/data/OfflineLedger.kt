package ng.poscashout.terminal.data

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.toByteString
import java.security.KeyFactory
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * The agent phone's side of scan-to-pay. Works with no internet at all:
 *  1. [createRequest] makes a one-time QR (amount, kind, random nonce).
 *  2. The customer pays it from their own (online) phone; the server moves the money
 *     into this agent's wallet and gives the customer a receipt signed with its private key.
 *  3. [acceptReceipt] checks that receipt with the server's public key (downloaded earlier),
 *     and that it answers a QR this phone showed and has not been used before.
 * The money is never stored on the phone: it is in the agent's wallet on the server.
 */
class OfflineLedger(private val store: KeyValueStore, private val now: () -> Long = { System.currentTimeMillis() / 1000 }) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val random = SecureRandom()

    var profile: OfflineProfile?
        get() = store.get(PROFILE)?.let { runCatching { json.decodeFromString<OfflineProfile>(it) }.getOrNull() }
        set(v) = store.put(PROFILE, v?.let { json.encodeToString(it) })

    var lastSyncAt: Long?
        get() = store.get(LAST_SYNC)?.toLongOrNull()
        set(v) = store.put(LAST_SYNC, v?.toString())

    @Synchronized
    fun state(): LocalLedgerState = store.get(STATE)?.let { runCatching { json.decodeFromString<LocalLedgerState>(it) }.getOrNull() } ?: LocalLedgerState()

    @Synchronized
    private fun save(s: LocalLedgerState) {
        // Keep pending QRs for a day and the last 1000 payments on the phone; the server keeps everything.
        val cutoff = now() - 24 * 3600
        store.put(STATE, json.encodeToString(s.copy(pending = s.pending.filter { it.createdAt > cutoff }, received = s.received.take(1000))))
    }

    @Synchronized
    fun createRequest(kind: String, amount: Long): PendingRequest {
        val p = requireNotNull(profile) { "Sign in once with internet to set up this phone" }
        require(kind == KIND_CASH || kind == KIND_GOODS)
        require(amount > 0)
        val nonce = ByteArray(16).also(random::nextBytes).toByteString().base64Url().trimEnd('=')
        val req = PaymentRequestQr(a = p.agentId, t = p.serial, k = kind, m = amount, n = nonce, ts = now())
        val qr = QR_PREFIX + json.encodeToString(req).encodeToByteArray().toByteString().base64Url().trimEnd('=')
        val pending = PendingRequest(nonce, kind, amount, req.ts, qr)
        val s = state()
        save(s.copy(pending = listOf(pending) + s.pending))
        return pending
    }

    @Synchronized
    fun cancelRequest(nonce: String) {
        val s = state()
        save(s.copy(pending = s.pending.filterNot { it.nonce == nonce }))
    }

    sealed interface Verdict {
        data class Accepted(val payment: ReceivedPayment) : Verdict
        data class Rejected(val reason: String) : Verdict
    }

    /** Check a scanned receipt. Only an Accepted verdict means "the money is in your wallet". */
    @Synchronized
    fun acceptReceipt(token: String, expected: PendingRequest? = null): Verdict {
        val p = profile ?: return Verdict.Rejected("This phone is not set up. Sign in once with internet.")
        val parts = token.trim().split(".")
        if (parts.size != 4 || parts[0] != RECEIPT_PREFIX) return Verdict.Rejected("This is not a payment receipt. Ask the customer to show the receipt QR from their app.")
        val key = p.keys.firstOrNull { it.kid == parts[1] }
            ?: return Verdict.Rejected("Receipt signed with a key this phone doesn't know. Connect to the internet once and tap Sync, then scan again.")
        val signed = "${parts[0]}.${parts[1]}.${parts[2]}".encodeToByteArray()
        val sig = parts[3].decodeBase64()?.toByteArray() ?: return Verdict.Rejected("Damaged receipt")
        val valid = runCatching {
            val pub = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(key.spki.decodeBase64()!!.toByteArray()))
            Signature.getInstance("SHA256withECDSA").run {
                initVerify(pub)
                update(signed)
                verify(sig)
            }
        }.getOrDefault(false)
        if (!valid) return Verdict.Rejected("FAKE RECEIPT: the signature is not valid. Do not give cash or goods.")

        val payload = runCatching { json.decodeFromString<ReceiptPayload>(parts[2].decodeBase64()!!.utf8()) }.getOrNull()
            ?: return Verdict.Rejected("Damaged receipt")
        if (payload.a != p.agentId || payload.t != p.serial) return Verdict.Rejected("This receipt is for a different agent or phone.")

        val s = state()
        s.received.firstOrNull { it.nonce == payload.n && it.scanned }?.let {
            return Verdict.Rejected("ALREADY USED: this receipt was accepted before (${it.reference}). Do not pay again.")
        }
        val pending = s.pending.firstOrNull { it.nonce == payload.n }
            ?: return Verdict.Rejected("This receipt is not for a QR code shown on this phone.")
        if (expected != null && expected.nonce != pending.nonce) return Verdict.Rejected("This receipt is for a different QR code than the one on screen.")
        if (pending.kind != payload.k || pending.amount != payload.m) return Verdict.Rejected("Amount does not match the QR code.")

        val received = ReceivedPayment(
            nonce = payload.n,
            reference = payload.ref,
            kind = payload.k,
            amount = payload.m,
            credit = payload.c,
            payerName = payload.p,
            paidAt = payload.ts,
            scanned = true,
            confirmedByServer = s.received.any { it.nonce == payload.n && it.confirmedByServer },
        )
        save(s.copy(pending = s.pending - pending, received = listOf(received) + s.received.filterNot { it.nonce == payload.n }))
        return Verdict.Accepted(received)
    }

    /** Merge what the server says this agent received (run when online). */
    @Synchronized
    fun mergeServer(rows: List<AgentPaymentRow>, parseTime: (String) -> Long) {
        val s = state()
        val byNonce = s.received.associateBy { it.nonce }.toMutableMap()
        for (r in rows) {
            val local = byNonce[r.nonce]
            byNonce[r.nonce] = local?.copy(confirmedByServer = true) ?: ReceivedPayment(
                nonce = r.nonce, reference = r.reference, kind = if (r.kind == "cashout") KIND_CASH else KIND_GOODS,
                amount = r.amount, credit = r.agent_credit, payerName = "", paidAt = parseTime(r.created_at),
                scanned = false, confirmedByServer = true,
            )
        }
        val paidNonces = rows.map { it.nonce }.toSet()
        save(s.copy(pending = s.pending.filterNot { it.nonce in paidNonces }, received = byNonce.values.sortedByDescending { it.paidAt }))
        lastSyncAt = now()
    }

    fun clear() {
        store.put(STATE, null)
        store.put(PROFILE, null)
        store.put(LAST_SYNC, null)
    }

    companion object {
        const val QR_PREFIX = "POSPAY1:"
        const val RECEIPT_PREFIX = "POSRCPT1"
        const val KIND_CASH = "C"
        const val KIND_GOODS = "P"
        private const val PROFILE = "offline_profile"
        private const val STATE = "offline_ledger"
        private const val LAST_SYNC = "last_sync"
    }
}
