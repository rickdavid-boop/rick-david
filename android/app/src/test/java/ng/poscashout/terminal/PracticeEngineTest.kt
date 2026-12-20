package ng.poscashout.terminal

import ng.poscashout.terminal.data.KeyValueStore
import ng.poscashout.terminal.data.OfflineLedger
import ng.poscashout.terminal.practice.PracticeEngine
import ng.poscashout.terminal.practice.PracticeEngine.Result
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PracticeEngineTest {
    private class MemStore : KeyValueStore {
        val map = mutableMapOf<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String?) { if (value == null) map.remove(key) else map[key] = value }
    }

    private val agentPhone = PracticeEngine(MemStore())
    private val customerPhone = PracticeEngine(MemStore())

    @Test fun twoPhonesCashWithdrawal() {
        val qr = agentPhone.createRequest(PracticeEngine.KIND_CASH, 10_000_00)
        val preview = customerPhone.preview(qr.qr)
        assertEquals(10_050_00, preview.total) // ₦50 minimum fee, like the real defaults
        val (_, receipt) = customerPhone.pay(preview)
        assertEquals(100_000_00 - 10_050_00, customerPhone.state().balance)

        val res = agentPhone.acceptReceipt(receipt, qr)
        assertTrue(res is Result.Ok)
        assertEquals(100_000_00 + 10_030_00, agentPhone.state().balance) // amount + 60% of fee

        val again = agentPhone.acceptReceipt(receipt, qr)
        assertTrue(again is Result.Refused && again.reason.startsWith("ALREADY USED"))
    }

    @Test fun transferArrivesInPracticeBank() {
        agentPhone.transfer("0123456789", 20_000_00)
        agentPhone.transfer("0123456789", 5_000_00)
        val acct = agentPhone.bankAccount("0123456789")!!
        assertEquals(25_000_00, acct.balance)
        assertEquals(2, acct.credits.size)
        assertEquals(100_000_00 - 20_025_00 - 5_010_00, agentPhone.state().balance)
    }

    @Test fun cannotOverspendPracticeMoney() {
        val err = runCatching { agentPhone.transfer("0123456789", 200_000_00) }.exceptionOrNull()
        assertTrue(err?.message!!.startsWith("Not enough practice money"))
    }

    @Test fun realAndPracticeCodesNeverMix() {
        // practice refuses real QR codes and receipts
        assertTrue(runCatching { customerPhone.preview("POSPAY1:abc") }.exceptionOrNull()!!.message!!.contains("REAL"))
        val qr = agentPhone.createRequest(PracticeEngine.KIND_GOODS, 1_000_00)
        assertTrue(agentPhone.acceptReceipt("POSRCPT1.kid.body.sig", qr) is Result.Refused)
        // the real app refuses practice receipts
        val (_, practiceReceipt) = customerPhone.pay(customerPhone.preview(qr.qr))
        val realLedger = OfflineLedger(MemStore())
        assertTrue(realLedger.acceptReceipt(practiceReceipt) is OfflineLedger.Verdict.Rejected)
    }

    @Test fun receiptForAnotherQrIsRefused() {
        val qr1 = agentPhone.createRequest(PracticeEngine.KIND_GOODS, 1_000_00)
        val qr2 = agentPhone.createRequest(PracticeEngine.KIND_GOODS, 1_000_00)
        val (_, r1) = customerPhone.pay(customerPhone.preview(qr1.qr))
        assertTrue(agentPhone.acceptReceipt(r1, qr2) is Result.Refused)
        assertTrue(agentPhone.acceptReceipt(r1, qr1) is Result.Ok)
    }

    @Test fun onePhoneSimulationCreditsOnce() {
        val qr = agentPhone.createRequest(PracticeEngine.KIND_GOODS, 8_000_00)
        agentPhone.simulateCustomerPaid(qr)
        assertEquals(100_000_00 + 7_960_00, agentPhone.state().balance) // minus 0.5% merchant fee
        assertTrue(runCatching { agentPhone.simulateCustomerPaid(qr) }.isFailure)
    }

    @Test fun transferSlipArrivesOnOtherPhoneOnce() {
        val t = agentPhone.transfer("0123456789", 3_000_00)
        val slip = agentPhone.transferSlip(t)
        val acct = customerPhone.receiveTransferSlip(slip)
        assertEquals(3_000_00, acct.balance)
        assertEquals(3_000_00, customerPhone.bankAccount("0123456789")!!.balance)
        assertTrue(runCatching { customerPhone.receiveTransferSlip(slip) }.exceptionOrNull()!!.message!!.startsWith("ALREADY RECEIVED"))
        assertTrue(runCatching { customerPhone.receiveTransferSlip("POSRCPT1.a.b.c") }.isFailure)
    }
}
