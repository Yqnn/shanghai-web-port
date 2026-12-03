// Rendering for the Shanghai 2.0 port.
//
// The colour presentation uses the original Flex `Tiles` bodies.  Each 50x60
// atlas cell begins with two columns of the preceding cell's shadow; the
// authentic tile is the 49x60 area at +2 (including the 1px right outline) and its face is at +8,+2.  It already contains the 40x50 face,
// the isometric left/bottom sides, the black outline and the cast shadow, so
// the renderer no longer invents any of them.
//
// Board geometry comes from COLFIGURE (CODE:5 0x3AAE):
//   cell x = gridX * 41 - 44 + level * 9
//   cell y = gridY * 51 - 36 - level * 9
// Positions 1..3 get the original +25 px half-cell adjustment.
//
// Selection is the original neutral-colour highlight: the game replaces the
// ivory/beige side and face background with the cyan palette entry while
// leaving the black outline and the saturated tile art untouched.  The exact
// QuickDraw colour path is CODE:3 0x12AA.
//
// PICT/Flex/cicn assets are stored in raw Mac palette space.  They are
// converted once at load with the recovered display curve; CSS-authored UI
// colours are already display-space and are not converted.
//
// The 640x441 canvas is the content area of WIND 356.  The title picture is
// the original 640x480 MainTitle Flex image, so the canvas grows while the
// title is showing.

import {
  TILE_W,
  TILE_H,
  BOARD_W,
  BOARD_H,
  paintTiles,
} from './engine.js';
import layout from './layout.json' with { type: 'json' };
import {
  buildSilhouette,
  buildOwners,
  shadowPixel,
} from './shadow-model.js';
import { computePortShadowMasks } from './shadow-port.js';
import selectedPalettes from './selected-palettes.json' with { type: 'json' };
import {
  displayImage,
  displayRGB,
  toDisplayRGB,
  toRawRGB,
} from './display.js';

const FACE_IMAGES = new Map();

function positionAt(x, y) {
  for (let p = 1; p <= layout.xbase.length; p += 1) {
    if (layout.xbase[p - 1] === x && layout.ybase[p - 1] === y) return p;
  }
  return 0;
}
const POSITION_LEFT = [];
const POSITION_BOTTOM = [];
for (let p = 1; p <= layout.xbase.length; p += 1) {
  POSITION_LEFT[p] = positionAt(layout.xbase[p - 1] - 41, layout.ybase[p - 1]);
  POSITION_BOTTOM[p] = positionAt(layout.xbase[p - 1], layout.ybase[p - 1] + 51);
}

/**
 * The original renders a raised tile's left/bottom side border in the dark
 * beige material only when that edge is exposed on both the tile and the tile
 * directly below it.  If either has a same-level neighbour in that direction,
 * the border remains black.  The raised-centre level-5 tile has no tile
 * directly below at the same position, so it also remains black.
 */
export function sideBorderIsGray(occupiedAt, pos, level, direction) {
  const neighbour = direction === 'left' ? POSITION_LEFT[pos] : POSITION_BOTTOM[pos];
  const occupied = (p, l) => p > 0 && occupiedAt.has(`${p}:${l}`);
  return (
    occupied(pos, level - 1) &&
    !occupied(neighbour, level) &&
    !occupied(neighbour, level - 1)
  );
}
const IMAGES = new Map();

// Sprite 49x60; the 40x50 face is at +8,+2; column 48 is the right outline.  The sprite is the original
// 50x60 atlas cell cropped at +2 (the previous cell's shadow).
export const SPRITE_W = 49;
export const SPRITE_H = 60;
export const FACE_X = 8;
export const FACE_Y = 2;
export const TILE_DEPTH = 10;

// Exact palette captured from live snapshots of the original app in
// Infinite Mac.
export const BOARD_GREEN = '#008800'; // raw CLUT 95
export const SHADOW_COLOR = '#193F00'; // raw CLUT 155
export const BOARD_GREEN_DISPLAY = displayRGB([0, 136, 0]);
export const SHADOW_COLOR_DISPLAY = displayRGB([25, 63, 0]);
const SHADOW_COLOR_DISPLAY_RGB = toDisplayRGB([25, 63, 0]);
const PORT_SIDE_BORDER = '#aa9f8c';
const PORT_SIDE_BORDER_SHADOW = [77, 64, 31]; // #4d401f
export const SELECTION_FACE = [162, 231, 252]; // #A2E7FC
export const SELECTION_BOTTOM = [80, 176, 214]; // #50B0D6
const SELECTED_IMAGES = new Map();
const SELECTED_PALETTES = new Map(
  Object.entries(selectedPalettes).map(([face, rows]) => [
    Number(face),
    new Map(rows.map(([r, g, b, tr, tg, tb]) => [(r << 16) | (g << 8) | b, [tr, tg, tb]])),
  ]),
);

export const FACE_LABELS = [
  '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'E', 'S', 'W', 'N',
  'Rd', 'Gr', 'Wh',
  'Sp', 'Su', 'Au', 'Wi',
  'Or', 'Pl', 'Mu', 'Ba',
];

// The original victory/title dragon is composed from two Flex pages:
// NewBody is the complete 352x155 dragon and NewHeads is a 10-frame atlas of
// head and fire poses.  The atlas rectangles are the ones the original
// animation passes to QuickDraw (`export_87`, CODE:3 0x336A): six 128x102
// head poses at y=1 and four 187x122 fire poses at y=105.  COLBREATH overlays
// every pose at the same point, (210,0) from the body origin, so the pose art
// itself supplies the head movement.
export const VICTORY_BODY_RECT = [1, 1, 340, 153];
export const VICTORY_BODY_X = 120;
export const VICTORY_BODY_Y = 125;
export const VICTORY_HEAD_FRAMES = [
  [1, 1, 127, 102],
  [130, 1, 129, 102],
  [261, 1, 136, 102],
  [399, 1, 124, 102],
  [525, 1, 124, 102],
  [651, 1, 149, 102],
  [1, 105, 187, 122],
  [190, 105, 187, 122],
  [379, 105, 187, 122],
  [568, 105, 187, 122],
];
// Every head pose is overlaid at the same point relative to the body.  The
// original passes the two points (120,125) and (210,0) to COLBREATH; the
// movement comes from the pose art itself, not from moving the sprite.
export const VICTORY_HEAD_X = 210;
export const VICTORY_HEAD_Y = 0;
// Rear back, then breathe fire.  The four magenta atlas poses are palette
// variants of the same fire frames; selecting them directly would make the
// whole dragon flash magenta, so the fire loop uses the three orange poses.
const VICTORY_SEQUENCE = [0, 1, 2, 3, 4, 5, 3, 4, 5];
const VICTORY_STEP_SECONDS = 0.35;

export function preloadImages(onProgress) {
  const list = [];
  for (let f = 0; f < 42; f++) {
    list.push({
      key: `face${f}`,
      url: `tiles/face${String(f).padStart(2, '0')}.png`,
      map: FACE_IMAGES,
    });
  }
  list.push({ key: 'title', url: 'images/title.png', map: IMAGES });
  list.push({ key: 'logo', url: 'images/logo.png', map: IMAGES });
  list.push({ key: 'bg-tiger', url: 'images/bg-tiger.png', map: IMAGES });
  list.push({ key: 'bg-pavilion', url: 'images/bg-pavilion.png', map: IMAGES });
  list.push({ key: 'bg-dragon', url: 'images/bg-dragon.png', map: IMAGES });
  // NewBody/NewHeads are the colour dragon used by the original win
  // animation.  The original copies the Flex cells opaquely: their table
  // green surrounds the sprite and covers the background picture inside the
  // copied rectangles, exactly as COLBREATH does.
  list.push({ key: 'dragon-body', url: 'images/dragon-body.png', map: IMAGES });
  list.push({ key: 'dragon-heads', url: 'images/dragon-heads.png', map: IMAGES });
  let done = 0;
  return Promise.all(
    list.map(
      (item) =>
        new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            item.map.set(item.key, displayImage(img));
            done++;
            onProgress?.(done / list.length);
            resolve();
          };
          img.onerror = () => {
            done++;
            onProgress?.(done / list.length);
            resolve();
          };
          img.src = item.url;
        }),
    ),
  );
}

export function faceImage(face) {
  return FACE_IMAGES.get(`face${face}`) || null;
}

function fallbackInk(face) {
  if (face < 9) return '#4259ff';
  if (face < 18) return '#008800';
  if (face < 27) return '#dd0000';
  if (face < 31) return '#282018';
  if (face < 34) return '#dd0000';
  return '#8a4b00';
}

function drawFallbackFace(ctx, face, x, y) {
  ctx.fillStyle = '#fffbd7';
  ctx.fillRect(x, y, TILE_W, TILE_H);
  ctx.fillStyle = fallbackInk(face);
  ctx.font = 'bold 20px Charcoal, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(FACE_LABELS[face] ?? '?', x + TILE_W / 2, y + TILE_H / 2);
}

function selectedImage(face) {
  if (SELECTED_IMAGES.has(face)) return SELECTED_IMAGES.get(face);
  const img = faceImage(face);
  if (!img || !(img.naturalWidth || img.width)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_W;
  canvas.height = SPRITE_H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, SPRITE_W, SPRITE_H);
  const data = ctx.getImageData(0, 0, SPRITE_W, SPRITE_H);
  const px = data.data;
  // The face can use a coloured material background (the SPR tile's green
  // field), not just ivory.  Find the dominant colour inside the 40x50 face
  // and promote that material to the neutral selection colour.  Saturated
  // artwork such as BAM's leaves is smaller and stays untouched.
  const counts = new Map();
  for (let y = FACE_Y; y < FACE_Y + TILE_H; y += 1) {
    for (let x = FACE_X; x < FACE_X + TILE_W; x += 1) {
      const off = (y * SPRITE_W + x) * 4;
      if (px[off + 3] === 0) continue;
      const key = (px[off] << 16) | (px[off + 1] << 8) | px[off + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  let faceBackground = -1;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      bestCount = count;
      faceBackground = key;
    }
  }
  const bgR = (faceBackground >> 16) & 0xff;
  const bgG = (faceBackground >> 8) & 0xff;
  const bgB = faceBackground & 0xff;
  const palette = SELECTED_PALETTES.get(face);
  for (let y = 0; y < SPRITE_H; y += 1) {
    for (let x = 0; x < SPRITE_W; x += 1) {
      const i = (y * SPRITE_W + x) * 4;
      if (px[i + 3] === 0) continue;
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const insideFace =
        x >= FACE_X && x < FACE_X + TILE_W && y >= FACE_Y && y < FACE_Y + TILE_H;
      if (insideFace) {
        if (palette) {
          // Season faces use a per-tile selection palette recovered from the
          // original selected captures.  Apply it by colour instead of
          // pasting the captured bitmap, so the artwork keeps its exact
          // geometry.
          const target = palette.get((r << 16) | (g << 8) | b);
          if (target) {
            px[i] = target[0];
            px[i + 1] = target[1];
            px[i + 2] = target[2];
          }
        } else if (r === bgR && g === bgG && b === bgB) {
          // Highlight the face's background material by exact colour.  Artwork
          // and the beige face border are preserved.
          px[i] = SELECTION_FACE[0];
          px[i + 1] = SELECTION_FACE[1];
          px[i + 2] = SELECTION_FACE[2];
        }
        continue;
      }
      // Outside the face the two visible sides are different materials.
      // The left side is ivory (the face background), while the lower side
      // is the main beige.  Mapping by material keeps their 45-degree
      // boundary and the bottom-left vertex intact.
      if (r >= 245 && g >= 240 && b >= 190) {
        px[i] = SELECTION_FACE[0];
        px[i + 1] = SELECTION_FACE[1];
        px[i + 2] = SELECTION_FACE[2];
      } else if (
        r >= 190 &&
        g >= 180 &&
        r - b >= 20 &&
        g - b >= 15 &&
        r - g <= 25
      ) {
        px[i] = SELECTION_BOTTOM[0];
        px[i + 1] = SELECTION_BOTTOM[1];
        px[i + 2] = SELECTION_BOTTOM[2];
      }
    }
  }
  ctx.putImageData(data, 0, 0);
  SELECTED_IMAGES.set(face, canvas);
  return canvas;
}

export function drawTile(ctx, face, x, y, level, opts = {}) {
  const { selected, hint, dim } = opts;
  const fx = Math.round(x);
  const fy = Math.round(y);
  const w = TILE_W;
  const h = TILE_H;
  const sx = fx - FACE_X;
  const sy = fy - FACE_Y;

  ctx.imageSmoothingEnabled = false;
  const img = selected || hint ? selectedImage(face) : faceImage(face);
  if (img && img.complete !== false && (img.naturalWidth || img.width)) {
    // The original 49x60 sprite contains the tile's face, 3-D sides and cast
    // shadow as one piece; drawing it whole is the exact colour rendering.
    ctx.drawImage(img, sx, sy, SPRITE_W, SPRITE_H);
  } else {
    drawFallbackFace(ctx, face, fx, fy);
  }

  if (dim) {
    ctx.fillStyle = 'rgba(255,251,215,0.55)';
    ctx.fillRect(fx, fy, w, h);
  }
}

export class BoardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.titleTime = 0;
    this.hintSlots = new Set();
    this.shadows = true;
    this.showTitle = true;
    this.messageLines = null;
    this.flashSlot = 0;
    this.background = 'none';
    this.screen = '';
    this.shadowKey = '';
    this.portMasks = null;
    this.victoryActive = false;
    this.victoryTime = 0;
    this.victoryDuration = 0;
    this.syncCanvas();
  }

  syncCanvas() {
    const screen = this.showTitle ? 'title' : 'board';
    if (this.screen === screen) return;
    this.screen = screen;
    if (this.showTitle) {
      this.canvas.width = 640;
      this.canvas.height = 480;
    } else {
      this.canvas.width = BOARD_W;
      this.canvas.height = BOARD_H;
    }
    this.ctx = this.canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
  }

  setGame(game) {
    this.game = game;
  }

  setHint(hint) {
    if (!hint) {
      this.hintSlots = new Set();
    } else if (hint instanceof Set) {
      this.hintSlots = new Set(hint);
    } else if (Array.isArray(hint) && Array.isArray(hint[0])) {
      this.hintSlots = new Set(hint.flat());
    } else {
      this.hintSlots = new Set(hint);
    }
  }

  setMessage(lines) {
    this.messageLines = lines && lines.length ? lines : null;
  }

  startVictory(duration = 0) {
    this.victoryActive = true;
    this.victoryTime = 0;
    this.victoryDuration = duration || 0;
  }

  stopVictory() {
    this.victoryActive = false;
    this.victoryTime = 0;
    this.victoryDuration = 0;
  }

  selectedSprite(face) {
    return selectedImage(face);
  }

  tileAt(x, y) {
    if (!this.game || this.showTitle || !this.portMasks?.owners) return 0;
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || px >= BOARD_W || py < 0 || py >= BOARD_H) return 0;
    // HITTEST (CODE:3 0x2834) walks the tile regions from the highest level
    // down and returns the tile visible at the point.  The body-owner map is
    // the same information: a partially exposed lower tile is a legal hit and
    // FREECHECK then explains why it cannot be taken.
    const slot = this.portMasks.owners.body[py * BOARD_W + px] || 0;
    return slot && this.game.present[slot] ? slot : 0;
  }

  draw(dt = 0) {
    this.syncCanvas();
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.showTitle) {
      this.drawTitle(dt);
      return;
    }
    // The colour window's table green (the original RGBBackColor value,
    // matching the screenshots; the Flex atlas uses it as a key colour).
    // The 49x60 sprites carry the same green in their corners, so using any
    // other fill leaves visible halos around every stack.
    ctx.fillStyle = BOARD_GREEN_DISPLAY;
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    if (this.background && this.background !== 'none') {
      const bg = IMAGES.get(`bg-${this.background}`);
      if (bg) {
        ctx.imageSmoothingEnabled = false;
        // The original draws the painting at a fixed window offset, not
        // centred: a live Tiger capture aligns at (129,15).
        ctx.drawImage(bg, 129, 15);
      }
    }
    if (!this.game) return;
    if (this.victoryActive) {
      // The original end-game path clears the board messages/HUD before
      // LOADBGTITLE and plays the dragon over the selected background
      // painting.  Board tiles and counters are therefore not visible during
      // the celebration.
      this.drawVictory(dt);
      return;
    }
    this.drawBoard();
  }

  drawVictory(dt) {
    const body = IMAGES.get('dragon-body');
    const heads = IMAGES.get('dragon-heads');
    if (!body || !heads) return;
    this.victoryTime += dt;
    const frame =
      VICTORY_SEQUENCE[
        Math.floor(this.victoryTime / VICTORY_STEP_SECONDS) % VICTORY_SEQUENCE.length
      ];
    const [bsx, bsy, bsw, bsh] = VICTORY_BODY_RECT;
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      body,
      bsx,
      bsy,
      bsw,
      bsh,
      VICTORY_BODY_X,
      VICTORY_BODY_Y,
      bsw,
      bsh,
    );
    // COLBREATH erases the 187x102 head rectangle to the table green before
    // each pose, then copies the pose over it.  This also removes the body's
    // baked rest-pose head from the cell.
    ctx.fillStyle = BOARD_GREEN_DISPLAY;
    ctx.fillRect(
      VICTORY_BODY_X + VICTORY_HEAD_X,
      VICTORY_BODY_Y + VICTORY_HEAD_Y,
      187,
      102,
    );
    const [hsx, hsy, hsw, hsh] = VICTORY_HEAD_FRAMES[frame];
    ctx.drawImage(
      heads,
      hsx,
      hsy,
      hsw,
      hsh,
      VICTORY_BODY_X + VICTORY_HEAD_X,
      VICTORY_BODY_Y + VICTORY_HEAD_Y,
      hsw,
      hsh,
    );
  }

  drawTitle(dt) {
    const ctx = this.ctx;
    ctx.fillStyle = '#061a10';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const title = IMAGES.get('title');
    if (title) {
      // MainTitle is the original 640x480 painted title.
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(title, 0, 0, 640, 480);
      ctx.imageSmoothingEnabled = false;
    }
    this.titleTime += dt;
  }

  drawBoard() {
    const ctx = this.ctx;
    const game = this.game;
    const tiles = paintTiles(game);
    const occupiedAt = new Set(tiles.map((tile) => `${tile.pos}:${tile.level}`));

    // Painter order: slot descending (144 -> 1), every present slot.  This
    // is the original's overlap order and fills exposed stack sides.
    for (const tile of tiles) {
      const level = tile.level;
      const sx = Math.round(tile.x) - FACE_X;
      const sy = Math.round(tile.y) - FACE_Y;
      const selected =
        (game.selState >= 1 && game.first === tile.slot) ||
        (game.selState === 2 && game.second === tile.slot) ||
        this.flashSlot === tile.slot;
      const hint = this.hintSlots.has(tile.slot);
      // The 1px outer left outline is the original atlas column x=1: white
      // page above the bevel, black from the top of the side to the bottom.
      ctx.fillStyle = '#000000';
      ctx.fillRect(sx - 1, sy + 10, 1, 51);
      drawTile(ctx, game.face[tile.slot], tile.x, tile.y, level, {
        selected,
        hint,
      });
      ctx.fillStyle = '#000000';
      ctx.fillRect(sx, sy + 60, 40, 1);
      // The original side-face border of a stacked tile is the dark beige
      // material only when that edge is exposed on both the tile and the tile
      // directly below it.  If either has a same-level neighbour in that
      // direction, the border stays black.  The raised centre tile sits on
      // four tiles instead of one directly below, so it also stays black.
      if (level > 1) {
        const pos = game.position(tile.slot);
        if (sideBorderIsGray(occupiedAt, pos, level, 'left')) {
          ctx.fillStyle = PORT_SIDE_BORDER;
          ctx.fillRect(sx - 1, sy + 11, 1, 50);
        }
        if (sideBorderIsGray(occupiedAt, pos, level, 'bottom')) {
          ctx.fillStyle = PORT_SIDE_BORDER;
          ctx.fillRect(sx - 1, sy + 60, 40, 1);
        }
      }
    }
    if (this.shadows) this.applyShadows(tiles);
    this.drawBoardText();
  }


  drawBoardText() {
    const ctx = this.ctx;
    const game = this.game;
    if (!game) return;
    ctx.fillStyle = '#000';
    ctx.font = '12px Geneva, "DejaVu Sans", Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    // TELLHOWM (CODE:3 0x4856) places the two-line counter at (5,336)/(5,348)
    // in the colour window.  The value is updated every move.
    ctx.fillText('Tiles', 5, 336);
    ctx.fillText(`remaining: ${game.remaining}`, 5, 348);
    if (game.mode === 'challenge') {
      const active = game.currentPlayer;
      const ys = [86, 341];
      const clockY = [102, 357];
      const shortName = (name) => {
        let out = name;
        while (out.length > 1 && ctx.measureText(out).width > 90) out = out.slice(0, -1);
        return out;
      };
      for (let i = 0; i < 2; i += 1) {
        ctx.fillStyle = '#000';
        ctx.globalAlpha = i === active ? 1 : 0.5;
        ctx.fillText(shortName(game.players[i]), 476, ys[i]);
        ctx.fillText(`: ${game.scores[i]}`, 570, ys[i]);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillText(
        formatTime(Math.max(0, Math.ceil(game.turnLeft))),
        571,
        clockY[active],
      );
      return;
    }
    if (game.mode === 'tournament' && game.timeLimit > 0) {
      const left = Math.max(0, Math.ceil(game.timeLimit - game.elapsed));
      ctx.fillStyle = '#000';
      ctx.fillText(`Time left: ${formatTime(left)}`, 541, 336);
    }
    if (!this.messageLines) return;
    const lines = this.messageLines.slice(0, 4);
    // MESSAGE (CODE:5 0x58D2): the single-line click prompt is drawn at
    // (470,90)+20,+7.  Other messages start at (470,90), wrap at (470,102)
    // and indented (513,114)/(513,126).  The first line therefore sits a
    // little to the right of the continuation lines.
    if (lines.length === 1 && lines[0] === 'Click on a tile.') {
      ctx.fillText(lines[0], 491, 96);
      return;
    }
    const xs = [470, 470, 513, 513];
    const ys = [90, 102, 114, 126];
    lines.forEach((line, i) => {
      let x = xs[i];
      // The original wraps the last "first tile." line under the previous
      // line; align their right edges so the indentation reads as intended.
      if (i > 0 && line === 'first tile.') {
        x = xs[i - 1] + ctx.measureText(lines[i - 1]).width - ctx.measureText(line).width;
      }
      ctx.fillText(line, x, ys[i]);
    });
  }

  // Apply the two recovered shadow layers after the board has been composed:
  // the cast band on the background and FIGURESHADOW's shading on the visible
  // top faces.  The face layer is clipped to the visible face of the casting
  // stack, so an AB pair and tile sides cannot receive a neighbour's shadow.
  applyShadows(tiles) {
    const ctx = this.ctx;
    const key = this.game.present.map((p) => (p ? 1 : 0)).join('');
    if (key !== this.shadowKey) {
      this.shadowKey = key;
      const img = faceImage(0);
      if (!img) return;
      const silhouette = buildSilhouette(img);
      const owners = buildOwners(tiles, silhouette);
      this.portMasks = computePortShadowMasks(this.game, tiles, owners, { pit: true });
    }
    const { background, face } = this.portMasks;
    const faceMask = face;
    const frame = ctx.getImageData(0, 0, BOARD_W, BOARD_H);
    const px = frame.data;
    for (let i = 0, p = 0; i < px.length; i += 4, p += 1) {
      if (!background[p] && !faceMask[p]) continue;
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      // Tile borders are the same beige material (#a99f8d / #aaa18f).  When
      // a shadow reaches them they darken to the original olive border tone
      // instead of the generic beige fallback.
      if (
        r >= 166 &&
        r <= 174 &&
        g >= 157 &&
        g <= 164 &&
        b >= 138 &&
        b <= 146
      ) {
        px[i] = PORT_SIDE_BORDER_SHADOW[0];
        px[i + 1] = PORT_SIDE_BORDER_SHADOW[1];
        px[i + 2] = PORT_SIDE_BORDER_SHADOW[2];
        continue;
      }
      // The cast band is a board-background layer.  On the plain green board
      // it takes the recovered palette entry; over a painted background it
      // darkens the painting in place so the cast shadow remains part of the
      // picture instead of punching a solid green hole through it.
      if (background[p]) {
        // Never paint the background cast over a black tile outline; the
        // original keeps those 1px borders visible above the shadow.
        if (r === 0 && g === 0 && b === 0) continue;
        const bg = this.background && this.background !== 'none'
          ? IMAGES.get(`bg-${this.background}`)
          : null;
        const overPicture =
          bg &&
          p % BOARD_W >= 129 &&
          p % BOARD_W < 129 + bg.width &&
          Math.floor(p / BOARD_W) >= 15 &&
          Math.floor(p / BOARD_W) < 15 + bg.height;
        if (overPicture) {
          px[i] = Math.round(r * 0.55);
          px[i + 1] = Math.round(g * 0.55);
          px[i + 2] = Math.round(b * 0.55);
        } else {
          // Raw #193F00 -> display #356300, matching the reference shadow.
          px[i] = SHADOW_COLOR_DISPLAY_RGB[0];
          px[i + 1] = SHADOW_COLOR_DISPLAY_RGB[1];
          px[i + 2] = SHADOW_COLOR_DISPLAY_RGB[2];
        }
        continue;
      }
      const [nr, ng, nb] = toDisplayRGB(
        shadowPixel(...toRawRGB([r, g, b])),
      );
      px[i] = nr;
      px[i + 1] = ng;
      px[i + 2] = nb;
    }
    ctx.putImageData(frame, 0, 0);
  }


}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
