// Exercise the exact device callback with synthetic buffers and no output device.
#include "../Voice/KeyOutput.mm"
#include <cassert>
#include <cstdio>

int main() {
  KeyOutput output(48000);
  float a[64]{}, b[64]{};
  struct Stereo { UInt32 count; AudioBuffer buffers[2]; };
  Stereo io{2, {{1,sizeof(a),a}, {1,sizeof(b),b}}};
  auto render = [&] {
    auto *buffers = reinterpret_cast<AudioBufferList *>(&io);
    assert(KeyOutput::audio(&output,nullptr,nullptr,0,64,buffers) == noErr);
    assert(keysBufferSize(&output) == 64);
    return takeKeysPeak(&output);
  };
  assert(render() == 0);
  sendKey(&output,2,9,0,60,80);
  assert(render() > 0 && takeKeysPeak(&output) == 0);
  sendKey(&output,2,0,0,0,0);
  assert(render() == 0);
  for (int i = 0; i < 2048; ++i) sendKey(&output,2,9,1,60,80);
  assert(render() == 0);
  sendKey(&output,2,9,1,60,80);
  assert(render() > 0);
  puts("PASS: native queue, output meter, source removal and overflow reset");
}
