package ac.cn.tlaic.keeco

import android.accessibilityservice.AccessibilityService
import android.os.SystemClock
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Requires a dedicated emulator or the separate acceptance app. No model or private content reads. */
@RunWith(AndroidJUnit4::class)
class DeviceFacilitiesInstrumentedTest {
    private fun awaitCondition(check: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 15000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (check()) return
            SystemClock.sleep(100)
        }
        assertTrue("Native UI did not converge", check())
    }

    @Test
    fun systemPickersAndCalendarConfirmationCanBeCancelled() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("isolatedDevice") == "1")
        val targetPackage = InstrumentationRegistry.getInstrumentation().targetContext.packageName
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val native = KeecoDeviceFacilities()
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            try {
                for (action in listOf("media.pick", "file.pick", "contact.pick", "calendar.list")) {
                    awaitCondition { scenario.state == Lifecycle.State.RESUMED }
                    val input = JSONObject()
                    if (action == "calendar.list") input.put("startMs", 1793174400000L).put("endMs", 1793178000000L)
                    val started = JSONObject(native.call("start", JSONObject().put("action", action).put("input", input).toString()))
                    val id = started.getInt("value")
                    val payload = JSONObject().put("id", id).toString()
                    if (action == "calendar.list") {
                        awaitCondition { automation.rootInActiveWindow?.findAccessibilityNodeInfosByText("查询手机日历")?.isNotEmpty() == true }
                    } else {
                        awaitCondition {
                            val name = automation.rootInActiveWindow?.packageName?.toString()
                            name != null && name != targetPackage
                        }
                    }
                    assertEquals("pending", JSONObject(native.call("poll", payload)).getJSONObject("value").getString("status"))
                    // Close the actual system UI, including optional first-use tips.
                    repeat(4) {
                        if (JSONObject(native.call("poll", payload)).getJSONObject("value").optString("status") == "pending") {
                            automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
                            SystemClock.sleep(400)
                        }
                    }
                    awaitCondition { JSONObject(native.call("poll", payload)).getJSONObject("value").optString("status") == "cancelled" }
                    native.call("release", payload)
                    assertTrue(JSONObject(native.call("poll", payload)).has("error"))
                }
            } finally {
                native.call("close", "{}")
            }
        }
    }
}
