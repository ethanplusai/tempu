import CoreAudio
import Foundation

// Buffer size is shared by apps using the device. Only change it on a
// deliberate click. Never undo a different size chosen by another audio app.
final class MonitorBuffer {
  private var saved: (device: AudioDeviceID, frames: UInt32)?
  private let target: UInt32 = 64

  private func frames(_ id: AudioDeviceID) -> UInt32? {
    var a = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyBufferFrameSize,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
    var n: UInt32 = 4, value: UInt32 = 0
    guard AudioObjectGetPropertyData(id, &a, 0, nil, &n, &value) == noErr, value > 0 else { return nil }
    return value
  }

  private func supported(_ id: AudioDeviceID) -> Bool {
    var prop = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyBufferFrameSize,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
    var can = DarwinBoolean(false)
    guard AudioObjectIsPropertySettable(id, &prop, &can) == noErr, can.boolValue else { return false }
    prop.mSelector = kAudioDevicePropertyTransportType
    var size: UInt32 = 4, transport: UInt32 = 0
    guard AudioObjectGetPropertyData(id, &prop, 0, nil, &size, &transport) == noErr,
          [kAudioDeviceTransportTypeBuiltIn,kAudioDeviceTransportTypeUSB,
           kAudioDeviceTransportTypeThunderbolt].contains(transport) else { return false }
    var range = AudioValueRange()
    size = UInt32(MemoryLayout<AudioValueRange>.size)
    prop.mSelector = kAudioDevicePropertyBufferFrameSizeRange
    return AudioObjectGetPropertyData(id, &prop, 0, nil, &size, &range) == noErr
      && range.mMinimum <= Double(target) && range.mMaximum >= Double(target)
  }

  private func write(_ id: AudioDeviceID, _ value: UInt32) -> Bool {
    var a = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyBufferFrameSize,
      mScope: kAudioObjectPropertyScopeGlobal, mElement: 0)
    var v = value
    return AudioObjectSetPropertyData(id, &a, 0, nil, 4, &v) == noErr
  }

  func status() -> Dict {
    guard let device = OutputRoute.current()?.device, let count = frames(device) else { return [:] }
    let owned = saved?.device == device && count == target
    return ["active": owned, "frames": count, "available": owned || (count > target && supported(device))]
  }

  // HAL changes can complete asynchronously. This bounded readback runs
  // on the explicit control path only, never on the render or MIDI thread.
  private func confirmed(_ id: AudioDeviceID, _ value: UInt32) -> Bool {
    for _ in 0..<30 {
      if frames(id) == value { return true }
      Thread.sleep(forTimeInterval: 0.005)
    }
    return frames(id) == value
  }

  func enable() -> Bool {
    guard restore(), let id = OutputRoute.current()?.device, supported(id),
          let count = frames(id), count > target, write(id, target) else { return false }
    saved = (id, count)
    guard confirmed(id, target) else {
      // Cancel an outstanding request only if nobody else chose another size.
      if frames(id) == count { _ = write(id, count) }
      return false
    }
    return true
  }

  @discardableResult func restore() -> Bool {
    guard let old = saved else { return true }
    guard let current = frames(old.device) else { return false }
    if current == target {
      guard write(old.device, old.frames), confirmed(old.device, old.frames) else { return false }
    }
    saved = nil
    return true
  }
}
