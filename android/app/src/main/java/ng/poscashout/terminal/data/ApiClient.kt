package ng.poscashout.terminal.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import ng.poscashout.terminal.BuildConfig
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Thrown for an error response from the server (4xx/5xx with a JSON body). */
class ApiException(val status: Int, val code: String, override val message: String) : Exception(message)

/** Thrown when the server could not be reached or the answer was lost (timeout, no internet). */
class NetworkException(cause: Throwable) : Exception("Can't reach the server. Your Wi-Fi may be fine: the POS Pay server is not online yet, so accounts can't be created. Use Practice mode for now.", cause)

class ApiClient(private val store: SecureStore) {
    val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    var onUnauthorized: () -> Unit = {}

    // ---- auth --------------------------------------------------------------------
    suspend fun loginAgent(phone: String, password: String): LoginResponse =
        post("auth/login", json.encodeToString(LoginRequest(phone, password, TerminalCreds(store.serial!!, store.deviceSecret!!))), auth = false)

    suspend fun loginCustomer(phone: String, password: String): LoginResponse =
        post("auth/login", json.encodeToString(LoginRequest(phone, password)), auth = false)

    suspend fun register(r: RegisterRequest) {
        post<Unit>("auth/register", json.encodeToString(r), auth = false)
    }

    suspend fun logout() {
        runCatching { post<Unit>("auth/logout", "{}") }
    }

    // ---- agent -------------------------------------------------------------------
    suspend fun offlineProfile(): OfflineProfile = get("agent/offline-profile")
    suspend fun agentPayments(): List<AgentPaymentRow> = get("agent/payments")
    suspend fun wallet(): WalletSummary = get("wallet")
    suspend fun findCustomer(phone: String): CustomerLookup = get("agent/customers/lookup?phone=${phone.filter(Char::isDigit)}")
    suspend fun cashIn(phone: String, amount: Long, pin: String, idempotencyKey: String): CashinReceipt =
        post("agent/cashins", json.encodeToString(CashinRequest(phone, amount, pin)), idempotencyKey = idempotencyKey)

    // ---- customer ----------------------------------------------------------------
    suspend fun previewPayment(qr: String): PaymentPreview = post("payments/preview", json.encodeToString(QrBody(qr)))

    /** idempotencyKey must stay the same when retrying one payment, so a retry never charges twice. */
    suspend fun pay(qr: String, pin: String, idempotencyKey: String = UUID.randomUUID().toString()): PaymentReceipt =
        post("payments", json.encodeToString(PayRequest(qr, pin)), idempotencyKey = idempotencyKey)

    suspend fun payments(): List<PaymentReceipt> = get("payments")
    suspend fun history(): WalletHistory = get("wallet/transactions?limit=30")

    // ---- plumbing ----------------------------------------------------------------
    private suspend inline fun <reified T> get(path: String): T = send(Request.Builder().url(url(path)).get(), auth = true)

    private suspend inline fun <reified T> post(path: String, body: String, auth: Boolean = true, idempotencyKey: String? = null): T {
        val b = Request.Builder().url(url(path)).post(body.toRequestBody(JSON))
        if (idempotencyKey != null) b.header("Idempotency-Key", idempotencyKey)
        return send(b, auth)
    }

    private fun url(path: String): String {
        val base = store.apiUrl
        require(base.startsWith("https://") || BuildConfig.ALLOW_CLEARTEXT) { "Server URL must start with https://" }
        return base + path
    }

    private suspend inline fun <reified T> send(builder: Request.Builder, auth: Boolean): T = withContext(Dispatchers.IO) {
        if (auth) store.token?.let { builder.header("Authorization", "Bearer $it") }
        builder.header("Accept", "application/json")
        val response = try {
            http.newCall(builder.build()).execute()
        } catch (e: IOException) {
            throw NetworkException(e)
        }
        response.use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                if (res.code == 401 && auth) onUnauthorized()
                val err = runCatching { json.decodeFromString<ApiErrorBody>(text).error }.getOrNull()
                throw ApiException(res.code, err?.code ?: "HTTP_${res.code}", err?.message ?: "Server error (${res.code})")
            }
            if (T::class == Unit::class) Unit as T else json.decodeFromString<T>(text)
        }
    }

    private companion object {
        val JSON = "application/json".toMediaType()
    }
}

