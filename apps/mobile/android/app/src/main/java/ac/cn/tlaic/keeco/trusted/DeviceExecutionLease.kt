package ac.cn.tlaic.keeco.trusted

/** A monotonic mirror of a trusted execution binding, never a business grant store. */
internal class DeviceExecutionLease(private val binding: String, startedAt: Long) {
    private val windowEnd = startedAt + 120_000
    private var expiresAt = minOf(windowEnd, startedAt + 15_000)
    private var fence = 0L
    private var stopped = false
    init { require(binding.isNotBlank() && startedAt >= 0 && windowEnd > startedAt) }
    @Synchronized fun valid(expectedBinding: String, now: Long): Boolean =
        !stopped && expectedBinding == binding && now >= 0 && now < expiresAt && now < windowEnd
    @Synchronized fun renew(expectedBinding: String, nextFence: Long, now: Long) {
        require(expectedBinding == binding && nextFence >= fence) { "stale_execution_binding" }
        check(valid(expectedBinding, now)) { "execution_window_expired" }
        fence = nextFence
        expiresAt = minOf(windowEnd, now + 15_000)
    }
    @Synchronized fun stop() { stopped = true }
}
