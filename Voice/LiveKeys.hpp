#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace tempu {

enum class Voice { bell, fm, pluck, saw, sine, pad, bass808, kick, hat, snare, sample };
struct Patch {
  Voice voice = Voice::bell;
  float level = .55f;
  int root = 60;
  // Non-owning, already trimmed to the selected region. A null right means mono.
  const float *left = nullptr, *right = nullptr;
  int frames = 0;
  double rate = 44100;
};

// Single audio-thread owner. No allocation, locks, callbacks or lookahead.
// The host keeps sample storage alive until the next setPatch returns.
class LiveKeys {
  static constexpr double tau = 6.283185307179586;
  struct Note {
    uint64_t bus = 0, order = 0;
    int pitch = 0, age = 0, end = 0, release = -1;
    bool held = false;
    double hz = 0, step = 0, phase = 0, last = 0, gain = 0, tail = 1;
    uint32_t seed = 1234;
  };
  const double rate, decay;
  Patch patch;
  std::array<Note, 32> notes{};
  std::array<uint64_t, 32> pedals{};
  uint64_t serial = 0;

  void clearBus(uint64_t bus) {
    for (auto &n : notes)
      if (n.bus == bus) n.bus = 0;
    for (auto &p : pedals)
      if (p == bus) p = 0;
  }
  void release(Note &n) const {
    // A note-on and its note-off can arrive in the same device packet.
    n.release = std::max(n.age, std::min(n.end / 2, int(.045 * rate)));
    n.held = false;
  }
  Note &slot() {
    Note *oldest = &notes[0];
    for (auto &n : notes) {
      if (!n.bus) return n;
      if ((n.release >= 0) != (oldest->release >= 0)) {
        if (n.release >= 0) oldest = &n;
      } else if (n.order < oldest->order) oldest = &n;
    }
    return *oldest;
  }

  // The same Live layer defaults as Web/audio.js. Evaluate only the frames
  // requested by the output device, including the first block of a new pitch.
  double tone(Note &n, double t) const {
    const double p = tau * n.hz * t;
    switch (patch.voice) {
    case Voice::bell:
      return .68 * std::sin(p + 1.7 * std::exp(-5*t) * std::sin(2.002*p)) * std::exp(-1.35*t);
    case Voice::fm:
      return .77 * std::sin(p + 2 * std::exp(-2*t) * std::sin(2*p));
    case Voice::pluck:
      return .7 * (std::sin(p) + .32*std::sin(2*p) + .16*std::sin(3*p)) * std::exp(-6*t);
    case Voice::saw: {
      // sin(kp) recurrence keeps the 12-harmonic voice cheap under chords.
      double last = 0, cur = std::sin(p), twice = 2*std::cos(p), sum = 0;
      for (int k = 1; k <= 12 && k*n.hz < 20000; ++k) {
        sum += cur / k;
        double next = twice*cur - last;
        last = cur;
        cur = next;
      }
      return .52 * sum;
    }
    case Voice::sine: return std::sin(p);
    case Voice::pad:
      return .22 * (std::sin(p) + std::sin(1.004*p) + std::sin(.997*p) + .4*std::sin(2*p));
    case Voice::bass808:
      n.phase += n.step * (1 + .681792830507429 * std::exp(-55*t));
      return std::tanh(1.28*std::sin(n.phase) + .21*std::sin(2*n.phase)) * std::exp(-.52*t);
    case Voice::kick:
    case Voice::snare:
    case Voice::hat: {
      n.seed = 1664525u * n.seed + 1013904223u;
      const double noise = n.seed / 2147483648. - 1;
      if (patch.voice == Voice::kick)
        return std::sin(.79*p + tau*2.3*(1-std::exp(-35*t))) * std::exp(-9*t)
               + .32*noise*std::exp(-320*t);
      if (patch.voice == Voice::snare)
        return (.62*noise + .45*std::sin(2.6*p)*std::exp(-29*t)) * std::exp(-14*t);
      const double high = (noise - n.last) * .5;
      n.last = noise;
      return high * std::exp(-2.5*t);
    }
    case Voice::sample: break;
    }
    return 0;
  }

public:
  explicit LiveKeys(double outputRate)
      : rate(outputRate >= 8000 && outputRate <= 384000 ? outputRate : 48000),
        decay(std::exp(-1 / (.009 * rate))) {}

  void setPatch(Patch p) {
    panic();
    patch = p;
  }
  void panic(uint32_t source = 0) {
    for (auto &n : notes)
      if (!source || (n.bus >> 5) == source) n.bus = 0;
    for (auto &p : pedals)
      if (!source || (p >> 5) == source) p = 0;
  }
  void event(uint32_t source, int kind, int channel, int note, int velocity) {
    if (channel < 0 || channel > 15 || note < 0 || note > 127 ||
        velocity < 0 || velocity > 127) return;
    const uint64_t bus = (uint64_t(source) << 5) | (channel + 1);
    if (kind == 11 && (note == 120 || note == 123)) {
      clearBus(bus);
      return;
    }
    auto pedal = std::find(pedals.begin(), pedals.end(), bus);
    if (kind == 11 && note == 64) {
      if (velocity >= 64 && pedal == pedals.end()) {
        auto free = std::find(pedals.begin(), pedals.end(), 0);
        if (free != pedals.end()) *free = bus;
      } else if (velocity < 64 && pedal != pedals.end()) {
        *pedal = 0;
        for (auto &n : notes)
          if (n.bus == bus && n.held) release(n);
      }
      return;
    }
    if (kind != 8 && kind != 9) return;
    const bool down = kind == 9 && velocity > 0;
    for (auto &n : notes) {
      if (n.bus != bus || n.pitch != note || n.release >= 0) continue;
      if (down) {
        n.release = n.age;
        n.held = false;
      } else if (pedal != pedals.end()) n.held = true;
      else release(n);
    }
    if (!down || !std::isfinite(patch.level) || patch.level <= 0) return;
    Note next;
    next.bus = bus;
    next.order = ++serial;
    next.pitch = note;
    next.gain = std::min(1.5f, patch.level) * std::sqrt(velocity / 127.);
    if (patch.voice == Voice::sample) {
      if (!patch.left || patch.frames <= 0 || !(patch.rate >= 8000 && patch.rate <= 384000) ||
          patch.root < 0 || patch.root > 127 || std::abs(note - patch.root) > 24) return;
      next.step = patch.rate / rate * std::exp2((note - patch.root) / 12.);
      next.end = int(std::min(48*rate, std::ceil(patch.frames / next.step)));
    } else {
      next.hz = 440 * std::exp2((note - 69) / 12.);
      next.step = tau * next.hz / rate;
      next.end = int(std::round(2.94 * rate));
    }
    slot() = next;
  }

  float render(float *left, float *right, int count) {
    if (count <= 0) return 0;
    std::fill_n(left, count, 0.f);
    std::fill_n(right, count, 0.f);
    const bool sample = patch.voice == Voice::sample;
    for (auto &n : notes) {
      if (!n.bus) continue;
      const double length = sample ? n.end : 3 * rate;
      for (int i = 0; i < count; ++i) {
        if (n.age >= n.end || (n.release >= 0 && n.age - n.release >= .05 * rate)) {
          n.bus = 0;
          break;
        }
        if (n.release >= 0 && n.age >= n.release) n.tail *= decay;
        const double t = n.age / rate;
        const double fade = std::min(1., (length - n.age) / (.15 * length));
        double level = n.gain * n.tail * fade;
        if (sample) {
          const double pos = n.step * n.age;
          const int a = std::min(int(pos), patch.frames - 1);
          const int b = std::min(a + 1, patch.frames - 1);
          auto read = [&](const float *data) {
            return data[a] + (pos - a) * (double(data[b]) - data[a]);
          };
          level *= std::min(1., (n.age + 1) / (.0005 * rate));
          left[i] += float(level * read(patch.left));
          right[i] += float(level * read(patch.right ? patch.right : patch.left));
        } else {
          const double tail = std::clamp(1 - (t - 2.8) / .14, 0., 1.);
          float x = float(level * std::min(1., t / .006) * tail * tail * tone(n, t));
          left[i] += x;
          right[i] += x;
        }
        ++n.age;
      }
    }
    // Stereo-linked soft ceiling. Keep quiet signals linear, no delay line.
    float peak = 0;
    for (int i = 0; i < count; ++i) {
      if (!std::isfinite(left[i]) || !std::isfinite(right[i])) left[i] = right[i] = 0;
      float x = std::max(std::abs(left[i]), std::abs(right[i]));
      if (x > .72f) {
        const float excess = x - .72f;
        float gain = (.72f + .26f * (excess / (.26f + excess))) / x;
        left[i] *= gain;
        right[i] *= gain;
      }
      peak = std::max({peak, std::abs(left[i]), std::abs(right[i])});
    }
    return peak;
  }
};

} // namespace tempu
