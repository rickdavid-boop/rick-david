package ng.poscashout.terminal.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Savings
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.poscashout.terminal.data.Receipt
import ng.poscashout.terminal.device.ReceiptLayout

@Composable
fun TerminalRoot(vm: AppViewModel) {
    val s = vm.screen
    // Hardware back goes home, except during an unresolved payout.
    BackHandler(enabled = s !is Screen.Setup && s !is Screen.Login && s !is Screen.Home && !vm.uncertain) { vm.go(Screen.Home) }
    when (s) {
        Screen.Setup -> SetupScreen(vm)
        Screen.Login -> LoginScreen(vm)
        Screen.Home -> HomeScreen(vm)
        Screen.CashoutScan -> CashoutScanScreen(vm)
        Screen.CashoutEnter -> CashoutEnterScreen(vm)
        is Screen.CashoutConfirm -> CashoutConfirmScreen(vm, s)
        Screen.CashinPhone -> CashinPhoneScreen(vm)
        is Screen.CashinAmount -> CashinAmountScreen(vm, s)
        is Screen.Done -> DoneScreen(vm, s)
        Screen.History -> HistoryScreen(vm)
    }
}

// ---- building blocks ----------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Page(
    title: String,
    onBack: (() -> Unit)? = null,
    actions: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                },
                actions = { actions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Brand, titleContentColor = Color.White, navigationIconContentColor = Color.White, actionIconContentColor = Color.White),
            )
        },
    ) { pad ->
        Column(
            Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

@Composable
private fun ErrorBanner(text: String?, warning: Boolean = false) {
    if (text == null) return
    val color = if (warning) Warn else Danger
    Row(
        Modifier.fillMaxWidth().background(color.copy(alpha = 0.10f), RoundedCornerShape(10.dp)).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Warning, null, tint = color)
        Text(text, color = color)
    }
}

@Composable
private fun PrimaryButton(text: String, busy: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled && !busy, modifier = Modifier.fillMaxWidth().height(54.dp), shape = RoundedCornerShape(12.dp)) {
        if (busy) CircularProgressIndicator(Modifier.size(22.dp), color = Color.White, strokeWidth = 2.dp)
        else Text(text, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit, type: KeyboardType = KeyboardType.Text, secret: Boolean = false, maxLen: Int = 64) {
    OutlinedTextField(
        value = value,
        onValueChange = { if (it.length <= maxLen) onChange(it) },
        label = { Text(label) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = type),
        visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun InfoRow(label: String, value: String, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f))
        Text(value, fontWeight = if (strong) FontWeight.Bold else FontWeight.Medium, fontSize = if (strong) 20.sp else 15.sp)
    }
}

@Composable
private fun BigTile(text: String, icon: ImageVector, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Card(onClick = onClick, modifier = modifier.height(110.dp), shape = RoundedCornerShape(14.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.SpaceBetween) {
            Icon(icon, null, tint = Brand, modifier = Modifier.size(32.dp))
            Text(text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        }
    }
}

// ---- setup & login -----------------------------------------------------------

@Composable
private fun SetupScreen(vm: AppViewModel) {
    var url by rememberSaveable { mutableStateOf(vm.apiUrl) }
    var serial by rememberSaveable { mutableStateOf("") }
    var secret by remember { mutableStateOf("") }
    Page("Terminal setup") {
        Text("Register this device in the admin console (Terminals → Register terminal), then enter the details here.")
        ErrorBanner(vm.error)
        Field("Server URL", url, { url = it }, KeyboardType.Uri, maxLen = 200)
        Field("Terminal serial", serial, { serial = it })
        Field("Device secret", secret, { secret = it }, secret = true, maxLen = 128)
        PrimaryButton("Save", vm.busy) { vm.provision(url, serial, secret) }
    }
}

@Composable
private fun LoginScreen(vm: AppViewModel) {
    var phone by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Page("Agent sign in") {
        Text("Terminal ${vm.serial}", color = Color.Gray)
        ErrorBanner(vm.error)
        Field("Phone number", phone, { phone = it.filter { c -> c.isDigit() || c == '+' } }, KeyboardType.Phone, maxLen = 14)
        Field("Password", password, { password = it }, KeyboardType.Password, secret = true, maxLen = 128)
        PrimaryButton("Sign in", vm.busy, phone.length >= 10 && password.isNotEmpty()) { vm.login(phone, password) }
        Spacer(Modifier.height(24.dp))
        TextButton(onClick = vm::resetProvisioning) { Text("Re-configure this terminal") }
    }
}

// ---- home --------------------------------------------------------------------

@Composable
private fun HomeScreen(vm: AppViewModel) {
    val s = vm.summary
    Page(
        "POS Cash-out",
        actions = { IconButton(onClick = vm::logout) { Icon(Icons.AutoMirrored.Filled.Logout, "Sign out") } },
    ) {
        Card(colors = CardDefaults.cardColors(containerColor = Brand), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(18.dp)) {
                Text(vm.agentName, color = Color.White.copy(alpha = 0.85f))
                Spacer(Modifier.height(6.dp))
                Text("Float balance", color = Color.White.copy(alpha = 0.75f), fontSize = 13.sp)
                Text(s?.let { naira(it.float) } ?: "…", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                s?.accountNumber?.let { Text("Top-up account: $it", color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            BigTile("Cash-out", Icons.Filled.Payments, Modifier.weight(1f)) { vm.go(Screen.CashoutScan) }
            BigTile("Cash-in", Icons.Filled.Savings, Modifier.weight(1f)) { vm.go(Screen.CashinPhone) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            BigTile("Enter code", Icons.Filled.QrCodeScanner, Modifier.weight(1f)) { vm.go(Screen.CashoutEnter) }
            BigTile("History", Icons.Filled.History, Modifier.weight(1f)) { vm.go(Screen.History) }
        }
        if (s != null) {
            Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
                Column(Modifier.padding(16.dp)) {
                    Text("Today", fontWeight = FontWeight.SemiBold)
                    InfoRow("Cash-outs (${s.cashout.count})", naira(s.cashout.amount))
                    InfoRow("Cash-ins (${s.cashin.count})", naira(s.cashin.amount))
                    InfoRow("Commission earned", naira(s.cashout.commission))
                }
            }
        }
    }
}

// ---- cash-out ------------------------------------------------------------------

@Composable
private fun CashoutScanScreen(vm: AppViewModel) {
    Page("Scan customer's code", onBack = { vm.go(Screen.Home) }) {
        Text("Ask the customer to open their wallet app and show the cash-out QR code.")
        ErrorBanner(vm.error)
        if (vm.busy) {
            Box(Modifier.fillMaxWidth().height(320.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        } else {
            // Re-create the scanner after an error so the agent can scan again.
            androidx.compose.runtime.key(vm.error) {
                QrScanner(Modifier.fillMaxWidth().height(320.dp)) { vm.onQrScanned(it) }
            }
        }
        OutlinedButton(onClick = { vm.go(Screen.CashoutEnter) }, modifier = Modifier.fillMaxWidth()) { Text("Type the code instead") }
    }
}

@Composable
private fun CashoutEnterScreen(vm: AppViewModel) {
    var phone by rememberSaveable { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    Page("Enter cash-out code", onBack = { vm.go(Screen.Home) }) {
        Text("Enter the customer's phone number and the 6-digit code from their app.")
        ErrorBanner(vm.error)
        Field("Customer phone", phone, { phone = it.filter(Char::isDigit) }, KeyboardType.Phone, maxLen = 13)
        Field("6-digit code", code, { code = it.filter(Char::isDigit) }, KeyboardType.NumberPassword, maxLen = 6)
        PrimaryButton("Check code", vm.busy, phone.length >= 10 && code.length == 6) { vm.lookupByCode(phone, code) }
    }
}

@Composable
private fun CashoutConfirmScreen(vm: AppViewModel, s: Screen.CashoutConfirm) {
    val p = s.preview
    Page("Confirm cash-out", onBack = if (vm.uncertain) null else ({ vm.go(Screen.Home) })) {
        Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
            Column(Modifier.padding(16.dp)) {
                InfoRow("Customer", p.customerName)
                InfoRow("Phone", p.customerPhone)
                InfoRow("Reference", p.reference)
                InfoRow("Your commission", naira(p.agentCommission))
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                InfoRow("Cash to pay", naira(p.amount), strong = true)
            }
        }
        Text("Check the customer is present. Tap Approve, and hand over the cash only after you see \"Approved\".")
        ErrorBanner(vm.error, warning = vm.uncertain)
        PrimaryButton(if (vm.uncertain) "Retry" else "Approve ${naira(p.amount)}", vm.busy) { vm.completeCashout(p, s.code) }
        if (!vm.uncertain) OutlinedButton(onClick = { vm.go(Screen.Home) }, modifier = Modifier.fillMaxWidth()) { Text("Cancel") }
    }
}

// ---- cash-in -------------------------------------------------------------------

@Composable
private fun CashinPhoneScreen(vm: AppViewModel) {
    var phone by rememberSaveable { mutableStateOf("") }
    Page("Cash-in", onBack = { vm.go(Screen.Home) }) {
        Text("Deposit cash into a customer's wallet from your float.")
        ErrorBanner(vm.error)
        Field("Customer phone", phone, { phone = it.filter(Char::isDigit) }, KeyboardType.Phone, maxLen = 13)
        PrimaryButton("Find customer", vm.busy, phone.length >= 10) { vm.findCustomer(phone) }
    }
}

@Composable
private fun CashinAmountScreen(vm: AppViewModel, s: Screen.CashinAmount) {
    var amount by rememberSaveable { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    val kobo = parseKobo(amount)
    Page("Cash-in", onBack = if (vm.uncertain) null else ({ vm.go(Screen.Home) })) {
        Card(colors = CardDefaults.cardColors(containerColor = Color.White)) {
            Column(Modifier.padding(16.dp)) {
                InfoRow("Customer", s.customer.customerName)
                InfoRow("Phone", s.customer.customerPhone)
            }
        }
        Text("Confirm the name with the customer before taking their cash.")
        Field("Amount (₦)", amount, { if (!vm.uncertain) amount = it.filter { c -> c.isDigit() || c == '.' } }, KeyboardType.Decimal, maxLen = 12)
        Field("Your PIN", pin, { pin = it.filter(Char::isDigit) }, KeyboardType.NumberPassword, secret = true, maxLen = 4)
        ErrorBanner(vm.error, warning = vm.uncertain)
        PrimaryButton(if (vm.uncertain) "Retry" else "Deposit ${kobo?.let(::naira) ?: ""}", vm.busy, kobo != null && pin.length == 4) {
            vm.cashIn(s, kobo!!, pin)
        }
    }
}

// ---- result, receipt and history ----------------------------------------------------

@Composable
private fun DoneScreen(vm: AppViewModel, s: Screen.Done) {
    Page(s.headline) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.CheckCircle, null, tint = Brand, modifier = Modifier.size(72.dp))
            Text(s.headline, fontSize = 24.sp, fontWeight = FontWeight.Bold)
            Text(s.instruction, fontSize = 17.sp)
        }
        ReceiptView(s.receipt)
        vm.printMessage?.let { Text(it, color = Color.Gray) }
        if (vm.printer.isAvailable) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(onClick = { vm.print(s.receipt, "CUSTOMER COPY") }, Modifier.weight(1f)) { Text("Print customer copy") }
                OutlinedButton(onClick = { vm.print(s.receipt, "AGENT COPY") }, Modifier.weight(1f)) { Text("Print agent copy") }
            }
        }
        PrimaryButton("Done", false) { vm.go(Screen.Home) }
    }
}

@Composable
private fun ReceiptView(r: Receipt) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFFDF5))) {
        Text(
            ReceiptLayout.lines(r, "RECEIPT").joinToString("\n"),
            fontFamily = FontFamily.Monospace,
            fontSize = 12.sp,
            modifier = Modifier.padding(12.dp),
        )
    }
}

@Composable
private fun HistoryScreen(vm: AppViewModel) {
    Page("Recent transactions", onBack = { vm.go(Screen.Home) }) {
        ErrorBanner(vm.error)
        if (vm.busy) CircularProgressIndicator()
        else if (vm.history.isEmpty()) Text("No transactions yet")
        LazyColumn(Modifier.fillMaxWidth().height(600.dp)) {
            items(vm.history) { t ->
                Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column {
                        Text(if (t.type == "CASH_OUT") "Cash-out" else "Cash-in", fontWeight = FontWeight.SemiBold)
                        Text("${t.phone} · ${formatTime(t.at)}", color = Color.Gray, fontSize = 13.sp)
                        Text(t.reference, color = Color.Gray, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(naira(t.amount), fontWeight = FontWeight.SemiBold)
                        if (t.commission > 0) Text("+${naira(t.commission)}", color = Brand, fontSize = 13.sp)
                    }
                }
                HorizontalDivider()
            }
        }
    }
}
