package ng.poscashout.terminal.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import ng.poscashout.terminal.data.ApiClient
import ng.poscashout.terminal.data.ApiException
import ng.poscashout.terminal.data.CustomerLookup
import ng.poscashout.terminal.data.NetworkException
import ng.poscashout.terminal.data.OfflineLedger
import ng.poscashout.terminal.data.PendingRequest
import ng.poscashout.terminal.data.Receipt
import ng.poscashout.terminal.data.ReceivedPayment
import ng.poscashout.terminal.data.SecureStore
import ng.poscashout.terminal.device.ReceiptPrinter
import java.util.UUID

sealed interface AgentScreen {
    data object Setup : AgentScreen
    data object Login : AgentScreen
    data object Home : AgentScreen
    data object NewRequest : AgentScreen
    data class ShowQr(val request: PendingRequest) : AgentScreen
    data class ScanReceipt(val request: PendingRequest) : AgentScreen
    data class Accepted(val payment: ReceivedPayment) : AgentScreen
    data class Rejected(val reason: String, val request: PendingRequest?) : AgentScreen
    data object History : AgentScreen
    data object CashinPhone : AgentScreen
    data class CashinAmount(val phone: String, val customer: CustomerLookup, val idempotencyKey: String = UUID.randomUUID().toString()) : AgentScreen
    data class CashinDone(val receipt: Receipt) : AgentScreen
}

class AgentViewModel(
    private val store: SecureStore,
    private val api: ApiClient,
    val ledger: OfflineLedger,
    val printer: ReceiptPrinter,
    private val onSwitchMode: () -> Unit,
) : ViewModel() {

    var screen by mutableStateOf<AgentScreen>(
        when {
            !store.isProvisioned -> AgentScreen.Setup
            ledger.profile == null -> AgentScreen.Login
            else -> AgentScreen.Home
        },
    )
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var info by mutableStateOf<String?>(null)
    var uncertain by mutableStateOf(false)
        private set
    /** Bumped whenever the local ledger changes so screens re-read it. */
    var ledgerVersion by mutableStateOf(0)
        private set
    var lastBalance by mutableStateOf(store.get("last_balance")?.toLongOrNull())
        private set

    val profile get() = ledger.profile
    val apiUrl get() = store.apiUrl
    val serial get() = store.serial.orEmpty()
    val hasSession get() = store.token != null

    init {
        api.onUnauthorized = { store.clearSession() }
    }

    fun go(s: AgentScreen) {
        error = null
        info = null
        uncertain = false
        screen = s
    }

    private fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try {
                block()
            } catch (e: ApiException) {
                error = e.message
            } catch (e: NetworkException) {
                error = e.message
            } catch (e: Exception) {
                error = e.message ?: "Something went wrong"
            } finally {
                busy = false
            }
        }
    }

    // ---- setup (needs internet once) ----------------------------------------------------

    fun provision(url: String, serial: String, secret: String) {
        if (serial.isBlank() || secret.isBlank()) {
            error = "Enter the terminal serial and device secret from the admin console"
            return
        }
        store.apiUrl = url.trim()
        store.serial = serial.trim()
        store.deviceSecret = secret.trim()
        go(AgentScreen.Login)
    }

    fun login(phone: String, password: String) = run {
        val r = api.loginAgent(phone.trim(), password)
        store.token = r.token
        store.userName = r.user.fullName
        ledger.profile = api.offlineProfile()
        syncNow()
        go(AgentScreen.Home)
        info = "This phone is ready. It can now receive payments without internet."
    }

    fun signOut() = run {
        api.logout()
        store.clearSession()
        ledger.clear()
        go(AgentScreen.Login)
    }

    fun switchMode() {
        store.resetAll()
        onSwitchMode()
    }

    // ---- receiving payments (works offline) -------------------------------------------------

    fun createRequest(kind: String, amountKobo: Long) {
        error = null
        runCatching { ledger.createRequest(kind, amountKobo) }
            .onSuccess { ledgerVersion++; screen = AgentScreen.ShowQr(it) }
            .onFailure { error = it.message }
    }

    fun cancelRequest(r: PendingRequest) {
        ledger.cancelRequest(r.nonce)
        ledgerVersion++
        go(AgentScreen.Home)
    }

    fun onReceiptScanned(token: String, expected: PendingRequest) {
        when (val v = ledger.acceptReceipt(token, expected)) {
            is OfflineLedger.Verdict.Accepted -> screen = AgentScreen.Accepted(v.payment)
            is OfflineLedger.Verdict.Rejected -> screen = AgentScreen.Rejected(v.reason, expected)
        }
        ledgerVersion++
    }

    // ---- sync (when internet is available) -------------------------------------------------

    fun sync() = run {
        if (store.token == null) throw ApiException(401, "SIGN_IN", "Sign in again (with internet) to sync. Receiving payments still works offline.")
        syncNow()
        info = "Synced"
    }

    private suspend fun syncNow() {
        ledger.profile = api.offlineProfile() // picks up new signing keys
        val bal = api.wallet().balance
        store.put("last_balance", bal.toString())
        lastBalance = bal
        ledger.mergeServer(api.agentPayments(), ::parseIso)
        ledgerVersion++
    }

    // ---- cash-in (needs internet) --------------------------------------------------------

    fun findCustomer(phone: String) = run {
        val c = api.findCustomer(phone)
        screen = AgentScreen.CashinAmount(phone.trim(), c)
    }

    fun cashIn(s: AgentScreen.CashinAmount, amountKobo: Long, pin: String) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try {
                val r = api.cashIn(s.phone, amountKobo, pin, s.idempotencyKey)
                uncertain = false
                screen = AgentScreen.CashinDone(
                    Receipt("CASH DEPOSIT", r.reference, listOf("Customer" to r.customerName, "Phone" to r.customerPhone, "Terminal" to serial), r.amount, formatTime(r.createdAt)),
                )
                runCatching { syncNow() }
            } catch (e: NetworkException) {
                uncertain = true
                error = "No internet. Tap Retry when connected: the deposit will not be duplicated."
            } catch (e: ApiException) {
                error = if (e.code == "REQUEST_IN_PROGRESS") "Still processing. Wait a few seconds, then tap Retry." else e.message
            } finally {
                busy = false
            }
        }
    }

    var printMessage by mutableStateOf<String?>(null)
        private set

    fun print(receipt: Receipt, copyLabel: String) = viewModelScope.launch {
        printMessage = printer.print(receipt, copyLabel).fold({ "Printed $copyLabel" }, { it.message ?: "Printing failed" })
    }
}
