// Keep onset and duration in seconds until a tempo is chosen. Reject isolated
// pitch jumps and leave sustained rests intact, including repeated notes.
function humNotes(audio, rate, bpm, detect) {
  const hop = Math.round(rate * 0.02),
    frames = [];
  for (let i = 0; i < audio.length && i < rate * 30; i += hop)
    frames.push(detect(audio, i, rate));
  const notes = [];
  let start = 0;
  for (let i = 1; i < frames.length - 1; i++)
    if (frames[i - 1] === frames[i + 1]) frames[i] = frames[i - 1];
  for (let i = 1; i <= frames.length; i++) {
    if (frames[start] === frames[i]) continue;
    if (frames[start] != null && i - start >= 4) {
      let unit = ((hop / rate) * bpm) / 60;
      notes.push([start * unit, frames[start], (i - start) * unit, 0.76]);
    }
    start = i;
  }
  return notes;
}
function pinLabel(track, beat, bpm) {
  const time = (60 * beat) / bpm;
  return (
    track +
    ' at bar ' +
    (1 + Math.floor(beat / 4)) +
    ', beat ' +
    ((beat % 4) + 1).toFixed(2) +
    ' (' +
    time.toFixed(2) +
    's)'
  );
}
function midiGate(press, release) {
  const down = new Map(),
    pedal = new Set();
  function stop(key, stamp) {
    const note = down.get(key);
    if (note) release(note.value, false, stamp);
    down.delete(key);
  }
  function panic(prefix = '') {
    for (const key of down.keys()) if (key.startsWith(prefix)) stop(key);
    for (const key of pedal) if (key.startsWith(prefix)) pedal.delete(key);
  }
  function receive([port, type, ch, pitch, velocity, direct, stamp]) {
    const channel = port + '/' + ch + '/',
      key = channel + pitch;
    if (type === 11) {
      if (pitch === 120 || pitch === 123) panic(channel);
      if (pitch === 64) {
        if (velocity >= 64) pedal.add(channel);
        else {
          pedal.delete(channel);
          for (const [k, v] of down)
            if (k.startsWith(channel) && v.held) stop(k, stamp);
        }
      }
    } else if (type === 9 && velocity) {
      stop(key, stamp);
      if (down.size >= 48) stop(down.keys().next().value);
      const value = press(ch, pitch, velocity / 127, undefined, undefined, !!direct, stamp);
      if (value) down.set(key, { value });
    } else if (type === 8 || type === 9) {
      if (pedal.has(channel) && down.has(key)) down.get(key).held = true;
      else stop(key, stamp);
    }
  }
  return { receive, panic };
}
function performanceTake(events, at, bpm, tracks, make) {
  const lanes = new Map();
  for (const { sound, beat, pitch, duration, velocity } of events) {
    const id = JSON.stringify(sound);
    const t = tracks[sound.index];
    const rate = bpm / 60;
    if (!lanes.has(id)) {
      const lane = t?.asset
        ? {
            ...t,
            name: t.name.slice(0, 220) + ' · Played',
            clips: [],
            mute: false,
            solo: false,
            volume: undefined,
            echo: 0,
            drive: 0,
            tone: 1,
            pan: 0,
            rate: 1,
            gain: sound.level,
          }
        : make('Played · ' + sound.voice, sound.voice, [], 0.25, [], 3, 0.55);
      lanes.set(id, lane);
    }
    const lane = lanes.get(id);
    if (t?.asset) {
      const transpose = sound.pad
        ? 0
        : Math.max(-24, Math.min(24, pitch - sound.root));
      const length = Math.min(
        sound.pad ? Infinity : duration,
        (sound.length * rate) / 2 ** (transpose / 12),
      );
      lane.clips.push([
        at + beat,
        length,
        sound.offset * rate,
        velocity,
        Math.min(0.006, length / 4),
        Math.min(0.025, length / 4),
        transpose,
        false,
      ]);
    } else {
      lane.notes.push([beat, pitch, Math.min(128, duration), velocity]);
      lane.period = Math.max(lane.period, beat + duration + 0.18);
      lane.clips = [[at, lane.period, 0]];
    }
  }
  return [...lanes.values()];
}
function padTitle(sound) {
  return (sound?.name || sound?.voice || 'Empty').replace(/^P[0-9]{2} • (.+) · [0-9]+$/, '$1');
}
function controlPort(name) {
  return /(?:^| )(?:MCU(?:\/HUI)?|HUI|DINTHRU|ALV)$/i.test(name);
}
function midiSources(list) {
  const music = list.filter(name => !controlPort(name));
  return (music.length ? music : list).join(' · ');
}
if (typeof module !== 'undefined')
  module.exports = { padTitle, midiSources, humNotes, midiGate, pinLabel, performanceTake };
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.startPins = (d) => {
    const cue = $('pinCue');
    d.pins = [];
    cue.hidden = false;
    cue.textContent =
      'Click the timeline as you say “here” to mark a layer and time.';
    document.body.classList.add('pinning');
    d.mark = (e) => {
      const lane = e.target.closest('.regions,#times');
      if (!lane || e.button !== 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== 'pointerdown' || d.closing) return;
      const rect = lane.getBoundingClientRect(),
        beat = clamp(
          ((e.clientX - rect.left) / rect.width) * song.bars * 4,
          0,
          song.bars * 4 - 0.001,
        );
      const i = Number(lane.id.slice(4)),
        label =
          lane.id === 'times'
            ? 'Timeline'
            : 'Layer ' + (i + 1) + ' “' + song.tracks[i].name + '”';
      if (d.pins.length >= 12) {
        cue.textContent = '12 pins marked. Finish dictation to review.';
        return;
      }
      const mark = pinLabel(label, beat, song.bpm);
      window.linkDictationPoint?.(e);
      d.pins.push(
        mark +
          ' · ' +
          ((Date.now() - d.started) / 1000).toFixed(1) +
          's into dictation' +
          (d.text ? ' after “' + d.text.slice(-50) + '”' : ''),
      );
      cue.textContent = 'Pin ' + d.pins.length + ' · ' + mark;
    };
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'])
      document.addEventListener(type, d.mark, true);
  };
  window.endPins = (d, cancel) => {
    if (!d.mark) return '';
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'])
      document.removeEventListener(type, d.mark, true);
    document.body.classList.remove('pinning');
    $('pinCue').hidden = true;
    return cancel || !d.pins.length
      ? ''
      : '\nTimeline points in speaking order\n' +
          d.pins.map((p, i) => i + 1 + '. ' + p).join('\n');
  };
  window.performRequest = (q) => {
    if (
      !/^(?:let me |i want to |can i )?hum\b|(?:map|put|assign|load).{0,100}\b(?:my keys|keyboard|midi keys|pad \d+)\b/i.test(
        q,
      )
    )
      return false;
    const normal = (text) =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const source = song.tracks.reduce((best, t, i) => {
      const n = normal(t.name);
      return t.asset &&
        n &&
        (' ' + normal(q) + ' ').includes(' ' + n + ' ') &&
        (best < 0 || n.length > normal(song.tracks[best].name).length)
        ? i
        : best;
    }, -1);
    $('prompt').value = '';
    performPanel(
      source === -1 ? idx : source,
      Number(q.match(/pad (\d+)/i)?.[1] || 0),
    );
    return true;
  };
  let monitor;
  window.checkMonitor = () => {
    if (monitor && !monitor.matches()) monitor.stop();
  };
  function performPanel(initial, requestedPad = 0, io = bridge) {
    if (locked() || $('modal').open) return;
    window.checkMonitor();
    const prior = monitor;
    if (prior) prior.stop(true);
    const at = head,
      sec = 60 / song.bpm,
      dialog = $('modal');
    const choices = [
      'bell',
      'fm',
      'pluck',
      'saw',
      'sine',
      'pad',
      '808',
      'kick',
      'hat',
      'snare',
    ];
    const sampleOptions = song.tracks
      .map((t, i) =>
        t.asset
          ? '<option value="' +
            i +
            '">' +
            (i + 1) +
            ' · ' +
            esc(t.name) +
            '</option>'
          : '',
      )
      .join('');
    modal(
      'Perform',
      '<div id="performBox">' +
        '<div class="io"><button id="playAlong" class="primary">Play song</button><button id="openMidi">Connect MIDI</button><button id="captureNotes">Record keys</button><button id="stopKeys">Stop sounds</button><button id="humNow">Hum / voice memo</button></div>' +
        '<div class="io" id="directIO" hidden><button id="fastKeys" aria-pressed="false">Use 64 frames</button><small id="directStatus"></small></div>' +
        '<div class="strip"><div class="signal"><div id="devices">Play below or connect your USB keyboard. Use headphones for mic input.</div><label>Keys out <meter id="keysOut" min="0" max="60" value="0"></meter></label></div><div id="perfMessage" role="status"></div></div>' +
        '<div class="io patch"><label>Sound<select id="playSource">' +
        choices.map((x) => '<option>' + x + '</option>').join('') +
        sampleOptions +
        '</select></label>' +
        '<label>Root MIDI<input id="keyRoot" type="number" min="0" max="127" value="60"></label><label>Start · sec<input id="sampleAt" type="number" min="0" step=".01"></label><label>Length · sec<input id="sampleLen" type="number" min=".03" max="12" step=".05" value="1"></label><button id="playSlice">Test</button></div>' +
        '<div class="keys" id="testKeys"></div>' +
        '<div class="io"><strong>Pad bank</strong><button id="bindPad">Assign sound</button><button id="learnPad">Learn MIDI</button><button id="resetPad">Clear pad</button><button id="storePads">Save mapping</button></div>' +
        '<div id="padGrid" class="bank"></div><small>Choose a pad, assign the current sound, then press Learn MIDI and hit the physical pad. Mappings use note and channel. Assigned pads take priority over keys.</small>' +
        '<div class="strip"><div id="takeStatus">Take starts at ' +
        clock(at * sec) +
        ' · bar ' +
        (Math.floor(at / 4) + 1) +
        '</div><div class="io"><button id="hearTake">Hear take</button><button id="saveMemo">Save WAV</button><button id="shareHum" hidden>Share take</button><button id="voiceKeys">Try on sound</button><button id="useTake">Add take</button><button id="keepSound" hidden>Add preview</button><button id="chatTake">Draft for chat</button></div></div></div>',
      'performance',
    );
    const message = $('perfMessage');
    const badge = $('perform');
    const say = (text) => {
      message.textContent = text;
      if (monitor) badge.title = text;
    };
    // Live input follows the hardware clock. Web Audio resamples project buffers.
    const context = new AudioContext({ latencyHint: 'interactive' });
    context.resume().catch(fail);
    const monitorBus = context.createDynamicsCompressor();
    monitorBus.threshold.value = -5;
    monitorBus.knee.value = 3;
    monitorBus.ratio.value = 14;
    monitorBus.attack.value = 0.002;
    monitorBus.release.value = 0.1;
    // Meter the actual audio sent to the device, including quick taps.
    const meter = $('keysOut'), analyser = context.createAnalyser();
    analyser.fftSize = 4096;
    monitorBus.connect(analyser).connect(context.destination);
    const pcm = new Float32Array(analyser.fftSize);
    let meterTimer, peakPending = false, directPeak = 0, directActive = false;
    function measureOutput() {
      meterTimer = null;
      if (closed) return;
      analyser.getFloatTimeDomainData(pcm);
      let peak = directPeak;
      directPeak = 0;
      if (directActive && !peakPending) {
        peakPending = true;
        io('midiPeak').then((m) => {
          if (closed || !midi) return;
          directPeak = m.peak || 0;
          if (directPeak && !meterTimer) meterTimer = setTimeout(measureOutput, 0);
        }).catch(() => {}).finally(() => { peakPending = false; });
      }
      for (const value of pcm) peak = Math.max(peak, Math.abs(value));
      const db = Math.round(20 * Math.log10(Math.max(0.001, peak)));
      meter.value = Math.max(0, db + 60);
      meter.title = db <= -60 ? 'Quiet' : db + ' dBFS';
      badge.style.setProperty('--output', meter.value / 60 * 100 + '%');
      if (live.size || meter.value) meterTimer = setTimeout(measureOutput, 33);
    }
    let closed = false,
      working = false,
      mic = false,
      timer,
      armed = false,
      startTime,
      memo,
      events = [],
      midi = !!prior,
      learn = false,
      selected = clamp(requestedPad - 1, 0, 15),
      patches = new Map();
    const saved = prior || song.performance || {};
    let backgroundKeys, endpoints = prior?.endpoints || [];
    function badgeState() {
      badge.classList.toggle('midiLive', midi);
      badge.textContent = midi ? 'Perform · MIDI' : 'Perform';
      badge.title = midi ? 'MIDI enabled · Open Perform to disconnect' : 'Hum a melody, play MIDI or map pads';
    }
    const pads = sequence(16, (i) => {
      const p = saved.pads?.[i];
      return p && typeof p === 'object' ? clone(p) : {};
    });
    const source = $('playSource');
    function validSound(s) {
      return (
        s &&
        (s.index == null
          ? choices.includes(s.voice)
          : Number.isInteger(s.index) &&
            song.tracks[s.index]?.asset &&
            song.tracks[s.index].name === s.name &&
            num(s.offset, 0, buffers[s.index].duration) &&
            num(s.length, 0.001, 12) &&
            num(s.root, 0, 127) &&
            num(s.level, 0, 1.5))
      );
    }
    for (const p of pads) if (!validSound(p.sound)) delete p.sound;
    // "808" is an instrument name, even though it also parses as a number.
    const sampleIndex = () => choices.includes(source.value) ? NaN : Number(source.value);
    function choose() {
      const i = sampleIndex(),
        t = song.tracks[i],
        buf = buffers[i];
      for (const id of ['keyRoot', 'sampleAt', 'sampleLen'])
        $(id).disabled = !buf;
      if (!buf) return;
      const c = t.clips.find(([a, n]) => a <= at && a + n > at) || t.clips[0];
      const pos = c
        ? ((c[2] +
            (at >= c[0] && at < c[0] + c[1] ? at - c[0] : 0) *
              clipSpeed(t, c)) *
            sec) %
          buf.duration
        : 0;
      let offset = Math.floor(pos * sr),
        data = buf.getChannelData(0);
      const end = Math.min(data.length, offset + sr * 3);
      while (offset < end && Math.abs(data[offset]) < 0.018) offset++;
      if (offset === end) offset = Math.floor(pos * sr);
      const preset = pads.find(p => p.sound?.index === i)?.sound;
      $('sampleAt').value = preset?.offset ?? (offset / sr).toFixed(4);
      $('sampleLen').value = preset?.length ?? Math.min(3, buf.duration - offset / sr);
      $('keyRoot').value = preset?.root ?? (pitchAt(data, offset, sr) || 60);
    }
    source.onchange = () => { choose(); syncMonitor(); };
    if (
      song.tracks[initial]?.asset &&
      ((!prior && initial === idx && focus) ||
        requestedPad ||
        !validSound(saved.keys) ||
        initial !== idx)
    )
      source.value = String(initial);
    else if (validSound(saved.keys))
      source.value = String(saved.keys.index ?? saved.keys.voice);
    choose();
    if (validSound(saved.keys) && String(saved.keys.index) === source.value) {
      $('sampleAt').value = saved.keys.offset;
      $('sampleLen').value = saved.keys.length;
      $('keyRoot').value = saved.keys.root;
    }
    function current(pad = false) {
      const i = sampleIndex();
      if (!Number.isInteger(i)) return { voice: source.value, pad };
      const buf = buffers[i],
        offset = clamp(
          +$('sampleAt').value,
          0,
          Math.max(0, buf.duration - 0.03),
        );
      const length = Math.min(
        buf.duration - offset,
        clamp(+$('sampleLen').value, 0.03, 12),
      );
      return {
        index: i,
        name: song.tracks[i].name,
        offset,
        length,
        root: clamp(Math.round(+$('keyRoot').value), 0, 127),
        pad,
        level: clamp(song.tracks[i].gain, 0.1, 0.85),
      };
    }
    let patchID, patchVersion = 0;
    const ioRow = $('directIO'), fast = $('fastKeys'), status = $('directStatus');
    async function showDevice() {
      ioRow.hidden = !midi || io !== bridge;
      if (ioRow.hidden || closed || backgroundKeys) return;
      const info = await io('midiDevice');
      if (closed || !midi || backgroundKeys) return;
      fast.hidden = !info.available;
      fast.textContent = info.active ? 'Restore buffer' : 'Use 64 frames';
      fast.setAttribute('aria-pressed', String(!!info.active));
      const path = directActive ? 'Direct keys' : 'Web Audio';
      const size = info.frames ? ' · ' + info.frames + ' frames' : '';
      status.textContent = path + size + (info.available ?
        (info.active ? ' · Restores on disconnect' : ' · Changes Mac audio until disconnect') : '');
    }
    fast.onclick = async () => {
      fast.disabled = true;
      try {
        const ok = await io('midiBuffer', '', { enable: fast.getAttribute('aria-pressed') !== 'true' });
        if (!ok) say('Couldn’t change the buffer. Check your output device.');
        await new Promise(resolve => setTimeout(resolve, 200));
        await showDevice();
      } catch (e) { say(e.message); } finally { fast.disabled = false; }
    };
    function syncMonitor() {
      if (closed || !midi || io !== bridge) return;
      const muted = learn || mic || working;
      const sound = backgroundKeys || current();
      const mapped = pads.filter(p => p.link && p.sound).map(p => {
        const [ch, note] = p.link.split(' / ').map(Number);
        return (ch - 1) * 128 + note;
      });
      const id = JSON.stringify([muted, sound, mapped]);
      if (id === patchID) return;
      patchID = id;
      const version = ++patchVersion;
      let data = '', extra = {};
      if (!muted) {
        extra = { voice: sound.voice, pads: mapped };
        if (sound.index != null) {
          // Preload the edited, decoded slice, including reverse and voice processing.
          const buf = buffers[sound.index], channels = Math.min(2, buf.numberOfChannels);
          const begin = Math.round(sound.offset * sr);
          const frames = Math.min(buf.length - begin, Math.round(sound.length * sr));
          if (frames > 0 && buf.sampleRate === sr && frames <= 12 * sr) {
            const values = new Float32Array(frames * channels);
            for (let i = 0; i < channels; i++)
              values.set(buf.getChannelData(i).subarray(begin, begin + frames), i * frames);
            data = encode(new Uint8Array(values.buffer));
            extra = { voice: 'sample', root: sound.root, level: sound.level, channels, pads: mapped };
          } else extra = {};
        }
      }
      io('midiPatch', data, extra).then(ready => {
        if (closed || !midi || version !== patchVersion) return;
        directActive = !!ready;
        return showDevice();
      }).catch(e => { if (!closed) say(e.message); });
    }
    for (const id of ['sampleAt','sampleLen','keyRoot']) $(id).onchange = syncMonitor;
    function draw() {
      syncMonitor();
      $('padGrid').innerHTML = pads
        .map(
          (p, i) =>
            '<button id="perfPad' +
            i +
            '" class="' +
            (i === selected ? 'active' : '') +
            '" title="' + esc(p.sound?.name || p.sound?.voice || 'Empty') + '"><small>' +
            String(i + 1).padStart(2, '0') +
            ' · ' +
            (p.link ? esc(p.link) : 'Unmapped') +
            '</small><span>' + esc(padTitle(p.sound)) + '</span></button>',
        )
        .join('');
      pads.forEach((p, i) =>
        on('perfPad' + i, () => {
          selected = i;
          learn = false;
          draw();
          if (p.sound) press(-1, p.sound.root ?? 60, 0.86, i);
        }),
      );
      $('learnPad').textContent = learn ? 'Hit a pad…' : 'Learn MIDI';
    }
    draw();
    on('bindPad', () => {
      pads[selected].sound = current(true);
      draw();
    });
    on('learnPad', () => {
      learn = !learn;
      draw();
      say(
        learn ? 'Hit the MIDI pad to bind pad ' + (selected + 1) : 'Learn off',
      );
    });
    on('resetPad', () => {
      learn = false;
      pads[selected] = {};
      draw();
    });
    on('storePads', async () => {
      if (
        await edit((s) => {
          s.performance = { pads: clone(pads), keys: current() };
        })
      )
        say(
          'Mapping saved in this session. Save the project to carry it with you.',
        );
    });

    const live = new Set();
    let firstStamp;
    const nowBeat = (stamp) => {
      const elapsed = firstStamp && stamp ? (stamp - firstStamp) / 1e6 : context.currentTime - startTime;
      return Math.max(0, elapsed / sec);
    };
    function release(v, force = false, stamp) {
      if (v.done) return;
      if (v.event && !v.sound.pad)
        v.event.duration = clamp(nowBeat(stamp) - v.event.beat, 0.03, 128);
      if (!force && v.sound.pad) return;
      v.done = true;
      if (v.direct) { v.end(); return; }
      // A short tap can arrive in the same CoreMIDI batch as note-on. Do
      // not cancel the attack before Web Audio renders its first frame.
      const now = force ? context.currentTime : Math.max(context.currentTime, v.releaseAt);
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setTargetAtTime(0, now, 0.009);
      v.src.stop(now + 0.05);
    }
    function press(ch, n, velocity, slot, custom, direct = false, stamp) {
      if (closed || mic || working) return;
      const link = ch + 1 + ' / ' + n;
      if (learn && ch >= 0) {
        for (const p of pads) if (p.link === link) delete p.link;
        pads[selected].link = link;
        pads[selected].sound ??= current(true);
        learn = false;
        draw();
        say('Mapped channel ' + (ch + 1) + ' note ' + n);
        return;
      }
      const i =
        slot ??
        (ch >= 0 ? pads.findIndex((p) => p.link === link && p.sound) : -1);
      const sound = custom || pads[i]?.sound || backgroundKeys || current();
      if (context.state !== 'running')
        context.resume().catch(() => say('Audio paused. Click Test to resume.'));
      if (sound.pad) n = sound.root ?? 60;
      if (sound.index != null && Math.abs(n - sound.root) > 24) {
        say('Sample range is ±24 semitones. Adjust the root note.');
        return;
      }
      const key = $('perfKey' + n),
        pad = $('perfPad' + i);
      let src, g, len, offset = 0;
      if (direct) {
        // CoreMIDI already queued the note. Only mirror UI and capture here.
        len = sound.index == null ? 3 : sound.length / 2 ** ((n - sound.root) / 12);
      } else {
        src = context.createBufferSource();
        g = context.createGain();
        if (sound.index != null) {
          src.buffer = buffers[sound.index];
          offset = sound.offset;
          src.playbackRate.value = 2 ** ((n - sound.root) / 12);
          len = sound.length / src.playbackRate.value;
        } else {
          const id = sound.voice + ':' + n + ':' + !!sound.pad;
          if (!patches.has(id)) {
            if (patches.size >= 32) patches.delete(patches.keys().next().value);
            patches.set(
              id,
              synth(
                layer(
                  'Live',
                  sound.voice,
                  [[0, n, sound.pad ? 0.3 : 2.8, 1]],
                  3,
                  [],
                  0,
                ),
                1,
              ),
            );
          }
          src.buffer = patches.get(id);
          len = sound.pad ? 0.45 : 3;
        }
      }
      if (live.size >= 32) {
        const first = live.values().next().value;
        release(first, true);
        live.delete(first);
      }
      const time = context.currentTime;
      if (!direct) {
        const amp = Math.sqrt(velocity) * (sound.level ?? 0.55);
        g.gain.setValueAtTime(0, time);
        g.gain.linearRampToValueAtTime(amp, time + Math.min(0.004, len / 4));
        g.gain.setValueAtTime(amp, time + len * 0.85);
        g.gain.linearRampToValueAtTime(0, time + len);
        src.connect(g).connect(monitorBus);
      }
      const v = { src, g, sound, direct, releaseAt: time + Math.min(len * 0.5, 0.045) };
      live.add(v);
      if (!meterTimer) measureOutput();
      if (armed && events.length < 1024) {
        if (startTime == null) firstStamp = stamp;
        startTime ??= time;
        v.event = {
          sound,
          beat: nowBeat(stamp),
          pitch: n,
          velocity,
          duration: sound.pad ? 0.3 : len / sec,
        };
        events.push(v.event);
      }
      key?.classList.add('hit');
      pad?.classList.add('hit');
      v.end = () => {
        clearTimeout(v.timeout);
        live.delete(v);
        key?.classList.remove('hit');
        pad?.classList.remove('hit');
      };
      if (direct) v.timeout = setTimeout(v.end, len * 1000);
      else {
        src.onended = v.end;
        src.start(time, offset);
        src.stop(time + len);
      }
      say(
        (sound.name || sound.voice) +
          ' · ' +
          vocalNote(n) +
          ' · ' +
          Math.round(velocity * 127) +
          (armed ? ' · ' + events.length + ' events' : ''),
      );
      return v;
    }
    const gate = midiGate(press, release);
    function silence() {
      if (midi && io === bridge) io('midiPanic').catch(fail);
      endReplay();
      gate.panic();
      for (const v of live) release(v, true);
    }

    on('playSlice', () => {
      const s = current();
      press(-1, s.root ?? 60, 0.83);
    });
    const kb = $('testKeys');
    for (let n = 48; n <= 72; n++) {
      let k = document.createElement('button');
      k.id = 'perfKey' + n;
      k.title = vocalNote(n);
      k.setAttribute('aria-label', k.title);
      if ([1, 3, 6, 8, 10].includes(n % 12)) k.className = 'black';
      if (n % 12 === 0) k.textContent = k.title;
      let v;
      k.onpointerdown = (e) => {
        k.setPointerCapture(e.pointerId);
        v = press(-1, n, 0.8);
      };
      k.onlostpointercapture = () => {
        if (v) release(v);
        v = null;
      };
      k.onclick = (e) => {
        if (!e.detail) press(-1, n, 0.8);
      };
      kb.append(k);
    }
    const deviceLabel = $('devices');
    function devices(list) {
      endpoints = list;
      deviceLabel.title = list.join(' · ');
      deviceLabel.textContent = list.length
        ? 'MIDI · ' + midiSources(list)
        : 'Listening for a CoreMIDI keyboard or pad controller…';
    }
    window.performanceInput = (kind, payload) => {
      window.checkMonitor();
      if (closed || !midi) return;
      if (kind === 'devices') devices(payload);
      if (kind === 'device') { directActive = !!payload; showDevice().catch(fail); }
      if (kind === 'lost') gate.panic(payload + '/');
      if (kind === 'transport' && !mic && !working && !busy && !waiting && (!dialog.open || dialog.classList.contains('performance'))) {
        if (payload === 94 && !playing) play();
        if (payload === 93 && playing) pauseTransport();
        if (payload === 91) seek(0);
      }
      if (kind === 'events') payload.forEach(gate.receive);
    };
    if (prior) {
      devices(endpoints);
      badgeState();
      $('openMidi').textContent = 'Disconnect MIDI';
    }
    on('playAlong', () => $('play').click());
    $('playAlong').textContent = playing ? 'Pause song' : 'Play song';
    on('openMidi', async () => {
      try {
        midi = !midi;
        if (midi) {
          await context.resume();
          if (closed || !midi) return;
          const list = await io('midiOpen');
          if (!closed && midi) { devices(list); syncMonitor(); }
        } else {
          silence();
          patchID = undefined;
          directActive = false;
          ioRow.hidden = true;
          await io('midiClose');
          $('devices').textContent = 'MIDI off';
        }
      } catch (e) {
        midi = false;
        say(e.message);
      }
      badgeState();
      if (!closed)
        $('openMidi').textContent = midi ? 'Disconnect MIDI' : 'Connect MIDI';
    });
    function buttons() {
      syncMonitor();
      $('playAlong').disabled = mic || working;
      $('humNow').textContent = mic ? 'Stop mic' : 'Hum / voice memo';
      $('humNow').classList.toggle('hot', mic);
      $('humNow').disabled = working || armed;
      $('captureNotes').textContent = armed ? 'Finish keys' : 'Record keys';
      $('captureNotes').classList.toggle('hot', armed);
      $('captureNotes').disabled = working || mic;
      for (const id of ['hearTake', 'useTake', 'chatTake', 'saveMemo']) {
        $(id).disabled =
          working ||
          mic ||
          armed ||
          (id === 'saveMemo'
            ? !memo
            : id === 'hearTake'
              ? !memo && !events.length
              : !events.length);
      }
      if (mic || armed || working) {
        mappedTake = null;
        $('keepSound').hidden = true;
      }
      $('voiceKeys').disabled = working || mic || armed || !events.length;
      $('shareHum').hidden = !window.studioLinked?.() || !memo || mic || working || armed;
      $('storePads').disabled = working || mic || armed;
    }
    const summary = () =>
      events
        .map((e) => vocalNote(e.pitch))
        .slice(0, 32)
        .join('  ');
    function review() {
      $('takeStatus').textContent = events.length
        ? events.length + ' notes · ' + summary()
        : memo
          ? 'No steady pitch detected. Save the recording or try humming a single clear line.'
          : 'No notes captured.';
      buttons();
    }
    function finishKeys() {
      silence();
      armed = false;
      clearInterval(timer);
      review();
    }
    on('captureNotes', () => {
      if (armed) return finishKeys();
      silence();
      memo = null;
      startTime = null;
      events = [];
      armed = true;
      buttons();
      say(
        'Ready · recording starts on the first key or pad. Up to 30 seconds.',
      );
      timer = setInterval(() => {
        if (startTime != null && nowBeat() * sec >= 30) finishKeys();
      }, 100);
    });
    async function record() {
      if (closed || working) return;
      working = true;
      buttons();
      try {
        if (mic) {
          mic = false;
          clearTimeout(timer);
          const ref = await io('micEnd');
          if (closed) return;
          memo = await sound({ asset: ref.asset, reverse: false }, song.bpm);
          if (closed) return;
          const notes = humNotes(
            memo.getChannelData(0),
            memo.sampleRate,
            song.bpm,
            pitchAt,
          );
          events = notes.map(([beat, pitch, duration, velocity]) => ({
            beat,
            pitch,
            duration,
            velocity,
            sound: { voice: 'pluck' },
          }));
          review();
          say(
            'Local recording · ' +
              memo.duration.toFixed(1) +
              's. Draft sends notes only. Save WAV to share the audio separately.',
          );
        } else {
          silence();
          say('Starting your microphone…');
          if (playing) pauseTransport();
          const info = await io('micBegin', '', { monitor: false });
          if (closed) return;
          await io('micArm', '', {
            bpm: song.bpm,
            limit: 30,
            count: 0,
            click: false,
          });
          if (closed) return;
          events = [];
          memo = null;
          mic = true;
          $('takeStatus').textContent =
            'Recording locally · ' + info.input + ' · 30s maximum';
          const poll = async () => {
            if (!mic || closed) return;
            try {
              const m = await io('micMeter');
              if (!mic || closed) return;
              say(
                'Recording · ' +
                  Number(m.time).toFixed(1) +
                  's · ' +
                  vocalNote(m.note) +
                  (m.clipped ? ' · clipping' : ''),
              );
              if (m.full || m.interrupted) return record();
              timer = setTimeout(poll, 85);
            } catch {
              if (mic && !closed) record();
            }
          };
          timer = setTimeout(poll, 100);
        }
      } catch (e) {
        mic = false;
        if (!closed) {
          await io('micCancel').catch(() => {});
          say(e.message);
        }
      } finally {
        working = false;
        if (!closed) buttons();
      }
    }
    on('humNow', record);
    let replay = [],
      mappedTake;
    function endReplay() {
      for (const h of replay) clearTimeout(h);
      replay = [];
    }
    on('hearTake', () => {
      endReplay();
      silence();
      if (memo) {
        const src = context.createBufferSource();
        src.buffer = memo;
        const g = context.createGain();
        src.connect(g).connect(context.destination);
        const v = { src, g, sound: {} };
        live.add(v);
      if (!meterTimer) measureOutput();
        src.onended = () => live.delete(v);
        src.start();
      } else playNotes(events);
    });
    function playNotes(notes) {
      silence();
      for (const e of notes) {
        replay.push(
          setTimeout(
            () => {
              const v = press(-1, e.pitch, e.velocity, -1, e.sound);
              if (v)
                replay.push(
                  setTimeout(() => release(v), e.duration * sec * 1000),
                );
            },
            e.beat * sec * 1000,
          ),
        );
      }
    }
    on('stopKeys', silence);
    on('shareHum', async () => {
      try {
        await window.linkHum(memo, events, at);
        say('Shared locally. Tell your linked agent to listen to this take.');
      } catch (e) { say(e.message); }
    });
    on('saveMemo', async () => {
      try {
        if (
          await bridge('export', encode(wav(memo)), {
            name: 'TEMPU voice memo',
          })
        )
          say('Saved WAV. Attach it to your conversation here or elsewhere.');
      } catch (e) {
        say(e.message);
      }
    });
    on('voiceKeys', () => {
      const s = current();
      const sorted = events.map((e) => e.pitch).sort((a, b) => a - b);
      const octave =
        s.index == null
          ? 0
          : 12 *
            Math.round((s.root - sorted[Math.floor(sorted.length / 2)]) / 12);
      if (
        sorted.some(
          (n) =>
            n + octave > 127 ||
            n + octave < 0 ||
            (s.index != null && Math.abs(n + octave - s.root) > 24),
        )
      )
        return say(
          'Phrase exceeds this sample’s two octave range. Select a synth or adjust the root.',
        );
      const mapped = events.map((e) => ({
        ...e,
        pitch: e.pitch + octave,
        sound: s,
      }));
      mappedTake = mapped;
      $('keepSound').hidden = false;
      playNotes(mapped);
      say(
        'Preview · ' +
          (s.name || s.voice) +
          ' · Add preview keeps this sound. Add take keeps the original take.',
      );
    });
    on('chatTake', () => {
      const phrase = events
        .slice(0, 64)
        .map((e) => [
          +e.beat.toFixed(3),
          e.pitch,
          +e.duration.toFixed(3),
          +e.velocity.toFixed(2),
        ]);
      const field = $('prompt');
      field.value +=
        '\nUse my ' +
        (memo ? 'hummed' : 'played') +
        ' phrase at song beat ' +
        at.toFixed(2) +
        (focus && track() ? ' for “' + track().name + '”' : '') +
        '. Make a new editable melody layer. Keep the original. ' +
        (events.length > 64 ? 'First 64 notes only. ' : '') +
        '[relative beat, MIDI, duration in beats, velocity] ' +
        JSON.stringify(phrase);
      dialog.close();
      document.body.classList.remove('closed');
      field.focus();
    });
    on('useTake', () => addPerformance(events));
    on('keepSound', () => addPerformance(mappedTake));
    async function addPerformance(take) {
      endReplay();
      silence();
      try {
        const lanes = performanceTake(take, at, song.bpm, song.tracks, layer);
        check(
          song.tracks.length + lanes.length <= 64,
          'Not enough layer slots. Record fewer sounds at once.',
        );
        const next = clone(song);
        next.tracks.push(...lanes);
        next.bars = Math.max(
          next.bars,
          ...lanes.flatMap((t) =>
            t.clips.map(([a, n]) => Math.ceil((a + n) / 4)),
          ),
        );
        check(next.bars <= 512, 'Move the playhead earlier.');
        if (await commit(next)) {
          dialog.close();
          setTargets(
            [{ track: song.tracks.length - 1, clip: null }],
            { track: song.tracks.length - 1, clip: null },
            false,
          );
          // A dialog opened from chat otherwise restores textarea focus and routes Undo to the draft.
          $('perform').focus();
          toast(
            'Added ' +
              lanes.length +
              ' performance layer(s). Original preserved.',
          );
        } else say($('toast').textContent);
      } catch (e) {
        say(e.message);
      }
    }
    buttons();
    say(
      'Space plays the song. Close this panel to keep playing MIDI in Arrange.',
    );
    function stop(reopen = false) {
      closed = true;
      clearTimeout(meterTimer);
      badge.style.removeProperty('--output');
      silence();
      if (midi && !reopen) io('midiClose').catch(fail);
      midi = false;
      badgeState();
      window.performanceInput = null;
      monitor = null;
      context.close().catch(fail);
    }
    dialog.onclose = () => {
      clearTimeout(timer);
      silence();
      if (mic || working) io('micCancel').catch(fail);
      if (!midi || mic || working) return stop();
      // Keep only the selected patch and pad map live. No hidden recording.
      armed = learn = false;
      backgroundKeys = current();
      syncMonitor();
      const assets = [backgroundKeys, ...pads.map(p => p.sound)].filter(s => s?.index != null)
        .map(s => [s.index, song.tracks[s.index]?.asset, buffers[s.index]]);
      const project = song.title;
      monitor = {
        keys: backgroundKeys, pads, stop, get endpoints() { return endpoints; },
        matches: () => project === song.title && assets.every(([i, id, buf]) =>
          id && song.tracks[i]?.asset === id && buffers[i] === buf),
      };
      badgeState();
    };
  }
  on('perform', () => performPanel(idx));
  if (window.checking)
    window.testPerformance = async function (wait) {
      const count = song.tracks.length;
      const io = async (op) =>
        op === 'midiOpen'
          ? ['KL Essential 49 mk3 MIDI', 'KL Essential 49 mk3 MCU/HUI']
          : op === 'micBegin'
          ? { input: 'Test' }
          : op === 'micEnd'
            ? bridge('testVoice')
            : op === 'micMeter'
              ? { time: 0.4 }
              : true;
      performPanel(idx, 0, io);
      check($('testKeys').children.length === 25, 'Missing keys');
      await $('openMidi').onclick();
      check($('devices').textContent === 'MIDI · KL Essential 49 mk3 MIDI', 'Port summary');
      for (const name of ['808', 'bell', '808']) {
        $('playSource').value = name;
        $('playSource').onchange();
        window.performanceInput('events', [[7, 9, 0, 60, 90, 1, 10], [7, 8, 0, 60, 0, 1, 20]]);
        check($('perfMessage').textContent.startsWith(name), 'Wrong live instrument ' + name);
      }
      $('playSource').value = 'bell';
      window.performanceInput('events', [[7, 9, 0, 60, 88], [7, 8, 0, 60, 0]]);
      check($('perfMessage').textContent.includes('88'), 'Same-packet tap missed');
      for (let i = 0; i < 30 && !$('keysOut').value; i++)
        await new Promise(resolve => setTimeout(resolve, 15));
      check($('keysOut').value > 0, 'MIDI tap produced no audio');
      $('modal').close();
      await wait();
      check(monitor && $('perform').classList.contains('midiLive'), 'Lost monitor');
      // Direct notes update the badge but must never start a second Web Audio voice.
      const makeSource = AudioContext.prototype.createBufferSource;
      let starts = 0;
      try {
        AudioContext.prototype.createBufferSource = function () {
          starts++;
          return makeSource.call(this);
        };
        window.performanceInput('events', [[7, 9, 0, 65, 90, 1, 10000], [7, 8, 0, 65, 0, 1, 11000]]);
        check(!starts && $('perform').title.includes('90'), 'Doubled direct note in Arrange');
      } finally { AudioContext.prototype.createBufferSource = makeSource; }
      window.performanceInput('events', [[7, 9, 0, 62, 83], [7, 8, 0, 62, 0]]);
      check($('perform').title.includes('83'), 'No input in Arrange');
      performPanel(idx, 0, io);
      check($('playSource').value === 'bell', 'Lost sound after reopening');
      await $('openMidi').onclick();
      check(!$('perform').classList.contains('midiLive'), 'Disconnect failed');
      check([...$('padGrid').children].every(b => b.scrollWidth <= b.clientWidth + 1), 'Pad label overflow');
      $('bindPad').click();
      $('captureNotes').click();
      $('perfPad0').click();
      $('captureNotes').click();
      check(!$('useTake').disabled, 'No recorded pad');
      await $('humNow').onclick();
      await $('humNow').onclick();
      check(
        !$('saveMemo').disabled && !$('chatTake').disabled,
        'Synthetic hum failed: ' + $('perfMessage').textContent,
      );
      $('voiceKeys').click();
      check(!$('keepSound').hidden, 'No mapped hum preview');
      const old = $('prompt').value;
      $('chatTake').click();
      check(
        $('prompt').value.includes('hummed') && song.tracks.length === count,
        'Hum draft modified the arrangement',
      );
      $('prompt').value = old;
      await wait();
      performPanel(idx, 0, io);
      await $('humNow').onclick();
      await $('humNow').onclick();
      $('playSource').value = 'fm';
      $('voiceKeys').click();
      await $('keepSound').onclick();
      check(
        song.tracks.length === count + 1 && song.tracks.at(-1).voice === 'fm',
        'Mapped take was not added',
      );
      await wait();
      await historyStep(false);
      check(song.tracks.length === count, 'Undo did not restore session');
      const d = { started: Date.now(), text: 'right here' };
      window.startPins(d);
      const lane = $('lane0'),
        rect = lane.getBoundingClientRect();
      lane.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          clientX: rect.left + rect.width * 0.25,
        }),
      );
      const pin = window.endPins(d, false);
      check(
        pin.includes(song.tracks[0].name) && pin.includes('right here'),
        'Missing timeline pin',
      );
    };
}
