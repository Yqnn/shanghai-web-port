// Shared Shanghai 2.0 shadow geometry.
//
// FIGURESHADOW (CODE:3 0x0F42) builds the shading on a tile's visible face
// from the stack-height difference to its left, above-left and above
// neighbours.  It unions fixed QuickDraw region templates from
// A5-0x668C + diff*16 + direction*4.  The regions are stored here with their
// original, un-normalised coordinates and are anchored at
// (xbase + 9*level, ybase - 9*level).
//
// FIGURESHADOW is evaluated for every visible slot at that slot's own level,
// not only for the top of the stack.  A lower body's exposed bevel therefore
// receives the same neighbour rules as a top tile.  The face layer is clipped
// to the tile body that is actually visible in painter order.  This is what
// makes an AB pair behave: a higher tile's shadow never lands on the face of
// a tile that is drawn in front of it.
//
// The accurate renderer in src/shadow-port.js owns the background cast and
// the extra face layers; this module only provides the shared template spans,
// tile owners/silhouettes, and palette darkening.

import templates from './shadow-templates.json' with { type: 'json' };
import { BOARD_W, BOARD_H } from './engine.js';

const W = BOARD_W;
const H = BOARD_H;
const POSITION_COUNT = 88;

const FACE_X = 8;
const FACE_Y = 2;
const TILE_W = 40;
const TILE_H = 50;
const DEPTH = 9;

// Cast-band geometry, measured from the original sprites/screens.
const BAND_START = 61;
const BAND_ROWS = 10;
const RIGHT_STRIP_START = 18;
const RIGHT_STRIP_END = 52;
const RIGHT_STRIP_X = 49;
const RIGHT_STRIP_W = 3;
const STAIR_START = 52;
const STAIR_END = 60;
const CORNER_START = 60;
const CORNER_END = 71;
const CORNER_X = 40;
const CORNER_W = 12;

let silhouetteCache = null;

/**
 * Build the shared 49x60 tile silhouette from the first face sprite.
 * All original tiles share the same atlas mask, so one silhouette is enough
 * for visibility.  Returns an array of [dy, x0, x1] inclusive runs.
 */
export function buildSilhouette(image) {
  if (silhouetteCache) return silhouetteCache;
  const canvas = document.createElement('canvas');
  canvas.width = 49;
  canvas.height = 60;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, 49, 60);
  const data = ctx.getImageData(0, 0, 49, 60).data;
  const rows = [];
  for (let y = 0; y < 60; y += 1) {
    let x = 0;
    while (x < 49) {
      if (data[(y * 49 + x) * 4 + 3] === 0) {
        x += 1;
        continue;
      }
      const x0 = x;
      while (x < 49 && data[(y * 49 + x) * 4 + 3] !== 0) x += 1;
      rows.push([y, x0, x - 1]);
    }
  }
  silhouetteCache = rows;
  return rows;
}

/**
 * Painter-order body and face owners.
 * `tiles` is paintTiles(game): slots 144 -> 1, every present slot.
 */
export function buildOwners(tiles, silhouette) {
  const body = new Int16Array(W * H);
  const bodyLevel = new Int8Array(W * H);
  const face = new Int16Array(W * H);
  const silhouetteMask = new Uint8Array(49 * 60);
  for (const [dy, x0, x1] of silhouette) {
    for (let x = x0; x <= x1; x += 1) silhouetteMask[dy * 49 + x] = 1;
  }
  for (const tile of tiles) {
    const sx = Math.round(tile.x) - FACE_X;
    const sy = Math.round(tile.y) - FACE_Y;
    for (const [dy, x0, x1] of silhouette) {
      const y = sy + dy;
      if (y < 0 || y >= H) continue;
      const row = y * W;
      const from = Math.max(0, sx + x0);
      const to = Math.min(W - 1, sx + x1);
      for (let x = from; x <= to; x += 1) {
        body[row + x] = tile.slot;
        bodyLevel[row + x] = tile.level;
      }
    }
    const fx = Math.round(tile.x);
    const fy = Math.round(tile.y);
    for (let y = fy; y < fy + TILE_H; y += 1) {
      if (y < 0 || y >= H) continue;
      const row = y * W;
      const from = Math.max(0, fx);
      const to = Math.min(W - 1, fx + TILE_W - 1);
      for (let x = from; x <= to; x += 1) face[row + x] = tile.slot;
    }
  }
  return { body, bodyLevel, face, silhouetteMask };
}

function topLevels(game) {
  const levels = new Int8Array(POSITION_COUNT + 1);
  for (let p = 1; p <= POSITION_COUNT; p += 1) levels[p] = game.topLevel(p);
  return levels;
}

/**
 * Enumerate the 40x10 slanted band of one tile's cast bitmap.
 * The band is the horizontal ground shadow below a stack.
 */
/**
 * FIGURESHADOW's template selection for one position.
 */
export function figureShadowSpans(
  game,
  p,
  levels = topLevels(game),
  level = levels[p],
  includeSpecial = true,
) {
  const n1 = templates.neighbors.n1[p];
  const n2 = templates.neighbors.n2[p];
  const n3 = templates.neighbors.n3[p];
  const h1 = n1 ? levels[n1] : 0;
  const h2 = n2 ? levels[n2] : 0;
  const h3 = n3 ? levels[n3] : 0;
  const out = [];
  const add = (diff, dir) => {
    if (diff < 0 || diff > 4) return;
    const t = templates.templates[diff * 4 + dir];
    if (t && t.spans.length) out.push(t.spans);
  };
  if (h1 > level) add(h1 - level, 0);
  if (h2 > level) add(h2 - level, 1);
  if (h2 >= level && h1 < level) add(h2 - level, 2);
  if (h3 > level) add(h3 - level, 3);
  const special = includeSpecial ? templates.specials[String(p)] : null;
  // Positions 85..87 carry the composite shadow of the raised centre tile
  // (position 88).  With the centre empty there is nothing to cast it.
  const centre = p >= 85 && p <= 87 ? levels[88] : 0;
  // Position 28's composite left-bevel triangle is cast by the position-1
  // stack (its n1/n2 neighbour).  Once that far corner is empty the original
  // FIGURESHADOW region is empty, even though position 28 is still occupied.
  const p28gate = p === 28 && (levels[1] || 0) === 0 ? false : true;
  if (
    special &&
    special.length &&
    p28gate &&
    (p < 85 || p > 87 || centre > level)
  ) {
    out.push(special);
  }
  return out;
}

/**
 * Darken one composed pixel with the original shadow palette.
 */
export function shadowPixel(r, g, b) {
  if (r === 0 && g === 136 && b === 0) return [25, 63, 0];
  // Raw-palette shadow entries.  The renderer applies the display curve after
  // this lookup: #928772 -> #AFA694 (ivory face), #646335 -> #878658
  // (beige side), #916D00 -> #AE8F00 (gold).
  if (r >= 245 && g >= 240 && b >= 190) return [146, 135, 114];
  if (
    r >= 180 &&
    g >= 175 &&
    r - b >= 20 &&
    g - b >= 15 &&
    r - g <= 25
  ) {
    return [100, 99, 53];
  }
  if (r >= 200 && g >= 150 && b < 110) return [145, 109, 0];
  return [Math.round(r * 0.57), Math.round(g * 0.53), Math.round(b * 0.53)];
}

// Exported geometry for tests/documentation.
export const SHADOW_GEOMETRY = {
  FACE_X,
  FACE_Y,
  TILE_W,
  TILE_H,
  DEPTH,
  BAND_START,
  BAND_ROWS,
  RIGHT_STRIP_START,
  RIGHT_STRIP_END,
  RIGHT_STRIP_X,
  RIGHT_STRIP_W,
  STAIR_START,
  STAIR_END,
  CORNER_START,
  CORNER_END,
  CORNER_X,
  CORNER_W,
};
