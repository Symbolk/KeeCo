package ac.cn.tlaic.keeco.trusted

import ac.cn.tlaic.keeco.MainActivity
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.SystemClock
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.TimeUnit

/** Real foreground service + real Shizuku endpoint; no model and no simulated Binder. */
@RunWith(AndroidJUnit4::class)
class DeviceExecutionWindowInstrumentedTest {
    @Test fun backgroundKeepsOnlyBoundDeviceLaneAndNotificationStopClosesEndpoint() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("keecoDeviceWindow") == "true")
        val context = ApplicationProvider.getApplicationContext<Context>()
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku" &&
            context.applicationInfo.flags and ApplicationInfo.FLAG_TEST_ONLY != 0)
        val returnMarker = File(context.filesDir, "device-window-await-foreground.json")
        returnMarker.delete()
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitFor(60000) { TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
            val owner = call("owner.current", "null")["ownerId"]
            call("device.execution.permission.request")
            waitFor(180000) { try { call("device.execution.status")["readQueries"] == true } catch (_: Exception) { false } }
            // Persist the actual preflight boundaries before an entry's public error is redacted.
            // This stays in the isolated test package; it neither grants nor bypasses authority.
            val notificationsBeforeOpen = context.getSystemService(NotificationManager::class.java)
            File(context.filesDir, "device-window-preflight.json").writeText(JSONObject()
                .put("notificationsEnabled", notificationsBeforeOpen.areNotificationsEnabled())
                .put("channelImportance", notificationsBeforeOpen.getNotificationChannel(KeecoDeviceExecutionWindow.CHANNEL)?.importance ?: JSONObject.NULL)
                .put("nativeDescription", nativeDescription())
                .put("status", JSONObject(call("device.execution.status")))
                .put("description", JSONObject(call("device.execution.describe")))
                .toString())
            val opened = call("device.execution.open", JSONObject().put("appRef", context.packageName).toString())
            check(opened["binding"] != null) { "device_open_not_ready:$opened" }
            try {
                assertTrue(KeecoDeviceExecutionWindow.active())
                val notifications = context.getSystemService(NotificationManager::class.java)
                assertTrue(notifications.activeNotifications.any { it.id == KeecoDeviceExecutionWindow.NOTIFICATION })
                val oldStop = notifications.activeNotifications.single { it.id == KeecoDeviceExecutionWindow.NOTIFICATION }.notification.actions.single().actionIntent
                assertEquals("closed", call("device.execution.close", JSONObject().put("resourceId", opened["resourceId"]).toString())["status"])
                val next = call("device.execution.open", JSONObject().put("appRef", context.packageName).toString())
                check(next["binding"] != null) { "second_device_open_not_ready:$next" }
                oldStop.send()
                scenario.moveToState(Lifecycle.State.CREATED)
                assertNotEquals(TrustedHostHolder.Readiness.READY, TrustedHostHolder.currentReadiness())
                val refused = TrustedHostHolder.invokeIfHeld("owner.current", "null")!!.get(10, TimeUnit.SECONDS)
                assertFalse(refused.ok)
                assertEquals("trusted_admission_suspended", refused.failureCode)
                val query = TrustedHostHolder.invokeIfHeld("device.execution.query", "{\"kind\":\"system-info\"}")!!.get(10, TimeUnit.SECONDS)
                assertFalse(query.ok)
                val start = SystemClock.elapsedRealtime()
                while (SystemClock.elapsedRealtime() - start < 17000) {
                    assertTrue("window expired before original-authority renewal", KeecoDeviceExecutionWindow.active())
                    Thread.sleep(250)
                }
                assertEquals("ready", call("device.execution.status")["state"])
                val notification = notifications.activeNotifications.single { it.id == KeecoDeviceExecutionWindow.NOTIFICATION }
                // Dispatch the exact OS notification action. This does not claim a human tap was tested.
                notification.notification.actions.single().actionIntent.send()
                waitFor(10000) { !KeecoDeviceExecutionWindow.pending() }
                assertFalse(KeecoDeviceExecutionWindow.active())
                // The external acceptance coordinator explicitly opens only this fixture's launcher.
                // A background ActivityScenario state request is not a user's foreground launch.
                returnMarker.writeText(JSONObject().put("resourceId", next["resourceId"]).put("awaitingForeground", true).toString())
                waitFor(60000) { scenario.state == Lifecycle.State.RESUMED && TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
                assertEquals(owner, call("owner.current", "null")["ownerId"])
                assertEquals(false, call("device.execution.status")["readQueries"])
                call("device.execution.permission.request")
                waitFor(10000) { call("device.execution.status")["readQueries"] == true }
                assertEquals("system-info", call("device.execution.query", "{\"kind\":\"system-info\"}")["kind"])
                val reopened = call("device.execution.open", JSONObject().put("appRef", context.packageName).toString())
                check(reopened["binding"] != null) { "stopped_resource_not_released:$reopened" }
                assertEquals("closed", call("device.execution.close", JSONObject().put("resourceId", reopened["resourceId"]).toString())["status"])
                call("device.execution.disconnect")
                File(context.filesDir, "device-window-result.json").writeText(JSONObject()
                    .put("backgroundUiAdmissionRefused", true).put("queryAdmissionRefused", true)
                    .put("originalAuthorityRenewedBeyond15s", true).put("notificationActionDispatched", true)
                    .put("previousWindowStopCannotStopNextWindow", true)
                    .put("ownedBinderDeathObserved", true).put("ownerPreserved", true)
                    .put("noAutomaticReconnect", true).put("explicitReconnect", true).put("oldResourcesReleased", true)
                    .put("generalPhysicalStopGuarantee", false).toString())
            } finally { returnMarker.delete(); KeecoDeviceExecutionWindow.stop() }
        }
    }
    private fun nativeDescription(): JSONObject {
        // Read the existing facility's synchronized description, never instantiate another endpoint.
        val holder = TrustedHostHolder::class.java.getDeclaredField("held").apply { isAccessible = true }
            .get(TrustedHostHolder) as java.util.concurrent.atomic.AtomicReference<*>
        val held = holder.get()!!
        val host = held.javaClass.getDeclaredField("host").apply { isAccessible = true }.get(held) as TrustedHost
        val facility = TrustedQuickJsEngine::class.java.getDeclaredField("deviceExecution").apply { isAccessible = true }
            .get(host.engine) as ac.cn.tlaic.keeco.trusted.shizuku.KeecoShizukuClient
        return JSONObject(facility.describe())
    }
    private fun call(entry: String, payload: String = "{}"): Map<*, *> {
        val result = TrustedHostHolder.invokeIfHeld(entry, payload)!!.get(20, TimeUnit.SECONDS)
        check(result.ok) { "$entry:${result.failureCode}:${result.failureDetail}" }
        return result.result as Map<*, *>
    }
    private fun waitFor(timeout: Long, check: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + timeout
        while (!check()) { if (SystemClock.elapsedRealtime() >= end) fail("device_window_deadline"); Thread.sleep(100) }
    }
}
