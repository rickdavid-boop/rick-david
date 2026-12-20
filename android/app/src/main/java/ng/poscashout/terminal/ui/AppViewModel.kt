package ng.poscashout.terminal.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import ng.poscashout.terminal.data.AgentSummary
import ng.poscashout.terminal.data.AgentTxn
import ng.poscashout.terminal.data.ApiClient
import ng.poscashout.terminal.data.ApiException
import ng.poscashout.terminal.data.CashoutPreview
import ng.poscashout.terminal.data.CustomerLookup
import ng.poscashout.terminal.data.NetworkException
import ng.poscashout.terminal.data.Receipt
import ng.poscashout.terminal.data.SecureStore
import ng.poscashout.terminal.device.ReceiptPrinter
import java.util.UUID

sealed interface Screen {
    data object Setup : Screen
    data object Login : Screen
    data object Home : Screen
    data object CashoutScan : Screen
    data object CashoutEnter : Screen
    data class CashoutConfirm(val preview: CashoutPreview, val code: String) : Screen
    data object CashinPhone : Screen
    data class CashinAmount(val phone: String, val customer: CustomerLookup, val idempotencyKey: String = UUID.randomUUID().toString()) : Screen
    data class Done(val receipt: Receipt, val headline: String, val instruction: String) : Screen
    data object History : Screen
}

class AppViewModel(
    private val store: SecureStore,
    private val api: ApiClient,
    val printer: ReceiptPrinter,
) : ViewModel() {

    var screen by mutableStateOf<Screen>(
        when {
            !store.isProvisioned -> Screen.Setup
            store.token == null -> Screen.Login
            else -> Screen.Home
        },
    )
        private set

    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    /** A payout whose result is unknown after a network failure. The agent must not hand over cash until resolved. */
    var uncertain by mutableStateOf(false)
        private set

    var summary by mutableStateOf<AgentSummary?>(null)
        private set
    var history by mutableStateOf<List<AgentTxn>>(emptyList())
        private set

    val agentName get() = store.agentName.orEmpty()
    val serial get() = store.serial.orEmpty()
    val apiUrl get() = store.apiUrl

    init {
        api.onUnauthorized = {
            store.clearSession()
            viewModelScope.launch(Dispatchers.Main) {
                screen = Screen.Login
                error = "Your session ended. Please sign in again."
            }
        }
        if (screen == Screen.Home) refreshSummary()
    }

    fun go(s: Screen) {
        error = null
        uncertain = false
        screen = s
        when (s) {
            Screen.Home -> refreshSummary()
            Screen.History -> loadHistory()
            else -> Unit
        }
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

    // ---- setup & auth --------------------------------------------------------

    fun provision(apiUrl: String, serial: String, secret: String) {
        if (serial.isBlank() || secret.isBlank()) {
            error = "Enter the terminal serial and device secret from the admin console"
            return
        }
        store.apiUrl = apiUrl.trim()
        store.serial = serial.trim()
        store.deviceSecret = secret.trim()
        go(Screen.Login)
    }

    fun resetProvisioning() {
        store.resetProvisioning()
        go(Screen.Setup)
    }

    fun login(phone: String, password: String) = run {
        val r = api.login(phone.trim(), password)
        store.token = r.token
        store.agentName = r.user.fullName
        go(Screen.Home)
    }

    fun logout() = run {
        api.logout()
        store.clearSession()
        summary = null
        go(Screen.Login)
    }

    fun refreshSummary() = viewModelScope.launch {
        runCatching { api.summary() }.onSuccess { summary = it }
    }

    private fun loadHistory() = run { history = api.transactions() }

    // ---- cash-out ------------------------------------------------------------

    fun onQrScanned(raw: String) = run {
        val parts = raw.trim().split(":")
        if (parts.size != 3 || parts[0] != "POSCO1") throw ApiException(422, "INVALID_QR", "This is not a cash-out QR code")
        val preview = api.lookupByQr(raw.trim())
        screen = Screen.CashoutConfirm(preview, parts[2])
    }

    fun lookupByCode(phone: String, code: String) = run {
        val preview = api.lookupByCode(phone.trim(), code.trim())
        screen = Screen.CashoutConfirm(preview, code.trim())
    }

    /**
     * Confirm the payout. If the network drops, the server may already have
     * completed it, so we keep the agent on this screen in an "uncertain" state
     * and retry the same (idempotent) call rather than letting them start over.
     */
    fun completeCashout(preview: CashoutPreview, code: String) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try {
                val r = api.completeCashout(preview.id, code)
                uncertain = false
                screen = Screen.Done(
                    receipt = Receipt(
                        title = "CASH WITHDRAWAL",
                        reference = r.reference,
                        lines = listOfNotNull(
                            "Customer" to r.customerName,
                            "Phone" to r.customerPhone,
                            r.agentName?.let { "Agent" to it },
                            r.terminalSerial?.let { "Terminal" to it },
                        ),
                        amount = r.amount,
                        time = formatTime(r.completedAt),
                    ),
                    headline = "Approved",
                    instruction = "Give the customer ${naira(r.amount)} in cash now.",
                )
                refreshSummary()
            } catch (e: NetworkException) {
                uncertain = true
                error = "Connection lost before the server answered. Do NOT pay out yet. Tap Retry to check."
            } catch (e: ApiException) {
                uncertain = false
                error = e.message
            } finally {
                busy = false
            }
        }
    }

    // ---- cash-in -------------------------------------------------------------

    fun findCustomer(phone: String) = run {
        val c = api.findCustomer(phone)
        screen = Screen.CashinAmount(phone.trim(), c)
    }

    fun cashIn(s: Screen.CashinAmount, amountKobo: Long, pin: String) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try {
                val r = api.cashIn(s.phone, amountKobo, pin, s.idempotencyKey)
                uncertain = false
                screen = Screen.Done(
                    receipt = Receipt(
                        title = "CASH DEPOSIT",
                        reference = r.reference,
                        lines = listOf("Customer" to r.customerName, "Phone" to r.customerPhone, "Terminal" to serial),
                        amount = r.amount,
                        time = formatTime(r.createdAt),
                    ),
                    headline = "Deposit successful",
                    instruction = "${naira(r.amount)} has been credited to ${r.customerName}.",
                )
                refreshSummary()
            } catch (e: NetworkException) {
                uncertain = true
                error = "Connection lost. Tap Retry: the deposit will not be duplicated."
            } catch (e: ApiException) {
                uncertain = false
                error = if (e.code == "REQUEST_IN_PROGRESS") "Still processing. Wait a few seconds, then tap Retry." else e.message
            } finally {
                busy = false
            }
        }
    }

    // ---- printing ------------------------------------------------------------

    var printMessage by mutableStateOf<String?>(null)
        private set

    fun print(receipt: Receipt, copyLabel: String) = viewModelScope.launch {
        printMessage = printer.print(receipt, copyLabel).fold(
            onSuccess = { "Printed $copyLabel" },
            onFailure = { it.message ?: "Printing failed" },
        )
    }
}
