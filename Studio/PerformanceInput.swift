import CoreMIDI
import Foundation

private final class PacketBatch {
  var messages = [[Int]]()
  var dates = [UInt64]()
}

// CoreMIDI converts the device protocol to MIDI 1 channel voice messages.
// Never call WebKit or mutate the connected source list on the MIDI thread.
final class PerformanceInput {
  private var client = MIDIClientRef()
  private var port = MIDIPortRef()
  private var sources = Set<MIDIEndpointRef>()
  private var transportSources = Set<MIDIEndpointRef>()
  private var generation = 0
  let monitor = LiveMonitor()
  let buffer = MonitorBuffer()
  var connected: Bool { port != 0 }
  var deliver: ((String, Any) -> Void)?

  func start() throws -> [String] {
    if port != 0 { return refresh() }
    generation += 1
    let session = generation
    let direct = monitor
    var base = mach_timebase_info_data_t()
    mach_timebase_info(&base)
    let micros = Double(base.numer) / Double(base.denom) / 1000
    let result = MIDIClientCreateWithBlock("TEMPU" as CFString, &client) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, self.port != 0, self.generation == session else { return }
        self.deliver?("devices", self.refresh())
      }
    }
    guard result == noErr else { throw Issue("CoreMIDI could not start.") }
    let status = MIDIInputPortCreateWithProtocol(client, "Performance" as CFString, ._1_0, &port) {
      [weak self] list, ref in
      let batch = PacketBatch()
      MIDIEventListForEachEvent(list, { context, stamp, message in
        guard message.type.rawValue == 2, let context else { return }
        let v = message.channelVoice1
        let kind = Int(v.status.rawValue)
        let batch = Unmanaged<PacketBatch>.fromOpaque(context).takeUnretainedValue()
        let received = stamp == 0 ? mach_absolute_time() : stamp
        if kind == 8 || kind == 9 {
          batch.dates.append(received)
          batch.messages.append([kind, Int(v.channel), Int(v.note.number), Int(v.note.velocity)])
        } else if kind == 11 && [64,120,123].contains(Int(v.controlChange.index)) {
          batch.dates.append(received)
          batch.messages.append([kind, Int(v.channel), Int(v.controlChange.index), Int(v.controlChange.data)])
        }
      }, Unmanaged.passUnretained(batch).toOpaque())
      guard !batch.messages.isEmpty else { return }
      let source = Int(bitPattern: ref)
      let events = zip(batch.messages, batch.dates).map { m, stamp -> [Int] in
        let native = direct.send(m, from: UInt32(source), session: session)
        return [source] + m + [native ? 1 : 0, Int(Double(stamp) * micros)]
      }
      DispatchQueue.main.async {
        guard let self, self.generation == session, self.sources.contains(UInt32(source)) else { return }
        // Only the dedicated control surface port uses MCU transport notes.
        if self.transportSources.contains(UInt32(source)) {
          for m in batch.messages where m[0] == 9 && m[1] == 0 && m[3] > 0 && [91, 93, 94].contains(m[2]) {
            self.deliver?("transport", m[2])
          }
        } else {
          self.deliver?("events", events)
        }
      }
    }
    guard status == noErr else { stop(); throw Issue("Unable to open a MIDI input port.") }
    return refresh()
  }

  private func refresh() -> [String] {
    let endpoints = Set((0..<MIDIGetNumberOfSources()).map { MIDIGetSource($0) }.filter { $0 != 0 })
    for id in sources.subtracting(endpoints) {
      MIDIPortDisconnectSource(port, id)
      sources.remove(id)
      deliver?("lost", Int(id))
    }
    for id in endpoints.subtracting(sources) {
      if MIDIPortConnectSource(port, id, UnsafeMutableRawPointer(bitPattern: Int(id))) == noErr {
        sources.insert(id)
      }
    }
    transportSources.removeAll()
    let labels = sources.sorted().map { id in
      var name: Unmanaged<CFString>?
      MIDIObjectGetStringProperty(id, kMIDIPropertyDisplayName, &name)
      let label = name.map { $0.takeRetainedValue() as String } ?? "MIDI \(id)"
      if label.uppercased().hasSuffix(" MCU/HUI") || label.uppercased().hasSuffix(" MCU") {
        transportSources.insert(id)
      }
      return label
    }
    monitor.update(session: generation, sources: sources.subtracting(transportSources))
    return labels
  }

  func stop() {
    generation += 1
    monitor.update(session: generation, sources: [])
    monitor.stop()
    buffer.restore()
    if port != 0 { MIDIPortDispose(port); port = 0 }
    if client != 0 { MIDIClientDispose(client); client = 0 }
    sources.removeAll()
  }
}
