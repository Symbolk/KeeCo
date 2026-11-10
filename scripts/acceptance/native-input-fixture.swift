// Isolated native GUI acceptance surface. Built inside the disposable test
// directory; it writes evidence there and never touches user documents.
import AppKit

final class InputFixture: NSObject, NSApplicationDelegate, NSTextViewDelegate {
    var window: NSWindow!
    var scroll: NSScrollView!
    var text: NSTextView!
    let evidence = Bundle.main.bundleURL.appendingPathComponent("native-input.json")

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        menu.addItem(editItem)
        NSApp.mainMenu = menu
        window = NSWindow(contentRect: NSRect(x: 80, y: 80, width: 640, height: 480), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.title = "KeeCo 输入验收"
        window.isReleasedWhenClosed = false
        scroll = NSScrollView(frame: window.contentView!.bounds)
        scroll.autoresizingMask = [.width, .height]
        scroll.hasVerticalScroller = true
        text = NSTextView(frame: NSRect(x: 0, y: 0, width: 620, height: 480))
        text.isVerticallyResizable = true
        text.isHorizontallyResizable = false
        text.autoresizingMask = [.width]
        text.textContainer!.widthTracksTextView = true
        text.font = NSFont.systemFont(ofSize: 20)
        text.string = (1...100).map { "第 \($0) 行 · KeeCo 画面内操作验收" }.joined(separator: "\n")
        text.delegate = self
        scroll.documentView = text
        window.contentView!.addSubview(scroll)
        scroll.contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(record), name: NSView.boundsDidChangeNotification, object: scroll.contentView)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(text)
        NSApp.activate(ignoringOtherApps: true)
        // AX text insertion need not deliver NSTextViewDelegate callbacks.
        // Read the actual view state independently of the input mechanism.
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.record() }
        record()
    }
    func textDidChange(_ notification: Notification) { record() }
    @objc func record() {
        let data: [String: Any] = ["text": text.string, "scrollY": scroll.contentView.bounds.origin.y]
        if let bytes = try? JSONSerialization.data(withJSONObject: data) { try? bytes.write(to: evidence, options: .atomic) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
let app = NSApplication.shared
let delegate = InputFixture()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
