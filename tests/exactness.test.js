import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ShanghaiGame,
  positionPoint,
  slotPoint,
  TILE_W,
  TILE_H,
  FACE_OX,
  FACE_OY,
} from '../src/engine.js';
import layout from '../src/layout.json' with { type: 'json' };
import oracle from './fixtures/live-oracle.json' with { type: 'json' };
import {
  BOARD_GREEN,
  SHADOW_COLOR,
  SELECTION_FACE,
  SELECTION_BOTTOM,
} from '../src/render.js';

function expectedFace(level, pos) {
  const cellX = layout.xbase[pos - 1] + level * 9 + 1;
  const cellY = layout.ybase[pos - 1] - level * 9 - 1;
  return { x: cellX + 8, y: cellY + 2 };
}

test('COLFIGURE geometry uses the live per-position base cells', () => {
  const g = new ShanghaiGame({ seed: 1 });
  for (const slot of [1, 2, 3, 22, 57, 88, 144]) {
    const pos = g.position(slot);
    const level = g.levelOf(slot);
    const want = expectedFace(level, pos);
    assert.deepEqual(
      { x: slotPoint(g, slot).x, y: slotPoint(g, slot).y },
      want,
      `slot ${slot} pos ${pos}`,
    );
  }
  assert.equal(TILE_W, 40);
  assert.equal(TILE_H, 50);
  assert.equal(FACE_OX, 8);
  assert.equal(FACE_OY, 2);
});

test('colour tile sprites are the exact 49x60 atlas crops', () => {
  for (const face of [0, 7, 31, 41]) {
    const file = `public/tiles/face${String(face).padStart(2, '0')}.png`;
    const data = fs.readFileSync(file);
    assert.equal(data.toString('ascii', 1, 4), 'PNG');
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    assert.equal(width, 49, file);
    assert.equal(height, 60, file);
  }
});

test('decoded SoundMusic scores keep the original six voice tracks', () => {
  for (const name of ['shanghai', 'victory', 'tile', 'gong', 'slide']) {
    const file = `public/audio/${name}.json`;
    const score = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(score.tracks.length, 6, file);
    assert.ok(Array.isArray(score.instrumentFile), file);
    for (const track of score.tracks) {
      for (const ev of track) {
        if (ev.k === 'n') {
          assert.equal(typeof ev.n, 'number');
          assert.equal(typeof ev.a, 'number');
          assert.equal(typeof ev.d, 'number');
          assert.equal(typeof ev.f, 'number');
          assert.ok(ev.d > 0);
        }
      }
    }
  }
  const tile = JSON.parse(fs.readFileSync('public/audio/tile.json', 'utf8'));
  const notes = tile.tracks.flat().filter((e) => e.k === 'n');
  assert.equal(notes.length, 6);
  assert.ok(notes.every((e) => e.n === 23));
});

test('oracle port metadata records the original 1-bit mask geometry', () => {
  const dir = 'tools/oracle/out';
  if (!fs.existsSync(`${dir}/buildoff.txt`)) return; // oracle not built yet
  const build = fs.readFileSync(`${dir}/buildoff.txt`, 'utf8');
  assert.match(build, /rowBytes=6/);
  assert.match(build, /bitmap=41x51/);
  const coll = fs.readFileSync(`${dir}/colloadt.txt`, 'utf8');
  assert.match(coll, /rowBytes=16/);
  assert.match(coll, /bitmap=115x142/);
  assert.match(coll, /painted=62,70,112,139/);
});

test('selection palette matches the highlighted tile reference', () => {
  const green = BOARD_GREEN.match(/[0-9a-f]{2}/gi).map((v) => parseInt(v, 16));
  assert.deepEqual(green, oracle.boardGreen);
  const shadow = SHADOW_COLOR.match(/[0-9a-f]{2}/gi).map((v) => parseInt(v, 16));
  assert.deepEqual(shadow, oracle.shadow.color);
  assert.equal(oracle.shadow.width, 40);
  assert.equal(oracle.shadow.height, 10);
  assert.equal(oracle.shadow.slant, 1);
  assert.equal(oracle.shadow.pixels, 355);
  assert.equal(oracle.shadow.offsetY, 61);
  // Display-space colours sampled from the gameplay/Show All Moves crops
  // (selection-SUM.png / selection-W.png).  The face and left side use the
  // light cyan entry; the lower side uses the blue entry.
  assert.deepEqual(SELECTION_FACE, [162, 231, 252]);
  assert.deepEqual(SELECTION_BOTTOM, [80, 176, 214]);
  assert.deepEqual(oracle.selection.face.from, [255, 252, 216]);
  assert.deepEqual(oracle.selection.bevel.from, [201, 193, 164]);
  assert.equal(oracle.state.tilesRemaining, 144);
  assert.equal(oracle.state.width, 41);
  assert.equal(oracle.state.height, 51);
  assert.equal(oracle.state.depth, 10);
  assert.equal(oracle.window.portRect[2], 441);
  assert.equal(oracle.window.portRect[3], 640);
  assert.equal(oracle.ports.atlas.width, 456);
  assert.equal(oracle.ports.atlas.height, 723);
  assert.equal(oracle.ports.tileShadow.width, 116);
  assert.equal(oracle.ports.tileShadow.height, 142);
  assert.equal(oracle.layout.slotPosAddress, 'A5-0x45A8');
  assert.equal(oracle.layout.matchesStatic, true);
  assert.equal(layout.slotPos.length, oracle.layout.slotPosCount);
  assert.equal(layout.xbase.length, 89);
  assert.equal(layout.ybase.length, 89);
  assert.deepEqual(
    [layout.xbase[oracle.layout.centerPosition - 1], layout.ybase[oracle.layout.centerPosition - 1]],
    oracle.layout.centerBase,
  );
  assert.equal(oracle.layout.matchedOrigins, 20);
  assert.equal(oracle.sprite.source, 'color-port1 coloured copy, atlas rows 5..9');
  assert.equal(oracle.sprite.colouredRowOffset, 5);
  assert.equal(oracle.sprite.colouredYOffset, 1);
  assert.equal(oracle.sprite.width, 49);
  assert.equal(oracle.sprite.height, 60);
  assert.equal(oracle.sprite.referenceFace, 12);
  assert.equal(oracle.sprite.referenceDiffs, 0);
});

test('initial shadow layer is the exact 640x441 oracle asset', () => {
  const file = 'public/images/shadow-initial.png';
  assert.ok(fs.existsSync(file), file);
  const png = fs.readFileSync(file);
  assert.equal(png.readUInt32BE(16), oracle.shadow.initialWidth);
  assert.equal(png.readUInt32BE(20), oracle.shadow.initialHeight);
  assert.equal(oracle.shadow.initialLayerPixels, 10476);
  assert.equal(oracle.shadow.initialLayer, 'images/shadow-initial.png');
});

test('A5 state offsets match the live oracle layout', () => {
  assert.equal(oracle.a5, 0x7e6c698);
  assert.equal(oracle.window.contRgn[0], 79);
  assert.equal(oracle.window.contRgn[1], 80);
  assert.equal(oracle.window.contRgn[2], 520);
  assert.equal(oracle.window.contRgn[3], 720);
});
