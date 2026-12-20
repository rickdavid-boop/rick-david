package ng.poscashout.terminal.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import ng.poscashout.terminal.data.ApiClient
import ng.poscashout.terminal.data.ApiException
import ng.poscashout.terminal.data.NetworkException
import ng.poscashout.terminal.data.PaymentPreview
import ng.poscashout.terminal.data.PaymentReceipt
import ng.poscashout.terminal.data.RegisterRequest
import ng.poscashout.terminal.data.SecureStore
import ng.poscashout.terminal.data.WalletSummary
import ng.poscashout.terminal.data.WalletTxn
import java.util.UUID

sealed interface CustomerScreen {
    data object Login : CustomerScreen
    data object Register : CustomerScreen
    data object Home : CustomerScreen
    data object Scan : CustomerScreen
    data class Confirm(val qr: String, val preview: PaymentPreview, val idempotencyKey: String = UUID.randomUUID().toString()) : CustomerScreen
    data class ShowReceipt(val receipt: PaymentReceipt, val justPaid: Boolean) : CustomerScreen
    data object History : CustomerScreen
}

class CustomerViewModel(
    private val store: SecureStore,
    private val api: ApiClient,
    private val onSwitchMode: () -> Unit,
) : ViewModel() {
    var screen by mutableStateOf<CustomerScreen>(if (store.token == null) CustomerScreen.Login else CustomerScreen.Home)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var info by mutableStateOf<String?>(null)
    var uncertain by mutableStateOf(false)
        private set
    var wallet by mutableStateOf<WalletSummary?>(null)
        private set
    var payments by mutableStateOf<List<PaymentReceipt>>(emptyList())
        private set
    var history by mutableStateOf<List<WalletTxn>>(emptyList())
        private set

    val userName get() = store.userName.orEmpty()
    var apiUrl: String
        get() = store.apiUrl
        set(v) { store.apiUrl = v }

    init {
        api.onUnauthorized = {
            store.clearSession()
            viewModelScope.launch(Dispatchers.Main) {
                screen = CustomerScreen.Login
                error = "Your session ended. Please sign in again."
            }
        }
        if (screen == CustomerScreen.Home) refresh()
    }

    fun go(s: CustomerScreen) {
        error = null
        info = null
        uncertain = false
        screen = s
        if (s == CustomerScreen.Home) refresh()
        if (s == CustomerScreen.History) run { history = api.history().items; payments = api.payments() }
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
                error = "No internet. Paying needs internet on your phone."
            } catch (e: Exception) {
                error = e.message ?: "Something went wrong"
            } finally {
                busy = false
            }
        }
    }

    fun refresh() = viewModelScope.launch {
        runCatching { api.wallet() }.onSuccess { wallet = it }
        runCatching { api.payments() }.onSuccess { payments = it }
    }

    fun login(phone: String, password: String) = run {
        val r = api.loginCustomer(phone.trim(), password)
        if (r.user.role != "customer") {
            store.token = r.token
            api.logout()
            store.clearSession()
            throw ApiException(403, "WRONG_MODE", "This is an agent account. Use Agent mode on the agent's phone.")
        }
        store.token = r.token
        store.userName = r.user.fullName
        go(CustomerScreen.Home)
    }

    fun register(phone: String, name: String, password: String, pin: String) = run {
        api.register(RegisterRequest(phone.trim(), name.trim(), password, pin))
        val r = api.loginCustomer(phone.trim(), password)
        store.token = r.token
        store.userName = r.user.fullName
        go(CustomerScreen.Home)
        info = "Account created. Fund it by bank transfer to your account number, or deposit cash at an agent."
    }

    fun logout() = run {
        api.logout()
        store.clearSession()
        go(CustomerScreen.Login)
    }

    fun switchMode() {
        store.resetAll()
        onSwitchMode()
    }

    fun onScanned(qr: String) = run {
        val preview = api.previewPayment(qr.trim())
        screen = CustomerScreen.Confirm(qr.trim(), preview)
    }

    /** Same idempotency key on retry, so a dropped connection can never charge twice. */
    fun pay(s: CustomerScreen.Confirm, pin: String) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try {
                val r = api.pay(s.qr, pin, s.idempotencyKey)
                uncertain = false
                screen = CustomerScreen.ShowReceipt(r, justPaid = true)
                refresh()
            } catch (e: NetworkException) {
                uncertain = true
                error = "Connection lost. Tap Retry: you will not be charged twice."
            } catch (e: ApiException) {
                error = if (e.code == "REQUEST_IN_PROGRESS") "Still processing. Wait a few seconds, then tap Retry." else e.message
            } finally {
                busy = false
            }
        }
    }
}
