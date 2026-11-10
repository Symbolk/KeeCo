import Foundation
import EventKit

// Fixed JSON stdin protocol. No filesystem paths, scripts, credentials or writes.
func emit(_ value: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) {
        FileHandle.standardOutput.write(data)
    }
}
func permission() -> String {
    let status = EKEventStore.authorizationStatus(for: .event)
    switch status.rawValue {
    case 0: return "not-determined"
    case 1: return "restricted"
    case 2: return "denied"
    case 3: return "granted"
    default: return "denied" // write-only is insufficient for discovery
    }
}
let input = FileHandle.standardInput.readDataToEndOfFile()
guard input.count <= 65536,
      let request = try? JSONSerialization.jsonObject(with: input) as? [String: Any],
      let action = request["action"] as? String,
      ["status", "authorize", "list", "read"].contains(action) else { exit(2) }
if action == "status" { emit(["permission": permission()]); exit(0) }
let store = EKEventStore()
if action == "authorize" && permission() == "not-determined" {
    var finished = false
    let callback: EKEventStoreRequestAccessCompletionHandler = { _, _ in
        DispatchQueue.main.async { finished = true }
    }
    if #available(macOS 14.0, *) { store.requestFullAccessToEvents(completion: callback) }
    else { store.requestAccess(to: .event, completion: callback) }
    let deadline = Date().addingTimeInterval(170)
    while !finished && Date() < deadline { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
}
guard permission() == "granted" else { emit(["permission": permission()]); exit(0) }
if action == "authorize" { emit(["permission": permission()]); exit(0) }
let calendars = store.calendars(for: .event)
if action == "list" {
    guard calendars.count <= 128 else { exit(3) }
    emit(["permission": "granted", "calendars": calendars.map { calendar in
        ["id": calendar.calendarIdentifier, "title": String(calendar.title.prefix(500)),
         "account": String(calendar.source.title.prefix(500))]
    }]); exit(0)
}
let formatter = ISO8601DateFormatter()
formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
guard let calendarId = request["calendarId"] as? String,
      let calendar = calendars.first(where: { $0.calendarIdentifier == calendarId }),
      let fromText = request["from"] as? String, let toText = request["to"] as? String,
      let from = formatter.date(from: fromText), let to = formatter.date(from: toText),
      to > from, to.timeIntervalSince(from) <= 32 * 86400 else { exit(2) }
let events = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: [calendar]))
guard events.count <= 5000 else { exit(3) }
let now = Date()
let values: [[String: Any]] = events.map { event in
    // occurrenceDate identifies a recurring instance independently of a moved start.
    let occurrence = event.occurrenceDate.map { formatter.string(from: $0) } ?? "single"
    let text = [event.url?.absoluteString ?? "", event.location ?? "", event.notes ?? ""].joined(separator: "\n")
    return ["externalId": event.calendarItemIdentifier + "|" + occurrence,
      "title": String((event.title?.isEmpty == false ? event.title! : "未命名日程").prefix(500)),
      "text": String(text.prefix(4000)), "startsAt": formatter.string(from: event.startDate),
      "endsAt": formatter.string(from: event.endDate),
      "revisionAt": formatter.string(from: min(event.lastModifiedDate ?? event.creationDate ?? from, now)),
      "status": event.status == .canceled ? "cancelled" : "scheduled", "allDay": event.isAllDay]
}
emit(["permission": "granted", "events": values])
