#include "KeyOutput.h"
#import <AVFoundation/AVFoundation.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct {
  int mask;
  float amount, speed, shift, human, gate, squeeze, air, deess, space, blend;
} VocalSettings;
typedef struct {
  float peak, note, target;
  int frames, limit, clipped;
  double time;
} TakeMeter;
void registerVocal(void);
AudioComponentDescription vocalDescription(void);
void setVocal(AUAudioUnit *_Nonnull effect, VocalSettings settings,
              float monitor);
bool armVocal(AUAudioUnit *_Nonnull effect, double lead, double bpm, bool click,
              double seconds);
TakeMeter vocalMeter(AUAudioUnit *_Nonnull effect);
const float *_Nullable vocalSamples(AUAudioUnit *_Nonnull effect);
void renderVocal(float *_Nonnull data, int count, float rate,
                 VocalSettings settings);

#ifdef __cplusplus
}
#endif
