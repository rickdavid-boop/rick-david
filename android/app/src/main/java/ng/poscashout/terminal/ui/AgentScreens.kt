package ng.poscashout.terminal.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Savings
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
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
import ng.poscashout.terminal.data.OfflineLedger
import ng.poscashout.terminal.data.Receipt
import ng.poscashout.terminal.device.ReceiptLayout

@Composable
fun AgentRoot(vm: AgentViewModel) {
    val s = vm.screen
    BackHandler(enabled = s !is AgentScreen.Setup && s !is AgentScreen.Login && s !is AgentScreen.Home && !vm.uncertain) { vm.go(AgentScreen.Home) }
    when (s) {
        AgentScreen.Setup -> SetupScreen(vm)
        AgentScreen.Login -> AgentLoginScreen(vm)
        AgentScreen.Home -> AgentHome(vm)
        AgentScreen.NewRequest -> NewRequestScreen(vm)
        is AgentScreen.ShowQr -> ShowQrScreen(vm, s)
        is AgentScreen.ScanReceipt -> ScanReceiptScreen(vm, s)
        is AgentScreen.Accepted -> AcceptedScreen(vm, s)
        is AgentScreen.Rejected -> RejectedScreen(vm, s)
        AgentScreen.History -> AgentHistory(vm)
        AgentScreen.CashinPhone -> CashinPhoneScreen(vm)
        is AgentScreen.CashinAmount -> CashinAmountScreen(vm, s)
        is AgentScreen.CashinDone -> CashinDoneScreen(vm, s)
    }
}

// ---- setup -------------------------------------------------------------------------

@Composable
private fun SetupScreen(vm: AgentViewModel) {
    var url by rememberSaveable { mutableStateOf(vm.apiUrl) }
    var serial by rememberSaveable { mutableStateOf("") }
    var secret by remember { mutableStateOf("") }
    Page("Set up this phone") {
        Text("Your phone works as the POS terminal. Register it once in the admin console (Terminals → Register terminal) and enter the details below.")
        Banner(vm.error)
        Field("Server URL", url, { url = it }, KeyboardType.Uri, maxLen = 200)
        Field("Terminal serial (any name, e.g. KEMI-PHONE-1)", serial, { serial = it })
        Field("Device secret", secret, { secret = it }, secret = true, maxLen = 128)
        PrimaryButton("Save", vm.busy) { vm.provision(url, serial, secret) }
        TextButton(onClick = vm::switchMode) { Text("I'm a customer, not an agent") }
    }
}

@Composable
private fun AgentLoginScreen(vm: AgentViewModel) {
    var phone by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Page("Agent sign in") {
        Text("Internet is needed for this first sign-in only. After that the phone receives payments offline.")
        Banner(vm.error)
        Field("Phone number", phone, { phone = it.filter { c -> c.isDigit() || c == '+' } }, KeyboardType.Phone, maxLen = 14)
        Field("Password", password, { password = it }, KeyboardType.Password, secret = true, maxLen = 128)
        PrimaryButton("Sign in", vm.busy, phone.length >= 10 && password.isNotEmpty()) { vm.login(phone, password) }
        Spacer(Modifier.height(16.dp))
        if (vm.profile != null) TextButton(onClick = { vm.go(AgentScreen.Home) }) { Text("Back (keep working offline)") }
        TextButton(onClick = vm::switchMode) { Text("Reset this phone") }
    }
}

// ---- home --------------------------------------------------------------------------

@Composable
private fun AgentHome(vm: AgentViewModel) {
    val p = vm.profile ?: return
    val state = remember(vm.ledgerVersion) { vm.ledger.state() }
    val today = startOfTodayLagos()
    val todays = state.received.filter { it.paidAt >= today }
    Page(
        p.businessName,
        actions = {
            IconButton(onClick = vm::sync, enabled = !vm.busy) { Icon(Icons.Filled.Sync, "Sync") }
            IconButton(onClick = vm::signOut) { Icon(Icons.AutoMirrored.Filled.Logout, "Sign out") }
        },
    ) {
        Banner(vm.error)
        vm.info?.let { Banner(it, Ok) }
        Card(colors = CardDefaults.cardColors(containerColor = Brand), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(18.dp)) {
                Text("Received today on this phone", color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp)
                Text(naira(todays.sumOf { it.amount }), color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                Text("${todays.size} payment(s)", color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                Text(
                    "Wallet balance: ${vm.lastBalance?.let(::naira) ?: "sync to see"}" +
                        (vm.ledger.lastSyncAt?.let { " (as of ${formatEpoch(it)})" } ?: ""),
                    color = Color.White.copy(alpha = 0.85f), fontSize = 13.sp,
                )
            }
        }
        PrimaryButton("Receive payment (QR)") { vm.go(AgentScreen.NewRequest) }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            BigTile("History", Icons.Filled.History, Modifier.weight(1f)) { vm.go(AgentScreen.History) }
            BigTile("Cash-in (online)", Icons.Filled.Savings, Modifier.weight(1f)) { vm.go(AgentScreen.CashinPhone) }
        }
        Text(
            "No internet needed to receive payments. The money goes straight into your wallet on the server; " +
                "this phone only checks the customer's signed receipt. Tap Sync when you have internet to update your balance.",
            color = Color.Gray, fontSize = 13.sp,
        )
        if (!vm.hasSession) Banner("Session ended. Payments still work offline. Sign in again when online to sync.", Warn)
        if (!vm.hasSession) OutlinedButton(onClick = { vm.go(AgentScreen.Login) }, Modifier.fillMaxWidth()) { Text("Sign in to sync") }
    }
}

// ---- receive payment ---------------------------------------------------------------------

@Composable
private fun NewRequestScreen(vm: AgentViewModel) {
    var kind by rememberSaveable { mutableStateOf(OfflineLedger.KIND_CASH) }
    var amount by rememberSaveable { mutableStateOf("") }
    val kobo = parseKobo(amount)
    Page("Receive payment", onBack = { vm.go(AgentScreen.Home) }) {
        Text("What is the customer paying for?", fontWeight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = kind == OfflineLedger.KIND_CASH, onClick = { kind = OfflineLedger.KIND_CASH }, label = { Text("Cash withdrawal") })
            FilterChip(selected = kind == OfflineLedger.KIND_GOODS, onClick = { kind = OfflineLedger.KIND_GOODS }, label = { Text("Goods / services") })
        }
        Field(if (kind == OfflineLedger.KIND_CASH) "Cash to give the customer (₦)" else "Price (₦)", amount, { amount = it.filter { c -> c.isDigit() || c == '.' } }, KeyboardType.Decimal, maxLen = 12)
        Banner(vm.error)
        PrimaryButton("Show QR code", enabled = kobo != null) { vm.createRequest(kind, kobo!!) }
    }
}

@Composable
private fun ShowQrScreen(vm: AgentViewModel, s: AgentScreen.ShowQr) {
    val r = s.request
    Page("Customer: scan to pay", onBack = { vm.go(AgentScreen.Home) }) {
        Text(
            if (r.kind == OfflineLedger.KIND_CASH) "Cash withdrawal ${naira(r.amount)}" else "Payment ${naira(r.amount)}",
            fontSize = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center,
        )
        QrImage(r.qr, Modifier.fillMaxWidth())
        Text(
            "1. Customer scans this with the POS Pay app and pays.\n2. Their app shows a receipt QR.\n3. Tap the button below and scan their receipt.",
            fontSize = 15.sp,
        )
        PrimaryButton("Scan customer's receipt") { vm.go(AgentScreen.ScanReceipt(r)) }
        OutlinedButton(onClick = { vm.cancelRequest(r) }, Modifier.fillMaxWidth()) { Text("Cancel") }
        Text("Valid for 30 minutes from ${formatEpoch(r.createdAt)}", color = Color.Gray, fontSize = 12.sp)
    }
}

@Composable
private fun ScanReceiptScreen(vm: AgentViewModel, s: AgentScreen.ScanReceipt) {
    Page("Scan the receipt", onBack = { vm.go(AgentScreen.ShowQr(s.request)) }) {
        Text("Point the camera at the receipt QR on the customer's phone.")
        QrScanner(Modifier.fillMaxWidth().height(360.dp)) { vm.onReceiptScanned(it, s.request) }
        OutlinedButton(onClick = { vm.go(AgentScreen.ShowQr(s.request)) }, Modifier.fillMaxWidth()) { Text("Show my QR again") }
    }
}

@Composable
private fun AcceptedScreen(vm: AgentViewModel, s: AgentScreen.Accepted) {
    val p = s.payment
    val cash = p.kind == OfflineLedger.KIND_CASH
    Page("Paid") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.CheckCircle, null, tint = Ok, modifier = Modifier.size(96.dp))
            Text("PAID ✓", fontSize = 32.sp, fontWeight = FontWeight.Bold, color = Ok)
            Text(
                if (cash) "Give the customer ${naira(p.amount)} cash now." else "Hand over the goods (${naira(p.amount)}).",
                fontSize = 19.sp, textAlign = TextAlign.Center,
            )
        }
        WhiteCard {
            InfoRow("Customer", p.payerName)
            InfoRow("Reference", p.reference)
            InfoRow("Paid at", formatEpoch(p.paidAt))
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            InfoRow("Added to your wallet", naira(p.credit), strong = true)
        }
        val receipt = Receipt(if (cash) "CASH WITHDRAWAL" else "PAYMENT", p.reference, listOf("Customer" to p.payerName, "Terminal" to vm.serial), p.amount, formatEpoch(p.paidAt))
        PrintButtons(vm, receipt)
        PrimaryButton("Done") { vm.go(AgentScreen.Home) }
    }
}

@Composable
private fun RejectedScreen(vm: AgentViewModel, s: AgentScreen.Rejected) {
    Page("Not accepted") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.Cancel, null, tint = Danger, modifier = Modifier.size(96.dp))
            Text("NOT PAID", fontSize = 30.sp, fontWeight = FontWeight.Bold, color = Danger)
            Text("Do not give cash or goods.", fontSize = 18.sp)
        }
        Banner(s.reason)
        if (s.request != null) PrimaryButton("Scan again") { vm.go(AgentScreen.ScanReceipt(s.request)) }
        OutlinedButton(onClick = { vm.go(AgentScreen.Home) }, Modifier.fillMaxWidth()) { Text("Back to home") }
    }
}

@Composable
private fun PrintButtons(vm: AgentViewModel, receipt: Receipt) {
    vm.printMessage?.let { Text(it, color = Color.Gray) }
    if (vm.printer.isAvailable) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedButton(onClick = { vm.print(receipt, "CUSTOMER COPY") }, Modifier.weight(1f)) { Text("Print customer copy") }
            OutlinedButton(onClick = { vm.print(receipt, "AGENT COPY") }, Modifier.weight(1f)) { Text("Print agent copy") }
        }
    }
}

// ---- history -----------------------------------------------------------------------

@Composable
private fun AgentHistory(vm: AgentViewModel) {
    val state = remember(vm.ledgerVersion) { vm.ledger.state() }
    Page("Payments received", onBack = { vm.go(AgentScreen.Home) }, actions = { IconButton(onClick = vm::sync) { Icon(Icons.Filled.Sync, "Sync") } }) {
        Banner(vm.error)
        if (state.received.isEmpty()) Text("No payments yet")
        state.received.forEach { p ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Column(Modifier.weight(1f)) {
                    Text(if (p.kind == OfflineLedger.KIND_CASH) "Cash withdrawal" else "Goods / services", fontWeight = FontWeight.SemiBold)
                    Text("${p.payerName.ifBlank { "Customer" }} · ${formatEpoch(p.paidAt)}", color = Color.Gray, fontSize = 13.sp)
                    Text(
                        when {
                            p.scanned && p.confirmedByServer -> "Receipt checked · confirmed by server"
                            p.scanned -> "Receipt checked offline · will confirm on sync"
                            else -> "Paid, but receipt not scanned on this phone"
                        },
                        color = if (p.scanned) Ok else Warn, fontSize = 12.sp,
                    )
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(naira(p.amount), fontWeight = FontWeight.SemiBold)
                    Text(p.reference, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = Color.Gray)
                }
            }
            HorizontalDivider()
        }
        val pending = state.pending
        if (pending.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text("Waiting for payment", fontWeight = FontWeight.SemiBold)
            pending.forEach { r ->
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("${naira(r.amount)} · ${formatEpoch(r.createdAt)}")
                    TextButton(onClick = { vm.go(AgentScreen.ShowQr(r)) }) { Text("Open") }
                }
            }
        }
    }
}

// ---- cash-in (online) ------------------------------------------------------------------

@Composable
private fun CashinPhoneScreen(vm: AgentViewModel) {
    var phone by rememberSaveable { mutableStateOf("") }
    Page("Cash-in", onBack = { vm.go(AgentScreen.Home) }) {
        Text("Take cash from a customer and credit their wallet from yours. Needs internet.")
        Banner(vm.error)
        Field("Customer phone", phone, { phone = it.filter(Char::isDigit) }, KeyboardType.Phone, maxLen = 13)
        PrimaryButton("Find customer", vm.busy, phone.length >= 10) { vm.findCustomer(phone) }
    }
}

@Composable
private fun CashinAmountScreen(vm: AgentViewModel, s: AgentScreen.CashinAmount) {
    var amount by rememberSaveable { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    val kobo = parseKobo(amount)
    Page("Cash-in", onBack = if (vm.uncertain) null else ({ vm.go(AgentScreen.Home) })) {
        WhiteCard {
            InfoRow("Customer", s.customer.customerName)
            InfoRow("Phone", s.customer.customerPhone)
        }
        Text("Confirm the name with the customer before taking their cash.")
        Field("Amount (₦)", amount, { if (!vm.uncertain) amount = it.filter { c -> c.isDigit() || c == '.' } }, KeyboardType.Decimal, maxLen = 12)
        Field("Your PIN", pin, { pin = it.filter(Char::isDigit) }, KeyboardType.NumberPassword, secret = true, maxLen = 4)
        Banner(vm.error, if (vm.uncertain) Warn else Danger)
        PrimaryButton(if (vm.uncertain) "Retry" else "Deposit ${kobo?.let(::naira) ?: ""}", vm.busy, kobo != null && pin.length == 4) { vm.cashIn(s, kobo!!, pin) }
    }
}

@Composable
private fun CashinDoneScreen(vm: AgentViewModel, s: AgentScreen.CashinDone) {
    Page("Deposit successful") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.CheckCircle, null, tint = Ok, modifier = Modifier.size(72.dp))
            Text("${naira(s.receipt.amount)} credited", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFFDF5))) {
            Text(ReceiptLayout.lines(s.receipt, "RECEIPT").joinToString("\n"), fontFamily = FontFamily.Monospace, fontSize = 12.sp, modifier = Modifier.padding(12.dp))
        }
        PrintButtons(vm, s.receipt)
        PrimaryButton("Done") { vm.go(AgentScreen.Home) }
    }
}

