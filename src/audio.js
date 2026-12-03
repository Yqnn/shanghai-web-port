// Original Shanghai Sounds playback.
//
// The game uses Ed Bogas' six-voice SoundMusic driver.  Each `.Sng` contains
// six voice tracks that the driver at CODE:2 0x1B06 plays in parallel.  The
// score event is `note, duration, flags`; durations are in 96th-of-a-whole-note
// ticks, so a quarter-note beat is 24 ticks.
// Nothing here is synthesised: the instruments are the original HCOM samples
// and the notes/durations/instrument changes come from the original songs.

const NOTE_TABLE = [
  1, 3, 5, 6, 8, 10, 12, 13, 15, 17, 18, 20, 22, 24, 25, 27,
  29, 30, 32, 34, 36, 37, 39, 41, 42, 44, 46, 48, 49, 51, 53, 54,
  56, 58, 60, 61, 63, 65, 66, 68, 70, 72, 73, 75, 77, 78, 80, 82,
  84, 85, 87, 89, 90, 92, 94, 96, 97, 99, 101, 102, 104, 106, 108, 109,
];

const TICKS_PER_BEAT = 24; // quarter-note ticks; a whole note is 96 ticks

// The original title/attract music stops after 720 ticks (18.0 s at tempo
// 100); the score file contains a longer second section that the game does
// not play.
export const MENU_MUSIC_TICKS = 720;

// The complete Victory.Sng is 2112 ticks (34.7 s at tempo 152).  The original
// returns to the title after the dragon animation; the port keeps the
// completed board, so the cue is capped to the first 16 beats (384 ticks,
// about 6.3 s) and stopped with the animation instead of playing the full
// file over the welcome screen.
export const VICTORY_MUSIC_TICKS = 384;
export const VICTORY_SECONDS = (VICTORY_MUSIC_TICKS * 60) / 152 / 24;

// The SoundMusic driver transposes every sample by the interval between the
// score note and the sample's recorded pitch.  The recorded pitch is a value
// in the same 1..109 scale as NOTE_TABLE; middle C (score note 22) is 37.
// Instrument numbers are local to a score, so these are keyed by the actual
// instrument file.  The values follow the original instrument samples:
//   Bal C3/Guitar/Flute Lo = middle C (37)
//   Bal D4                = D a ninth above middle C (51)
//   Bass Lo               = C two octaves below (13)
//   Oboe                  = C an octave above middle C (49)
//   Clarinet              = A a major sixth above middle C (46)
//   Guitar 4th            = G a fifth above middle C (44)
// The unpitched samples use the driver's default middle-C base ($25 = 37).
export const RECORDED_PITCH = {
  'bal-c3': 37,
  'bal-d4': 51,
  'flute-lo': 37,
  'bass-lo': 13,
  'oboe': 49,
  'clarinet': 46,
  'guitar-4th': 44,
  'guitar': 37,
  'gong-inst': 37,
  'guiro1': 37,
  'guiro3': 37,
  'tile': 37,
  'slide': 37,
  'gong-sfx': 37,
};
const DEFAULT_PITCH = 0x25; // middle C, the driver's default recorded pitch

export function scoreTick(score) {
  return 60 / (score.tempo || 120) / TICKS_PER_BEAT;
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.musicEnabled = true;
    this.musicToken = 0;
    this.musicGain = null;
    this.musicPlaying = false;
    this.musicPlayed = false;
    this.scores = new Map();
    this.active = new Set();
    this.buffers = new Map();
  }

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx?.state === 'suspended') {
      try {
        this.ctx.resume().catch(() => {});
      } catch {
        /* OfflineAudioContext or a context that cannot resume yet */
      }
    }
    return this.ctx;
  }

  async buffer(name) {
    if (this.buffers.has(name)) return this.buffers.get(name);
    const ctx = this.ensure();
    if (!ctx) return null;
    try {
      const res = await window.fetch(`audio/${name}.wav`);
      if (!res.ok) throw new Error(`audio/${name}.wav ${res.status}`);
      const data = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(data);
      this.buffers.set(name, buf);
      return buf;
    } catch {
      this.buffers.set(name, null);
      return null;
    }
  }

  async score(name) {
    if (this.scores.has(name)) return this.scores.get(name);
    try {
      const res = await window.fetch(`audio/${name}.json`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      this.scores.set(name, data);
      return data;
    } catch {
      this.scores.set(name, null);
      return null;
    }
  }

  playBuffer(
    buf,
    { rate = 1, gain = 0.25, when = 0, duration = 0, stopAfter = 0, music = false } = {},
  ) {
    const ctx = this.ensure();
    if (!ctx || !buf) return null;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    // SoundMusic notes start with the sample's first frame.  Web Audio's
    // default GainNode value is 1.0; without this initial value the very
    // first rendered frame can bypass the attack ramp and produce a click.
    g.gain.value = 0.0001;
    // Keep a small safety margin when a score is scheduled in one pass.
    const t = Math.max(when || 0, ctx.currentTime + 0.002);
    const end = stopAfter || duration || buf.duration / rate;
    const attack = Math.min(0.004, end * 0.2);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    // The HCOM instruments are one-shot samples; a short fade avoids clicks
    // when a score cuts a note at its duration.
    if (stopAfter && stopAfter < (duration || buf.duration / rate)) {
      const release = Math.min(0.03, Math.max(0.006, stopAfter * 0.18));
      g.gain.setValueAtTime(gain, t + Math.max(attack, stopAfter - release));
      g.gain.exponentialRampToValueAtTime(0.0001, t + stopAfter);
    } else {
      g.gain.setValueAtTime(gain, t + Math.max(attack, end - 0.01));
      g.gain.exponentialRampToValueAtTime(0.0001, t + end);
    }
    src.connect(g).connect(music && this.musicGain ? this.musicGain : ctx.destination);
    src.start(t);
    src.stop(t + (stopAfter || end) + 0.02);
    this.active.add(src);
    src.onended = () => this.active.delete(src);
    return src;
  }

  async play(
    name,
    { rate = 1, gain = 0.25, when = 0, duration = 0, stopAfter = 0, music = false } = {},
  ) {
    if (!this.enabled && !music) return null;
    const buf = await this.buffer(name);
    return this.playBuffer(buf, { rate, gain, when, duration, stopAfter, music });
  }

  noteRate(note, instrument, score, accidental = 0) {
    const file = score.instrumentFile?.[instrument - 1] || '';
    const period =
      (NOTE_TABLE[Math.max(0, Math.min(63, note - 1))] || DEFAULT_PITCH) + accidental;
    const recorded = RECORDED_PITCH[file] ?? DEFAULT_PITCH;
    // The driver's table is equal temperament: every semitone above the
    // sample's recorded pitch doubles the playback rate every twelve steps.
    return Math.pow(2, (period - recorded) / 12);
  }

  // Schedule every voice track of a SoundMusic score.  Tracks start together;
  // each note advances its own track by its original duration.
  async scheduleScore(name, { start = 0, gain = 0.14, maxTicks = 0 } = {}) {
    const ctx = this.ensure();
    const score = await this.score(name);
    if (!ctx || !score) return 0;
    const files = [...new Set(score.instrumentFile || [])].filter(Boolean);
    const buffers = new Map();
    await Promise.all(
      files.map(async (f) => {
        buffers.set(f, await this.buffer(f));
      }),
    );
    const tick = scoreTick(score);
    const endTime = maxTicks > 0 ? start + maxTicks * tick : Infinity;
    let length = 0;
    for (const track of score.tracks || []) {
      let when = start;
      let instrument = 1;
      for (const ev of track) {
        if (ev.k === 'i') {
          instrument = ev.i || 1;
          continue;
        }
        if (ev.k !== 'n') continue;
        const duration = Math.max(1, ev.d || 1) * tick;
        if (when >= endTime) break;
        if (ev.n > 0) {
          const file = score.instrumentFile?.[instrument - 1];
          const buf = file ? buffers.get(file) : null;
          if (buf) {
            const available = Math.min(duration, endTime - when);
            if (available > 0.004) {
              this.playBuffer(buf, {
                rate: this.noteRate(ev.n, instrument, score, ev.a || 0),
                gain,
                when,
                stopAfter: Math.max(0.004, available * 0.96),
                music: true,
              });
            }
          }
        }
        when += duration;
      }
      length = Math.max(length, Math.min(when, endTime) - start);
    }
    return length;
  }

  blip(freq = 660, dur = 0.04, _type = 'square', gain = 0.03) {
    if (!this.enabled) return;
    this.playCue('tile', { gain, maxDuration: dur, rate: freq / 880 });
  }

  async playCue(name, { gain = 0.12, maxDuration = 0, rate = 0 } = {}) {
    if (!this.enabled) return null;
    const ctx = this.ensure();
    const score = await this.score(name);
    if (!ctx || !score) return null;
    const files = [...new Set(score.instrumentFile || [])].filter(Boolean);
    const buffers = new Map();
    await Promise.all(
      files.map(async (f) => {
        buffers.set(f, await this.buffer(f));
      }),
    );
    const tick = scoreTick(score);
    // Tile/Slide scores duplicate the same one-shot on all six voices in the
    // original file; one voice is the intended cue.  Gong.Sng uses different
    // notes per voice and still needs all six.
    const cueTracks =
      name === 'tile' || name === 'slide' ? (score.tracks || []).slice(0, 1) : score.tracks || [];
    let first = null;
    let end = 0;
    for (const track of cueTracks) {
      let when = 0;
      let instrument = 1;
      for (const ev of track) {
        if (ev.k === 'i') {
          instrument = ev.i || 1;
          continue;
        }
        if (ev.k !== 'n') continue;
        const duration = Math.max(1, ev.d || 1) * tick;
        if (ev.n > 0) {
          const file = score.instrumentFile?.[instrument - 1];
          if (file) {
            const r = rate || this.noteRate(ev.n, instrument, score, ev.a || 0);
            const playDuration = maxDuration
              ? Math.min(maxDuration, duration * 0.96)
              : duration * 0.96;
            first = this.playBuffer(buffers.get(file), {
              rate: r,
              gain,
              when: ctx.currentTime + 0.005 + when,
              stopAfter: playDuration,
            });
          }
        }
        when += duration;
      }
      end = Math.max(end, when);
    }
    return { source: first, duration: maxDuration || end };
  }

  async pick() {
    if (!this.enabled) return;
    this.playCue('tile', { gain: 0.11 });
  }

  match() {
    this.playCue('slide', { gain: 0.12 });
  }

  peek() {
    this.playCue('slide', { gain: 0.1 });
  }

  sysBeep() {
    // CODE:3 0x6348 calls the Macintosh SysBeep trap for user errors.
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = 1000;
    g.gain.setValueAtTime(0.045, ctx.currentTime);
    g.gain.setValueAtTime(0.045, ctx.currentTime + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.13);
  }

  error() {
    this.sysBeep();
  }

  async startMusic() {
    if (!this.musicEnabled || this.musicPlaying || this.musicPlayed) return;
    const ctx = this.ensure();
    if (!ctx) return;
    if (!this.musicGain) {
      // Six voices are mixed straight to the output, as in SoundMusic.  The
      // original driver has no compressor and peaks around 0.46.  The web
      // port attenuates the whole music bus so it sits at a similar level to
      // the one-shot sound effects.
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = 0.3;
      this.musicGain.connect(ctx.destination);
    }
    this.musicPlaying = true;
    const token = ++this.musicToken;
    await this.score('shanghai');
    if (token !== this.musicToken || !this.musicEnabled) {
      this.musicPlaying = false;
      return;
    }
    await this.scheduleScore('shanghai', {
      start: ctx.currentTime + 0.08,
      gain: 0.215,
      maxTicks: MENU_MUSIC_TICKS,
    });
    this.musicPlaying = false;
    this.musicPlayed = true;
  }

  restartMusic() {
    this.stopMusic();
    this.musicPlayed = false;
    return this.startMusic();
  }

  stopMusic() {
    this.musicToken++;
    this.musicPlaying = false;
    for (const src of this.active) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    this.active.clear();
  }

  async win() {
    this.stopMusic();
    if (!this.musicEnabled) return 0;
    const ctx = this.ensure();
    if (!ctx) return 0;
    const token = this.musicToken;
    await this.score('victory');
    if (token !== this.musicToken) return 0;
    const length = await this.scheduleScore('victory', {
      start: ctx.currentTime + 0.05,
      gain: 0.07,
      maxTicks: VICTORY_MUSIC_TICKS,
    });
    // The animation can be skipped while the samples are still decoding.
    if (token !== this.musicToken) {
      this.stopMusic();
      return 0;
    }
    return length;
  }

  lose() {
    this.playCue('gong', { gain: 0.13 });
  }
}
