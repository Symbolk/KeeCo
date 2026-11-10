package ac.cn.tlaic.keeco

import android.app.Application
import ac.cn.tlaic.keeco.trusted.TrustedHostHolder

/**
 * KeeCo application: owns the process-lifetime trusted host.
 *
 * On create, the asynchronous lifecycle coordinator inside
 * [TrustedHostHolder] bootstraps the ONE trusted host and the SAME shared
 * default account entirely off the UI thread (serialized on the
 * coordinator's own executor). The outcome is recorded truthfully in
 * [TrustedHostHolder.currentReadiness]:
 *  - NOT_READY while the bootstrap is in flight;
 *  - READY once initialize + local owner bootstrap settled OK;
 *  - FAILED (with a typed code, never payload data) if either refused —
 *    the UI surfaces this instead of pretending an identity exists.
 *
 * Activity recreation, background/foreground transitions and
 * finish/relaunch in the same process do NOT restart the bootstrap from
 * scratch: the coordinator resumes and revalidates the same host, and the
 * persisted identity (the bundle's own SQLite file) keeps the same default
 * account across process death as well.
 */
class KeeCoApplication : Application() {

    override fun attachBaseContext(base: android.content.Context) {
        // This adapter supports shell Shizuku only, not automatic Sui/root attachment.
        rikka.shizuku.ShizukuProvider.disableAutomaticSuiInitialization()
        super.attachBaseContext(base)
    }

    override fun onCreate() {
        super.onCreate()
        registerActivityLifecycleCallbacks(ac.cn.tlaic.keeco.trusted.KeecoDeviceExecutionForeground)
        TrustedHostHolder.requestStart(this)
    }
}
