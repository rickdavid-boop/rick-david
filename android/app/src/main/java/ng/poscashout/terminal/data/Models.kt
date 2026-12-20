package ng.poscashout.terminal.data

import kotlinx.serialization.Serializable

// ---- auth ----------------------------------------------------------------------

@Serializable
data class TerminalCreds(val serial: String, val secret: String)

@Serializable
data class LoginRequest(val phone: String, val password: String, val terminal: TerminalCreds? = null)

@Serializable
data class RegisterRequest(val phone: String, val fullName: String, val password: String, val pin: String)

@Serializable
data class LoginUser(val id: String, val role: String, val fullName: String, val phone: String)

@Serializable
data class LoginResponse(val token: String, val user: LoginUser)

@Serializable
data class ApiErrorBody(val error: ApiErrorDetail)

@Serializable
data class ApiErrorDetail(val code: String, val message: String)

// ---- agent (offline-capable) ---------------------------------------------------------

@Serializable
data class SigningKey(val kid: String, val alg: String, val spki: String)

/** Downloaded once while online; everything the phone needs to receive payments offline. */
@Serializable
data class OfflineProfile(
    val agentId: String,
    val businessName: String,
    val agentName: String,
    val serial: String,
    val keys: List<SigningKey>,
)

/** JSON inside the QR the agent's phone shows. Field names are short to keep the QR small. */
@Serializable
data class PaymentRequestQr(val v: Int = 1, val a: String, val t: String, val k: String, val m: Long, val n: String, val ts: Long)

/** JSON inside the server-signed receipt the customer shows back. */
@Serializable
data class ReceiptPayload(
    val v: Int,
    val id: String,
    val ref: String,
    val a: String,
    val t: String,
    val k: String,
    val m: Long,
    val c: Long,
    val n: String,
    val p: String,
    val ts: Long,
)

@Serializable
data class PendingRequest(val nonce: String, val kind: String, val amount: Long, val createdAt: Long, val qr: String)

@Serializable
data class ReceivedPayment(
    val nonce: String,
    val reference: String,
    val kind: String,
    val amount: Long,
    val credit: Long,
    val payerName: String,
    val paidAt: Long,
    /** true = this phone checked the customer's receipt; false = learned about it only when syncing. */
    val scanned: Boolean,
    val confirmedByServer: Boolean = false,
)

@Serializable
data class LocalLedgerState(val pending: List<PendingRequest> = emptyList(), val received: List<ReceivedPayment> = emptyList())

@Serializable
data class AgentPaymentRow(
    val id: String,
    val reference: String,
    val kind: String,
    val amount: Long,
    val agent_credit: Long,
    val nonce: String,
    val created_at: String,
    val terminal: String,
)

@Serializable
data class WalletSummary(val balance: Long, val onHold: Long = 0, val accountNumber: String? = null)

@Serializable
data class CustomerLookup(val customerName: String, val customerPhone: String)

@Serializable
data class CashinRequest(val customerPhone: String, val amount: Long, val pin: String)

@Serializable
data class CashinReceipt(val type: String, val reference: String, val amount: Long, val customerName: String, val customerPhone: String, val createdAt: String)

// ---- customer --------------------------------------------------------------------------

@Serializable
data class QrBody(val qr: String)

@Serializable
data class PayRequest(val qr: String, val pin: String)

@Serializable
data class PaymentPreview(val kind: String, val payee: String, val terminal: String, val amount: Long, val fee: Long, val total: Long)

@Serializable
data class PaymentReceipt(
    val id: String,
    val reference: String,
    val kind: String,
    val amount: Long,
    val fee: Long,
    val total: Long,
    val payee: String? = null,
    val receiptToken: String,
    val createdAt: String,
)

@Serializable
data class WalletTxn(
    val id: Long,
    val direction: String,
    val amount: Long,
    val balanceAfter: Long,
    val kind: String,
    val reference: String,
    val description: String,
    val createdAt: String,
)

@Serializable
data class WalletHistory(val items: List<WalletTxn>, val nextBefore: Long? = null)

/** A receipt the printer layer can render, whatever the transaction type. */
data class Receipt(
    val title: String,
    val reference: String,
    val lines: List<Pair<String, String>>,
    val amount: Long,
    val time: String,
)
