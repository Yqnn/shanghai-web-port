import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PORT_GEOMETRY,
  computePortFaceMask,
  computePortShadowMasks,
  fillEnclosedBackgroundHoles,
  forEachCastPixel,
} from '../src/shadow-port.js';
import { BOARD_W, BOARD_H } from '../src/engine.js';

const W = BOARD_W;
const H = BOARD_H;

function collectCast(tile, opts) {
  const out = [];
  forEachCastPixel(tile, (x, y) => out.push([x, y]), opts);
  return out;
}

test('recovered 52x53 cast bitmap has the original pixel count', () => {
  const pixels = collectCast({ x: PORT_GEOMETRY.FACE_X, y: PORT_GEOMETRY.FACE_Y });
  assert.equal(pixels.length, 646);
  // Band starts at +61 relative to the sprite origin, right strip at +49.
  const set = new Set(pixels.map(([x, y]) => `${x},${y}`));
  const originX = 0; // sprite origin = x - 8, y - 2
  const originY = 0;
  assert.ok(set.has(`${originX + 49},${originY + 18}`));
  assert.ok(set.has(`${originX + 40},${originY + 60}`));
  assert.ok(!set.has(`${originX + 39},${originY + 60}`));
});

test('staircase fill adds the missing left triangular fill', () => {
  const plain = collectCast(
    { x: PORT_GEOMETRY.FACE_X, y: PORT_GEOMETRY.FACE_Y },
    {},
  );
  const filled = collectCast(
    { x: PORT_GEOMETRY.FACE_X, y: PORT_GEOMETRY.FACE_Y },
    { stairFill: true },
  );
  assert.ok(filled.length > plain.length);
  // First staircase row (dy=52) has x+43..x+47 added.
  const set = new Set(filled.map(([x, y]) => `${x},${y}`));
  assert.ok(set.has('43,52'));
  assert.ok(!plain.some(([x, y]) => x === 43 && y === 52));
});

test('stack band is continuous and raised casts add the right outline', () => {
  const tiles = [
    { slot: 1, pos: 44, level: 1, x: 220, y: 362 },
    { slot: 2, pos: 44, level: 2, x: 229, y: 353 },
  ];
  const game = {
    present: new Array(145).fill(false),
    topLevel: (p) => (p === 44 ? 2 : 0),
    topSlot: (p) => (p === 44 ? 2 : 0),
    position: () => 44,
    levelOf: () => 1,
  };
  game.present[1] = true;
  game.present[2] = true;
  const owners = {
    body: new Uint8Array(W * H),
    bodyLevel: new Uint8Array(W * H),
    face: new Uint16Array(W * H),
    silhouetteMask: new Uint8Array(49 * 60),
  };
  const { background } = computePortShadowMasks(game, tiles, owners, {
    emptyCentre: false,
    base: 'none',
    aboveLeftCast: false,
    corner: false,
  });
  // The second level does not reset the flat band's left edge: at dy=10 it
  // continues the base triangle at x=222 instead of restarting 9px right.
  assert.equal(background[431 * W + 222], 1);
  assert.equal(background[431 * W + 221], 0);
  // The level-2 side cast carries the 1px outline one column right of the
  // 52px cell.
  assert.equal(background[400 * W + 273], 1);
});

test('bevel fill joins the raised-cell outline head into one diagonal', () => {
  const tiles = [
    { slot: 1, pos: 44, level: 1, x: 220, y: 362 },
    { slot: 2, pos: 44, level: 2, x: 229, y: 353 },
  ];
  const game = {
    present: new Array(145).fill(false),
    topLevel: (p) => (p === 44 ? 2 : 0),
    topSlot: (p) => (p === 44 ? 2 : 0),
    position: () => 44,
    levelOf: () => 1,
  };
  game.present[1] = true;
  game.present[2] = true;
  const owners = {
    body: new Uint8Array(W * H),
    bodyLevel: new Uint8Array(W * H),
    face: new Uint16Array(W * H),
    silhouetteMask: new Uint8Array(49 * 60).fill(1),
  };
  const { background } = computePortShadowMasks(game, tiles, owners, {
    emptyCentre: false,
    base: 'none',
    aboveLeftCast: false,
    corner: false,
  });
  // Level-2 cell top is y=390; the 6px bevel fill must already be present at
  // y=389, where the 1px outline head sits.
  for (let x = 264; x <= 269; x += 1) {
    assert.equal(background[389 * W + x], 1, `missing bevel fill at x=${x}`);
  }
});

test('second raised-cell outline column continues the diagonal one row later', () => {
  const tiles = [
    { slot: 1, pos: 44, level: 1, x: 220, y: 362 },
    { slot: 2, pos: 44, level: 2, x: 229, y: 353 },
    { slot: 3, pos: 44, level: 3, x: 238, y: 344 },
  ];
  const game = {
    present: new Array(145).fill(false),
    topLevel: (p) => (p === 44 ? 3 : 0),
    topSlot: (p) => (p === 44 ? 3 : 0),
    position: () => 44,
    levelOf: () => 1,
  };
  game.present[1] = true;
  game.present[2] = true;
  game.present[3] = true;
  const owners = {
    body: new Uint8Array(W * H),
    bodyLevel: new Uint8Array(W * H),
    face: new Uint16Array(W * H),
    silhouetteMask: new Uint8Array(49 * 60),
  };
  const { background } = computePortShadowMasks(game, tiles, owners, {
    emptyCentre: false,
    base: 'none',
    aboveLeftCast: false,
    corner: false,
  });
  // Level-3 cell top is y=400, first outline column x=282 starts at y=402.
  // The second column x=283 waits one more row so the right edge grows by
  // exactly one pixel instead of jumping by two.
  assert.equal(background[402 * W + 283], 0);
  assert.equal(background[403 * W + 283], 1);
});

test('four-level stack gets the continuous 45-degree side-shadow cap', () => {
  const tiles = [
    { slot: 1, pos: 87, level: 1, x: 302, y: 211 },
    { slot: 2, pos: 87, level: 2, x: 311, y: 202 },
    { slot: 3, pos: 87, level: 3, x: 320, y: 193 },
    { slot: 4, pos: 87, level: 4, x: 329, y: 184 },
  ];
  const game = {
    present: new Array(145).fill(false),
    topLevel: (p) => (p === 87 ? 4 : 0),
    topSlot: (p) => (p === 87 ? 4 : 0),
    position: () => 87,
    levelOf: () => 1,
  };
  for (let slot = 1; slot <= 4; slot += 1) game.present[slot] = true;
  const owners = {
    body: new Uint8Array(W * H),
    bodyLevel: new Uint8Array(W * H),
    face: new Uint16Array(W * H),
    silhouetteMask: new Uint8Array(49 * 60),
  };
  const { background } = computePortShadowMasks(game, tiles, owners, {
    emptyCentre: false,
    base: 'none',
    aboveLeftCast: false,
    corner: false,
  });
  // The cap starts at y=244 with two pixels and widens one pixel per row.
  assert.equal(background[244 * W + 359], 1);
  assert.equal(background[244 * W + 360], 1);
  assert.equal(background[244 * W + 358], 0);
  assert.equal(background[248 * W + 364], 1);
  assert.equal(background[258 * W + 374], 1);
});

test('fillEnclosedBackgroundHoles fills only enclosed body-less holes', () => {
  const width = 7;
  const height = 7;
  const mask = new Uint8Array(width * height);
  const body = new Uint8Array(width * height);
  // Ring shadow (perimeter of 5x5 at offset 1) encloses a 3x3 hole.
  for (let y = 1; y <= 5; y += 1) {
    for (let x = 1; x <= 5; x += 1) {
      if (x === 1 || x === 5 || y === 1 || y === 5) {
        mask[y * width + x] = 1;
      }
    }
  }
  // A body pixel inside the hole must stay unshadowed.
  body[3 * width + 3] = 1;
  const filled = fillEnclosedBackgroundHoles(mask, body, width, height);
  assert.equal(filled, 8);
  assert.equal(mask[3 * width + 3], 0);
  assert.equal(mask[0], 0);
  assert.equal(mask[6 * width + 6], 0);
  assert.equal(mask[2 * width + 2], 1);
});

test('fresh empty board produces an empty port face mask', () => {
  const game = {
    present: new Array(145).fill(false),
    topLevel: () => 0,
    topSlot: () => 0,
    position: () => 0,
    levelOf: () => 0,
  };
  const owners = {
    body: new Int16Array(W * H),
    bodyLevel: new Int8Array(W * H),
    face: new Int16Array(W * H),
    silhouetteMask: new Uint8Array(49 * 60),
  };
  const mask = computePortFaceMask(game, owners);
  assert.equal(mask.reduce((a, v) => a + (v ? 1 : 0), 0), 0);
});

test('pit cast band is opt-in and stays off by default', () => {
  const game = {
    present: new Array(145).fill(false),
    topLevel: () => 0,
    topSlot: () => 0,
    position: () => 0,
    levelOf: () => 0,
  };
  game.present[1] = true;
  game.position = (slot) => (slot === 1 ? 82 : 0);
  game.levelOf = (slot) => (slot === 1 ? 1 : 0);
  game.topLevel = (p) => {
    if (p === 82) return 1;
    if (p === 86) return 4;
    if (p === 87) return 1;
    return 0;
  };
  game.topSlot = (p) => (p === 82 ? 1 : 0);
  const owners = {
    body: new Int16Array(W * H).fill(1),
    bodyLevel: new Int8Array(W * H).fill(1),
    face: new Int16Array(W * H).fill(1),
    silhouetteMask: new Uint8Array(49 * 60).fill(1),
  };
  const base = computePortFaceMask(game, owners);
  const withPit = computePortFaceMask(game, owners, { pit: true });
  const count = (m) => m.reduce((a, v) => a + (v ? 1 : 0), 0);
  assert.ok(count(withPit) > count(base));
});
