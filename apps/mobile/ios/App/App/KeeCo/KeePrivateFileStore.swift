import Darwin
import Foundation

/**
 * Private-files edge of the KeeCo mobile host: the iOS implementation of the
 * platform side of `apps/mobile/src/private-files.ts`
 * (`PrivateFilesBinding`: a FLAT app-private directory of files with
 * read / atomic write / remove / list).
 *
 * The name grammar is the shared one (`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`,
 * matched over the FULL string), so no separator, dot-dot, trailing-newline
 * or escape byte can reach the path layer at all.
 *
 * Everything is anchored to a directory file descriptor opened ONCE at
 * construction with O_NOFOLLOW|O_DIRECTORY on the FINAL component and
 * identity-recorded (device + inode). Every operation uses
 * openat/fstatat/unlinkat/renameat against that descriptor — never an
 * absolute path — so replacing or symlink-ing the original root directory
 * path after construction cannot redirect any operation (no path-based
 * TOCTOU window, no path-based fallback). HONEST LIMITS: O_NOFOLLOW only
 * guards the final component — intermediate directory components are
 * resolved once by the OS at construction, and that resolution is the
 * caller's configuration, not something this type can forbid; and the
 * anchor's guarantee is descriptor identity (operations keep addressing
 * the ORIGINAL inode), not an unchanged pathname.
 *
 * Writes are atomic AND durable from the reader's view: a 0600 O_EXCL temp
 * file in the same directory, bounded write(2) loop that refuses zero-byte
 * non-progress, fsync, renameat(2), then fsync of the directory itself.
 * Temp files are cleaned up on every failure path. Removal makes no
 * durability promise beyond unlinkat(2). Errors are typed tokens with
 * numeric errnos only — never raw Foundation errors that could quote
 * private paths.
 *
 * No host-arbitrary path is ever accepted, and no file here is claimed to
 * be encrypted at rest — confidentiality comes from the app container,
 * secrets live in the Keychain.
 */
public final class KeePrivateFileStore {
  public static let namePattern = "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"

  private static let nameRegex = try! NSRegularExpression(pattern: namePattern)
  private static let maxFiles = 4_096

  public let maxBytesPerFile: Int
  public let root: URL

  /// The anchored directory descriptor; held for the store's lifetime.
  private let dirFD: Int32
  /// Root identity recorded at open; re-verified before every operation.
  private let rootDevice: UInt64
  private let rootInode: UInt64

  private let lock = NSLock()
  private var tempCounter = 0

  public init(rootDirectory: URL, maxBytesPerFile: Int = 1_048_576) throws {
    guard maxBytesPerFile > 0 else {
      throw KeeCoHostError(code: .privateFileUnavailable, detail: "maxBytesPerFile must be positive")
    }
    guard rootDirectory.isFileURL,
      rootDirectory.path.hasPrefix("/"),
      !rootDirectory.path.utf8.contains(0)
    else {
      throw KeeCoHostError(code: .privateFileUnavailable, detail: "root must be an absolute file URL")
    }
    self.maxBytesPerFile = maxBytesPerFile
    // Directory creation is the one path-based step; the caller owns this
    // configuration path. From here on, nothing resolves a path again.
    do {
      try FileManager.default.createDirectory(
        at: rootDirectory,
        withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700]
      )
    } catch {
      throw KeeCoHostError(code: .privateFileUnavailable, detail: "root directory cannot be created")
    }
    // O_NOFOLLOW refuses a symlinked FINAL component; O_DIRECTORY refuses a
    // non-directory. Intermediate components are resolved once, here, by the
    // OS — the descriptor, not the path, is the anchor afterwards.
    let fd = Darwin.open(rootDirectory.path, O_RDONLY | O_NOFOLLOW | O_DIRECTORY)
    guard fd >= 0 else {
      throw KeeCoHostError(code: .privateFileEscape, detail: "root open errno \(errno)")
    }
    var info = stat()
    guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFDIR else {
      Darwin.close(fd)
      throw KeeCoHostError(code: .privateFileEscape, detail: "root is not a directory")
    }
    dirFD = fd
    rootDevice = UInt64(info.st_dev)
    rootInode = UInt64(info.st_ino)
    root = rootDirectory.standardizedFileURL
  }

  deinit {
    Darwin.close(dirFD)
  }

  /** Reads one file's text, or nil when it does not exist. */
  public func readFile(_ name: String) throws -> String? {
    guard let fd = try openExisting(name) else { return nil }
    defer { Darwin.close(fd) }

    var info = stat()
    guard fstat(fd, &info) == 0 else {
      throw KeeCoHostError(code: .privateFileUnreadable, detail: "fstat errno \(errno)")
    }
    guard (info.st_mode & S_IFMT) == S_IFREG else {
      throw KeeCoHostError(code: .privateFileEscape, detail: "entry is not a regular file")
    }
    guard info.st_size <= maxBytesPerFile else {
      throw KeeCoHostError(code: .privateFileTooLarge, detail: "file exceeds \(maxBytesPerFile) bytes")
    }
    // Capacity is clamped to the bound BEFORE any allocation.
    var data = Data(capacity: Swift.min(Int(info.st_size), maxBytesPerFile))
    var buffer = [UInt8](repeating: 0, count: 65_536)
    while true {
      let received = Darwin.read(fd, &buffer, buffer.count)
      if received < 0 {
        if errno == EINTR { continue }
        throw KeeCoHostError(code: .privateFileUnreadable, detail: "read errno \(errno)")
      }
      if received == 0 { break }
      // Bound check BEFORE the append, from the remaining budget.
      guard data.count + received <= maxBytesPerFile else {
        throw KeeCoHostError(code: .privateFileTooLarge, detail: "file exceeds \(maxBytesPerFile) bytes")
      }
      data.append(contentsOf: buffer[0..<received])
    }
    guard let text = String(data: data, encoding: .utf8) else {
      throw KeeCoHostError(code: .privateFileUnreadable, detail: "contents are not valid UTF-8")
    }
    return text
  }

  /** Atomically and durably replaces one file inside the private directory. */
  public func writeFile(_ name: String, contents: String) throws {
    try ensureAnchoredRoot()
    try validateName(name)
    // Bound check BEFORE allocating the payload buffer.
    guard contents.utf8.count <= maxBytesPerFile else {
      throw KeeCoHostError(code: .privateFileTooLarge, detail: "value exceeds \(maxBytesPerFile) bytes")
    }
    let data = Data(contents.utf8)
    // A pre-existing symlink at the target is refused up front (fail-closed
    // posture). If one is planted in the check-to-rename race, renameat
    // replaces the LINK ITSELF inside the anchored directory — what stays
    // guaranteed is confinement, never traversal.
    try refuseIfSymlink(name)

    let tempName = uniqueTemporaryName(deriving: name)
    let fd = openat(dirFD, tempName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard fd >= 0 else {
      throw KeeCoHostError(code: .privateFileUnwritable, detail: "temp create errno \(errno)")
    }
    var written = 0
    var failure: KeeCoHostError? = nil
    do {
      try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
        while written < data.count {
          let count = Darwin.write(fd, raw.baseAddress! + written, data.count - written)
          if count < 0 {
            if errno == EINTR { continue }
            throw KeeCoHostError(code: .privateFileUnwritable, detail: "write errno \(errno)")
          }
          // Zero bytes written without progress would loop forever.
          guard count > 0 else {
            throw KeeCoHostError(code: .privateFileUnwritable, detail: "write made no progress")
          }
          written += count
        }
      }
      guard fsync(fd) == 0 else {
        throw KeeCoHostError(code: .privateFileUnwritable, detail: "fsync errno \(errno)")
      }
    } catch let error as KeeCoHostError {
      failure = error
    }
    Darwin.close(fd)
    if let failure {
      unlinkat(dirFD, tempName, 0)
      throw failure
    }
    if renameat(dirFD, tempName, dirFD, name) != 0 {
      unlinkat(dirFD, tempName, 0)
      throw KeeCoHostError(code: .privateFileUnwritable, detail: "rename errno \(errno)")
    }
    // Durability of the rename itself: sync the directory too.
    if fsync(dirFD) != 0 {
      throw KeeCoHostError(code: .privateFileUnwritable, detail: "directory fsync errno \(errno)")
    }
  }

  /**
   * Removes one file; a missing file is not an error. Removal durability is
   * NOT promised beyond unlinkat(2) (no directory fsync here — the shared
   * contract does not promise durable removal).
   */
  public func removeFile(_ name: String) throws {
    try ensureAnchoredRoot()
    try validateName(name)
    try refuseIfSymlink(name)
    if unlinkat(dirFD, name, 0) != 0 {
      if errno == ENOENT { return }
      throw KeeCoHostError(code: .privateFileUnavailable, detail: "unlink errno \(errno)")
    }
  }

  /**
   * Lists the flat directory's file names (no paths, no directories, no
   * symlinks). Bounded: the stream is read incrementally and refuses once
   * it exceeds the entry bound — no unbounded materialization first.
   */
  public func listNames() throws -> [String] {
    try ensureAnchoredRoot()
    // fdopendir takes ownership of the fd it is given. A fresh openat(".")
    // creates a NEW open file description (dup would SHARE the directory
    // offset with the anchor, so a second listing would start at EOF).
    let listingFD = openat(dirFD, ".", O_RDONLY | O_DIRECTORY)
    guard listingFD >= 0 else {
      throw KeeCoHostError(code: .privateFileUnavailable, detail: "opendir errno \(errno)")
    }
    guard let stream = fdopendir(listingFD) else {
      Darwin.close(listingFD)
      throw KeeCoHostError(code: .privateFileUnavailable, detail: "opendir errno \(errno)")
    }
    defer { closedir(stream) }

    var names: [String] = []
    while true {
      errno = 0
      guard let entry = readdir(stream) else {
        // readdir returns nil for BOTH error and end-of-stream; errno
        // (reset before the call) distinguishes them.
        if errno != 0 {
          throw KeeCoHostError(code: .privateFileUnavailable, detail: "readdir errno \(errno)")
        }
        break
      }
      let name = Self.entryName(entry)
      guard isValidName(name) else { continue } // skips "." and ".." too
      switch entry.pointee.d_type {
      case UInt8(DT_LNK), UInt8(DT_DIR):
        continue
      case UInt8(DT_REG):
        break
      default: // DT_UNKNOWN (and e.g. DT_BLK): classify with lstat semantics
        var info = stat()
        if fstatat(dirFD, name, &info, AT_SYMLINK_NOFOLLOW) != 0 { continue }
        let kind = info.st_mode & S_IFMT
        if kind == S_IFLNK || kind == S_IFDIR || kind != S_IFREG { continue }
      }
      names.append(name)
      guard names.count <= Self.maxFiles else {
        throw KeeCoHostError(
          code: .privateFileUnavailable,
          detail: "directory listing exceeds \(Self.maxFiles) entries"
        )
      }
    }
    return names.sorted()
  }

  // MARK: - Internals

  /** dirent.d_name is a fixed CChar tuple; rebind it to read the C string. */
  private static func entryName(_ entry: UnsafeMutablePointer<dirent>) -> String {
    withUnsafePointer(to: entry.pointee.d_name) { tuple in
      tuple.withMemoryRebound(to: CChar.self, capacity: MemoryLayout.size(ofValue: entry.pointee.d_name)) {
        String(cString: $0)
      }
    }
  }

  private func isValidName(_ name: String) -> Bool {
    guard !name.isEmpty, name.utf8.count <= 128 else { return false }
    let ns = name as NSString
    // FULL-range match: `$` alone would accept a trailing newline.
    guard let match = Self.nameRegex.firstMatch(
      in: name, options: [], range: NSRange(location: 0, length: ns.length)
    ) else { return false }
    return match.range.location == 0 && match.range.length == ns.length
  }

  /**
   * Validates the name against the grammar. The grammar excludes every
   * separator and escape byte, so a validated name IS a single flat path
   * component — the descriptor anchoring makes containment structural.
   */
  private func validateName(_ name: String) throws {
    guard isValidName(name) else {
      throw KeeCoHostError(code: .privateFileInvalidName)
    }
  }

  private func refuseIfSymlink(_ name: String) throws {
    var info = stat()
    let rc = fstatat(dirFD, name, &info, AT_SYMLINK_NOFOLLOW)
    if rc == 0, (info.st_mode & S_IFMT) == S_IFLNK {
      throw KeeCoHostError(code: .privateFileSymlinkRefused)
    }
  }

  /**
   * Opens an existing entry for reading; nil when it does not exist.
   * O_NONBLOCK is set so a planted FIFO cannot block the open forever; the
   * caller's fstat then refuses every non-regular entry.
   */
  private func openExisting(_ name: String) throws -> Int32? {
    try ensureAnchoredRoot()
    try validateName(name)
    try refuseIfSymlink(name)
    let fd = openat(dirFD, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    if fd < 0 {
      switch errno {
      case ENOENT: return nil
      case ELOOP: throw KeeCoHostError(code: .privateFileSymlinkRefused)
      default: throw KeeCoHostError(code: .privateFileUnreadable, detail: "open errno \(errno)")
      }
    }
    return fd
  }

  /**
   * Re-verifies the anchor: the descriptor must still be the exact
   * directory recorded at construction (same device and inode).
   */
  private func ensureAnchoredRoot() throws {
    var info = stat()
    guard fstat(dirFD, &info) == 0,
      UInt64(info.st_dev) == rootDevice,
      UInt64(info.st_ino) == rootInode,
      (info.st_mode & S_IFMT) == S_IFDIR
    else {
      throw KeeCoHostError(code: .privateFileEscape, detail: "root anchor no longer matches")
    }
  }

  /**
   * A hidden sibling name (leading dot) in the same directory. It is never
   * reachable through readFile/writeFile/removeFile (the name grammar
   * refuses leading dots) and is excluded from listNames(). No UUIDs or
   * random IDs are minted.
   */
  private func uniqueTemporaryName(deriving name: String) -> String {
    lock.lock()
    tempCounter += 1
    let sequence = tempCounter
    lock.unlock()
    return ".tmp-\(name)-\(ProcessInfo.processInfo.processIdentifier)-\(sequence)"
  }
}
