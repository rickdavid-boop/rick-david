package ng.poscashout.terminal

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import ng.poscashout.terminal.data.KeyValueStore
import ng.poscashout.terminal.data.LocalLedgerState
import ng.poscashout.terminal.data.OfflineLedger
import ng.poscashout.terminal.data.OfflineLedger.Verdict
import ng.poscashout.terminal.data.OfflineProfile
import ng.poscashout.terminal.data.PaymentRequestQr
import ng.poscashout.terminal.data.PendingRequest
import ng.poscashout.terminal.data.SigningKey
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.encodeUtf8
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/** Uses a receipt signed by the real backend (test/resources/server_receipt.json), verified the way the phone does it offline. */
class OfflineLedgerTest {
    @Serializable data class Fixture(val keys: List<SigningKey>, val token: String)

    private class MemStore : KeyValueStore {
        val map = mutableMapOf<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    }

    private val json = Json { ignoreUnknownKeys = true }
    private val fx = json.decodeFromString<Fixture>(javaClass.classLoader!!.getResource("server_receipt.json")!!.readText())
    private val agentId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    private val nonce = "nonceNONCEnonce12345"
    private lateinit var store: MemStore
    private lateinit var ledger: OfflineLedger

    private fun seed(amount: Long = 1_000_000, kind: String = "C", n: String = nonce) {
        store.put("offline_ledger", Json.encodeToString(LocalLedgerState(pending = listOf(PendingRequest(n, kind, amount, 1798000000, "qr")))))
    }

    @Before fun setUp() {
        store = MemStore()
        ledger = OfflineLedger(store, now = { 1798000100 })
        ledger.profile = OfflineProfile(agentId, "Kemi POS", "Kemi", "KEMI-PHONE-1", fx.keys)
    }

    @Test fun acceptsGenuineServerReceiptOffline() {
        seed()
        val v = ledger.acceptReceipt(fx.token)
        assertTrue(v.toString(), v is Verdict.Accepted)
        v as Verdict.Accepted
        assertEquals(1_000_000L, v.payment.amount)
        assertEquals(1_003_000L, v.payment.credit)
        assertEquals("Tunde B*****", v.payment.payerName)
        assertTrue(ledger.state().pending.isEmpty())
    }

    @Test fun sameReceiptCannotBeUsedTwice() {
        seed()
        assertTrue(ledger.acceptReceipt(fx.token) is Verdict.Accepted)
        val again = ledger.acceptReceipt(fx.token)
        assertTrue(again is Verdict.Rejected && again.reason.startsWith("ALREADY USED"))
    }

    @Test fun editedReceiptIsFake() {
        seed()
        val parts = fx.token.split(".")
        val body = parts[2].decodeBase64()!!.utf8().replace("\"m\":1000000", "\"m\":9000000")
        val forged = listOf(parts[0], parts[1], body.encodeUtf8().base64Url().trimEnd('='), parts[3]).joinToString(".")
        val v = ledger.acceptReceipt(forged)
        assertTrue(v is Verdict.Rejected && v.reason.startsWith("FAKE"))
    }

    @Test fun rejectsReceiptForAnotherAgent() {
        seed()
        ledger.profile = ledger.profile!!.copy(agentId = "ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee")
        assertTrue(ledger.acceptReceipt(fx.token) is Verdict.Rejected)
    }

    @Test fun rejectsReceiptForQrNotShownOnThisPhone() {
        seed(n = "someOtherNonce000000")
        assertTrue(ledger.acceptReceipt(fx.token) is Verdict.Rejected)
    }

    @Test fun rejectsAmountMismatch() {
        seed(amount = 500_000)
        assertTrue(ledger.acceptReceipt(fx.token) is Verdict.Rejected)
    }

    @Test fun rejectsUnknownKeyAndGarbage() {
        seed()
        ledger.profile = ledger.profile!!.copy(keys = emptyList())
        assertTrue(ledger.acceptReceipt(fx.token) is Verdict.Rejected)
        assertTrue(ledger.acceptReceipt("hello") is Verdict.Rejected)
    }

    @Test fun createsRequestQrTheServerCanRead() {
        val r = ledger.createRequest(OfflineLedger.KIND_GOODS, 250_000)
        assertTrue(r.qr.startsWith("POSPAY1:"))
        val decoded = Json.decodeFromString<PaymentRequestQr>(r.qr.removePrefix("POSPAY1:").decodeBase64()!!.utf8())
        assertEquals(PaymentRequestQr(1, agentId, "KEMI-PHONE-1", "P", 250_000, r.nonce, 1798000100), decoded)
        assertTrue(Regex("^[A-Za-z0-9_-]{16,64}$").matches(r.nonce))
        assertEquals(1, ledger.state().pending.size)
        // Hand the QR to the backend's parser in a separate check.
        File("build/sample_request_qr.txt").writeText(r.qr)
    }
}
