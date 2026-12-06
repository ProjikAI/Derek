// Derek's helper for macOS. Derek runs it to read the Calendar app's meetings and to see which
// apps are using the microphone, neither of which Electron can do. It prints JSON.
//
//   derek-helper calendar-access        asks for Calendar access if not yet decided; prints {"access": ...}
//   derek-helper events FROM_MS TO_MS   prints {"access": ..., "events": [...]}
//   derek-helper mic                    prints {"apps": [...]} at the start and whenever it changes
//
// "access" is "granted", "denied" or "not-determined".

import AppKit
import CoreAudio
import EventKit
import Foundation

func emit(_ obj: Any) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
    let line = String(data: data, encoding: .utf8)
  else { return }
  print(line)
  fflush(stdout)
}

// ---------------------------------------------------------------- Calendar

func accessState() -> String {
  switch EKEventStore.authorizationStatus(for: .event) {
  case .fullAccess: return "granted"
  case .notDetermined: return "not-determined"
  case .denied, .restricted, .writeOnly: return "denied"
  @unknown default: return "granted"  // .authorized, from before macOS 14
  }
}

func requestAccess() -> String {
  if accessState() != "not-determined" { return accessState() }
  let store = EKEventStore()
  let done = DispatchSemaphore(value: 0)
  store.requestFullAccessToEvents { _, _ in done.signal() }
  _ = done.wait(timeout: .now() + 300)
  return accessState()
}

func person(_ p: EKParticipant) -> [String: Any] {
  var o: [String: Any] = ["isMe": p.isCurrentUser]
  if let name = p.name { o["name"] = name }
  let url = p.url.absoluteString
  if url.lowercased().hasPrefix("mailto:") {
    let email = String(url.dropFirst(7))
    o["email"] = email.removingPercentEncoding ?? email
  }
  switch p.participantStatus {
  case .accepted: o["status"] = "accepted"
  case .declined: o["status"] = "declined"
  case .tentative: o["status"] = "tentative"
  case .pending: o["status"] = "needs-action"
  default: break
  }
  return o
}

func events(from: Date, to: Date) {
  let access = accessState()
  guard access == "granted" else {
    emit(["access": access, "events": [Any]()])
    return
  }
  let store = EKEventStore()
  let found = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: nil))
  var out: [[String: Any]] = []
  for ev in found {
    guard let start = ev.startDate, let end = ev.endDate else { continue }
    var o: [String: Any] = [
      "uid": ev.calendarItemExternalIdentifier ?? ev.calendarItemIdentifier,
      "title": ev.title ?? "",
      "start": start.timeIntervalSince1970 * 1000,
      "end": end.timeIntervalSince1970 * 1000,
      "allDay": ev.isAllDay,
      "cancelled": ev.status == .canceled,
      "attendees": (ev.attendees ?? []).map(person),
    ]
    if let location = ev.location { o["location"] = location }
    if let notes = ev.notes { o["notes"] = notes }
    if let url = ev.url { o["url"] = url.absoluteString }
    if let organizer = ev.organizer { o["organizer"] = person(organizer) }
    out.append(o)
  }
  emit(["access": access, "events": out])
}

// ---------------------------------------------------------------- Microphone

func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(
    mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}

/** Core Audio's list of processes using audio (macOS 14 and later). */
func audioProcesses() -> [AudioObjectID] {
  var addr = address(kAudioHardwarePropertyProcessObjectList)
  let system = AudioObjectID(kAudioObjectSystemObject)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &addr, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}

func isRecording(_ process: AudioObjectID) -> Bool {
  var addr = address(kAudioProcessPropertyIsRunningInput)
  var value: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(process, &addr, 0, nil, &size, &value) == noErr && value != 0
}

func appId(_ process: AudioObjectID) -> String? {
  var addr = address(kAudioProcessPropertyBundleID)
  var value: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  let err = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(process, &addr, 0, nil, &size, $0) }
  if err == noErr, let id = value?.takeRetainedValue() as String?, !id.isEmpty { return id }
  // No bundle id: name it by its process instead.
  var pidAddr = address(kAudioProcessPropertyPID)
  var pid: pid_t = 0
  var pidSize = UInt32(MemoryLayout<pid_t>.size)
  guard AudioObjectGetPropertyData(process, &pidAddr, 0, nil, &pidSize, &pid) == noErr, pid > 0 else { return nil }
  return NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "pid:\(pid)"
}

func watchMicrophone() -> Never {
  var last: String?
  while true {
    // Derek quit without stopping us: stop too.
    if getppid() == 1 { exit(0) }
    let apps = Array(Set(audioProcesses().filter(isRecording).compactMap(appId))).sorted()
    let key = apps.joined(separator: "\n")
    if key != last {
      last = key
      emit(["apps": apps])
    }
    Thread.sleep(forTimeInterval: 1.5)
  }
}

// ---------------------------------------------------------------- main

let args = CommandLine.arguments
switch args.count > 1 ? args[1] : "" {
case "calendar-access":
  emit(["access": requestAccess()])
case "events":
  guard args.count == 4, let from = Double(args[2]), let to = Double(args[3]) else {
    FileHandle.standardError.write("usage: derek-helper events FROM_MS TO_MS\n".data(using: .utf8)!)
    exit(2)
  }
  events(from: Date(timeIntervalSince1970: from / 1000), to: Date(timeIntervalSince1970: to / 1000))
case "mic":
  watchMicrophone()
default:
  FileHandle.standardError.write("usage: derek-helper calendar-access | events FROM_MS TO_MS | mic\n".data(using: .utf8)!)
  exit(2)
}
