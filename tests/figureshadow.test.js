import test from 'node:test';
import assert from 'node:assert/strict';

import layout from '../src/layout.json' with { type: 'json' };
import templates from '../src/shadow-templates.json' with { type: 'json' };
import { figureShadowSpans, shadowPixel } from '../src/shadow-model.js';
import { DISPLAY_GAMMA, toDisplayRGB } from '../src/display.js';

const POSITIONS = 88;

function initialLevels() {
  const levels = new Array(POSITIONS + 1).fill(0);
  layout.slotPos.forEach((pos, i) => {
    levels[pos] = Math.max(levels[pos], layout.slotLevel[i]);
  });
  return levels;
}

function mockGame(levels) {
  const topSlot = new Array(POSITIONS + 1).fill(0);
  const topLevel = new Array(POSITIONS + 1).fill(0);
  for (let slot = 1; slot <= 144; slot += 1) {
    const pos = layout.slotPos[slot - 1];
    const level = layout.slotLevel[slot - 1];
    if (level > topLevel[pos]) {
      topLevel[pos] = level;
      topSlot[pos] = slot;
    }
  }
  for (let p = 1; p <= POSITIONS; p += 1) {
    if (levels[p] === 0) topSlot[p] = 0;
  }
  return {
    topLevel: (p) => levels[p] || 0,
    topSlot: (p) => topSlot[p] || 0,
    position: (slot) => layout.slotPos[slot - 1],
    levelOf: (slot) => layout.slotLevel[slot - 1],
  };
}

test('FIGURESHADOW uses the above template for a higher above neighbour', () => {
  const spans = figureShadowSpans(mockGame(initialLevels()), 43);
  assert.equal(spans.length, 1);
  assert.deepEqual(spans[0], templates.templates[1 * 4 + 3].spans);
  assert.ok(spans[0].length > 0);
});

test('FIGURESHADOW stays empty for equal-height side neighbours', () => {
  const levels = initialLevels();
  assert.equal(levels[52], 2);
  assert.equal(levels[53], 2);
  assert.deepEqual(figureShadowSpans(mockGame(levels), 53), []);
});

test('an empty centre position still receives the neighbour shadow', () => {
  const levels = initialLevels();
  levels[87] = 0;
  assert.ok(figureShadowSpans(mockGame(levels), 87).length > 0);
});

test('FIGURESHADOW special positions contribute their composite region', () => {
  const spans = figureShadowSpans(mockGame(initialLevels()), 85);
  assert.ok(spans.some((s) => s === templates.specials['85']));
  assert.equal(templates.specials['85'].length, 62);
});

test('position 28 keeps its composite triangle only while position 1 is occupied', () => {
  const levels = initialLevels();
  assert.equal(levels[1], 1);
  assert.ok(
    figureShadowSpans(mockGame(levels), 28).some(
      (s) => s === templates.specials['28'],
    ),
  );
  levels[1] = 0;
  assert.ok(
    !figureShadowSpans(mockGame(levels), 28).some(
      (s) => s === templates.specials['28'],
    ),
  );
});

test('the diff0 corner template shades the exposed bevel', () => {
  const spans = figureShadowSpans(mockGame(initialLevels()), 16);
  assert.ok(spans.some((s) => s === templates.templates[0 * 4 + 2].spans));
});

test('exposed lower stack bodies use their own level for FIGURESHADOW', () => {
  const levels = new Array(POSITIONS + 1).fill(0);
  levels[52] = 2; // level-2 top plus level-1 body
  levels[6] = 1; // equal-height above-left neighbour of the lower body
  const game = mockGame(levels);
  const lower = figureShadowSpans(game, 52, levels, 1, false);
  const upper = figureShadowSpans(game, 52, levels, 2, false);
  assert.ok(lower.some((s) => s === templates.templates[0 * 4 + 2].spans));
  assert.ok(!upper.some((s) => s === templates.templates[0 * 4 + 2].spans));
});

test('the display curve maps raw atlas colours to the reference captures', () => {
  assert.equal(DISPLAY_GAMMA, 0.6776);
  assert.deepEqual(toDisplayRGB([0, 136, 0]), [0, 167, 0]);
  assert.deepEqual(toDisplayRGB([255, 252, 216]), [255, 253, 228]);
  assert.deepEqual(toDisplayRGB([201, 193, 164]), [217, 211, 189]);
  assert.deepEqual(toDisplayRGB([146, 135, 114]), [175, 166, 148]);
});

test('the shadow palette separates ivory faces from beige sides', () => {
  assert.deepEqual(shadowPixel(255, 252, 216), [146, 135, 114]);
  assert.deepEqual(shadowPixel(255, 255, 255), [146, 135, 114]);
  assert.deepEqual(shadowPixel(201, 193, 164), [100, 99, 53]);
  assert.deepEqual(shadowPixel(198, 191, 165), [100, 99, 53]);
  assert.deepEqual(toDisplayRGB([146, 135, 114]), [175, 166, 148]);
  assert.deepEqual(toDisplayRGB([100, 99, 53]), [135, 134, 88]);
});
