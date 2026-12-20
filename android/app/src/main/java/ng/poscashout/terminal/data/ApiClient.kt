package ng.poscashout.terminal.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.encodeToString
import ng.poscashout.terminal.BuildConfig
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Thrown for an error response from the server (4xx/5xx with a JSON body). */
class ApiException(val status: Int, val code: String, override val message: String) : Exception(message)

/** Thrown when the request may or may not have reached the server (timeout, dropped connection). */
class NetworkException(cause: Throwable) : Exception("No connection to the server. Check the network and try again.", cause)

class ApiClient(private val store: SecureStore) {
    val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    /** Called when the server says the session is no longer valid. */
    var onUnauthorized: () -> Unit = {}

    suspend fun login(phone: String, password: String): LoginResponse {
        val body = LoginRequest(phone, password, TerminalCreds(store.serial!!, store.deviceSecret!!))
        return post("auth/login", json.encodeToString(body), auth = false)
    }

    suspend fun logout() {
        runCatching { post<Unit>("auth/logout", "{}") }
    }

    suspend fun summary(): AgentSummary = get("agent/summary")
    suspend fun transactions(): List<AgentTxn> = get("agent/transactions?limit=50")

    suspend fun lookupByQr(qr: String): CashoutPreview = post("agent/cashouts/lookup", json.encodeToString(LookupByQr(qr)))
    suspend fun lookupByCode(phone: String, code: String): CashoutPreview =
        post("agent/cashouts/lookup", json.encodeToString(LookupByCode(phone, code)))

    /** Idempotent on the server for this terminal, so it is safe to call again after a network failure. */
    suspend fun completeCashout(id: String, code: String): CashoutReceipt =
        post("agent/cashouts/$id/complete", json.encodeToString(CompleteRequest(code)))

    suspend fun findCustomer(phone: String): CustomerLookup = get("agent/customers/lookup?phone=${phone.filter(Char::isDigit)}")

    /** idempotencyKey must stay the same across retries of one deposit, so a retry never credits twice. */
    suspend fun cashIn(phone: String, amount: Long, pin: String, idempotencyKey: String): CashinReceipt =
        post("agent/cashins", json.encodeToString(CashinRequest(phone, amount, pin)), idempotencyKey = idempotencyKey)

    // ---- plumbing ----------------------------------------------------------

    private suspend inline fun <reified T> get(path: String): T = send(Request.Builder().url(url(path)).get(), auth = true)

    private suspend inline fun <reified T> post(path: String, body: String, auth: Boolean = true, idempotencyKey: String? = null): T {
        val b = Request.Builder().url(url(path)).post(body.toRequestBody(JSON))
        if (idempotencyKey != null) b.header("Idempotency-Key", idempotencyKey)
        return send(b, auth)
    }

    private fun url(path: String): String {
        val base = store.apiUrl
        require(base.startsWith("https://") || BuildConfig.ALLOW_CLEARTEXT) { "API URL must use https" }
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
