package ng.poscashout.terminal.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.poscashout.terminal.data.PaymentReceipt

@Composable
fun CustomerRoot(vm: CustomerViewModel) {
    val s = vm.screen
    BackHandler(enabled = s !is CustomerScreen.Login && s !is CustomerScreen.Home && s !is CustomerScreen.Register && !vm.uncertain) { vm.go(CustomerScreen.Home) }
    when (s) {
        CustomerScreen.Login -> CustomerLogin(vm)
        CustomerScreen.Register -> CustomerRegister(vm)
        CustomerScreen.Home -> CustomerHome(vm)
        CustomerScreen.Scan -> CustomerScan(vm)
        is CustomerScreen.Confirm -> CustomerConfirm(vm, s)
        is CustomerScreen.ShowReceipt -> CustomerReceipt(vm, s)
        CustomerScreen.History -> CustomerHistory(vm)
    }
}

@Composable
private fun CustomerLogin(vm: CustomerViewModel) {
    var phone by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var url by rememberSaveable { mutableStateOf(vm.apiUrl) }
    var showServer by remember { mutableStateOf(false) }
    Page("POS Pay wallet") {
        Banner(vm.error)
        Field("Phone number", phone, { phone = it.filter { c -> c.isDigit() || c == '+' } }, KeyboardType.Phone, maxLen = 14)
        Field("Password", password, { password = it }, KeyboardType.Password, secret = true, maxLen = 128)
        PrimaryButton("Sign in", vm.busy, phone.length >= 10 && password.isNotEmpty()) { vm.apiUrl = url.trim(); vm.login(phone, password) }
        OutlinedButton(onClick = { vm.apiUrl = url.trim(); vm.go(CustomerScreen.Register) }, Modifier.fillMaxWidth()) { Text("Create an account") }
        TextButton(onClick = { showServer = !showServer }) { Text("Server settings") }
        if (showServer) Field("Server URL", url, { url = it }, KeyboardType.Uri, maxLen = 200)
        TextButton(onClick = vm::switchMode) { Text("I'm an agent (use this phone as a POS)") }
    }
}

@Composable
private fun CustomerRegister(vm: CustomerViewModel) {
    var name by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    var pin2 by remember { mutableStateOf("") }
    Page("Create account", onBack = { vm.go(CustomerScreen.Login) }) {
        Banner(vm.error)
        Field("Full name", name, { name = it }, maxLen = 100)
        Field("Phone number", phone, { phone = it.filter { c -> c.isDigit() || c == '+' } }, KeyboardType.Phone, maxLen = 14)
        Field("Password (8+ characters)", password, { password = it }, KeyboardType.Password, secret = true, maxLen = 128)
        Field("4-digit PIN for payments", pin, { pin = it.filter(Char::isDigit) }, KeyboardType.NumberPassword, secret = true, maxLen = 4)
        Field("Repeat PIN", pin2, { pin2 = it.filter(Char::isDigit) }, KeyboardType.NumberPassword, secret = true, maxLen = 4)
        if (pin2.length == 4 && pin != pin2) Banner("PINs do not match")
        PrimaryButton("Create account", vm.busy, name.length >= 3 && phone.length >= 10 && password.length >= 8 && pin.length == 4 && pin == pin2) {
            vm.register(phone, name, password, pin)
        }
    }
}

@Composable
private fun CustomerHome(vm: CustomerViewModel) {
    val w = vm.wallet
    Page(
        "POS Pay",
        actions = {
            IconButton(onClick = { vm.refresh() }) { Icon(Icons.Filled.Refresh, "Refresh") }
            IconButton(onClick = vm::logout) { Icon(Icons.AutoMirrored.Filled.Logout, "Sign out") }
        },
    ) {
        vm.info?.let { Banner(it, Ok) }
        Banner(vm.error)
        Card(colors = CardDefaults.cardColors(containerColor = Brand), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(18.dp)) {
                Text(vm.userName, color = Color.White.copy(alpha = 0.85f))
                Spacer(Modifier.height(6.dp))
                Text("Balance", color = Color.White.copy(alpha = 0.75f), fontSize = 13.sp)
                Text(w?.let { naira(it.balance) } ?: "…", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                w?.accountNumber?.let { Text("Fund by transfer to account $it", color = Color.White.copy(alpha = 0.85f), fontSize = 13.sp) }
            }
        }
        PrimaryButton("Scan to pay") { vm.go(CustomerScreen.Scan) }
        BigTile("History", Icons.Filled.History, Modifier.fillMaxWidth()) { vm.go(CustomerScreen.History) }
        if (vm.payments.isNotEmpty()) {
            Text("Recent payments (tap to show receipt again)", fontWeight = FontWeight.SemiBold)
            vm.payments.take(5).forEach { PaymentRow(it) { vm.go(CustomerScreen.ShowReceipt(it, justPaid = false)) } }
        }
    }
}

@Composable
private fun PaymentRow(p: PaymentReceipt, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 10.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Column(Modifier.weight(1f)) {
            Text(p.payee ?: "Agent", fontWeight = FontWeight.SemiBold)
            Text("${if (p.kind == "cashout") "Cash withdrawal" else "Payment"} · ${formatTime(p.createdAt)}", color = Color.Gray, fontSize = 13.sp)
        }
        Text("−${naira(p.total)}", fontWeight = FontWeight.SemiBold)
    }
    HorizontalDivider()
}

@Composable
private fun CustomerScan(vm: CustomerViewModel) {
    Page("Scan agent's QR", onBack = { vm.go(CustomerScreen.Home) }) {
        Text("Point your camera at the QR code on the agent's phone.")
        Banner(vm.error)
        if (!vm.busy) androidx.compose.runtime.key(vm.error) { QrScanner(Modifier.fillMaxWidth().height(360.dp)) { vm.onScanned(it) } }
    }
}

@Composable
private fun CustomerConfirm(vm: CustomerViewModel, s: CustomerScreen.Confirm) {
    var pin by remember { mutableStateOf("") }
    val p = s.preview
    Page("Confirm payment", onBack = if (vm.uncertain) null else ({ vm.go(CustomerScreen.Home) })) {
        WhiteCard {
            InfoRow("Pay to", p.payee)
            InfoRow("For", if (p.kind == "cashout") "Cash withdrawal" else "Goods / services")
            InfoRow(if (p.kind == "cashout") "Cash you receive" else "Amount", naira(p.amount))
            InfoRow("Fee", naira(p.fee))
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            InfoRow("Total from your wallet", naira(p.total), strong = true)
        }
        Text("Check the agent's name before paying.", color = Color.Gray)
        Field("Your PIN", pin, { pin = it.filter(Char::isDigit) }, KeyboardType.NumberPassword, secret = true, maxLen = 4)
        Banner(vm.error, if (vm.uncertain) Warn else Danger)
        PrimaryButton(if (vm.uncertain) "Retry" else "Pay ${naira(p.total)}", vm.busy, pin.length == 4) { vm.pay(s, pin) }
    }
}

@Composable
private fun CustomerReceipt(vm: CustomerViewModel, s: CustomerScreen.ShowReceipt) {
    val r = s.receipt
    Page(if (s.justPaid) "Payment successful" else "Receipt", onBack = { vm.go(CustomerScreen.Home) }) {
        Text(
            "Show this to the agent to scan",
            fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center,
        )
        QrImage(r.receiptToken, Modifier.fillMaxWidth())
        WhiteCard {
            InfoRow("Paid to", r.payee ?: "Agent")
            InfoRow(if (r.kind == "cashout") "Cash to collect" else "Amount", naira(r.amount), strong = true)
            InfoRow("Fee", naira(r.fee))
            InfoRow("Reference", r.reference)
            InfoRow("Time", formatTime(r.createdAt))
        }
        Text(if (r.kind == "cashout") "The agent's phone will say PAID. Then collect your cash." else "The agent's phone will say PAID.", color = Color.Gray)
        PrimaryButton("Done") { vm.go(CustomerScreen.Home) }
    }
}

@Composable
private fun CustomerHistory(vm: CustomerViewModel) {
    Page("History", onBack = { vm.go(CustomerScreen.Home) }) {
        Banner(vm.error)
        if (!vm.busy && vm.history.isEmpty()) Text("No transactions yet")
        vm.history.forEach { t ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Column(Modifier.weight(1f)) {
                    Text(t.description, fontWeight = FontWeight.Medium)
                    Text(formatTime(t.createdAt), color = Color.Gray, fontSize = 12.sp)
                    Text(t.reference, color = Color.Gray, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text((if (t.direction == "credit") "+" else "−") + naira(t.amount), color = if (t.direction == "credit") Ok else Color.Unspecified, fontWeight = FontWeight.SemiBold)
                    Text("Bal ${naira(t.balanceAfter)}", color = Color.Gray, fontSize = 12.sp)
                }
            }
            HorizontalDivider()
        }
    }
}
