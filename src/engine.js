// Shanghai 2.0 (Activision, 1989) — game engine.
//
// The board geometry, slot ordering and blocking tables are the original
// ones recovered from the A5 world in `DATA`/`ZERO`.  The static layout is
// stored in `layout.json`:
//
//   slot -> position        144 words at decompressed-A5 offset 0x2557
//   position -> grid x      89 words at 0x272B
//   position -> grid y      89 words at 0x27DE
//
// The grid is the original 16x9 Turtle: 88 used positions, 52 single, 20
// double, 12 triple and 4 quadruple stacks, plus the raised centre tile on
// the centre stack.  Coordinates are kept in half-tile units.  Free checks
// use the original precomputed cover/neighbour tables, not a geometric
// approximation.
//
// Colour presentation (COLFIGURE, CODE:5 0x3AAE): 41x51 pixels per tile
// grid unit, 10 px tile depth (9 px layer step), and the 640x441 colour
// window.

import layout from './layout.json' with { type: 'json' };

// Colour-mode geometry from COLFIGURE (CODE:5 0x3AAE).  The final A5
// per-position x/y tables (A5-0x4272 / A5-0x41C0) already contain the grid,
// the positions 1..3 half-cell adjustment and the centred raised tile; each
// stack level adds (+9, -9).  Those tables live in layout.xbase/ybase.
export const TILE_W = 40;
export const TILE_H = 50;
export const TILE_PITCH_X = 41;
export const TILE_PITCH_Y = 51;
export const LEVEL_DX = 9;
export const LEVEL_DY = -9;
export const STEP_X = TILE_PITCH_X / 2;
export const STEP_Y = TILE_PITCH_Y / 2;
export const BOARD_W = 640;
export const BOARD_H = 441;
// Live Infinite Mac capture: the original sprite origin is one pixel right
// and one pixel up from the old -44/-36 constants.
// Per-position base cells recovered from the live A5 x/y tables
// (A5-0x4272 / A5-0x41C0).  These already encode the centre and the
// half-cell positions 1..3, so the renderer no longer recomputes them from
// the grid and cannot drift by a pixel.

export const FACE_OX = 8;
export const FACE_OY = 2;

export const FACE_DOTS = 0; // 0..8   dots 1..9
export const FACE_BAMS = 9; // 9..17
export const FACE_CRAKS = 18; // 18..26
export const FACE_WINDS = 27; // 27..30 East South West North
export const FACE_DRAGONS = 31; // 31..33 Red Green White
export const FACE_SEASONS = 34; // 34..37 any season matches any season
export const FACE_FLOWERS = 38; // 38..41 any flower matches any flower
export const SLOT_COUNT = 144;
export const POSITION_COUNT = 89;

// The deck order used by SCRAMBLE.  Four copies of the 34 ordinary faces and
// one copy of each of the eight bonus faces (A5-0x4300.. shows the original
// runs of four equal values).
export function makeDeck() {
  const deck = [];
  for (let face = 0; face < 34; face++) {
    for (let i = 0; i < 4; i++) deck.push(face);
  }
  for (let face = 34; face < 42; face++) deck.push(face);
  return deck;
}

// QuickDraw's Random() is an additive 16807 LCG.  We keep a seeded generator
// so tests are reproducible; the UI seeds it from Date.now().
export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function random() {
    s = (Math.imul(s, 16807) + 0) >>> 0;
    if (s === 0) s = 1;
    return s & 0x7fff;
  };
}

export function faceGroup(face) {
  if (face >= FACE_SEASONS && face < FACE_FLOWERS) return 'season';
  if (face >= FACE_FLOWERS) return 'flower';
  return face;
}

export function facesMatch(a, b) {
  if (a === b) return true;
  const g = faceGroup(a);
  return g === 'season' || g === 'flower' ? g === faceGroup(b) : false;
}

export const MODES = {
  SOLITAIRE: 'solitaire',
  TEAM: 'team',
  TOURNAMENT: 'tournament',
  CHALLENGE: 'challenge',
};

export class ShanghaiGame {
  constructor(opts = {}) {
    this.mode = opts.mode || MODES.SOLITAIRE;
    this.seed = opts.seed || 1;
    this.rng = makeRng(this.seed);
    this.onChange = opts.onChange || (() => {});
    this.players = opts.players || ['Player 1', 'Player 2'];
    this.turnSeconds = opts.turnSeconds || 0;
    this.timeLimit = opts.timeLimit || 0; // tournament limit in seconds
    this.reset();
  }

  reset() {
    this.seed = this.seed >>> 0 || 1;
    this.rng = makeRng(this.seed);
    this.present = new Array(SLOT_COUNT + 1).fill(true);
    this.face = new Array(SLOT_COUNT + 1).fill(0);
    this.history = [];
    this.moves = [];
    this.remaining = SLOT_COUNT;
    this.selected = 0;
    this.first = 0;
    this.second = 0;
    this.selState = 0;
    this.pairReady = false;
    this.paused = false;
    this.over = false;
    this.won = false;
    this.elapsed = 0;
    this.turnLeft = this.turnSeconds;
    this.currentPlayer = 0;
    this.scores = [0, 0];
    this.passes = 0;
    this.misses = 0;
    this.overReason = '';
    this.autoEnd = true;
    this.lastMinuteClick = 0;
    this.deal();
  }

  deal() {
    const deck = makeDeck();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = this.rng() % (i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    for (let slot = 1; slot <= SLOT_COUNT; slot++) {
      this.face[slot] = deck[slot - 1];
    }
    // Rebuild the stack order: slots 1..88 are the tops, the rest are deeper.
    this.stack = new Map();
    for (let pos = 1; pos < POSITION_COUNT; pos++) this.stack.set(pos, []);
    for (let slot = 1; slot <= SLOT_COUNT; slot++) {
      const pos = layout.slotPos[slot - 1];
      this.stack.get(pos).push(slot);
    }
    // The original order is top first (slots 1..88), then deeper slots.
    for (const slots of this.stack.values()) slots.sort((a, b) => a - b);
    this.remaining = SLOT_COUNT;
    this.selected = 0;
    this.emit();
  }

  emit() {
    this.onChange(this);
  }

  position(slot) {
    return layout.slotPos[slot - 1];
  }

  stackFor(pos) {
    return this.stack.get(pos) || [];
  }

  topSlot(pos) {
    const slots = this.stackFor(pos);
    for (const s of slots) if (this.present[s]) return s;
    return 0;
  }

  height(pos) {
    // Number of remaining tiles in the stack (used by the HUD/legacy code).
    const slots = this.stackFor(pos);
    let n = 0;
    for (const s of slots) if (this.present[s]) n++;
    return n;
  }

  levelOf(slot) {
    return layout.slotLevel[slot - 1] || 1;
  }

  topLevel(pos) {
    const s = this.topSlot(pos);
    return s ? this.levelOf(s) : 0;
  }

  // ISFREE (CODE:3 0x4776): a tile is free when no higher tile covers it
  // and at least one of its two long (left/right) edges is not touching
  // another tile at the same level.  Side contact is tested in screen space
  // against the 41x51 tile bodies, so the rule is independent of the
  // isometric grid orientation.  The raised centre tile has an explicit
  // occlusion of the four positions beneath it.
  tileBody(slot) {
    const pos = this.position(slot);
    const lvl = this.levelOf(slot);
    const sx = layout.xbase[pos - 1] + lvl * 9 + 1;
    const sy = layout.ybase[pos - 1] - lvl * 9 - 1;
    return { left: sx + 7, top: sy + 1, right: sx + 48, bottom: sy + 52, lvl };
  }

  isFree(slot) {
    if (!slot || !this.present[slot]) return false;
    const pos = this.position(slot);
    if (this.topSlot(pos) !== slot) return false;
    const lvl = this.levelOf(slot);
    const [gx, gy] = layout.xy[pos - 1];
    // A higher tile fully or partially on this one.
    if (pos >= 84 && pos <= 87 && this.topSlot(88)) return false;
    for (let p = 1; p <= 88; p += 1) {
      if (this.topLevel(p) <= lvl) continue;
      const [x, y] = layout.xy[p - 1];
      if (Math.abs(x - gx) <= 1 && Math.abs(y - gy) <= 1) return false;
    }
    // Same-level tiles touching the left/right long edges.
    const body = this.tileBody(slot);
    let left = false;
    let right = false;
    for (let s = 1; s <= 144; s += 1) {
      if (s === slot || !this.present[s]) continue;
      if (this.levelOf(s) !== lvl) continue;
      const other = this.tileBody(s);
      if (!(body.top < other.bottom && other.top < body.bottom)) continue;
      if (Math.abs(other.right - body.left) <= 1) left = true;
      if (Math.abs(other.left - body.right) <= 1) right = true;
    }
    return !(left && right);
  }

  // MATCHCHECK (CODE:3 0x423E).
  matches(a, b) {
    if (!a || !b || a === b) return false;
    return facesMatch(this.face[a], this.face[b]);
  }

  // FINDSTAC/PICKATILE (CODE:3 0x3E5C / 0x403E).  A click only selects a
  // tile.  The pair is not removed until the player presses Remove or
  // double-clicks the second tile (FAIRPLAY, CODE:3 0x4354).
  pick(slot) {
    if (this.over || this.paused) return false;
    if (!slot || !this.present[slot]) return false;
    if (!this.isFree(slot)) {
      // FREECHECK (CODE:3 0x418A) shows the top-tile warning only for the
      // four positions beneath the raised centre (84..87 while position 88 is
      // still occupied).  Every other blocked tile, including a partially
      // visible lower tile in an ordinary stack, uses the not-free message.
      const pos = this.position(slot);
      const underCentre = pos >= 84 && pos <= 87 && this.topSlot(88);
      if (underCentre) {
        this.lastError = 'You must remove\nthe top tile first.';
      } else if (this.selState === 0) {
        this.lastError = 'That tile is not free.\nChoose another.';
      } else if (this.selState === 1) {
        this.lastError =
          'That tile is not free.\nChoose another, or\nchoose a new\nfirst tile.';
      } else {
        this.lastError = '';
      }
      this.emit();
      return false;
    }

    if (this.selState === 0) {
      this.selState = 1;
      this.first = slot;
      this.second = 0;
      this.selected = slot;
      this.pairReady = false;
      this.lastError = '';
      this.emit();
      return true;
    }

    if (this.selState === 1) {
      if (slot === this.first) {
        this.selState = 0;
        this.first = 0;
        this.selected = 0;
        this.pairReady = false;
        this.lastError = '';
        this.emit();
        return false;
      }
      if (!this.matches(this.first, slot)) {
        this.lastError = "That tile doesn't\nmatch the first one.";
        // The original keeps the first tile selected.
        this.emit();
        return false;
      }
      this.selState = 2;
      this.second = slot;
      this.pairReady = true;
      this.lastError = '';
      this.emit();
      return true;
    }

    if (this.selState === 2) {
      // Clicking one of the two selected tiles takes it back; clicking the
      // first leaves the second as the new first (FINDSTAC 0x3FC6).
      if (slot === this.first) {
        this.selState = 1;
        this.first = this.second;
        this.second = 0;
        this.selected = this.first;
        this.pairReady = false;
        this.lastError = '';
        this.emit();
        return false;
      }
      if (slot === this.second) {
        this.selState = 1;
        this.second = 0;
        this.pairReady = false;
        this.lastError = '';
        this.emit();
        return false;
      }
    }
    return false;
  }

  clearSelection() {
    this.selState = 0;
    this.first = 0;
    this.second = 0;
    this.selected = 0;
    this.pairReady = false;
    this.lastError = '';
    this.emit();
  }

  // FAIRPLAY (CODE:3 0x4354).  Validate the selected pair and remove it.
  confirmPair() {
    if (this.over || this.paused) return false;
    if (this.selState !== 2 || !this.pairReady) return false;
    if (!this.first || !this.second) return false;
    if (!this.present[this.first] || !this.present[this.second]) return false;
    if (!this.matches(this.first, this.second)) {
      this.lastError = "That tile doesn't\nmatch the first one.";
      this.emit();
      return false;
    }
    if (!this.isFree(this.first) || !this.isFree(this.second)) {
      this.lastError = 'That tile is not free.\nChoose another.';
      this.emit();
      return false;
    }
    this.removePair(this.first, this.second);
    return true;
  }

  removePair(a, b) {
    this.present[a] = false;
    this.present[b] = false;
    this.remaining -= 2;
    this.history.push({
      a,
      b,
      player: this.currentPlayer,
      faceA: this.face[a],
      faceB: this.face[b],
      elapsed: this.elapsed,
      turnLeft: this.turnLeft,
      misses: this.misses,
      selState: this.selState,
    });
    this.moves.push([a, b]);
    this.selState = 0;
    this.first = 0;
    this.second = 0;
    this.pairReady = false;
    this.selected = 0;
    this.lastError = '';

    if (this.mode === MODES.CHALLENGE) {
      this.scores[this.currentPlayer] += 1;
      this.misses = 0;
      this.turnLeft = this.turnSeconds;
      this.currentPlayer = 1 - this.currentPlayer;
    } else if (this.mode === MODES.TEAM) {
      // Team Effort is cooperative: the turn rotates but no score is kept.
      this.currentPlayer = 1 - this.currentPlayer;
    }

    if (this.remaining === 0) {
      this.won = true;
      this.over = true;
      this.overReason = 'cleared';
    } else if (this.mode !== MODES.CHALLENGE && this.autoEnd && !this.hasMoves()) {
      this.over = true;
      this.overReason = 'no-moves';
    }
    this.emit();
  }

  undo() {
    if (this.over && !this.won) return false;
    const rec = this.history.pop();
    if (!rec) return false;
    this.present[rec.a] = true;
    this.present[rec.b] = true;
    this.remaining += 2;
    this.over = false;
    this.won = false;
    this.selState = 0;
    this.pairReady = false;
    this.first = 0;
    this.second = 0;
    this.selected = 0;
    if (this.mode === MODES.CHALLENGE) {
      this.scores[rec.player] = Math.max(0, this.scores[rec.player] - 1);
      this.currentPlayer = rec.player;
      if (rec.turnLeft !== undefined) this.turnLeft = rec.turnLeft;
    } else if (this.mode === MODES.TEAM) {
      this.currentPlayer = rec.player;
    }
    if (rec.misses !== undefined) this.misses = rec.misses;
    this.moves.pop();
    this.lastError = '';
    this.emit();
    return true;
  }

  // TESTFOREMOVE (CODE:3 0x455E) / GRATIFY (0x465A): enumerate all free,
  // matching pairs.
  findMoves() {
    const free = [];
    for (let slot = 1; slot <= SLOT_COUNT; slot++) {
      if (this.present[slot] && this.isFree(slot)) free.push(slot);
    }
    const out = [];
    for (let i = 0; i < free.length; i++) {
      for (let j = i + 1; j < free.length; j++) {
        if (this.matches(free[i], free[j])) out.push([free[i], free[j]]);
      }
    }
    return out;
  }

  hasMoves() {
    return this.findMoves().length > 0;
  }

  // "Look for Moves": the original marks the first available pair.
  quickHint() {
    const m = this.findMoves();
    return m.length ? m[0] : null;
  }

  setPaused(p) {
    this.paused = p;
    this.emit();
  }

  tick(dt) {
    if (this.over || this.paused) return;
    this.elapsed += dt;
    if (this.mode === MODES.CHALLENGE && this.turnSeconds > 0) {
      this.turnLeft -= dt;
      if (this.turnLeft <= 0) {
        // CHECKCTIME counts missed turns; four in a row ends the match.
        this.misses += 1;
        this.turnLeft = this.turnSeconds;
        this.currentPlayer = 1 - this.currentPlayer;
        this.selState = 0;
        this.first = 0;
        this.second = 0;
        this.pairReady = false;
        this.selected = 0;
        if (this.misses >= 4) {
          this.over = true;
          this.overReason = 'four-passes';
          this.turnLeft = 0;
        }
      }
    }
    if (this.timeLimit > 0 && this.elapsed >= this.timeLimit) {
      this.over = true;
      this.overReason = 'time-limit';
    }
    this.emit();
  }

  // RANKPLAY (CODE:3 0x5EC8) scores a tournament run as 144 - remaining.
  scoreFor(player) {
    if (this.mode === MODES.TOURNAMENT) return SLOT_COUNT - this.remaining;
    if (this.mode === MODES.SOLITAIRE) return SLOT_COUNT - this.remaining;
    return this.scores[player];
  }

  serialize() {
    return {
      v: 1,
      mode: this.mode,
      seed: this.seed,
      face: this.face.slice(),
      present: this.present.slice(),
      history: this.history.slice(),
      moves: this.moves.slice(),
      remaining: this.remaining,
      selState: this.selState,
      first: this.first,
      second: this.second,
      pairReady: this.pairReady,
      selected: this.selected,
      elapsed: this.elapsed,
      turnLeft: this.turnLeft,
      currentPlayer: this.currentPlayer,
      scores: this.scores.slice(),
      over: this.over,
      won: this.won,
      players: this.players.slice(),
      turnSeconds: this.turnSeconds,
      timeLimit: this.timeLimit,
      misses: this.misses,
      overReason: this.overReason,
    };
  }

  static restore(data, opts = {}) {
    const g = new ShanghaiGame({ ...opts, seed: data.seed, mode: data.mode });
    Object.assign(g, {
      face: data.face.slice(),
      present: data.present.slice(),
      history: data.history.slice(),
      moves: data.moves.slice(),
      remaining: data.remaining,
      selState: data.selState,
      first: data.first,
      second: data.second,
      pairReady: !!data.pairReady,
      selected: data.selected,
      elapsed: data.elapsed,
      turnLeft: data.turnLeft,
      currentPlayer: data.currentPlayer,
      scores: data.scores.slice(),
      over: data.over,
      won: data.won,
      paused: false,
      players: (data.players || g.players).slice(),
      turnSeconds: data.turnSeconds || 0,
      timeLimit: data.timeLimit || 0,
      misses: data.misses || 0,
      overReason: data.overReason || '',
    });
    return g;
  }
}

// Position/screen helpers ---------------------------------------------------

export function slotPoint(game, slot) {
  const pos = game.position(slot);
  const level = game.levelOf(slot) || 1;
  // Exact live A5 base cell plus the one-pixel sprite correction.  The
  // renderer/hit-test use the 40x50 face at +8,+2 inside the 49x60 sprite.
  const cellX = layout.xbase[pos - 1] + level * LEVEL_DX + 1;
  const cellY = layout.ybase[pos - 1] + level * LEVEL_DY - 1;
  return { x: cellX + FACE_OX, y: cellY + FACE_OY };
}

export function positionPoint(game, pos) {
  const level = game.topLevel(pos) || 1;
  const cellX = layout.xbase[pos - 1] + level * LEVEL_DX + 1;
  const cellY = layout.ybase[pos - 1] + level * LEVEL_DY - 1;
  return { x: cellX + FACE_OX, y: cellY + FACE_OY };
}

export function hitTest(game, x, y) {
  // Top-most first: the highest tile level wins, matching the draw order.
  let best = 0;
  let bestLevel = -1;
  for (let slot = 1; slot <= SLOT_COUNT; slot++) {
    if (!game.present[slot]) continue;
    const pos = game.position(slot);
    if (game.topSlot(pos) !== slot) continue;
    const p = positionPoint(game, pos);
    if (x >= p.x && x < p.x + TILE_W && y >= p.y && y < p.y + TILE_H) {
      const level = game.levelOf(slot);
      if (level > bestLevel) {
        bestLevel = level;
        best = slot;
      }
    }
  }
  return best;
}

export function paintTiles(game) {
  const out = [];
  for (let slot = 1; slot <= SLOT_COUNT; slot += 1) {
    if (!game.present[slot]) continue;
    const pos = game.position(slot);
    out.push({ slot, pos, level: game.levelOf(slot), ...slotPoint(game, slot) });
  }
  // Original painter order: slots 144 -> 1 (lower/outer first).
  return out.sort((a, b) => b.slot - a.slot);
}

export function visibleTiles(game) {
  const out = [];
  for (let pos = 1; pos < POSITION_COUNT; pos += 1) {
    const slot = game.topSlot(pos);
    if (!slot) continue;
    out.push({ slot, pos, level: game.levelOf(slot), ...slotPoint(game, slot) });
  }
  // The original paints slots 144 -> 1, so the centre/highest slot lands last.
  return out.sort((a, b) => b.slot - a.slot);
}

export function allTiles(game) {
  const out = [];
  for (let slot = 1; slot <= SLOT_COUNT; slot++) {
    if (!game.present[slot]) continue;
    const pos = game.position(slot);
    const level = game.levelOf(slot);
    out.push({ slot, pos, level, ...slotPoint(game, slot) });
  }
  // Whole-stack order, deepest level first, for tests/legacy callers.  The
  // renderer uses paintTiles, which applies the original slot-descending
  // painter order and paints every present slot.
  return out.sort((a, b) => {
    return a.level - b.level || a.y - b.y || a.x - b.x || a.slot - b.slot;
  });
}
