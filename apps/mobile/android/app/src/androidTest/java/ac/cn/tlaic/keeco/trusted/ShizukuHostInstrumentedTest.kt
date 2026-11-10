package ac.cn.tlaic.keeco.trusted

import ac.cn.tlaic.keeco.MainActivity
import android.content.Context
import android.content.pm.ApplicationInfo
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

/** Real host, original owner/application authority and real Binder. No model or simulated service. */
@RunWith(AndroidJUnit4::class)
class ShizukuHostInstrumentedTest {
    @Test fun authorizesAndQueriesThroughOriginalHost() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val args = InstrumentationRegistry.getArguments()
        assumeTrue("Explicit interactive run required", args.getString("keecoShizukuInteractive") == "true")
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku")
        require(context.applicationInfo.flags and ApplicationInfo.FLAG_TEST_ONLY != 0)
        val serial = args.getString("keecoDeviceSerial") ?: error("device_serial_required")
        require(serial.matches(Regex("[A-Za-z0-9._:-]{1,128}")))
        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor(60_000) {
                check(TrustedHostHolder.currentReadiness() != TrustedHostHolder.Readiness.FAILED) {
                    "host_failed:${TrustedHostHolder.currentReadinessDetail()}"
                }
                TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY
            }
            val db = TrustedHostHolder.databaseFile(context).canonicalFile
            require(db.isFile && db == File(context.filesDir, "trusted/keeco-identity.sqlite").canonicalFile)
            val attachments = File(db.path + ".attachments").canonicalFile
            require(attachments.mkdirs() || attachments.isDirectory)
            val marker = JSONObject().put("caseId", "shizuku-step2").put("packageName", context.packageName)
                .put("serial", serial).put("dedicatedDevice", true).put("isolationMode", "private-test-package")
                .put("dataDirectory", db.parentFile!!.relativeTo(context.dataDir.canonicalFile).path)
                .put("attachmentDirectory", attachments.relativeTo(context.dataDir.canonicalFile).path)
            File(context.filesDir, "keeco-device-execution-isolation.json").writeText(marker.toString())
            val owner = call("owner.current", "null")["ownerId"]
            require(owner is String && owner.isNotEmpty())
            call("device.execution.permission.request")
            // The person approves/denies the actual Shizuku dialog. Never pm-grant it.
            waitFor(180_000) {
                if (TrustedHostHolder.currentReadiness() != TrustedHostHolder.Readiness.READY) false
                else try { call("device.execution.status")["readQueries"] == true } catch (_: Exception) { false }
            }
            val timings = JSONArray()
            repeat(10) {
                val started = System.nanoTime()
                val result = call("device.execution.query", "{\"kind\":\"system-info\"}")
                timings.put((System.nanoTime() - started) / 1_000_000.0)
                assertEquals("system-info", result["kind"])
                assertEquals(android.os.Build.VERSION.SDK_INT, (result["sdk"] as Number).toInt())
            }
            val packages = call("device.execution.query", JSONObject().put("kind", "package-info")
                .put("packages", JSONArray().put(context.packageName)).toString())
            val packageInfo = (packages["packages"] as List<*>).single() as Map<*, *>
            assertEquals(context.packageName, packageInfo["packageName"])
            assertEquals(true, packageInfo["found"])
            val disconnected = call("device.execution.disconnect")
            assertEquals(false, disconnected["readQueries"])
            assertEquals(false, disconnected["stopConfirmed"])
            assertEquals(owner, call("owner.current", "null")["ownerId"])
            File(context.filesDir, "shizuku-host-result.json").writeText(JSONObject()
                .put("realBinderQueries", true).put("originalOwnerPreserved", true)
                .put("systemQueryMs", timings).put("sampleCount", 10)
                .put("physicalStopConfirmed", false).put("performanceGate", "unmeasured").toString())
        }
    }
    @Test fun serviceDeathRejectsOldQueriesAndExplicitReconnectRecovers() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assumeTrue("Coordinated real service-loss run required", InstrumentationRegistry.getArguments().getString("keecoShizukuServiceLoss") == "true")
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku")
        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor(60_000) { TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
            val owner = call("owner.current", "null")["ownerId"]
            call("device.execution.permission.request")
            waitFor(10_000) { call("device.execution.status")["readQueries"] == true }
            call("device.execution.query", "{\"kind\":\"system-info\"}")
            File(context.filesDir, "shizuku-recovery-stage.json").writeText("{\"stage\":\"awaiting-owned-service-death\"}")
            // The external test controller kills only this test package's shell UserService, not Shizuku.
            waitFor(120_000) { call("device.execution.status")["readQueries"] == false }
            val denied = (TrustedHostHolder.invokeIfHeld("device.execution.query", "{\"kind\":\"system-info\"}") ?: error("host_missing")).get(15, TimeUnit.SECONDS)
            assertFalse("lost Binder must refuse", denied.ok)
            assertEquals(owner, call("owner.current", "null")["ownerId"])
            waitFor(10_000) { call("device.execution.status")["cleanupPending"] == false }
            call("device.execution.permission.request")
            waitFor(10_000) { call("device.execution.status")["readQueries"] == true }
            assertEquals("system-info", call("device.execution.query", "{\"kind\":\"system-info\"}")["kind"])
            call("device.execution.disconnect")
            File(context.filesDir, "shizuku-recovery-result.json").writeText("{\"realBinderDeathObserved\":true,\"queryRefused\":true,\"explicitReconnect\":true,\"ownerPreserved\":true}")
        }
    }

    @Test fun revokedOsGrantRefusesQueriesButKeepsOriginalOwnerAvailable() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assumeTrue("Manual revocation run required", InstrumentationRegistry.getArguments().getString("keecoShizukuRevoked") == "true")
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku")
        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor(60_000) { TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
            val owner = call("owner.current", "null")["ownerId"]
            assertNotNull(owner)
            assertFalse(moe.shizuku.server.IShizukuService.Stub.asInterface(rikka.shizuku.Shizuku.getBinder()).checkSelfPermission())
            waitFor(10_000) { call("device.execution.status")["state"] == "permission-required" }
            val denied = (TrustedHostHolder.invokeIfHeld("device.execution.query", "{\"kind\":\"system-info\"}") ?: error("host_missing")).get(15, TimeUnit.SECONDS)
            assertFalse("revoked OS permission must refuse", denied.ok)
            assertEquals(owner, call("owner.current", "null")["ownerId"])
            File(context.filesDir, "shizuku-revoked-result.json").writeText("{\"freshOsGrantDenied\":true,\"queryRefused\":true,\"ownerPreserved\":true}")
        }
    }
    private fun call(entry: String, payload: String = "{}"): Map<*, *> {
        val result = (TrustedHostHolder.invokeIfHeld(entry, payload) ?: error("host_missing")).get(15, TimeUnit.SECONDS)
        check(result.ok) { "$entry:${result.failureCode}:${result.failureDetail}" }
        return result.result as? Map<*, *> ?: error("result_not_object:$entry")
    }
    private fun waitFor(timeoutMs: Long, check: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (!check()) { if (System.nanoTime() >= deadline) fail("real host/Binder deadline exceeded"); Thread.sleep(100) }
    }
}
