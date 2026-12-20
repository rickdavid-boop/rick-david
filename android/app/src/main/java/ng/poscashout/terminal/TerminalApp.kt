package ng.poscashout.terminal

import android.app.Application
import ng.poscashout.terminal.data.ApiClient
import ng.poscashout.terminal.data.SecureStore
import ng.poscashout.terminal.device.ReceiptPrinter

class TerminalApp : Application() {
    lateinit var store: SecureStore
    lateinit var api: ApiClient
    lateinit var printer: ReceiptPrinter

    override fun onCreate() {
        super.onCreate()
        store = SecureStore(this)
        api = ApiClient(store)
        printer = ReceiptPrinter.detect()
    }
}
