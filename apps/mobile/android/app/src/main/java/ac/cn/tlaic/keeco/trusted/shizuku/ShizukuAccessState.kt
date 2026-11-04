package ac.cn.tlaic.keeco.trusted.shizuku

/** Binder-free lifecycle state, extracted so event order can be verified on the JVM. */
internal class ShizukuAccessState(initialForeground: Boolean) {
    var foreground = initialForeground
        private set
    private var request: Int? = null
    private var granted = false
    @Synchronized fun begin(code: Int) { check(foreground); request = code; granted = false }
    @Synchronized fun pending(code: Int): Boolean = request == code
    @Synchronized fun grant(code: Int, allowed: Boolean): Int? {
        if (request != code) return null
        if (!allowed) { disconnect(); return null }
        granted = true
        return if (foreground) code else null
    }
    @Synchronized fun resume(): Int? { foreground = true; return if (granted) request else null }
    @Synchronized fun pause() { foreground = false }
    @Synchronized fun disconnect() { request = null; granted = false }
    @Synchronized fun canBind(code: Int): Boolean = foreground && granted && request == code
    @Synchronized fun bound(code: Int) { if (request == code) disconnect() }
    companion object {
        fun supported(sdk: Int, api: Int, uid: Int, user: Int) = sdk >= 30 && api >= 13 && uid == 2000 && user == 0
    }
}

/** Own release handles survive failed dispatch/IPC; no OS-stop claim is made here. */
internal class ShizukuReleaseLedger<T> {
    private val retained = LinkedHashSet<T>()
    private val active = HashSet<T>()
    @Synchronized fun retain(value: T) { retained.add(value) }
    @Synchronized fun claim(): List<T> = retained.filter { active.add(it) }
    @Synchronized fun finish(value: T, released: Boolean) { active.remove(value); if (released) retained.remove(value) }
    @Synchronized fun isEmpty(): Boolean = retained.isEmpty()
}
