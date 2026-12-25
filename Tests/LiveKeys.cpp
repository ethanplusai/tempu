#include "LiveKeys.hpp"
#include <cassert>
#include <cstdio>
#include <limits>

using namespace tempu;

int main() {
  float l[512], r[512];
  for (int rate : {44100, 48000, 96000}) {
    LiveKeys keys(rate);
    assert(keys.render(l, r, 512) == 0);
    for (auto voice : {Voice::bell, Voice::fm, Voice::pluck, Voice::saw, Voice::sine,
                       Voice::pad, Voice::bass808, Voice::kick, Voice::hat, Voice::snare}) {
      keys.setPatch({voice});
      keys.event(1, 9, 0, 69, 127);
      keys.event(1, 8, 0, 69, 0); // same-packet short tap
      assert(keys.render(l, r, 32) > .0001f);
      assert(keys.render(l, r, 512) > .01f);
      for (int i = 0; i < 512; ++i)
        assert(l[i] == r[i] && std::abs(l[i]) <= .981f);
      for (int i = 0; i < rate / 10; i += 512) keys.render(l, r, 512);
      assert(keys.render(l, r, 512) == 0);
    }

    // Check the live layer's actual pitch and envelope across callback boundaries.
    keys.setPatch({Voice::sine});
    keys.event(3, 9, 4, 69, 127);
    for (int block = 0; block < 4; block++) {
      keys.render(l, r, 127);
      for (int j = 0; j < 127; j++) {
        double t = (block * 127 + j) / double(rate);
        double expected = .55 * std::min(1., t / .006) * std::sin(2*M_PI*440*t);
        assert(std::abs(l[j] - expected) < 1e-6);
      }
    }
    keys.event(3, 11, 4, 64, 127);
    keys.event(3, 9, 4, 69, 0);
    keys.event(3, 11, 2, 64, 0);
    keys.panic(1);
    for (int i = 0; i < rate / 8; i += 512) keys.render(l, r, 512);
    assert(keys.render(l, r, 512) > .5f);
    keys.event(3, 11, 4, 64, 0);
    for (int i = 0; i < rate / 16; i += 512) keys.render(l, r, 512);
    assert(keys.render(l, r, 512) == 0);

    keys.event(1, 9, 1, 69, 127);
    keys.render(l, r, 512);
    keys.event(1, 9, 1, 69, 32); // retrigger on the same port and channel
    for (int i = 0; i < rate / 16; i += 512) keys.render(l, r, 512);
    float quiet = keys.render(l, r, 512);
    assert(quiet > .26f && quiet < .29f);
    keys.event(2, 9, 1, 69, 127);
    keys.event(2, 11, 1, 120, 0);
    assert(keys.render(l, r, 512) < .29f);
    keys.event(1, 11, 1, 123, 0);
    assert(keys.render(l, r, 512) == 0);
    for (int i = 1; i <= 64; ++i) keys.event(i, 9, 0, 69, 127);
    float loud = keys.render(l, r, 512);
    assert(loud > .95f && loud <= .981f);
    for (int i = 33; i <= 64; ++i) keys.panic(i);
    assert(keys.render(l, r, 512) == 0); // only the newest 32 voices remained

    // Half-rate stereo buffer, with an odd count to exercise the last sample.
    float a[101]{}, b[101]{};
    a[0] = .3f;
    a[50] = .4f;
    b[50] = -.2f;
    a[100] = .1f;
    Patch p{Voice::sample, 1.f, 60, a, b, 101, rate / 2.};
    keys.setPatch(p);
    keys.event(5, 9, 0, 60, 127);
    assert(keys.render(l, r, 512) == .4f);
    assert(l[0] > 0 && r[0] == 0);
    assert(l[99] == .2f && l[100] == .4f && r[101] == -.1f);
    assert(l[201] > 0 && l[202] == 0);
    p.right = nullptr;
    keys.setPatch(p);
    keys.event(5, 9, 0, 85, 127);
    assert(keys.render(l, r, 512) == 0);
    keys.event(5, 9, 0, 72, 127);
    keys.render(l, r, 101);
    assert(l[50] == .4f && l[50] == r[50]);
    keys.event(5, 9, 0, 60, 127);
    keys.setPatch({Voice::sample});
    keys.event(5, 9, 0, 60, 127);
    assert(keys.render(l, r, 512) == 0);
    a[50] = std::numeric_limits<float>::quiet_NaN();
    keys.setPatch(p);
    keys.event(5, 9, 0, 60, 127);
    keys.render(l, r, 512);
    for (float x : l) assert(std::isfinite(x));
  }
  puts("PASS: immediate monitor attacks, channel gates, retriggers, sustain, stereo samples and 32-voice limit");
}
