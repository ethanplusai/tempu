import Foundation
import os

// The MIDI callback only enqueues small events. The render callback never
// takes this lock. Open/close the audio unit outside the critical section.
final class LiveMonitor {
  private struct State {
    var unit: OpaquePointer?
    var session = 0
    var sources = Set<UInt32>()
    var pads = Set<Int>()
  }
  private let state = OSAllocatedUnfairLock(initialState: State())
  private static let voices = ["bell", "fm", "pluck", "saw", "sine", "pad",
                               "808", "kick", "hat", "snare", "sample"]
  private var config: Dict?
  private var lastRate = 0

  func update(session: Int, sources: Set<UInt32>) {
    state.withLock { s in
      if let unit = s.unit {
        for id in s.sources.subtracting(sources) { sendKey(unit, id, 0, 0, 0, 0) }
      }
      s.sources = sources
      s.session = session
    }
  }

  func send(_ m: [Int], from source: UInt32, session: Int) -> Bool {
    state.withLock { s in
      guard s.session == session, s.sources.contains(source), let unit = s.unit else { return false }
      if m[0] != 11 && s.pads.contains(m[1] * 128 + m[2]) { return false }
      sendKey(unit, source, Int32(m[0]), Int32(m[1]), Int32(m[2]), Int32(m[3]))
      return true
    }
  }

  func panic() {
    state.withLock { s in
      if let u = s.unit { sendKey(u, 0, 0, 0, 0, 0) }
    }
  }

  func stop() {
    let old = state.withLockUnchecked { s in
      let old = s.unit
      s.unit = nil
      return old
    }
    if let old { closeKeys(old) }
    config = nil
    lastRate = 0
  }

  // Called only while configuring a sound, never from CoreMIDI.
  func configure(_ d: Dict) -> Bool {
    stop()
    guard let name = d["voice"] as? String, let voice = Self.voices.firstIndex(of: name),
          let device = OutputRoute.current(), let pads = d["pads"] as? [Int],
          pads.count <= 16, pads.allSatisfy({ (0..<2048).contains($0) }) else { return false }
    let note = d["root"] as? Int ?? 60
    let gain = (d["level"] as? NSNumber)?.floatValue ?? 0.55
    guard (0...127).contains(note), gain.isFinite else { return false }
    var data = Data()
    var frames = 0, channels = 0
    if name == "sample" {
      guard let encoded = d["value"] as? String, encoded.utf8.count <= 5_645_000,
            let n = d["channels"] as? Int, (1...2).contains(n),
            let bytes = Data(base64Encoded: encoded), !bytes.isEmpty, bytes.count % (4*n) == 0,
            bytes.count <= 4*n*12*44100 else { return false }
      data = bytes
      channels = n
      frames = bytes.count / (4*n)
    }
    let opened = data.withUnsafeBytes { p in
      openKeys(Double(device.rate), Int32(voice), gain, Int32(note), p.baseAddress,
               Int32(channels), Int32(frames), 44100)
    }
    guard let opened else { return false }
    config = d
    lastRate = device.rate
    state.withLockUnchecked { s in
      s.pads = Set(pads)
      s.unit = opened
    }
    return true
  }

  func routeChanged() {
    if let config { _ = configure(config) }
  }

  func meter() -> Dict {
    state.withLock { s -> Dict in
      guard let unit = s.unit else { return [:] }
      return ["peak": takeKeysPeak(unit), "frames": keysBufferSize(unit), "rate": lastRate]
    }
  }
}
