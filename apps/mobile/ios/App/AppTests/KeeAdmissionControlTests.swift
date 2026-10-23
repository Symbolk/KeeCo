import XCTest
@testable import App

final class KeeAdmissionControlTests: XCTestCase {
  func testAdmitsWhileActive() {
    let control = KeeAdmissionControl()
    XCTAssertEqual(control.currentState, .active)
    XCTAssertNoThrow(try control.admit())
  }

  func testSuspendRefusesNewWorkAndResumeReadmits() throws {
    let control = KeeAdmissionControl()
    control.transition(to: .suspended)
    XCTAssertEqual(control.currentState, .suspended)
    XCTAssertThrowsError(try control.admit()) { error in
      XCTAssertEqual(hostErrorCode(error), .hostSuspended)
    }
    control.transition(to: .active)
    XCTAssertNoThrow(try control.admit())
  }

  func testShutdownIsTerminal() throws {
    let control = KeeAdmissionControl()
    control.transition(to: .shutdown)
    XCTAssertThrowsError(try control.admit()) { error in
      XCTAssertEqual(hostErrorCode(error), .hostShutdown)
    }
    // A late background/foreground notification must not resurrect the host.
    control.transition(to: .active)
    control.transition(to: .suspended)
    XCTAssertEqual(control.currentState, .shutdown)
    XCTAssertThrowsError(try control.admit()) { error in
      XCTAssertEqual(hostErrorCode(error), .hostShutdown)
    }
  }

  func testSuspendFromShutdownIsIgnored() {
    let control = KeeAdmissionControl()
    control.transition(to: .shutdown)
    control.transition(to: .suspended)
    XCTAssertEqual(control.currentState, .shutdown)
  }

  func testTransitionsNotifyObserversOnChangeOnly() {
    let control = KeeAdmissionControl()
    var observed: [KeeCoAdmissionState] = []
    control.onTransition = { observed.append($0) }
    control.transition(to: .active) // no change: no notification
    control.transition(to: .suspended)
    control.transition(to: .suspended) // idempotent: no notification
    control.transition(to: .active)
    control.transition(to: .shutdown)
    XCTAssertEqual(observed, [.suspended, .active, .shutdown])
  }

  /**
   * Phase-3 race regression: `transition` used to read the callback and the
   * state AFTER unlocking, so a concurrent transition could replace the
   * state between commit and notification — notifying a stale state or
   * skipping a notification. Under concurrent transitions every notified
   * state must be one the machine actually committed, no notification may
   * repeat its predecessor, and once `shutdown` commits no later
   * notification may claim a resurrected state.
   */
  func testConcurrentTransitionsNotifyCommittedStatesInOrder() {
    let control = KeeAdmissionControl()
    let lock = NSLock()
    var observed: [KeeCoAdmissionState] = []
    control.onTransition = { state in
      lock.lock()
      observed.append(state)
      lock.unlock()
    }
    let group = DispatchGroup()
    let suspendQueue = DispatchQueue(label: "test.suspend", attributes: .concurrent)
    let resumeQueue = DispatchQueue(label: "test.resume", attributes: .concurrent)
    for _ in 0..<50 {
      group.enter()
      suspendQueue.async {
        control.transition(to: .suspended)
        group.leave()
      }
      group.enter()
      resumeQueue.async {
        control.transition(to: .active)
        group.leave()
      }
    }
    group.wait()
    control.transition(to: .shutdown)
    lock.lock()
    let notifications = observed
    lock.unlock()
    // Every notification differs from its predecessor (each reflects a real
    // committed change — with the stale-read bug, duplicates and skips
    // were observable under this exact contention).
    for (index, state) in notifications.enumerated() where index > 0 {
      XCTAssertNotEqual(state, notifications[index - 1], "duplicate notification")
    }
    // Only legal states are ever claimed: the contention phase commits
    // only active/suspended, and the explicitly requested .shutdown — which
    // happens BEFORE the snapshot above — is the FINAL notification.
    for state in notifications.dropLast() {
      XCTAssertTrue(state == .active || state == .suspended)
    }
    XCTAssertEqual(notifications.last, .shutdown, "shutdown must be the final notification")
    XCTAssertEqual(control.currentState, .shutdown)
    // Terminal: late resurrection attempts must neither commit nor notify.
    control.transition(to: .active)
    control.transition(to: .suspended)
    lock.lock()
    let afterResurrection = observed
    lock.unlock()
    XCTAssertEqual(
      afterResurrection.count, notifications.count,
      "no notification may follow shutdown"
    )
    XCTAssertEqual(afterResurrection.last, .shutdown)
    XCTAssertEqual(control.currentState, .shutdown)
  }
}
