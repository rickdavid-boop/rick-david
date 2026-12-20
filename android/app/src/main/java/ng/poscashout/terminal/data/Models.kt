package ng.poscashout.terminal.data

import kotlinx.serialization.Serializable

@Serializable
data class TerminalCreds(val serial: String, val secret: String)

@Serializable
data class LoginRequest(val phone: String, val password: String, val terminal: TerminalCreds)

@Serializable
data class LoginUser(val id: String, val role: String, val fullName: String, val phone: String)

@Serializable
data class LoginResponse(val token: String, val user: LoginUser)

@Serializable
data class CashoutStats(val count: Int, val amount: Long, val commission: Long)

@Serializable
data class CashinStats(val count: Int, val amount: Long)

@Serializable
data class AgentSummary(
    val float: Long,
    val accountNumber: String? = null,
    val cashout: CashoutStats,
    val cashin: CashinStats,
)

@Serializable
data class LookupByCode(val phone: String, val code: String)

@Serializable
data class LookupByQr(val qr: String)

@Serializable
data class CashoutPreview(
    val id: String,
    val reference: String,
    val amount: Long,
    val agentCommission: Long,
    val customerName: String,
    val customerPhone: String,
    val expiresAt: String,
)

@Serializable
data class CompleteRequest(val code: String)

@Serializable
data class CashoutReceipt(
    val type: String,
    val id: String,
    val reference: String,
    val status: String,
    val amount: Long,
    val agentCommission: Long,
    val customerName: String,
    val customerPhone: String,
    val agentName: String? = null,
    val terminalSerial: String? = null,
    val completedAt: String? = null,
)

@Serializable
data class CustomerLookup(val customerName: String, val customerPhone: String)

@Serializable
data class CashinRequest(val customerPhone: String, val amount: Long, val pin: String)

@Serializable
data class CashinReceipt(
    val type: String,
    val reference: String,
    val amount: Long,
    val customerName: String,
    val customerPhone: String,
    val createdAt: String,
)

@Serializable
data class AgentTxn(
    val type: String,
    val reference: String,
    val amount: Long,
    val commission: Long,
    val at: String,
    val phone: String,
)

@Serializable
data class ApiErrorBody(val error: ApiErrorDetail)

@Serializable
data class ApiErrorDetail(val code: String, val message: String)

/** A receipt the printer layer can render, whatever the transaction type. */
data class Receipt(
    val title: String,
    val reference: String,
    val lines: List<Pair<String, String>>,
    val amount: Long,
    val time: String,
)
