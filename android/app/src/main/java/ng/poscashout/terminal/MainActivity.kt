package ng.poscashout.terminal

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.poscashout.terminal.ui.AgentRoot
import ng.poscashout.terminal.ui.AgentViewModel
import ng.poscashout.terminal.ui.CustomerRoot
import ng.poscashout.terminal.ui.CustomerViewModel
import ng.poscashout.terminal.ui.PrimaryButton
import ng.poscashout.terminal.ui.TerminalTheme
import ng.poscashout.terminal.practice.PracticeEngine
import ng.poscashout.terminal.practice.PracticeRoot
import ng.poscashout.terminal.practice.PracticeViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Keep QR codes, PINs and receipts out of screenshots and the recent-apps preview.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        val app = application as TerminalApp
        setContent {
            TerminalTheme {
                var mode by remember { mutableStateOf(app.store.mode) }
                val reset = { mode = null }
                when (mode) {
                    "agent" -> AgentRoot(viewModel(key = "agent", factory = factory { AgentViewModel(app.store, app.api, app.ledger, app.printer, reset) }))
                    "practice" -> PracticeRoot(viewModel(key = "practice", factory = factory { PracticeViewModel(PracticeEngine(app.store)) { app.store.mode = null; mode = null } }))
                    "customer" -> CustomerRoot(viewModel(key = "customer", factory = factory { CustomerViewModel(app.store, app.api, reset) }))
                    else -> Column(
                        Modifier.fillMaxSize().padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
                    ) {
                        Text("Welcome to POS Pay", fontSize = 26.sp, fontWeight = FontWeight.Bold)
                        Text("How will you use this phone?")
                        PrimaryButton("I'm an agent / merchant (receive payments)") { app.store.mode = "agent"; mode = "agent" }
                        OutlinedButton(onClick = { app.store.mode = "customer"; mode = "customer" }, modifier = Modifier.fillMaxWidth().height(56.dp)) {
                            Text("I'm a customer (pay with my wallet)")
                        }
                        OutlinedButton(onClick = { app.store.mode = "practice"; mode = "practice" }, modifier = Modifier.fillMaxWidth().height(56.dp)) {
                            Text("Practice mode (no internet, pretend money)")
                        }
                    }
                }
            }
        }
    }

    private fun <T : ViewModel> factory(create: () -> T) = object : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <V : ViewModel> create(modelClass: Class<V>): V = create() as V
    }
}
