package ac.cn.tlaic.keeco.trusted

import ac.cn.tlaic.keeco.MainActivity
import ac.cn.tlaic.keeco.trusted.shizuku.KeecoShizukuClient
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.ParcelFileDescriptor
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.TimeUnit

/** Real lifecycle/Binder fault injection; shell access exists ONLY in this dedicated test APK. */
@RunWith(AndroidJUnit4::class)
class ShizukuLifecycleInstrumentedTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val serviceName = "ac.cn.tlaic.keeco.acceptance.shizuku:keeco_readonly"

    @Test fun backgroundReleasesOwnedProcessAndRequiresExplicitReconnect() = isolated {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            ready()
            val owner = call("owner.current", "null")["ownerId"]
            assertNotNull(owner)
            call("device.execution.permission.request")
            waitFor { call("device.execution.status")["readQueries"] == true }
            call("device.execution.query", "{\"kind\":\"system-info\"}")
            val pid = onlyOwnedPid()
            val started = System.nanoTime()
            scenario.moveToState(Lifecycle.State.CREATED)
            waitFor { ownedProcesses().isEmpty() }
            val releaseMs = (System.nanoTime() - started) / 1_000_000.0
            assertNotEquals(TrustedHostHolder.Readiness.READY, TrustedHostHolder.currentReadiness())
            scenario.moveToState(Lifecycle.State.RESUMED)
            ready()
            assertEquals(false, call("device.execution.status")["readQueries"])
            val refused = TrustedHostHolder.invokeIfHeld("device.execution.query", "{\"kind\":\"system-info\"}")!!.get(15, TimeUnit.SECONDS)
            assertFalse(refused.ok)
            assertEquals(owner, call("owner.current", "null")["ownerId"])
            waitFor { call("device.execution.status")["cleanupPending"] == false }
            call("device.execution.permission.request")
            waitFor { call("device.execution.status")["readQueries"] == true }
            assertEquals("system-info", call("device.execution.query", "{\"kind\":\"system-info\"}")["kind"])
            call("device.execution.disconnect")
            waitFor { ownedProcesses().isEmpty() }
            save("background", JSONObject().put("ownedPid", pid).put("ownedProcessGoneWhileAppAlive", true)
                .put("releaseMs", releaseMs).put("noAutomaticReconnect", true).put("ownerPreserved", true)
                .put("explicitReconnect", true).put("generalPhysicalStopGuarantee", false))
        }
    }

    @Test fun cancelledBlockedBinderDoesNotPublishAndNextQueryWorks() = nativeClient { client ->
        val pid = onlyOwnedPid()
        try {
            signalOwned(pid, "STOP")
            waitFor { ownedProcesses().single()[2].contains('T') }
            val handle = query(client, 5000)
            waitForBinderCall()
            client.cancel(handle)
            val owner = call("owner.current", "null")["ownerId"]
            assertNotNull(owner)
            signalOwned(pid, "CONT")
            // A successful later transaction is a barrier for the cancelled Binder reply.
            val next = query(client, 5000)
            waitFor { client.hasEvents() }
            val events = JSONArray(client.drain())
            save("cancel", JSONObject().put("cancelledHandle", handle).put("nextHandle", next)
                .put("events", events).put("hostResponsive", true).put("physicalCancellation", false))
            assertEquals(events.toString(), 1, events.length())
            val result = JSONObject(events.getString(0))
            assertEquals(next, result.getLong("handle"))
            assertEquals(result.toString(), "result", result.getString("kind"))
        } finally { resumeIfPresent(pid) }
    }

    @Test fun expiredBlockedBinderDoesNotBecomePermissionRevocation() = nativeClient { client ->
        val pid = onlyOwnedPid()
        try {
            signalOwned(pid, "STOP")
            waitFor { ownedProcesses().single()[2].contains('T') }
            val started = System.nanoTime()
            val handle = query(client, 1000)
            waitForBinderCall()
            val owner = call("owner.current", "null")["ownerId"]
            assertNotNull(owner)
            waitFor { client.hasEvents() }
            val timeoutMs = (System.nanoTime() - started) / 1_000_000.0
            val expired = JSONObject(JSONArray(client.drain()).getString(0))
            assertEquals(handle, expired.getLong("handle"))
            assertEquals("error", expired.getString("kind"))
            assertTrue("logical timeout was not bounded: $timeoutMs", timeoutMs < 5000)
            val next = query(client, 5000)
            signalOwned(pid, "CONT")
            waitFor { client.hasEvents() }
            val events = JSONArray(client.drain())
            val status = JSONObject(client.status())
            val grant = moe.shizuku.server.IShizukuService.Stub.asInterface(rikka.shizuku.Shizuku.getBinder()).checkSelfPermission()
            save("timeout", JSONObject().put("timeoutMs", timeoutMs).put("expired", expired)
                .put("events", events).put("status", status).put("freshOsGrant", grant).put("hostResponsive", true))
            assertTrue("OS grant unexpectedly revoked", grant)
            assertEquals(status.toString(), "ready", status.getString("state"))
            assertEquals(1, events.length())
            val result = JSONObject(events.getString(0))
            assertEquals(next, result.getLong("handle"))
            assertEquals(result.toString(), "result", result.getString("kind"))
        } finally { resumeIfPresent(pid) }
    }

    private fun nativeClient(test: (KeecoShizukuClient) -> Unit) = isolated {
        ActivityScenario.launch(MainActivity::class.java).use {
            ready()
            val client = KeecoShizukuClient(context) {}
            try {
                client.control("request-permission")
                waitFor { JSONObject(client.status()).getString("state") == "ready" }
                test(client)
            } finally {
                client.close()
                waitFor { client.isReleased() && ownedProcesses().isEmpty() }
            }
        }
    }
    private fun isolated(test: () -> Unit) {
        assumeTrue("Explicit dedicated-device fault run required", InstrumentationRegistry.getArguments().getString("keecoShizukuLifecycle") == "true")
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku")
        require(context.applicationInfo.flags and ApplicationInfo.FLAG_TEST_ONLY != 0)
        test()
    }
    private fun query(client: KeecoShizukuClient, timeout: Long): Long = client.submit(JSONObject()
        .put("operation", "query").put("incarnation", JSONObject(client.status()).getString("incarnation"))
        .put("timeoutMs", timeout).put("query", JSONObject().put("kind", "system-info")).toString())
    private fun shell(command: String): String = ParcelFileDescriptor.AutoCloseInputStream(
        InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command)
    ).bufferedReader().use { it.readText() }
    private fun ownedProcesses(): List<List<String>> = shell("ps -A -o USER,PID,STAT,NAME").lineSequence()
        .map { it.trim().split(Regex("\\s+")) }.filter { it.size == 4 && it[3] == serviceName }.toList()
    private fun onlyOwnedPid(): Int {
        val process = ownedProcesses().single()
        check(process[0] == "shell") { "unexpected_service_uid" }
        return process[1].toInt().also { require(it > 1) }
    }
    private fun signalOwned(pid: Int, signal: String) {
        require(signal in setOf("STOP", "CONT"))
        check(onlyOwnedPid() == pid) { "owned_service_changed" }
        check(shell("kill -$signal $pid").isBlank())
    }
    private fun resumeIfPresent(pid: Int) {
        if (ownedProcesses().any { it[0] == "shell" && it[1] == pid.toString() }) signalOwned(pid, "CONT")
    }
    private fun waitForBinderCall() = waitFor {
        Thread.getAllStackTraces().values.any { stack -> stack.any {
            it.className.endsWith("IKeecoDeviceExecution\$Stub\$Proxy") && it.methodName == "query"
        } }
    }
    private fun save(name: String, value: JSONObject) = File(context.filesDir, "shizuku-debug-$name.json").writeText(value.toString())
    private fun ready() = waitFor(60_000) { TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
    private fun call(entry: String, payload: String = "{}"): Map<*, *> {
        val result = (TrustedHostHolder.invokeIfHeld(entry, payload) ?: error("host_missing")).get(15, TimeUnit.SECONDS)
        check(result.ok) { "$entry:${result.failureCode}:${result.failureDetail}" }
        return result.result as? Map<*, *> ?: error("result_not_object:$entry")
    }
    private fun waitFor(timeoutMs: Long = 10_000, check: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (!check()) { if (System.nanoTime() >= deadline) fail("real lifecycle/Binder deadline exceeded"); Thread.sleep(50) }
    }
}
