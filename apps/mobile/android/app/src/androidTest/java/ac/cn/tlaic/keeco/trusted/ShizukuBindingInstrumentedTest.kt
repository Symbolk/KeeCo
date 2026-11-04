package ac.cn.tlaic.keeco.trusted

import ac.cn.tlaic.keeco.MainActivity
import ac.cn.tlaic.keeco.trusted.shizuku.KeecoShizukuClient
import android.content.Context
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import rikka.shizuku.Shizuku

/** Actual Binder/UserService test. Missing prerequisites SKIP; never count a skip as device acceptance. */
@RunWith(AndroidJUnit4::class)
class ShizukuBindingInstrumentedTest {
    @Test fun readsThroughRealShellUserServiceAndDisconnectsLogically() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assumeTrue("Only the isolated acceptance APK may run this test", context.packageName in setOf("ac.cn.tlaic.keeco.acceptance", "ac.cn.tlaic.keeco.acceptance.shizuku") && android.os.Build.VERSION.SDK_INT >= 30)
        assumeTrue("Start shell Shizuku and explicitly grant the acceptance APK first", Shizuku.pingBinder() &&
            Shizuku.getUid() == 2000 && Shizuku.getVersion() >= 13 && Shizuku.checkSelfPermission() == 0)
        ActivityScenario.launch(MainActivity::class.java).use {
            val client = KeecoShizukuClient(context) {}
            try {
                client.control("request-permission")
                waitFor { JSONObject(client.status()).getString("state") == "ready" }
                val epoch = JSONObject(client.status()).getString("incarnation")
                for (query in listOf(JSONObject().put("kind", "system-info"),
                    JSONObject().put("kind", "package-info").put("packages", JSONArray().put(context.packageName)))) {
                    val handle = client.submit(JSONObject().put("operation", "query").put("incarnation", epoch)
                        .put("timeoutMs", 5000).put("query", query).toString())
                    waitFor { client.hasEvents() }
                    val event = JSONObject(JSONArray(client.drain()).getString(0))
                    assertEquals(handle, event.getLong("handle"))
                    assertEquals(event.toString(), "result", event.getString("kind"))
                    assertEquals(query.getString("kind"), event.getJSONObject("value").getString("kind"))
                    if (query.getString("kind") == "package-info") assertTrue(event.getJSONObject("value").getJSONArray("packages").getJSONObject(0).getBoolean("found"))
                }
                val disconnected = JSONObject(client.control("disconnect"))
                assertFalse(disconnected.getBoolean("readQueries"))
                assertFalse(disconnected.getBoolean("stopConfirmed"))
                assertNotEquals(epoch, disconnected.getString("incarnation"))
            } finally { client.close() }
        }
    }
    private fun waitFor(check: () -> Boolean) {
        val deadline = System.nanoTime() + 10_000_000_000L
        while (!check()) { if (System.nanoTime() >= deadline) fail("real Binder deadline exceeded"); Thread.sleep(25) }
    }
}
