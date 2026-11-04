package ac.cn.tlaic.keeco.trusted

import ac.cn.tlaic.keeco.MainActivity
import android.content.Context
import android.content.pm.ApplicationInfo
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

/** Product Binder capture and original attachment owner; instrumentation never takes the screenshot. */
@RunWith(AndroidJUnit4::class)
class DeviceExecutionMediaInstrumentedTest {
    @Test fun secureWindowIsRefusedAndOwnerRemainsAvailable() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("keecoDeviceMedia") == "true")
        val context = ApplicationProvider.getApplicationContext<Context>()
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku" &&
            context.applicationInfo.flags and ApplicationInfo.FLAG_TEST_ONLY != 0)
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitFor(60000) { TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
            val owner = call("owner.current", "null")["ownerId"]
            call("device.execution.permission.request")
            waitFor(180000) { try { call("device.execution.status")["readQueries"] == true } catch (_: Exception) { false } }
            val opened = call("device.execution.open", JSONObject().put("appRef", context.packageName).toString())
            check(opened["binding"] != null) { "device_open_not_ready:$opened" }
            val resource = opened["resourceId"] as String
            val payload = JSONObject().put("resourceId", resource).put("request",
                JSONObject().put("modes", org.json.JSONArray().put("image")).put("imageLongEdgePx", 800)).toString()
            try {
                assertTrue((call("device.execution.observe", payload)["parts"] as List<*>).isNotEmpty())
                val drawn = java.util.concurrent.CountDownLatch(1)
                scenario.onActivity { activity ->
                    activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                    activity.window.decorView.postOnAnimation { activity.window.decorView.postOnAnimation { drawn.countDown() } }
                }
                assertTrue(drawn.await(5, TimeUnit.SECONDS))
                val refused = TrustedHostHolder.invokeIfHeld("device.execution.observe", payload)!!.get(20, TimeUnit.SECONDS)
                assertFalse("secure content must not produce a successful observation", refused.ok)
                assertEquals(owner, call("owner.current", "null")["ownerId"])
                File(context.filesDir, "device-media-secure-result.json").writeText(JSONObject()
                    .put("baselineCaptured", true).put("secureObservationRefused", !refused.ok)
                    .put("failureCode", refused.failureCode).put("ownerPreserved", true).toString())
            } finally {
                scenario.onActivity { it.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE) }
                val closed = call("device.execution.close", JSONObject().put("resourceId", resource).toString())
                assertEquals("closed", closed["status"])
            }
        }
    }

    @Test fun capturesOwnAppThroughOriginalHostAndPublishesOwnedAttachment() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("keecoDeviceMedia") == "true")
        val context = ApplicationProvider.getApplicationContext<Context>()
        require(context.packageName == "ac.cn.tlaic.keeco.acceptance.shizuku")
        require(context.applicationInfo.flags and ApplicationInfo.FLAG_TEST_ONLY != 0)
        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor(60000) { TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY }
            val owner = call("owner.current", "null")["ownerId"]
            call("device.execution.permission.request")
            waitFor(180000) { try { call("device.execution.status")["readQueries"] == true } catch (_: Exception) { false } }
            val opened = call("device.execution.open", JSONObject().put("appRef", context.packageName).toString())
            check(opened["binding"] != null) { "device_open_not_ready:$opened" }
            val resource = opened["resourceId"] as? String ?: error("resource_missing:$opened")
            try {
                val observation = call("device.execution.observe", JSONObject().put("resourceId", resource)
                    .put("request", JSONObject().put("modes", org.json.JSONArray().put("image")).put("imageLongEdgePx", 800)).toString())
                val part = (observation["parts"] as List<*>).single() as Map<*, *>
                assertEquals("image", part["mode"])
                assertTrue((part["byteSize"] as Number).toInt() in 1..786432)
                assertNotNull(part["attachmentRef"])
                val read = call("attachment.read.open", JSONObject().put("id", part["attachmentRef"]).toString())
                val bytes = java.io.ByteArrayOutputStream()
                try {
                    var offset = 0
                    do {
                        val chunk = call("attachment.read", JSONObject().put("readId", read["readId"]).put("offset", offset).toString())
                        val data = android.util.Base64.decode(chunk["data"] as String, android.util.Base64.DEFAULT)
                        check(bytes.size() + data.size <= 786432) { "image_limit_exceeded" }
                        bytes.write(data)
                        offset = (chunk["nextOffset"] as Number).toInt()
                    } while (chunk["done"] != true)
                } finally { call("attachment.read.close", JSONObject().put("readId", read["readId"]).toString()) }
                val encoded = bytes.toByteArray()
                assertEquals((part["byteSize"] as Number).toInt(), encoded.size)
                val bitmap = android.graphics.BitmapFactory.decodeByteArray(encoded, 0, encoded.size) ?: error("not_a_decodable_image")
                try {
                    assertEquals((part["widthPx"] as Number).toInt(), bitmap.width)
                    assertEquals((part["heightPx"] as Number).toInt(), bitmap.height)
                } finally { bitmap.recycle() }
                File(context.filesDir, "device-media-frame.jpg").writeBytes(encoded)
                assertEquals(owner, call("owner.current", "null")["ownerId"])
                File(context.filesDir, "device-media-result.json").writeText(JSONObject(observation).toString())
            } finally { call("device.execution.close", JSONObject().put("resourceId", resource).toString()) }
        }
    }
    private fun call(entry: String, payload: String = "{}"): Map<*, *> {
        val result = (TrustedHostHolder.invokeIfHeld(entry, payload) ?: error("host_missing")).get(20, TimeUnit.SECONDS)
        check(result.ok) { "$entry:${result.failureCode}:${result.failureDetail}" }
        return result.result as? Map<*, *> ?: error("result_not_object:$entry")
    }
    private fun waitFor(timeout: Long, check: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeout)
        while (!check()) { if (System.nanoTime() > end) fail("device_media_deadline"); Thread.sleep(100) }
    }
}
