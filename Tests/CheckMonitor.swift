import Foundation

typealias Dict = [String: Any]

// Desktop integration probe. Keep output below -110 dBFS and leave the
// user's audio device and buffer size untouched.
@main struct MonitorCheck {
  static func main() {
    let output = LiveMonitor()
    output.update(session: 3, sources: [6])
    defer { output.stop() }
    let on = [9, 0, 60, 65]
    let keys: Dict = ["voice": "bell", "pads": [36], "level": 0.000001]
    precondition(output.configure(keys))
    precondition(!output.send(on, from: 6, session: 1))
    precondition(!output.send(on, from: 1, session: 3))
    precondition(!output.send([9, 0, 36, 99], from: 6, session: 3))
    precondition(output.send(on, from: 6, session: 3))
    func peak() -> Float { output.meter()["peak"] as? Float ?? 0 }
    func waitForOutput() {
      for _ in 0..<100 {
        Thread.sleep(forTimeInterval: 0.01)
        if peak() > 0 { return }
      }
      fatalError("No audio from direct MIDI callback")
    }
    waitForOutput()
    output.update(session: 3, sources: [])
    Thread.sleep(forTimeInterval: 0.1)
    _ = peak()
    Thread.sleep(forTimeInterval: 0.1)
    precondition(peak() == 0 && !output.send(on, from: 6, session: 3))
    output.update(session: 3, sources: [6])
    let slice = [Float](repeating: 0.000001, count: 4410)
    let data = slice.withUnsafeBytes { Data($0).base64EncodedString() }
    precondition(output.configure(["voice": "sample", "pads": [Int](), "channels": 1,
                                    "value": data, "root": 60]))
    precondition(output.send(on, from: 6, session: 3))
    waitForOutput()
    precondition(!output.configure(["voice": "sample", "value": "bad", "pads": [Int]()]))
    precondition(!output.send(on, from: 6, session: 3))
    print("PASS: direct output, channel map, removal and Web Audio fallback")
  }
}
