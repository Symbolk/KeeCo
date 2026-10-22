package ac.cn.tlaic.keeco.trusted

import android.content.Context
import java.io.File
import java.security.KeyStore

/**
 * Instrumentation-only cleanup for the SCOPED test alias namespace
 * ("keeco.trusted.v1.test"). The production class deliberately exposes no
 * destructive wipe; this fixture is androidTest source, never shipped.
 */
object KeystoreTestFixtures {

    fun wipeTestNamespace(context: Context) {
        val alias = "keeco.trusted.v1.test"
        File(context.filesDir, "secure-storage/$alias").deleteRecursively()
        try {
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(alias)
        } catch (_: Exception) {
            // Keystore entry cleanup is best-effort; envelopes are gone.
        }
    }
}
