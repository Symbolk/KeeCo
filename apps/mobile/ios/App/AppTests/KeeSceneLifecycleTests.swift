import UIKit
import XCTest
@testable import App

/**
 * Phase-3D wiring tests for the REAL scene lifecycle.
 *
 * With a scene manifest declared (single scene, `AppInfo.plist`), UIKit
 * delivers background/foreground through `UISceneDelegate` — the
 * application-level equivalents are never called and are deliberately
 * absent from `AppDelegate`. These tests pin that the scene delegate
 * implements exactly the real UISceneDelegate callbacks and forwards them
 * to the host lifecycle surface (an injected recorder stands in for
 * `KeeCoAppHost`, so no production container or storage is touched). They
 * verify the WIRING; the runtime's own behavior is covered separately by
 * the runtime lifecycle tests.
 *
 * The configuration test additionally proves the test scheme really builds
 * the isolated NativeTests host: if the AppTests target ever compiles
 * without `KEECO_NATIVE_TEST_HOST`, tests would silently run inside a
 * production configuration and this fails loudly instead.
 */
final class KeeSceneLifecycleTests: XCTestCase {
  /** Records forwarded transitions; thread-safe, no UIKit dependency. */
  private final class RecordingLifecycle: KeeCoHostLifecycle {
    let lock = NSLock()
    private var events: [String] = []

    func suspendForBackground(
      deadline: TimeInterval,
      completion: ((KeeTrustedRuntime.DrainOutcome) -> Void)?
    ) {
      lock.lock()
      events.append("suspend(\(deadline))")
      lock.unlock()
      if let completion {
        DispatchQueue.main.async { completion(.drained) }
      }
    }

    func resumeFromBackground() {
      lock.lock()
      events.append("resume")
      lock.unlock()
    }

    func shutdown(completion: ((KeeTrustedRuntime.ShutdownOutcome) -> Void)?) {
      lock.lock()
      events.append("shutdown")
      lock.unlock()
      if let completion {
        DispatchQueue.main.async { completion(.closed) }
      }
    }

    var recorded: [String] {
      lock.lock()
      defer { lock.unlock() }
      return events
    }
  }

  func testSceneDelegateImplementsTheRealSceneCallbacksOnly() {
    // The REAL UISceneDelegate callbacks must exist on the delegate: with
    // a scene manifest, these — not application-level equivalents — are
    // what UIKit actually delivers.
    let delegate = SceneDelegate()
    XCTAssertTrue(
      delegate.responds(to: NSSelectorFromString("sceneWillEnterForeground:")),
      "the scene delegate must implement sceneWillEnterForeground(_:)"
    )
    XCTAssertTrue(
      delegate.responds(to: NSSelectorFromString("sceneDidEnterBackground:")),
      "the scene delegate must implement sceneDidEnterBackground(_:)"
    )
    // The application-level lifecycle must NOT be implemented here: it is
    // never delivered with scenes enabled, and a dead forward would imply a
    // guarantee that does not exist (AppDelegate documents why it is absent).
    XCTAssertFalse(
      delegate.responds(to: NSSelectorFromString("applicationDidEnterBackground:")),
      "application-level background must not be forwarded from the scene delegate"
    )
    XCTAssertFalse(
      delegate.responds(to: NSSelectorFromString("applicationWillEnterForeground:")),
      "application-level foreground must not be forwarded from the scene delegate"
    )
  }

  func testSceneLifecycleForwardsToTheHostSeam() {
    let delegate = SceneDelegate()
    let recorder = RecordingLifecycle()
    delegate.hostLifecycle = recorder

    delegate.resumeHostWork()
    delegate.suspendHostWork()

    XCTAssertEqual(
      recorder.recorded,
      ["resume", "suspend(2.0)"],
      "foreground must forward resumeFromBackground and background the bounded suspend"
    )
  }

  func testSceneLifecycleForwardsNothingWithoutAHost() {
    // Before bootstrap, `KeeCoAppHost.shared` is nil: the forwards are
    // honest no-ops, never crashes and never implicit construction.
    let delegate = SceneDelegate()
    delegate.hostLifecycle = nil
    delegate.resumeHostWork()
    delegate.suspendHostWork()
    // Reaching this point without trapping IS the assertion.
  }

  func testNativeTestHostConfigurationIsCompileTimeOnly() {
    #if KEECO_NATIVE_TEST_HOST
    // Correct: the test scheme's buildConfiguration is NativeTests, whose
    // ONLY behavioral difference from Debug is this compile-time flag on
    // the App/AppTests targets — never a runtime preference, URL or
    // environment toggle in a shipped configuration.
    XCTAssertTrue(true)
    #else
    XCTFail(
      "tests must run in the NativeTests build configuration "
        + "(isolated empty host); running them inside a production "
        + "configuration boots the production app, which fatally exits "
        + "until the shared web UI ships"
    )
    #endif
  }
}
