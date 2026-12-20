package ng.poscashout.terminal.practice

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountBalance
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import ng.poscashout.terminal.practice.PracticeEngine.Companion.BANK_NAME
import ng.poscashout.terminal.practice.PracticeEngine.Companion.KIND_CASH
import ng.poscashout.terminal.practice.PracticeEngine.Companion.KIND_GOODS
import ng.poscashout.terminal.ui.Banner
import ng.poscashout.terminal.ui.BigTile
import ng.poscashout.terminal.ui.Danger
import ng.poscashout.terminal.ui.Field
import ng.poscashout.terminal.ui.InfoRow
import ng.poscashout.terminal.ui.Ok
import ng.poscashout.terminal.ui.Page
import ng.poscashout.terminal.ui.PrimaryButton
import ng.poscashout.terminal.ui.QrImage
import ng.poscashout.terminal.ui.QrScanner
import ng.poscashout.terminal.ui.WhiteCard
import ng.poscashout.terminal.ui.formatEpoch
import ng.poscashout.terminal.ui.naira
import ng.poscashout.terminal.ui.parseKobo

val PracticeOrange = Color(0xFFE65100)

/** Every practice screen: the normal page with an unmissable PRACTICE strip on top. */
@Composable
private fun PPage(title: String, onBack: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Page("$title · Practice", onBack = onBack) {
        Text(
            "PRACTICE – NO REAL MONEY",
            color = Color.White, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().background(PracticeOrange, RoundedCornerShape(8.dp)).padding(8.dp),
        )
        content()
    }
}

@Composable
private fun PracticeStamp() {
    Text(
        "PRACTICE – NO MONEY WAS SENT OR RECEIVED",
        color = PracticeOrange, fontWeight = FontWeight.Bold, fontSize = 13.sp, textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
fun PracticeRoot(vm: PracticeViewModel) {
    val s = vm.screen
    BackHandler(enabled = s != PScreen.Home) { vm.go(PScreen.Home) }
    when (s) {
        PScreen.Home -> Home(vm)
        PScreen.NewRequest -> NewRequest(vm)
        is PScreen.ShowQr -> ShowQr(vm, s)
        is PScreen.ScanReceipt -> ScanReceipt(vm, s)
        is PScreen.Received -> Received(vm, s)
        is PScreen.Refused -> Refused(vm, s)
        PScreen.ScanToPay -> ScanToPay(vm)
        is PScreen.ConfirmPay -> ConfirmPay(vm, s)
        is PScreen.ShowPayReceipt -> ShowPayReceipt(vm, s)
        PScreen.Transfer -> Transfer(vm)
        is PScreen.TransferDone -> TransferDone(vm, s)
        PScreen.Bank -> Bank(vm)
        is PScreen.BankAccount -> BankAccountScreen(vm, s)
        PScreen.ScanSlip -> ScanSlip(vm)
        PScreen.History -> History(vm)
        PScreen.AddMoney -> AddMoney(vm)
    }
}

@Composable
private fun Home(vm: PracticeViewModel) {
    val st = remember(vm.version) { vm.engine.state() }
    var confirmReset by remember { mutableStateOf(false) }
    PPage("POS Pay") {
        Card(colors = CardDefaults.cardColors(containerColor = PracticeOrange), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(18.dp)) {
                Text("Practice balance", color = Color.White.copy(alpha = 0.85f), fontSize = 13.sp)
                Text(naira(st.balance), color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                Text("Pretend money, only inside this app", color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp)
            }
        }
        Banner(vm.error)
        PrimaryButton("Receive payment (show QR)") { vm.go(PScreen.NewRequest) }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            BigTile("Scan to pay", Icons.Filled.QrCodeScanner, Modifier.weight(1f)) { vm.go(PScreen.ScanToPay) }
            BigTile("Transfer", Icons.Filled.SwapHoriz, Modifier.weight(1f)) { vm.go(PScreen.Transfer) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            BigTile(BANK_NAME, Icons.Filled.AccountBalance, Modifier.weight(1f)) { vm.go(PScreen.Bank) }
            BigTile("History", Icons.Filled.History, Modifier.weight(1f)) { vm.go(PScreen.History) }
        }
        BigTile("Add practice money", Icons.Filled.AddCircle, Modifier.fillMaxWidth()) { vm.go(PScreen.AddMoney) }
        Text(
            "Practice mode works without internet. Nothing here is real: no bank is contacted and no money moves. " +
                "Transfers go to the pretend $BANK_NAME inside this app, where you can see the account balance go up.",
            color = Color.Gray, fontSize = 13.sp,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = { confirmReset = true }) { Text("Reset practice") }
            TextButton(onClick = vm::leave) { Text("Leave practice mode") }
        }
    }
    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text("Reset practice?") },
            text = { Text("All practice balances, history and $BANK_NAME accounts are cleared. You start again with ${naira(PracticeEngine.START_BALANCE)}.") },
            confirmButton = { TextButton(onClick = { confirmReset = false; vm.reset() }) { Text("Reset") } },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text("Cancel") } },
        )
    }
}

// ---- receive ------------------------------------------------------------------

@Composable
private fun NewRequest(vm: PracticeViewModel) {
    var kind by rememberSaveable { mutableStateOf(KIND_CASH) }
    var amount by rememberSaveable { mutableStateOf("") }
    val kobo = parseKobo(amount)
    PPage("Receive payment", onBack = { vm.go(PScreen.Home) }) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = kind == KIND_CASH, onClick = { kind = KIND_CASH }, label = { Text("Cash withdrawal") })
            FilterChip(selected = kind == KIND_GOODS, onClick = { kind = KIND_GOODS }, label = { Text("Goods / services") })
        }
        Field(if (kind == KIND_CASH) "Cash to give (₦)" else "Price (₦)", amount, { amount = it.filter { c -> c.isDigit() || c == '.' } }, KeyboardType.Decimal, maxLen = 12)
        Banner(vm.error)
        PrimaryButton("Show QR code", enabled = kobo != null) { vm.createRequest(kind, kobo!!) }
    }
}

@Composable
private fun ShowQr(vm: PracticeViewModel, s: PScreen.ShowQr) {
    val r = s.request
    PPage("Scan to pay", onBack = { vm.go(PScreen.Home) }) {
        Text((if (r.kind == KIND_CASH) "Cash withdrawal " else "Payment ") + naira(r.amount), fontSize = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center)
        QrImage(r.qr, Modifier.fillMaxWidth())
        Text("Two phones: the other phone (also in practice mode) taps Scan to pay, pays, and shows a receipt. Then scan it here.", fontSize = 14.sp)
        PrimaryButton("Scan the receipt") { vm.go(PScreen.ScanReceipt(r)) }
        OutlinedButton(onClick = { vm.simulatePaid(r) }, Modifier.fillMaxWidth()) { Text("One phone: pretend the customer paid") }
        OutlinedButton(onClick = { vm.cancel(r) }, Modifier.fillMaxWidth()) { Text("Cancel") }
        Banner(vm.error)
    }
}

@Composable
private fun ScanReceipt(vm: PracticeViewModel, s: PScreen.ScanReceipt) {
    PPage("Scan the receipt", onBack = { vm.go(PScreen.ShowQr(s.request)) }) {
        QrScanner(Modifier.fillMaxWidth().height(360.dp)) { vm.onReceiptScanned(it, s.request) }
    }
}

@Composable
private fun Received(vm: PracticeViewModel, s: PScreen.Received) {
    val t = s.txn
    PPage("Paid") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.CheckCircle, null, tint = Ok, modifier = Modifier.size(88.dp))
            Text("PAID ✓ (practice)", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Ok)
            Text(if (t.kind == KIND_CASH) "In real use you would now give ${naira(t.amount)} cash." else "In real use you would now hand over the goods.", textAlign = TextAlign.Center)
        }
        WhiteCard {
            InfoRow("Reference", t.ref)
            InfoRow("Amount", naira(t.amount))
            InfoRow("Practice balance now", naira(t.balanceAfter), strong = true)
        }
        PracticeStamp()
        PrimaryButton("Done") { vm.go(PScreen.Home) }
    }
}

@Composable
private fun Refused(vm: PracticeViewModel, s: PScreen.Refused) {
    PPage("Not accepted") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.Cancel, null, tint = Danger, modifier = Modifier.size(88.dp))
            Text("NOT PAID", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Danger)
        }
        Banner(s.reason)
        if (s.request != null) PrimaryButton("Scan again") { vm.go(PScreen.ScanReceipt(s.request)) }
        OutlinedButton(onClick = { vm.go(PScreen.Home) }, Modifier.fillMaxWidth()) { Text("Back") }
    }
}

// ---- pay -------------------------------------------------------------------------

@Composable
private fun ScanToPay(vm: PracticeViewModel) {
    PPage("Scan to pay", onBack = { vm.go(PScreen.Home) }) {
        Text("Scan the practice QR on the other phone.")
        Banner(vm.error)
        androidx.compose.runtime.key(vm.error) { QrScanner(Modifier.fillMaxWidth().height(360.dp)) { vm.onPayQrScanned(it) } }
    }
}

@Composable
private fun ConfirmPay(vm: PracticeViewModel, s: PScreen.ConfirmPay) {
    val p = s.preview
    PPage("Confirm payment", onBack = { vm.go(PScreen.Home) }) {
        WhiteCard {
            InfoRow("For", if (p.kind == KIND_CASH) "Cash withdrawal" else "Goods / services")
            InfoRow("Amount", naira(p.amount))
            InfoRow("Fee", naira(p.fee))
            HorizontalDivider(Modifier.padding(vertical = 6.dp))
            InfoRow("Total", naira(p.total), strong = true)
        }
        Banner(vm.error)
        PrimaryButton("Pay ${naira(p.total)} (practice)") { vm.pay(p) }
    }
}

@Composable
private fun ShowPayReceipt(vm: PracticeViewModel, s: PScreen.ShowPayReceipt) {
    PPage("Practice receipt") {
        Text("Show this to the other phone to scan", fontSize = 18.sp, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center)
        QrImage(s.receiptQr, Modifier.fillMaxWidth())
        WhiteCard {
            InfoRow("Reference", s.txn.ref)
            InfoRow("Amount", naira(s.txn.amount))
            InfoRow("Fee", naira(s.txn.fee))
            InfoRow("Practice balance now", naira(s.txn.balanceAfter), strong = true)
        }
        PracticeStamp()
        PrimaryButton("Done") { vm.go(PScreen.Home) }
    }
}

// ---- transfer & Practice Bank ----------------------------------------------------------

@Composable
private fun Transfer(vm: PracticeViewModel) {
    var account by rememberSaveable { mutableStateOf("") }
    var amount by rememberSaveable { mutableStateOf("") }
    val kobo = parseKobo(amount)
    val fee = kobo?.let { vm.engine.fee(PracticeEngine.KIND_TRANSFER, it) }
    PPage("Transfer", onBack = { vm.go(PScreen.Home) }) {
        WhiteCard { InfoRow("Bank", BANK_NAME) }
        Text("Practice transfers can only go to the pretend $BANK_NAME in this app. Use any 10-digit number as the account.", color = Color.Gray, fontSize = 13.sp)
        Field("Account number (10 digits)", account, { account = it.filter(Char::isDigit) }, KeyboardType.Number, maxLen = 10)
        Field("Amount (₦)", amount, { amount = it.filter { c -> c.isDigit() || c == '.' } }, KeyboardType.Decimal, maxLen = 12)
        if (kobo != null && fee != null) Text("Fee ${naira(fee)} · total ${naira(kobo + fee)}", color = Color.Gray)
        Banner(vm.error)
        PrimaryButton("Send (practice)", enabled = account.length == 10 && kobo != null) { vm.transfer(account, kobo!!) }
    }
}

@Composable
private fun TransferDone(vm: PracticeViewModel, s: PScreen.TransferDone) {
    val t = s.txn
    PPage("Transfer done") {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.CheckCircle, null, tint = Ok, modifier = Modifier.size(80.dp))
            Text("Delivered to $BANK_NAME", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
        WhiteCard {
            InfoRow("To", "$BANK_NAME · ${t.accountNumber}")
            InfoRow("Amount", naira(t.amount), strong = true)
            InfoRow("Fee", naira(t.fee))
            InfoRow("Reference", t.ref)
            InfoRow("Time", formatEpoch(t.ts))
            InfoRow("Your practice balance", naira(t.balanceAfter))
        }
        PracticeStamp()
        PrimaryButton("See it arrive in $BANK_NAME") { vm.go(PScreen.BankAccount(t.accountNumber!!)) }
        Text("Sending to another phone?", fontWeight = FontWeight.SemiBold)
        Text(
            "On the other phone open Practice mode → $BANK_NAME → \"Receive a transfer\" and scan this slip. " +
                "The money then shows in $BANK_NAME on that phone too.",
            color = Color.Gray, fontSize = 13.sp,
        )
        val slip = remember(t.ref) { vm.engine.transferSlip(t) }
        QrImage(slip, Modifier.fillMaxWidth())
        OutlinedButton(onClick = { vm.go(PScreen.Home) }, Modifier.fillMaxWidth()) { Text("Done") }
    }
}

@Composable
private fun Bank(vm: PracticeViewModel) {
    val st = remember(vm.version) { vm.engine.state() }
    PPage(BANK_NAME, onBack = { vm.go(PScreen.Home) }) {
        Text("Accounts at the pretend $BANK_NAME. They exist only in this app.", color = Color.Gray, fontSize = 13.sp)
        PrimaryButton("Receive a transfer (scan slip from other phone)") { vm.go(PScreen.ScanSlip) }
        if (st.bank.isEmpty()) Text("No accounts yet. Make a transfer to any 10-digit number and it appears here.")
        st.bank.forEach { a ->
            Row(
                Modifier.fillMaxWidth().clickable { vm.go(PScreen.BankAccount(a.accountNumber)) }.padding(vertical = 12.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column {
                    Text(a.accountNumber, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold)
                    Text("${a.credits.size} credit(s)", color = Color.Gray, fontSize = 12.sp)
                }
                Text(naira(a.balance), fontWeight = FontWeight.Bold)
            }
            HorizontalDivider()
        }
    }
}

@Composable
private fun ScanSlip(vm: PracticeViewModel) {
    PPage("Receive a transfer", onBack = { vm.go(PScreen.Bank) }) {
        Text("Scan the transfer slip QR on the phone that sent the practice transfer.")
        Banner(vm.error)
        androidx.compose.runtime.key(vm.error) { QrScanner(Modifier.fillMaxWidth().height(360.dp)) { vm.onSlipScanned(it) } }
    }
}

@Composable
private fun BankAccountScreen(vm: PracticeViewModel, s: PScreen.BankAccount) {
    val a = remember(vm.version, s.accountNumber) { vm.engine.bankAccount(s.accountNumber) }
    PPage("$BANK_NAME account", onBack = { vm.go(PScreen.Bank) }) {
        if (a == null) {
            Text("No account yet")
            return@PPage
        }
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF37474F)), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(18.dp)) {
                Text("$BANK_NAME (pretend) · ${a.accountNumber}", color = Color.White.copy(alpha = 0.85f), fontSize = 13.sp)
                Text(naira(a.balance), color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
                Text("Account balance", color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp)
            }
        }
        Text("Money received", fontWeight = FontWeight.SemiBold)
        a.credits.forEach { c ->
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Column {
                    Text("Credit · ${formatEpoch(c.ts)}")
                    Text(c.ref, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = Color.Gray)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("+${naira(c.amount)}", color = Ok, fontWeight = FontWeight.Bold)
                    Text("Bal ${naira(c.balanceAfter)}", color = Color.Gray, fontSize = 12.sp)
                }
            }
            HorizontalDivider()
        }
        PracticeStamp()
    }
}

// ---- history & add money ------------------------------------------------------------

@Composable
private fun History(vm: PracticeViewModel) {
    val st = remember(vm.version) { vm.engine.state() }
    PPage("History", onBack = { vm.go(PScreen.Home) }) {
        if (st.txns.isEmpty()) Text("No practice transactions yet")
        st.txns.forEach { t ->
            val (label, sign) = when (t.type) {
                "RECEIVED" -> (if (t.kind == KIND_CASH) "Received: cash withdrawal" else "Received: goods payment") to "+"
                "PAID" -> (if (t.kind == KIND_CASH) "Paid: cash withdrawal" else "Paid: goods") to "−"
                "TRANSFER" -> "Transfer to $BANK_NAME ${t.accountNumber}" to "−"
                else -> "Added practice money" to "+"
            }
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Column(Modifier.weight(1f)) {
                    Text(label, fontWeight = FontWeight.Medium)
                    Text(formatEpoch(t.ts), color = Color.Gray, fontSize = 12.sp)
                    Text(t.ref, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = Color.Gray)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(sign + naira(t.amount + if (sign == "−") t.fee else 0), color = if (sign == "+") Ok else Color.Unspecified, fontWeight = FontWeight.SemiBold)
                    Text("Bal ${naira(t.balanceAfter)}", color = Color.Gray, fontSize = 12.sp)
                }
            }
            HorizontalDivider()
        }
    }
}

@Composable
private fun AddMoney(vm: PracticeViewModel) {
    var amount by rememberSaveable { mutableStateOf("") }
    val kobo = parseKobo(amount)
    PPage("Add practice money", onBack = { vm.go(PScreen.Home) }) {
        Text("Adds pretend money to your practice balance. It cannot be spent anywhere real.")
        Field("Amount (₦)", amount, { amount = it.filter { c -> c.isDigit() || c == '.' } }, KeyboardType.Decimal, maxLen = 12)
        Banner(vm.error)
        PrimaryButton("Add", enabled = kobo != null) { vm.addMoney(kobo!!) }
        Spacer(Modifier.height(8.dp))
    }
}
