import XCTest
@testable import App

final class KeePrivateFileStoreTests: XCTestCase {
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
