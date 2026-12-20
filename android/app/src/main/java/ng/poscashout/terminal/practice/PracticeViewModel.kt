package ng.poscashout.terminal.practice

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel

sealed interface PScreen {
    data object Home : PScreen
    data object NewRequest : PScreen
    data class ShowQr(val request: PracticeEngine.Pending) : PScreen
    data class ScanReceipt(val request: PracticeEngine.Pending) : PScreen
    data class Received(val txn: PracticeEngine.Txn) : PScreen
    data class Refused(val reason: String, val request: PracticeEngine.Pending?) : PScreen
    data object ScanToPay : PScreen
    data class ConfirmPay(val preview: PracticeEngine.Preview) : PScreen
    data class ShowPayReceipt(val txn: PracticeEngine.Txn, val receiptQr: String) : PScreen
    data object Transfer : PScreen
    data class TransferDone(val txn: PracticeEngine.Txn) : PScreen
    data object Bank : PScreen
    data class BankAccount(val accountNumber: String) : PScreen
    data object ScanSlip : PScreen
    data object History : PScreen
    data object AddMoney : PScreen
}

class PracticeViewModel(val engine: PracticeEngine, private val onLeave: () -> Unit) : ViewModel() {
    var screen by mutableStateOf<PScreen>(PScreen.Home)
        private set
    var error by mutableStateOf<String?>(null)
    /** Bumped on every change so screens re-read the engine. */
    var version by mutableStateOf(0)
        private set

    fun go(s: PScreen) {
        error = null
        screen = s
    }

    private fun attempt(block: () -> Unit) {
        error = null
        runCatching(block).onSuccess { version++ }.onFailure { error = it.message }
    }

    fun createRequest(kind: String, amount: Long) = attempt { screen = PScreen.ShowQr(engine.createRequest(kind, amount)) }
    fun cancel(r: PracticeEngine.Pending) = attempt { engine.cancel(r.nonce); screen = PScreen.Home }
    fun simulatePaid(r: PracticeEngine.Pending) = attempt { screen = PScreen.Received(engine.simulateCustomerPaid(r)) }

    fun onReceiptScanned(token: String, r: PracticeEngine.Pending) = attempt {
        screen = when (val res = engine.acceptReceipt(token, r)) {
            is PracticeEngine.Result.Ok -> PScreen.Received(res.txn)
            is PracticeEngine.Result.Refused -> PScreen.Refused(res.reason, r)
        }
    }

    fun onPayQrScanned(qr: String) = attempt { screen = PScreen.ConfirmPay(engine.preview(qr)) }
    fun pay(p: PracticeEngine.Preview) = attempt { val (t, receipt) = engine.pay(p); screen = PScreen.ShowPayReceipt(t, receipt) }
    fun transfer(account: String, amount: Long) = attempt { screen = PScreen.TransferDone(engine.transfer(account, amount)) }
    fun onSlipScanned(token: String) = attempt { screen = PScreen.BankAccount(engine.receiveTransferSlip(token).accountNumber) }
    fun addMoney(amount: Long) = attempt { engine.addMoney(amount); screen = PScreen.Home }
    fun reset() = attempt { engine.reset(); screen = PScreen.Home }
    fun leave() = onLeave()
}
