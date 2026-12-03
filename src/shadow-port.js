// Accurate original-shadow renderer.
//
// This module implements the original DRAWONE3 shadow pass.  It starts from the recovered FIGURESHADOW region
// reference (src/shadow-model.js) and adds the background cast layers that
// have a direct counterpart in the 68K code:
//
//  * Above-left cast bitmap.  A higher stack at n2 (A5-0x470E / FIGURESHADOW
//    table input) casts its 50x60 silhouette shifted by (3,10) onto a lower
//    visible face.  The port keeps it behind an explicit visibility rule: the
//    destination pixel must be the visible face of a slot at the target
//    level, and the casting stack must be at least two levels higher.
//
//  * Bottom-right corner.  A higher tile casts a 12x9 corner piece onto the
//    visible face below-right.
//
//  * Background undercast.  The recovered 52x53 cast bitmap supplies each
//    stack's raised right bevel: the 3px right strip, staircase and corner,
//    stacked one 10px band lower per level.  The flat ground band is a single
//    continuous 40px right triangle extruded down the whole stack, so its
//    left edge does not reset horizontally at level boundaries.  Level-2
//    side casts carry a 1px outer outline (diagonal head plus vertical
//    column); level-3 and higher casts carry a second column.  The right 6px
//    of the body silhouette (shifted one band down) fill the bevel gap
//    between the continuous band and the next level's strip.  The previous
//    1px source-specific ground-cast holes are filled.
//
//  * Empty-centre FIGURESHADOW.  DRAWONE3 runs the face shadow for positions
//    84..88 as well, writing only through the level-0 body silhouette.
//
//  * Pit cast band is deliberately OFF by default.  FIGURESHADOW's neighbour
//    templates already shade those faces; addPitCastBands() is a
//    renderer-only heuristic for this state.
//
// src/render.js uses this module as its only shadow model.
//
// Against the shadow-13 oracle the renderer covers all 726 annotated red
// background pixels with 0 green.  The 12 remaining original-only pixels are
// antialiased text in "Tiles remaining"; the 5 port-only pixels are the
// intentionally filled ground-cast holes.  On the full 144-tile initial board
// there are 0 original-only and 5 port-only pixels, again the filled holes.

import layout from './layout.json' with { type: 'json' };
import templates from './shadow-templates.json' with { type: 'json' };
import { BOARD_W, BOARD_H, paintTiles } from './engine.js';
import { figureShadowSpans } from './shadow-model.js';

const W = BOARD_W;
const H = BOARD_H;
const POSITION_COUNT = 88;

const FACE_X = 8;
const FACE_Y = 2;
const TILE_W = 40;
const TILE_H = 50;
const DEPTH = 9;

// Recovered 52x53 cast bitmap geometry.  Coordinates are relative to the
// sprite origin.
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

/**
 * Enumerate the recovered 52x53 cast bitmap for one tile.
 * `opts.stairFill` adds the triangular left fill of the staircase (the
 * original PixMap is solid at x+43..x+47); `opts.outline` adds a 1px
 * right/bottom outline.  `opts.band` and `opts.side` select the flat band
 * and the raised side/staircase/corner pieces independently.
 */
export function forEachCastPixel(tile, callback, opts = {}) {
  const { stairFill = false, outline = false, band = true, side = true } = opts;
  const sx = Math.round(tile.x) - FACE_X;
  const sy = Math.round(tile.y) - FACE_Y;

  if (band) {
    for (let y = 0; y < BAND_ROWS; y += 1) {
      const x0 = sx + y;
      const x1 = x0 + TILE_W - y - 1;
      for (let x = x0; x <= x1; x += 1) callback(x, sy + BAND_START + y);
    }
  }
  if (!side) return;

  for (let y = RIGHT_STRIP_START; y < RIGHT_STRIP_END; y += 1) {
    const w = Math.min(RIGHT_STRIP_W, 1 + y - RIGHT_STRIP_START);
    const x0 = sx + RIGHT_STRIP_X;
    for (let x = x0; x < x0 + w; x += 1) callback(x, sy + y);
    if (outline) callback(x0 + w, sy + y);
  }

  for (let y = STAIR_START; y < STAIR_END; y += 1) {
    const x0 = sx + 48 - (y - STAIR_START);
    if (stairFill) {
      for (let x = sx + 43; x < x0; x += 1) callback(x, sy + y);
    }
    const x1 = x0 + 4 + (y - STAIR_START) - 1;
    for (let x = x0; x <= x1; x += 1) callback(x, sy + y);
    if (outline) callback(x1 + 1, sy + y);
  }

  for (let y = CORNER_START; y < CORNER_END; y += 1) {
    const x0 = sx + CORNER_X;
    for (let x = x0; x < x0 + CORNER_W; x += 1) callback(x, sy + y);
    if (outline) callback(x0 + CORNER_W, sy + y);
  }
}

function topLevels(game) {
  const levels = new Int8Array(POSITION_COUNT + 1);
  for (let p = 1; p <= POSITION_COUNT; p += 1) levels[p] = game.topLevel(p);
  return levels;
}

/**
 * Fill holes enclosed by the background cast bitmap.  Only body-less pixels
 * participate, so a fully shadowed tile face can never be turned into shadow.
 * Returns the number of filled pixels.
 */
export function fillEnclosedBackgroundHoles(mask, body, width = W, height = H) {
  const seen = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const push = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = y * width + x;
    if (seen[i] || mask[i] || body[i]) return;
    seen[i] = 1;
    queue[tail++] = i;
  };

  for (let x = 0; x < width; x += 1) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    push(0, y);
    push(width - 1, y);
  }

  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    const y = (i / width) | 0;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }

  let filled = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] && !seen[i] && !body[i]) {
      mask[i] = 1;
      filled += 1;
    }
  }
  return filled;
}

/**
 * The exposed right bevel of a stack overlooking a hole: one 9px-wide strip
 * at the base tile's right edge, 10px lower per level above ground.  This is
 * the vertical side shadow recovered from the original background mask.
 */
function addVerticalSideShadows(background, tiles, owners, game) {
  const { body } = owners;
  const stacks = Array.from({ length: POSITION_COUNT + 1 }, () => []);
  for (const tile of tiles) stacks[tile.pos ?? game.position(tile.slot)].push(tile);
  for (let p = 1; p <= POSITION_COUNT; p += 1) {
    const stack = stacks[p];
    if (!stack.length) continue;
    const base = stack.reduce((a, b) => (a.level <= b.level ? a : b));
    const height = Math.max(...stack.map((tile) => tile.level)) - base.level + 1;
    if (height < 2) continue;
    const x0 = Math.round(base.x) + 32;
    const y0 = layout.ybase[p - 1] + 61;
    for (let y = y0; y < y0 + 10 * (height - 1); y += 1) {
      if (y < 0 || y >= H) continue;
      for (let x = x0; x < x0 + 9; x += 1) {
        if (x < 0 || x >= W) continue;
        if (body[y * W + x] === 0) background[y * W + x] = 1;
      }
    }
  }
}

function addStackShadow(background, tiles, owners, game, options) {
  const { body } = owners;
  const { stairFill = false, outline = false } = options;
  const stacks = Array.from({ length: POSITION_COUNT + 1 }, () => []);
  for (const tile of tiles) stacks[tile.pos ?? game.position(tile.slot)].push(tile);

  const mark = (x, y) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    if (body[y * W + x] === 0) background[y * W + x] = 1;
  };
  for (let p = 1; p <= POSITION_COUNT; p += 1) {
    const stack = stacks[p];
    if (!stack.length) continue;
    const baseY = layout.ybase[p - 1] + 51;
    const base = stack.reduce((a, b) => (a.level <= b.level ? a : b));
    const height = Math.max(...stack.map((tile) => tile.level)) - base.level + 1;
    // The ground band is one continuous 40px-wide right triangle extruded
    // downward for every level of the stack; it does not reset horizontally
    // at level boundaries.  The per-tile side strips/staircase/corner below
    // supply the raised bevels to its right.
    const bx = Math.round(base.x) - FACE_X;
    const by = Math.round(base.y) - FACE_Y;
    for (let y = 0; y < BAND_ROWS * height; y += 1) {
      for (let x = bx + y; x <= bx + 39; x += 1) mark(x, by + BAND_START + y);
    }
    for (const tile of stack) {
      const level = tile.level;
      const sy = Math.round(tile.y) - FACE_Y;
      const sx = Math.round(tile.x) - FACE_X;
      const shift = baseY + 10 * (level - 1) - (sy + BAND_START);
      forEachCastPixel(
        tile,
        (x, y) => {
          // The continuous base band already covers the left triangle; the
          // per-level cell only contributes the raised bevel to its right.
          if (x <= bx + 39) return;
          const Y = y + shift;
          if (Y < 0 || Y >= H) return;
          if (x < 0 || x >= W) return;
          if (body[Y * W + x] === 0) background[Y * W + x] = 1;
        },
        { stairFill, outline },
      );
      // The original higher-level side cast carries a 1px outline on its
      // right edge: a short diagonal at the top of the 3px strip, then a
      // vertical column one pixel outside the 52px cell.
      if (tile.level >= 2) {
        const top = sy + 18 + shift;
        mark(sx + 49, top - 1);
        mark(sx + 50, top);
        mark(sx + 51, top + 1);
        for (let y = top + 2; y <= sy + 70 + shift; y += 1) mark(sx + 52, y);
        // Level 3 and higher side casts carry a second outer column one row
        // lower, so the two outline columns continue the diagonal one pixel
        // per row instead of widening by two at once.
        if (tile.level >= 3) {
          for (let y = top + 3; y <= sy + 70 + shift; y += 1) mark(sx + 53, y);
        }
      }
      // The undercast fills the raised bevel strip between the continuous
      // band and the next level's right strip.  Only the right 6px of the
      // body silhouette are visible there; the left diagonal is covered by
      // the band triangle.  Start one row above the cell top so the fill
      // joins the outline head into a continuous diagonal instead of leaving
      // an isolated 1px pixel.
      const mask = owners.silhouetteMask;
      if (mask) {
        for (let y = 0; y < 60; y += 1) {
          for (let x = 43; x < 49; x += 1) {
            if (!mask[y * 49 + x]) continue;
            const X = sx + x;
            const Y = sy + y + shift + 10;
            if (X < 0 || X >= W || Y < sy + 17 + shift || Y >= H) continue;
            if (body[Y * W + X] === 0) background[Y * W + X] = 1;
          }
        }
      }
    }
  }
}

/**
 * The top-right edge of a stack's side shadow is a continuous diagonal: the
 * bevel extends one pixel left and right per row for the first eight rows,
 * then only the right edge continues to the cast cell's second outline
 * column.  This fills the 45-degree cap that the per-level cells leave
 * stepped.
 */
function addSideBevelCaps(background, tiles, owners, game) {
  const { body } = owners;
  const mark = (x, y) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    if (body[y * W + x] === 0) background[y * W + x] = 1;
  };
  const stacks = Array.from({ length: POSITION_COUNT + 1 }, () => []);
  for (const tile of tiles) stacks[tile.pos ?? game.position(tile.slot)].push(tile);
  for (let p = 1; p <= POSITION_COUNT; p += 1) {
    const stack = stacks[p];
    if (stack.length < 2) continue;
    const top = stack.reduce((a, b) => (a.level >= b.level ? a : b));
    const height = Math.max(...stack.map((tile) => tile.level)) -
      Math.min(...stack.map((tile) => tile.level)) + 1;
    const sx = Math.round(top.x) - FACE_X;
    const sy = Math.round(top.y) - FACE_Y;
    const baseY = layout.ybase[p - 1] + 51;
    const shift = baseY + 10 * (top.level - 1) - (sy + BAND_START);
    const topY = sy + 18 + shift;
    const startY = topY - (4 * height - 3);
    const rows = 4 * height;
    for (let r = 0; r < rows; r += 1) {
      const left = Math.max(sx + 31, sx + 38 - r);
      const right = Math.min(sx + 53, sx + 39 + r);
      const Y = startY + r;
      for (let x = left; x <= right; x += 1) mark(x, Y);
    }
  }
}

/**
 * DRAWONE3 also runs FIGURESHADOW for the empty centre positions 84..88.
 * The shadow is drawn through a level-0 tile silhouette and only affects
 * board pixels, never another tile body.  The current renderer includes this
 * layer; the port must too or holes around the raised centre differ.
 */
function addEmptyCentreShadow(background, game, levels, owners) {
  const { body, silhouetteMask } = owners;
  if (!silhouetteMask) return;
  for (let p = 84; p <= 88; p += 1) {
    if (levels[p] !== 0) continue;
    const ax = layout.xbase[p - 1];
    const ay = layout.ybase[p - 1];
    const bx = ax + 1;
    const by = ay - 1;
    for (const spans of figureShadowSpans(game, p, levels)) {
      for (const [y, x0, x1] of spans) {
        const Y = ay + y;
        if (Y < 0 || Y >= H) continue;
        const sy = Y - by;
        if (sy < 0 || sy >= 60) continue;
        for (let x = x0; x <= x1; x += 1) {
          const X = ax + x;
          if (X < 0 || X >= W) continue;
          const sx = X - bx;
          if (sx < 0 || sx >= 49 || !silhouetteMask[sy * 49 + sx]) continue;
          const i = Y * W + X;
          if (body[i] === 0) background[i] = 1;
        }
      }
    }
  }
}

/**
 * The above-left cast layer.  A stack at n2 two or more levels higher projects
 * its cast bitmap onto the visible face of the target slot.  The same 1px
 * right/bottom outline expansion as the current renderer is kept.
 */
function addAboveLeftCastShadows(face, tiles, levels, owners, game) {
  const { body, bodyLevel } = owners;
  const byPos = Array.from({ length: POSITION_COUNT + 1 }, () => []);
  for (const tile of tiles) byPos[tile.pos ?? game.position(tile.slot)].push(tile);

  for (const targetTile of tiles) {
    const p = targetTile.pos ?? game.position(targetTile.slot);
    const sourcePos = templates.neighbors.n2[p];
    if (!sourcePos) continue;
    const sourceLevel = levels[sourcePos];
    const targetLevel = targetTile.level;
    if (sourceLevel - targetLevel < 2) continue;
    const source = byPos[sourcePos].find((t) => t.level === sourceLevel);
    if (!source) continue;
    const shift = DEPTH * (sourceLevel - targetLevel);

    const mark = (X, Y) => {
      if (Y < 0 || Y >= H) return;
      if (X < 0 || X >= W) return;
      const i = Y * W + X;
      const owner = body[i];
      if (!owner) return;
      if (game.position(owner) !== p) return;
      if (bodyLevel[i] !== targetLevel) return;
      if (owners.face[i] !== owner) return;
      face[i] = 1;
    };

    const sx = Math.round(source.x) - FACE_X;
    const sy = Math.round(source.y) - FACE_Y;
    forEachCastPixel(source, (x, y) => {
      const Y = y + shift;
      mark(x, Y);
      mark(x + 1, Y);
      mark(x, Y + 1);
      mark(x + 1, Y + 1);
    });

    const mask = owners.silhouetteMask;
    if (mask) {
      for (let y = 0; y < 60; y += 1) {
        for (let x = 0; x < 49; x += 1) {
          if (mask[y * 49 + x]) mark(sx + x + 3, sy + y + 10 + shift);
        }
      }
    }
  }
}

function addPitCastBands(face, tiles, levels, owners, game, mode) {
  const { body, bodyLevel } = owners;
  for (const target of tiles) {
    const p = target.pos ?? game.position(target.slot);
    // The recovered FIGURESHADOW pit relation is the n2 (above-left) stack
    // slot.  Using n1/n3 as well shades positions 82/79/87, which the live
    // shadow-12 screenshot does not.
    const q = templates.neighbors.n2[p];
    const highest = q ? levels[q] : 0;
    if (highest - target.level < 3) continue;
    if (mode === 'exposed') {
      // Only a target with an empty cell directly below (the original pit
      // case) gets the band.  shadow-12's position 82 has a tile below and
      // must stay clean.
      const below = p + 1;
      if (below <= POSITION_COUNT && levels[below] >= target.level) continue;
    }
    const mark = (X, Y) => {
      if (Y < 0 || Y >= H) return;
      if (X < 0 || X >= W) return;
      const i = Y * W + X;
      const owner = body[i];
      if (!owner) return;
      if (game.position(owner) !== p) return;
      if (bodyLevel[i] !== target.level) return;
      if (owners.face[i] !== owner) return;
      face[i] = 1;
    };
    const sx = Math.round(target.x);
    const sy = Math.round(target.y);
    const bandY = sy + 19;
    for (let y = 0; y < 10; y += 1) {
      for (let x = 0; x < TILE_W - 8; x += 1) mark(sx + x, bandY + y);
    }
    const edgeX = sx + TILE_W - 8 - 1;
    for (let y = sy; y < bandY; y += 1) mark(edgeX, y);
  }
}

/**
 * Bottom-right corner piece from a higher tile.  Kept geometry-identical to
 * the current model; it does not contribute any shadow-12 green pixels.
 */
function addCornerShadows(face, tiles, owners, game) {
  const { body } = owners;
  for (const tile of tiles) {
    const sx = Math.round(tile.x) - FACE_X;
    const sy = Math.round(tile.y) - FACE_Y;
    for (let y = CORNER_START; y < CORNER_END; y += 1) {
      const Y = sy + y;
      if (Y < 0 || Y >= H) continue;
      const row = Y * W;
      const to = Math.min(W - 1, sx + CORNER_X + CORNER_W - 1);
      for (let X = Math.max(0, sx + CORNER_X); X <= to; X += 1) {
        const i = row + X;
        const ownerSlot = body[i];
        if (!ownerSlot || owners.face[i] !== ownerSlot) continue;
        const pos = game.position(ownerSlot);
        const level = game.levelOf(ownerSlot);
        if (tile.level <= level) continue;
        const fx = layout.xbase[pos - 1] + level * DEPTH + FACE_X + 1;
        const fy = layout.ybase[pos - 1] - level * DEPTH + FACE_Y - 1;
        const dx = X - fx;
        const dy = Y - fy;
        if (tile.pos === 88 && pos >= 84 && pos <= 87) {
          face[i] = 1;
          continue;
        }
        if (dx >= 0 && dx <= 11 && dy >= 0 && dy <= 8) face[i] = 1;
      }
    }
  }
}

/**
 * FIGURESHADOW evaluated for every visible slot at its own level, exactly as
 * the current renderer does.  This is required for exposed lower bodies: a
 * two-level stack whose top face has no shadow can still expose a level-1
 * body that receives the diff0/dir2 left-bevel triangle.
 */
function computePerSlotFigureShadowFaceMask(game, owners) {
  const { body, bodyLevel } = owners;
  const mask = new Uint8Array(W * H);
  const levels = topLevels(game);
  const tiles = paintTiles(game);
  for (let p = 1; p <= POSITION_COUNT; p += 1) {
    const level = levels[p];
    if (!level) continue;
    const top = game.topSlot(p);
    for (const tile of tiles) {
      if (game.position(tile.slot) !== p) continue;
      const spans = figureShadowSpans(
        game,
        p,
        levels,
        tile.level,
        tile.slot === top,
      );
      const ax = layout.xbase[p - 1] + tile.level * DEPTH;
      const ay = layout.ybase[p - 1] - tile.level * DEPTH;
      const bodyTop = layout.ybase[p - 1] - tile.level * DEPTH - 1;
      const composite =
        tile.slot === top && p >= 85 && p <= 87
          ? templates.specials[String(p)]
          : null;
      for (const s of spans) {
        for (const [y, x0, x1] of s) {
          const Y = ay + y;
          if (Y < 0 || Y >= H) continue;
          if (Y === bodyTop + 52) continue;
          for (let x = x0; x <= x1; x += 1) {
            const X = ax + x;
            if (X < 0 || X >= W) continue;
            const i = Y * W + X;
            if (s === composite) {
              if (body[i] && bodyLevel[i] <= tile.level) mask[i] = 1;
            } else if (body[i] === tile.slot) {
              mask[i] = 1;
            }
          }
        }
      }
    }
  }
  return mask;
}

/**
 * Accurate port face mask.
 *
 * The default is the region reference plus the two face layers that have a
 * recovered original draw path: the above-left cast bitmap and the
 * bottom-right corner.  The pit band is off by default because the original
 * screenshot proves it is a renderer-only heuristic for this state; pass
 * { pit: true } to enable it, or { pit: 'exposed' } for the exposed variant.
 */
export function computePortFaceMask(game, owners, options = {}) {
  const {
    base = 'per-slot',
    aboveLeftCast = true,
    pit = false,
    corner = true,
    layers = false,
  } = options;

  const mask =
    base === 'none'
      ? new Uint8Array(W * H)
      : computePerSlotFigureShadowFaceMask(game, owners);
  const levels = topLevels(game);
  const tiles = paintTiles(game);

  const provenance = layers
    ? {
        reference: mask.slice(),
        aboveLeft: new Uint8Array(W * H),
        pit: new Uint8Array(W * H),
        corner: new Uint8Array(W * H),
      }
    : null;

  if (aboveLeftCast) {
    const layer = new Uint8Array(W * H);
    addAboveLeftCastShadows(layer, tiles, levels, owners, game);
    for (let i = 0; i < mask.length; i += 1) if (layer[i]) mask[i] = 1;
    if (provenance) provenance.aboveLeft = layer;
  }
  if (pit) {
    const layer = new Uint8Array(W * H);
    addPitCastBands(
      layer,
      tiles,
      levels,
      owners,
      game,
      pit === 'exposed' ? 'exposed' : 'legacy',
    );
    for (let i = 0; i < mask.length; i += 1) if (layer[i]) mask[i] = 1;
    if (provenance) provenance.pit = layer;
  }
  if (corner) {
    const layer = new Uint8Array(W * H);
    addCornerShadows(layer, tiles, owners, game);
    for (let i = 0; i < mask.length; i += 1) if (layer[i]) mask[i] = 1;
    if (provenance) provenance.corner = layer;
  }

  if (layers) mask.layers = provenance;
  return mask;
}

/**
 * Compute the full port shadow: the face layer plus the background undercast.
 * `options` is forwarded to computePortFaceMask.  The background layer can be
 * disabled for diagnostics with `emptyCentre: false`; `fillHoles` is an
 * optional enclosed-hole fill kept for comparison, and `stairFill`/`outline`
 * are forwarded to the cast-cell enumerator.
 */
export function computePortShadowMasks(game, tiles, owners, options = {}) {
  const { emptyCentre = true, fillHoles = false } = options;
  const background = new Uint8Array(W * H);
  const levels = topLevels(game);
  addStackShadow(background, tiles, owners, game, options);
  addVerticalSideShadows(background, tiles, owners, game);
  addSideBevelCaps(background, tiles, owners, game);
  if (emptyCentre) addEmptyCentreShadow(background, game, levels, owners);
  if (fillHoles) fillEnclosedBackgroundHoles(background, owners.body);
  const face = computePortFaceMask(game, owners, options);
  return { background, face, owners };
}

export const PORT_GEOMETRY = {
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
