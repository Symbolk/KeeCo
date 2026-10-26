package ac.cn.tlaic.keeco

/** Document-bound completed snapshots retain only cleanup bound to their original realm. */
internal class NativeResultTransferFrames {
    private data class Binding(val callId: String, val generation: Long, val release: () -> Unit)
    private val records = linkedMapOf<String, Binding>()
    private var current = 0L
    @Synchronized fun advance(generation: Long) {
        current = generation
        val retired = records.values.toList(); records.clear()
        retired.forEach { it.release() }
    }
    @Synchronized fun observe(generation: Long, id: String, callId: String, release: () -> Unit): Boolean {
        if (generation != current) { release(); return false }
        if (records.size >= 64 && !records.containsKey(id)) {
            val first = records.entries.first(); records.remove(first.key); first.value.release()
        }
        records[id] = Binding(callId, generation, release)
        return true
    }
    @Synchronized fun forget(id: String, callId: String) {
        if (records[id]?.callId == callId) records.remove(id)
    }
    @Synchronized fun abandon(id: String, callId: String) {
        val record = records[id]?.takeIf { it.callId == callId } ?: return
        records.remove(id); record.release()
    }
}
