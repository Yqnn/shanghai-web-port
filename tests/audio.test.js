import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  Sound,
  RECORDED_PITCH,
  scoreTick,
  MENU_MUSIC_TICKS,
  VICTORY_MUSIC_TICKS,
  VICTORY_SECONDS,
} from '../src/audio.js';

const sound = new Sound();

function score(name) {
  return JSON.parse(fs.readFileSync(`public/audio/${name}.json`, 'utf8'));
}

function close(actual, expected, label, epsilon = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) < epsilon,
    `${label}: got ${actual}, expected ${expected}`,
  );
}

test('instrument playback uses each sample score recorded pitch', () => {
  assert.equal(RECORDED_PITCH['bal-c3'], 37);
  assert.equal(RECORDED_PITCH['bal-d4'], 51);
  assert.equal(RECORDED_PITCH['bass-lo'], 13);
  assert.equal(RECORDED_PITCH.clarinet, 46);
  assert.equal(RECORDED_PITCH.oboe, 49);
  assert.equal(RECORDED_PITCH['guitar-4th'], 44);
  assert.equal(RECORDED_PITCH.guitar, 37);
});

test('score note 22 plays middle C at rate 1 for a middle-C sample', () => {
  const shanghai = score('shanghai');
  close(sound.noteRate(22, 1, shanghai), 1, 'Bal C3 middle C');
});

test('the same instrument number is resolved per score', () => {
  const shanghai = score('shanghai');
  const victory = score('victory');
  close(sound.noteRate(22, 1, shanghai), 1, 'Shanghai instrument 1');
  close(
    sound.noteRate(22, 1, victory),
    Math.pow(2, (37 - 44) / 12),
    'Victory instrument 1 is Guitar 4th, not Bal C3',
  );
});

test('transposed instruments land on the same written notes', () => {
  const shanghai = score('shanghai');
  // Bal C3 and Bal D4 alternate in track 0.  Their recorded pitches are 14
  // semitones apart, so the higher sample is transposed down to match.
  close(
    sound.noteRate(26, 1, shanghai) * 261.63,
    sound.noteRate(26, 2, shanghai) * 587.33,
    'Bal C3/Bal D4 unison on note 26',
    0.5,
  );
  // Oboe and Clarinet alternate on the same score notes in track 5.
  close(
    sound.noteRate(26, 7, shanghai) * 523.25,
    sound.noteRate(26, 8, shanghai) * 440,
    'Oboe/Clarinet unison on note 26',
    0.5,
  );
});

test('bass is transposed from its low recorded octave', () => {
  const victory = score('victory');
  close(sound.noteRate(10, 3, victory), Math.pow(2, 4 / 12), 'bass note 10');
  close(sound.noteRate(14, 3, victory), Math.pow(2, 11 / 12), 'bass note 14');
  close(sound.noteRate(17, 3, victory), Math.pow(2, 16 / 12), 'bass note 17');
});

test('note-byte accidentals sharpen and flatten by a semitone', () => {
  const shanghai = score('shanghai');
  const marks = shanghai.tracks.flat().filter((e) => e.k === 'n');
  assert.ok(marks.some((e) => e.a === 1), 'score has sharps');
  assert.ok(marks.some((e) => e.a === -1), 'score has flats');
  close(sound.noteRate(22, 1, shanghai, 0), 1, 'C natural');
  close(sound.noteRate(22, 1, shanghai, 1), Math.pow(2, 1 / 12), 'C sharp');
  close(sound.noteRate(22, 1, shanghai, -1), Math.pow(2, -1 / 12), 'C flat');
});

test('SFX cues use the driver default middle-C base', () => {
  const tile = score('tile');
  close(sound.noteRate(23, 1, tile), Math.pow(2, 2 / 12), 'Tile.SFX note 23');
});

test('score durations use 96 ticks per whole note (24 per quarter)', () => {
  const tick = scoreTick({ tempo: 100 });
  close(tick, 1 / 40, '100 BPM tick');
  close(12 * tick, 0.3, 'eighth note');
  close(96 * tick, 2.4, 'whole note');
});

test('the menu score is trimmed to the original 18-second section', () => {
  const shanghai = score('shanghai');
  close(MENU_MUSIC_TICKS * scoreTick(shanghai), 18, 'menu music length');
});

test('the victory cue stops with the dragon animation instead of the full score', () => {
  const victory = score('victory');
  close(VICTORY_SECONDS, VICTORY_MUSIC_TICKS * scoreTick(victory), 'victory cue length');
  assert.ok(
    VICTORY_SECONDS < 2112 * scoreTick(victory),
    'victory cue is shorter than the complete score',
  );
});

test('note gain starts near silence so the sample onset cannot click', () => {
  class FakeParam {
    constructor() {
      this.value = 1;
      this.first = null;
      this.events = [];
    }
    setValueAtTime(value, time) {
      if (this.first === null) this.first = this.value;
      this.value = value;
      this.events.push(['set', value, time]);
      return this;
    }
    exponentialRampToValueAtTime(value, time) {
      this.value = value;
      this.events.push(['ramp', value, time]);
      return this;
    }
  }
  class FakeGain {
    constructor() {
      this.gain = new FakeParam();
    }
    connect(node) {
      return node;
    }
  }
  const gainNodes = [];
  const ctx = {
    currentTime: 0,
    destination: {},
    createGain() {
      const node = new FakeGain();
      gainNodes.push(node);
      return node;
    },
    createBufferSource() {
      return {
        playbackRate: { value: 1 },
        connect(node) {
          return node;
        },
        start() {},
        stop() {},
      };
    },
  };
  const noteSound = new Sound();
  noteSound.ctx = ctx;
  noteSound.playBuffer({ duration: 1 }, { gain: 0.5, when: 0, stopAfter: 0.5 });
  assert.equal(gainNodes.length, 1);
  // The GainNode's WebAudio default is 1.0; a scheduled setValueAtTime at the
  // same instant as source.start() can otherwise let its first frame through.
  assert.equal(gainNodes[0].gain.first, 0.0001);
});
