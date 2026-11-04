import XCTest
import UIKit
@testable import App

final class KeePrivateFileStoreTests: XCTestCase {
  /// Explicit acceptance only: prepare supplies the unmodified real-model
  /// Office exports under Generated/public. CI without them does not claim it.
  func testActualOfficeExportsAndShareSheets() throws {
    let extensions = ["docx", "xlsx", "pptx"]
    let sources = try extensions.map { ext -> (String, Data) in
      guard let url = Bundle.main.url(forResource: "office-acceptance", withExtension: ext, subdirectory: "public") else {
        throw XCTSkip("Real-model Office acceptance exports were not supplied")
      }
      let bytes = try Data(contentsOf: url)
      XCTAssertEqual(Array(bytes.prefix(2)), [0x50, 0x4b])
      return (ext, bytes)
    }
    guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
      XCTFail("A real foreground simulator scene is required"); return
    }
    let previous = scene.windows.first(where: { $0.isKeyWindow })
    let window = UIWindow(windowScene: scene)
    let controller = UIViewController()
    window.rootViewController = controller
    window.makeKeyAndVisible()
    let facility = KeeDeviceFacilities()
    defer {
      _ = facility.call("close", "{}")
      window.isHidden = true
      previous?.makeKeyAndVisible()
    }
    func invoke(_ op: String, _ input: [String: Any]) throws -> Any {
      let data = try JSONSerialization.data(withJSONObject: input)
      let response = facility.call(op, String(data: data, encoding: .utf8)!)
      let envelope = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
      XCTAssertNil(envelope["error"], response)
      return try XCTUnwrap(envelope["value"])
    }
    for (ext, bytes) in sources {
      for action in ["file.share", "file.export"] {
        let id = try XCTUnwrap(try invoke("start", ["action": action, "input": [:]]) as? Int)
        for offset in stride(from: 0, to: bytes.count, by: 65536) {
          _ = try invoke("append", ["id": id, "offset": offset, "data": bytes.subdata(in: offset..<min(offset + 65536, bytes.count)).base64EncodedString()])
        }
        _ = try invoke("present", ["id": id, "mediaType": "application/octet-stream", "name": "KeeCo手机Office一期.\(ext)"])
        let presented = expectation(for: NSPredicate { _, _ in
          if action == "file.share" { return controller.presentedViewController is UIActivityViewController }
          return controller.presentedViewController is UIDocumentPickerViewController
        }, evaluatedWith: controller)
        wait(for: [presented], timeout: 20)
        let result = try XCTUnwrap(try invoke("poll", ["id": id]) as? [String: Any])
        XCTAssertEqual(result["status"] as? String, "pending", "Opening a panel must not claim a file was sent or saved")
        let rendered = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
          window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let screenshot = XCTAttachment(image: rendered)
        screenshot.name = "\(action)-\(ext)"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        // No recipient is chosen and no external send is authorized.
        _ = try invoke("release", ["id": id])
        let dismissed = expectation(for: NSPredicate { _, _ in controller.presentedViewController == nil }, evaluatedWith: controller)
        wait(for: [dismissed], timeout: 10)
      }
    }
  }

  private var store: KeePrivateFileStore!
  private var root: URL!

  override func setUpWithError() throws {
    root = try keeTestDirectory("files")
    store = try KeePrivateFileStore(rootDirectory: root)
  }

  override func tearDown() {
    store = nil
    if let root {
      try? FileManager.default.removeItem(at: root)
    }
    super.tearDown()
  }

  func testNameGrammarRefusesEveryEscapeShape() {
    for invalid in [
      "", ".hidden", "..", "../escape", "a/b", "a\\b", " leading", "trailing ",
      String(repeating: "a", count: 129), "café", "valid\n", "valid\nx",
    ] {
      XCTAssertThrowsError(
        try store.readFile(invalid), "name \(invalid.debugDescription) must be refused"
      ) { error in
        XCTAssertEqual(hostErrorCode(error), .privateFileInvalidName)
      }
      XCTAssertThrowsError(try store.writeFile(invalid, contents: "x")) { error in
        XCTAssertEqual(hostErrorCode(error), .privateFileInvalidName)
      }
    }
  }

  func testWriteReadRoundTripAndAtomicReplace() throws {
    try store.writeFile("drafts.v1", contents: "first")
    XCTAssertEqual(try store.readFile("drafts.v1"), "first")
    try store.writeFile("drafts.v1", contents: "second")
    XCTAssertEqual(try store.readFile("drafts.v1"), "second")
  }

  func testReadMissingReturnsNilNotAnError() throws {
    XCTAssertNil(try store.readFile("absent.txt"))
  }

  func testEmptyContentsAreALegalFile() throws {
    try store.writeFile("empty", contents: "")
    XCTAssertEqual(try store.readFile("empty"), "")
    XCTAssertEqual(try store.listNames(), ["empty"])
  }

  func testRemoveIsIdempotent() throws {
    try store.writeFile("temp.item", contents: "x")
    try store.removeFile("temp.item")
    try store.removeFile("temp.item") // absent: not an error
    XCTAssertNil(try store.readFile("temp.item"))
  }

  func testListReturnsOnlyValidRegularFiles() throws {
    try store.writeFile("zeta", contents: "1")
    try store.writeFile("alpha-2.txt", contents: "2")
    XCTAssertEqual(try store.listNames(), ["alpha-2.txt", "zeta"])
  }

  func testSymlinkedEntryIsRefusedForReadAndWriteAndSkippedByList() throws {
    try store.writeFile("real", contents: "inside")
    let linkPath = root.appendingPathComponent("linked").path
    try FileManager.default.createSymbolicLink(
      atPath: linkPath,
      withDestinationPath: root.appendingPathComponent("real").path
    )
    XCTAssertThrowsError(try store.readFile("linked")) { error in
      XCTAssertEqual(hostErrorCode(error), .privateFileSymlinkRefused)
    }
    XCTAssertThrowsError(try store.writeFile("linked", contents: "through-link")) { error in
      XCTAssertEqual(hostErrorCode(error), .privateFileSymlinkRefused)
    }
    XCTAssertEqual(try store.listNames(), ["real"])
  }

  func testSymlinkOutsideTheStoreCannotRedirectAName() throws {
    let outside = try keeTestDirectory("outside")
    defer { try? FileManager.default.removeItem(at: outside) }
    let secret = outside.appendingPathComponent("secret")
    try "outside-contents".write(to: secret, atomically: true, encoding: .utf8)
    let escaped = root.appendingPathComponent("escaped")
    try FileManager.default.createSymbolicLink(atPath: escaped.path, withDestinationPath: secret.path)
    XCTAssertThrowsError(try store.readFile("escaped")) { error in
      XCTAssertEqual(hostErrorCode(error), .privateFileSymlinkRefused)
    }
    // The "escaped" name is grammar-valid, so the refusal must come from the
    // symlink defense, and the target must be untouched.
    XCTAssertEqual(try String(contentsOf: secret, encoding: .utf8), "outside-contents")
  }

  func testSymlinkedRootIsRefusedAtConstruction() throws {
    let real = try keeTestDirectory("root-real")
    defer { try? FileManager.default.removeItem(at: real) }
    let linkParent = try keeTestDirectory("root-link")
    defer { try? FileManager.default.removeItem(at: linkParent) }
    try FileManager.default.createSymbolicLink(
      atPath: linkParent.appendingPathComponent("linked-root").path,
      withDestinationPath: real.path
    )
    XCTAssertThrowsError(
      try KeePrivateFileStore(rootDirectory: linkParent.appendingPathComponent("linked-root"))
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .privateFileEscape)
    }
  }

  func testOperationsStayAnchoredWhenTheRootPathIsReplaced() throws {
    // The original root, the rename destination and the recreated decoy root
    // all live under ONE freshly-owned parent; ONLY that parent's owned tree
    // is cleaned up (the setUp root/store stays untouched by this test).
    let parent = try keeTestDirectory("anchored")
    defer { try? FileManager.default.removeItem(at: parent) }
    let original = parent.appendingPathComponent("root", isDirectory: true)
    try FileManager.default.createDirectory(at: original, withIntermediateDirectories: true)
    let anchoredStore = try KeePrivateFileStore(rootDirectory: original)
    try anchoredStore.writeFile("anchored", contents: "original")
    // Move the real root away and plant a decoy directory at its old path.
    let moved = parent.appendingPathComponent("moved", isDirectory: true)
    try FileManager.default.moveItem(at: original, to: moved)
    try FileManager.default.createDirectory(at: original, withIntermediateDirectories: true)
    try "decoy".write(to: original.appendingPathComponent("decoy"), atomically: true, encoding: .utf8)

    // Everything is descriptor-anchored: reads and writes still address the
    // ORIGINAL directory, and the decoy is invisible to the store.
    XCTAssertEqual(try anchoredStore.readFile("anchored"), "original")
    XCTAssertEqual(try anchoredStore.listNames(), ["anchored"])
    XCTAssertNil(try anchoredStore.readFile("decoy"))
    try anchoredStore.writeFile("after-move", contents: "still-original")
    XCTAssertEqual(try String(contentsOf: moved.appendingPathComponent("after-move"), encoding: .utf8), "still-original")
  }

  func testPerFileByteBoundIsRefusedExplicitly() throws {
    let capped = try KeePrivateFileStore(rootDirectory: root.appendingPathComponent("capped"), maxBytesPerFile: 8)
    XCTAssertThrowsError(try capped.writeFile("big", contents: "123456789")) { error in
      XCTAssertEqual(hostErrorCode(error), .privateFileTooLarge)
    }
    XCTAssertEqual(try capped.readFile("big"), nil)
  }

  func testNonUTF8ContentsAreRefusedRatherThanLossy() throws {
    let raw = Data([0xFF, 0xFE, 0x00])
    try raw.write(to: root.appendingPathComponent("binary"))
    XCTAssertThrowsError(try store.readFile("binary")) { error in
      XCTAssertEqual(hostErrorCode(error), .privateFileUnreadable)
    }
  }

  func testTemporaryWriteArtifactsAreNeverVisible() throws {
    try store.writeFile("real", contents: "value")
    try store.writeFile("real", contents: "value2") // exercises the temp path
    XCTAssertEqual(try store.listNames(), ["real"])
  }
}
