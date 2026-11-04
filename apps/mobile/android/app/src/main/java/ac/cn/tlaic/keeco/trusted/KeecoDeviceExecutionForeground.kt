package ac.cn.tlaic.keeco.trusted

import android.app.Activity
import android.app.Application
import android.os.Bundle

/** Registered before asynchronous host creation, so a late-created bridge knows the current foreground. */
object KeecoDeviceExecutionForeground : Application.ActivityLifecycleCallbacks {
    @Volatile var resumed = false
        private set
    override fun onActivityResumed(activity: Activity) { resumed = true }
    override fun onActivityPaused(activity: Activity) { resumed = false }
    override fun onActivityCreated(activity: Activity, state: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}
