import AppKit
import ApplicationServices
import CoreGraphics
import ScreenCaptureKit
import Darwin

// The OS attributes child-driver access to this app. Never reset/grant TCC in code.
final class KeeComputerUse: NSObject, NSApplicationDelegate {
    private var driver: Process?
    private var item: NSStatusItem?
    private var permissionWindow: NSWindow?
    private var permissionStatus: NSTextField?
    private var permissionTimer: Timer?
    private var endpointLock: Int32 = -1
    private var captureRequestPending = false

    private func prepareEndpoint(_ directory: URL) throws -> URL {
        // Hold an exclusive host lock for the entire daemon lifetime. Never unlink a live endpoint.
        let lock = directory.appendingPathComponent("host.lock").path
        endpointLock = Darwin.open(lock, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
        guard endpointLock >= 0, flock(endpointLock, LOCK_EX | LOCK_NB) == 0 else {
            throw NSError(domain: "KeeComputerUse", code: 2,
                userInfo: [NSLocalizedDescriptionKey: "已有 KeeComputerUse 实例在运行。"])
        }
        let endpoint = directory.appendingPathComponent("driver.sock")
        var original = stat()
        if lstat(endpoint.path, &original) == 0 {
            guard original.st_uid == getuid(), (original.st_mode & S_IFMT) == S_IFSOCK else {
                throw NSError(domain: "KeeComputerUse", code: 3,
                    userInfo: [NSLocalizedDescriptionKey: "驱动连接路径不是当前用户拥有的 socket。"])
            }
            let fd = socket(AF_UNIX, SOCK_STREAM, 0)
            guard fd >= 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
            defer { Darwin.close(fd) }
            var address = sockaddr_un()
            address.sun_family = sa_family_t(AF_UNIX)
            let bytes = endpoint.path.utf8CString
            guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else {
                throw NSError(domain: NSPOSIXErrorDomain, code: Int(ENAMETOOLONG))
            }
            withUnsafeMutableBytes(of: &address.sun_path) { buffer in
                bytes.withUnsafeBytes { source in buffer.copyBytes(from: source) }
            }
            let result = withUnsafePointer(to: &address) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
                }
            }
            let connectionError = errno
            guard result != 0, connectionError == ECONNREFUSED else {
                throw NSError(domain: "KeeComputerUse", code: 4,
                    userInfo: [NSLocalizedDescriptionKey: "驱动连接仍在使用或无法确认已停止。"])
            }
            var current = stat()
            guard lstat(endpoint.path, &current) == 0,
                current.st_ino == original.st_ino, current.st_dev == original.st_dev else {
                throw NSError(domain: "KeeComputerUse", code: 5)
            }
            try FileManager.default.removeItem(at: endpoint)
        } else if errno != ENOENT {
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
        }
        return endpoint
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item?.button?.title = "KeeComputerUse"
        if let iconURL = Bundle.main.url(forResource: "KeeCo", withExtension: "icns"),
            let icon = NSImage(contentsOf: iconURL) {
            NSApp.applicationIconImage = icon
            let menuIcon = icon.copy() as! NSImage
            menuIcon.size = NSSize(width: 18, height: 18)
            item?.button?.image = menuIcon
            item?.button?.imagePosition = .imageLeading
        }
        let menu = NSMenu()
        let setup = menu.addItem(withTitle: "权限设置…", action: #selector(showPermissions), keyEquivalent: "")
        setup.target = self
        let accessibility = menu.addItem(withTitle: "开启辅助功能…", action: #selector(requestAccessibility), keyEquivalent: "")
        accessibility.target = self
        let capture = menu.addItem(withTitle: "开启屏幕录制…", action: #selector(requestCapture), keyEquivalent: "")
        capture.target = self
        menu.addItem(NSMenuItem.separator())
        let quit = menu.addItem(withTitle: "退出 KeeComputerUse", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        quit.target = NSApp
        item?.menu = menu
        do {
            let directory = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Application Support/KeeCo/ComputerUse", isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: directory.path)
            let endpoint = try prepareEndpoint(directory)
            guard let binary = Bundle.main.url(forResource: "cua-driver", withExtension: nil) else {
                throw NSError(domain: "KeeComputerUse", code: 1)
            }
            let process = Process()
            process.executableURL = binary
            process.arguments = ["serve", "--embedded", "--socket", endpoint.path]
            var environment = ProcessInfo.processInfo.environment.filter { !$0.key.hasPrefix("CUA_") }
            environment["CUA_DRIVER_EMBEDDED"] = "1"
            environment["CUA_DRIVER_HOST_BUNDLE_ID"] = Bundle.main.bundleIdentifier
            process.environment = environment
            process.standardOutput = FileHandle.nullDevice
            let logURL = directory.appendingPathComponent("driver-startup.log")
            if !FileManager.default.fileExists(atPath: logURL.path) {
                FileManager.default.createFile(atPath: logURL.path, contents: nil, attributes: [.posixPermissions: 0o600])
            }
            let log = try FileHandle(forWritingTo: logURL)
            try log.truncate(atOffset: 0)
            process.standardError = log
            try process.run()
            driver = process
            process.terminationHandler = { process in DispatchQueue.main.async {
                self.showPermissions()
                self.permissionWindow?.title = "KeeComputerUse 权限设置（驱动已停止：\(process.terminationStatus)）"
            } }
            if ProcessInfo.processInfo.arguments.contains("--request-screen-recording") {
                showPermissions()
                DispatchQueue.main.async { self.requestCapture() }
            } else if ProcessInfo.processInfo.arguments.contains("--request-permissions") {
                showPermissions()
                // Requests are made by the branded host, never by a shell or the child driver.
                DispatchQueue.main.async { self.requestAccessibility(); self.requestCapture() }
            } else if !AXIsProcessTrusted() || !CGPreflightScreenCaptureAccess() {
                showPermissions()
            }
        } catch {
            let alert = NSAlert()
            alert.messageText = "KeeComputerUse 无法启动"
            alert.informativeText = error.localizedDescription
            alert.runModal()
            NSApp.terminate(nil)
        }
    }
    @objc private func requestAccessibility() {
        showPermissions()
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        openSettings("Privacy_Accessibility")
    }
    @objc private func requestCapture() {
        showPermissions()
        guard !captureRequestPending else { return }
        if CGPreflightScreenCaptureAccess() { openSettings("Privacy_ScreenCapture"); return }
        captureRequestPending = true
        // Ask through the current capture framework. Do not switch away from its system consent dialog.
        // Listing shareable content requests consent but does not capture or retain any screen pixels.
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { _, error in
            DispatchQueue.main.async {
                self.captureRequestPending = false
                self.refreshPermissions()
                if error != nil { self.openSettings("Privacy_ScreenCapture") }
            }
        }
    }
    private func openSettings(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?" + pane) {
            NSWorkspace.shared.open(url)
        }
    }
    @objc private func revealApplication() {
        NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])
    }
    @objc private func refreshPermissions() {
        let accessibility = AXIsProcessTrusted() ? "已开启" : "待开启"
        let capture = CGPreflightScreenCaptureAccess() ? "已开启" : "待开启（授权后可能需要重新打开应用）"
        permissionStatus?.stringValue = "辅助功能：\(accessibility)\n屏幕录制：\(capture)"
    }
    @objc private func showPermissions() {
        if permissionWindow == nil {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 520, height: 300),
                styleMask: [.titled, .closable], backing: .buffered, defer: false)
            window.title = "KeeComputerUse 权限设置"
            window.isReleasedWhenClosed = false
            let title = NSTextField(labelWithString: "允许 KeeComputerUse 操作这台 Mac")
            title.font = .boldSystemFont(ofSize: 20)
            let logo = NSImageView(image: NSApp.applicationIconImage)
            logo.translatesAutoresizingMaskIntoConstraints = false
            logo.widthAnchor.constraint(equalToConstant: 40).isActive = true
            logo.heightAnchor.constraint(equalToConstant: 40).isActive = true
            let heading = NSStackView(views: [logo, title])
            heading.orientation = .horizontal
            heading.spacing = 12
            let description = NSTextField(wrappingLabelWithString:
                "点击下方按钮申请权限并打开系统设置，再由您开启 KeeComputerUse。辅助功能用于点击和输入；屏幕录制用于查看操作画面。")
            let status = NSTextField(wrappingLabelWithString: "")
            permissionStatus = status
            let accessibility = NSButton(title: "开启辅助功能…", target: self, action: #selector(requestAccessibility))
            let capture = NSButton(title: "开启屏幕录制…", target: self, action: #selector(requestCapture))
            let reveal = NSButton(title: "在 Finder 中显示 KeeComputerUse", target: self, action: #selector(revealApplication))
            let stack = NSStackView(views: [heading, description, status, accessibility, capture, reveal])
            stack.orientation = .vertical
            stack.alignment = .leading
            stack.spacing = 12
            stack.translatesAutoresizingMaskIntoConstraints = false
            window.contentView!.addSubview(stack)
            NSLayoutConstraint.activate([
                stack.leadingAnchor.constraint(equalTo: window.contentView!.leadingAnchor, constant: 24),
                stack.trailingAnchor.constraint(equalTo: window.contentView!.trailingAnchor, constant: -24),
                stack.topAnchor.constraint(equalTo: window.contentView!.topAnchor, constant: 24),
                stack.bottomAnchor.constraint(lessThanOrEqualTo: window.contentView!.bottomAnchor, constant: -24)
            ])
            window.center()
            permissionWindow = window
            permissionTimer = Timer.scheduledTimer(timeInterval: 2, target: self,
                selector: #selector(refreshPermissions), userInfo: nil, repeats: true)
        }
        refreshPermissions()
        NSApp.activate(ignoringOtherApps: true)
        permissionWindow?.makeKeyAndOrderFront(nil)
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showPermissions()
        return true
    }
    func application(_ application: NSApplication, open urls: [URL]) {
        // A browser can only reveal permission UI. It cannot grant access or execute driver calls.
        if urls.contains(where: { $0.scheme == "keeco-computer-use" && $0.host == "permissions" && ($0.path.isEmpty || $0.path == "/") }) {
            showPermissions()
        }
    }
    func applicationWillTerminate(_ notification: Notification) {
        permissionTimer?.invalidate()
        if let driver, driver.isRunning { driver.terminate() }
        if endpointLock >= 0 { Darwin.close(endpointLock) }
    }
}

let application = NSApplication.shared
let delegate = KeeComputerUse()
application.delegate = delegate
application.run()
