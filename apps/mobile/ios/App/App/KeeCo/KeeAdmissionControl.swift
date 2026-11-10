import Foundation

/**
 * Host admission state machine (unified platform design §5.4: "foreground
 * runnable", "background continuing", "system-scheduled" and "recoverable"
 * are four different facts). This control owns only the first two plus
 * shutdown:
 *
 * - `active`: foreground; new trusted work is admitted.
 * - `suspended`: backgrounded; new trusted business work is refused with
 *   `host_suspended` while already-queued work drains.
 * - `shutdown`: terminal (process termination / host close): everything is
 *   refused with `host_shutdown`; storages are closed idempotently.
 *
 * Mobile timers drive only the currently runnable phase; this control makes
 * no scheduling promises and no background-residency claims.
 */
public enum KeeCoAdmissionState: String, Equatable {
  case active
  case suspended
  case shutdown
}

public final class KeeAdmissionControl {
  private let lock = NSLock()
  /// Serializes onTransition callbacks in commit order. Recursive so a
  /// callback may legally inspect `currentState` (which takes `lock`).
  private let notificationLock = NSRecursiveLock()
  private var state: KeeCoAdmissionState = .active

  /** Host-installed hook; invoked off the internal lock on every change. */
  public var onTransition: ((KeeCoAdmissionState) -> Void)?

  public init() {}

  public var currentState: KeeCoAdmissionState {
    lock.lock()
    defer { lock.unlock() }
    return state
  }

  /**
   * Idempotent, legality-checked transition. `shutdown` is terminal: once
   * entered, no state change leaves it (a late background notification must
   * not resurrect a host that already closed its owner database).
   *
   * Race fixed in phase 3: the committed state and the callback to notify
   * are captured UNDER the lock; reading them after unlocking could observe
   * a state a concurrent transition had already replaced (notifying the
   * wrong state, or skipping a notification entirely). Holding
   * `notificationLock` across commit + notification means two concurrent
   * transitions cannot interleave their callbacks out of commit order.
   */
  public func transition(to next: KeeCoAdmissionState) {
    notificationLock.lock()
    lock.lock()
    let previous = state
    switch (state, next) {
    case (_, .shutdown):
      state = .shutdown
    case (.shutdown, _):
      break // terminal
    case (.active, .suspended), (.suspended, .suspended):
      state = .suspended
    case (.suspended, .active), (.active, .active):
      state = .active
    }
    let committedState = state
    let changed = state != previous
    let callback = onTransition
    lock.unlock()
    if changed {
      callback?(committedState)
    }
    notificationLock.unlock()
  }

  /**
   * Conditional transition (phase 4C1R2): like `transition(to:)`, but the
   * commit happens only if the runtime owner's `isStillCurrent` check
   * passes UNDER this control's lock — so a conditional reopen and a
   * concurrent background/terminal close are linearized: neither can
   * interleave between the owner's currency check and the commit. The
   * predicate runs while this control's locks (but never the caller's
   * runtime lock) are held and must not itself transition admission.
   * Returns false when the check refused (no state change, no callback).
   */
  public func transitionIfCurrent(
    to next: KeeCoAdmissionState,
    while isStillCurrent: () -> Bool
  ) -> Bool {
    notificationLock.lock()
    lock.lock()
    guard isStillCurrent() else {
      lock.unlock()
      notificationLock.unlock()
      return false
    }
    let previous = state
    switch (state, next) {
    case (_, .shutdown):
      state = .shutdown
    case (.shutdown, _):
      break // terminal
    case (.active, .suspended), (.suspended, .suspended):
      state = .suspended
    case (.suspended, .active), (.active, .active):
      state = .active
    }
    let committedState = state
    let changed = state != previous
    let callback = onTransition
    lock.unlock()
    if changed {
      callback?(committedState)
    }
    notificationLock.unlock()
    return true
  }

  /**
   * Fails closed unless the host is `active`. Checking under the lock keeps
   * the check ordered against concurrent transitions.
   */
  public func admit() throws {
    lock.lock()
    defer { lock.unlock() }
    switch state {
    case .active:
      return
    case .suspended:
      throw KeeCoHostError(code: .hostSuspended, detail: "background admission is closed")
    case .shutdown:
      throw KeeCoHostError(code: .hostShutdown, detail: "host is shut down")
    }
  }
}
