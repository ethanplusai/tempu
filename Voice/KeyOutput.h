#pragma once
#include <stdint.h>
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif

typedef struct KeyOutput KeyOutput;
KeyOutput *_Nullable openKeys(double rate, int voice, float gain, int root,
                              const void *_Nullable pcm, int channels, int frames,
                              double sampleRate);
void closeKeys(KeyOutput *_Nonnull output);
void sendKey(KeyOutput *_Nonnull output, uint32_t source, int kind, int channel,
             int number, int velocity);
float takeKeysPeak(KeyOutput *_Nonnull output);
uint32_t keysBufferSize(KeyOutput *_Nonnull output);
#ifdef __cplusplus
}
#endif
