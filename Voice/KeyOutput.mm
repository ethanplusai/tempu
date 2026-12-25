#import <AudioToolbox/AudioToolbox.h>
#include "KeyOutput.h"
#include "LiveKeys.hpp"
#include <atomic>
#include <array>
#include <algorithm>
#include <vector>
#include <cmath>
#include <memory>

// One serialized producer (LiveMonitor), one Core Audio consumer. A full
// queue requests a reset instead of risking a lost key-up and a stuck note.
struct KeyOutput {
  struct Message { uint32_t source; int kind, channel, note, velocity; };
  static constexpr unsigned capacity = 1024;
  std::array<Message,capacity> messages{};
  std::atomic<unsigned> read{0}, write{0};
  std::atomic<bool> overflow{false};
  std::atomic<float> peak{0};
  std::atomic<uint32_t> buffer{0};
  std::vector<float> sample;
  tempu::LiveKeys keys;
  AudioUnit unit = nullptr;
  explicit KeyOutput(double rate) : keys(rate) {}
  ~KeyOutput() {
    if (unit) {
      AudioOutputUnitStop(unit);
      AudioUnitUninitialize(unit);
      AudioComponentInstanceDispose(unit);
    }
  }

  static OSStatus audio(void *state, AudioUnitRenderActionFlags *, const AudioTimeStamp *,
                        UInt32, UInt32 frames, AudioBufferList *io) {
    auto &s = *static_cast<KeyOutput *>(state);
    if (!io || io->mNumberBuffers != 2 || !io->mBuffers[0].mData || !io->mBuffers[1].mData)
      return kAudio_ParamError;
    const auto end = s.write.load(std::memory_order_acquire);
    auto i = s.read.load(std::memory_order_relaxed);
    if (s.overflow.exchange(false)) {
      s.keys.panic();
      i = end;
    }
    while (i != end) {
      const auto &m = s.messages[i];
      if (m.kind == 0) s.keys.panic(m.source);
      else s.keys.event(m.source, m.kind, m.channel, m.note, m.velocity);
      i = (i + 1) % capacity;
    }
    s.read.store(i, std::memory_order_release);
    const float level = s.keys.render(static_cast<float *>(io->mBuffers[0].mData),
                                      static_cast<float *>(io->mBuffers[1].mData), frames);
    s.buffer.store(frames,std::memory_order_relaxed);
    if (level > s.peak.load(std::memory_order_relaxed)) s.peak.store(level,std::memory_order_relaxed);
    return noErr;
  }
};
static_assert(std::atomic<float>::is_always_lock_free && std::atomic<unsigned>::is_always_lock_free);

void sendKey(KeyOutput *s, uint32_t source,int kind,int channel,int number,int velocity) {
  auto i = s->write.load(std::memory_order_relaxed);
  auto next = (i + 1) % KeyOutput::capacity;
  if (next == s->read.load(std::memory_order_acquire)) {
    s->overflow.store(true);
    return;
  }
  s->messages[i] = {source,kind,channel,number,velocity};
  s->write.store(next,std::memory_order_release);
}
void closeKeys(KeyOutput *output) { delete output; }
float takeKeysPeak(KeyOutput *output) { return output->peak.exchange(0); }
uint32_t keysBufferSize(KeyOutput *output) { return output->buffer.load(); }

KeyOutput *openKeys(double rate,int voice,float level,int root,const void *pcm,
                    int channels,int frames,double sampleRate) {
  if (!(rate >= 8000 && rate <= 384000) || voice < 0 || voice > int(tempu::Voice::sample)
      || !(level >= 0 && level <= 1.5f) || root < 0 || root > 127) return nullptr;
  auto state = std::make_unique<KeyOutput>(rate);
  tempu::Patch patch;
  patch.voice = static_cast<tempu::Voice>(voice);
  patch.level = level;
  patch.root = root;
  if (patch.voice == tempu::Voice::sample) {
    if (!pcm || !(sampleRate >= 8000 && sampleRate <= 192000) ||
        (channels != 1 && channels != 2) || frames <= 0 || frames > 12 * sampleRate + 1)
      return nullptr;
    state->sample.resize(channels * frames);
    memcpy(state->sample.data(), pcm, state->sample.size() * sizeof(float));
    for (float v : state->sample) if (!std::isfinite(v)) return nullptr;
    patch.left = state->sample.data();
    patch.right = channels == 2 ? patch.left + frames : nullptr;
    patch.frames = frames;
    patch.rate = sampleRate;
  }
  state->keys.setPatch(patch);
  AudioComponentDescription desc{kAudioUnitType_Output,kAudioUnitSubType_DefaultOutput,
                                 kAudioUnitManufacturer_Apple,0,0};
  auto component = AudioComponentFindNext(nullptr,&desc);
  if (!component || AudioComponentInstanceNew(component,&state->unit) != noErr) return nullptr;
  AudioStreamBasicDescription fmt{rate,kAudioFormatLinearPCM,
    kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved,4,1,4,2,32,0};
  AURenderCallbackStruct cb{KeyOutput::audio,state.get()};
  AudioUnit u = state->unit;
  if (AudioUnitSetProperty(u,kAudioUnitProperty_StreamFormat,kAudioUnitScope_Input,0,
                           &fmt,sizeof(fmt)) != noErr ||
      AudioUnitSetProperty(u,kAudioUnitProperty_SetRenderCallback,kAudioUnitScope_Input,0,
                           &cb,sizeof(cb)) != noErr ||
      AudioUnitInitialize(u) != noErr || AudioOutputUnitStart(u) != noErr) return nullptr;
  return state.release();
}
