import CoreGraphics
import Foundation

let opts: CGWindowListOption = [.optionAll]
guard let raw = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as NSArray? as? [[String: Any]] else {
    print("no windows"); exit(1)
}
for w in raw {
    let owner = w["kCGWindowOwnerName"] as? String ?? ""
    if !owner.contains("WPS") { continue }
    let id = w["kCGWindowNumber"] as? Int ?? -1
    let layer = w["kCGWindowLayer"] as? Int ?? -1
    let name = w["kCGWindowName"] as? String ?? ""
    let onScreen = w["kCGWindowIsOnscreen"] as? Bool ?? false
    let b = w["kCGWindowBounds"] as? [String: Any] ?? [:]
    let x = b["X"] as? Double ?? 0, y = b["Y"] as? Double ?? 0
    let wd = b["Width"] as? Double ?? 0, ht = b["Height"] as? Double ?? 0
    print("id=\(id) layer=\(layer) onscreen=\(onScreen) name=[\(name)] bounds=\(Int(x)),\(Int(y)) \(Int(wd))x\(Int(ht))")
}
