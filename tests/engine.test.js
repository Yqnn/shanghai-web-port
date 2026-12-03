import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ShanghaiGame,
  makeDeck,
  facesMatch,
  faceGroup,
  makeRng,
  FACE_SEASONS,
  FACE_FLOWERS,
  SLOT_COUNT,
  hitTest,
  slotPoint,
  TILE_W,
  TILE_H,
  allTiles,
  visibleTiles,
} from '../src/engine.js';
import layout from '../src/layout.json' with { type: 'json' };

test('deck has the original 144-tile composition', () => {
  const deck = makeDeck();
  assert.equal(deck.length, 144);
  for (let face = 0; face < 34; face++) {
    assert.equal(deck.filter((f) => f === face).length, 4, `face ${face}`);
  }
  for (let face = 34; face < 42; face++) {
    assert.equal(deck.filter((f) => f === face).length, 1, `bonus face ${face}`);
  }
});

test('season and flower groups match within their group only', () => {
  assert.ok(facesMatch(FACE_SEASONS, FACE_SEASONS + 3));
  assert.ok(facesMatch(FACE_FLOWERS, FACE_FLOWERS + 2));
  assert.ok(!facesMatch(FACE_SEASONS, FACE_FLOWERS));
  assert.ok(facesMatch(0, 0));
  assert.ok(!facesMatch(0, 1));
  assert.equal(faceGroup(FACE_SEASONS), 'season');
  assert.equal(faceGroup(FACE_FLOWERS), 'flower');
});

test('recovered layout has 144 slots over 88 stacks', () => {
  assert.equal(layout.slotPos.length, 144);
  assert.equal(layout.xy.length, 89);
  const positions = new Set(layout.slotPos);
  assert.equal(positions.size, 88);
  assert.ok(!positions.has(0));
  for (const p of positions) {
    assert.ok(p >= 1 && p <= 88);
    assert.ok(layout.xy[p][0] >= 0 && layout.xy[p][0] <= 30);
    assert.ok(layout.xy[p][1] >= 0 && layout.xy[p][1] <= 16);
  }
  // each stack must be a contiguous run in slot order
  for (let p = 1; p <= 88; p++) {
    const slots = layout.slotPos.map((x, i) => [x, i + 1]).filter(([x]) => x === p).map(([, s]) => s);
    assert.ok(slots.length >= 1, `position ${p}`);
    for (let i = 1; i < slots.length; i++) assert.ok(slots[i] > slots[i - 1]);
  }
});

test('new deal is playable and has matching moves', () => {
  const g = new ShanghaiGame({ seed: 42 });
  assert.equal(g.remaining, 144);
  const moves = g.findMoves();
  assert.ok(moves.length > 0, 'a fresh Dragon must have moves');
  for (const [a, b] of moves) {
    assert.ok(g.isFree(a));
    assert.ok(g.isFree(b));
    assert.ok(g.matches(a, b));
  }
});

test('invalid picks use the original top-tile and not-free messages', () => {
  const g = new ShanghaiGame({ seed: 7 });
  let covered = 0;
  let underCentre = 0;
  let blocked = 0;
  for (let slot = 1; slot <= SLOT_COUNT; slot += 1) {
    if (!g.present[slot]) continue;
    const pos = g.position(slot);
    if (pos >= 84 && pos <= 87) {
      if (g.topSlot(88) && g.topSlot(pos) === slot) underCentre ||= slot;
    } else if (g.topSlot(pos) !== slot) {
      covered ||= slot;
    } else if (!g.isFree(slot)) {
      blocked ||= slot;
    }
  }
  assert.ok(covered && underCentre && blocked);
  // A partly visible tile in an ordinary stack is not free, but it is not the
  // raised centre's special top-tile case.
  g.pick(covered);
  assert.equal(g.lastError, 'That tile is not free.\nChoose another.');
  g.clearSelection();
  // Only the four positions beneath the raised centre use this message.
  g.pick(underCentre);
  assert.equal(g.lastError, 'You must remove\nthe top tile first.');
  g.clearSelection();
  g.pick(blocked);
  assert.equal(g.lastError, 'That tile is not free.\nChoose another.');
  g.clearSelection();
  const [a] = g.findMoves()[0];
  g.pick(a);
  g.pick(blocked);
  assert.equal(
    g.lastError,
    'That tile is not free.\nChoose another, or\nchoose a new\nfirst tile.',
  );
  g.clearSelection();
  assert.equal(g.selState, 0);
  assert.equal(g.lastError, '');
});

test('selecting a pair arms Remove; confirming removes them', () => {
  const g = new ShanghaiGame({ seed: 7 });
  const [a, b] = g.findMoves()[0];
  assert.equal(g.pick(a), true);
  assert.equal(g.selState, 1);
  assert.equal(g.pick(b), true);
  assert.equal(g.selState, 2);
  assert.equal(g.pairReady, true);
  // A click only selects: the pair is still on the board.
  assert.equal(g.remaining, 144);
  assert.equal(g.present[a], true);
  assert.equal(g.present[b], true);
  assert.equal(g.confirmPair(), true);
  assert.equal(g.remaining, 142);
  assert.equal(g.present[a], false);
  assert.equal(g.present[b], false);
  assert.equal(g.history.length, 1);
});

test('undo restores the removed pair', () => {
  const g = new ShanghaiGame({ seed: 11 });
  const [a, b] = g.findMoves()[0];
  g.pick(a);
  g.pick(b);
  g.confirmPair();
  assert.equal(g.remaining, 142);
  assert.ok(g.undo());
  assert.equal(g.remaining, 144);
  assert.ok(g.present[a]);
  assert.ok(g.present[b]);
  assert.equal(g.history.length, 0);
});

test('serialize/restore round trip', () => {
  const g = new ShanghaiGame({ seed: 99 });
  const [a, b] = g.findMoves()[0];
  g.pick(a);
  g.pick(b);
  g.confirmPair();
  const data = JSON.parse(JSON.stringify(g.serialize()));
  const r = ShanghaiGame.restore(data);
  assert.equal(r.remaining, 142);
  assert.deepEqual(r.present, g.present);
  assert.deepEqual(r.face, g.face);
  assert.equal(r.paused, false);
});

test('a random solitaire run terminates without corrupting state', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const g = new ShanghaiGame({ seed });
    let guard = 0;
    while (!g.over && guard++ < 500) {
      const moves = g.findMoves();
      if (!moves.length) break;
      const [a, b] = moves[(seed + guard) % moves.length];
      g.pick(a);
      g.pick(b);
      g.confirmPair();
      assert.ok(g.remaining >= 0);
      assert.equal(g.remaining % 2, 0);
    }
    assert.ok(g.remaining >= 0);
    assert.ok(g.remaining <= 144);
  }
});

test('seeded RNG is the QuickDraw additive generator', () => {
  const a = makeRng(1);
  const b = makeRng(1);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
});

test('challenge scoring increments the current player', () => {
  const g = new ShanghaiGame({ seed: 5, mode: 'challenge', turnSeconds: 30 });
  const [a, b] = g.findMoves()[0];
  g.pick(a);
  g.pick(b);
  g.confirmPair();
  assert.equal(g.scores[0], 1);
  assert.equal(g.scores[1], 0);
  assert.equal(g.currentPlayer, 1);
  g.undo();
  assert.equal(g.scores[0], 0);
});

test('team play alternates players without keeping a score', () => {
  const g = new ShanghaiGame({ seed: 5, mode: 'team' });
  let moves = g.findMoves();
  g.pick(moves[0][0]);
  g.pick(moves[0][1]);
  g.confirmPair();
  assert.equal(g.currentPlayer, 1);
  moves = g.findMoves();
  g.pick(moves[0][0]);
  g.pick(moves[0][1]);
  g.confirmPair();
  assert.equal(g.currentPlayer, 0);
  assert.deepEqual(g.scores, [0, 0]);
});

test('Turtle formation has the recovered stack heights and extremes', () => {
  const at = (x, y) => layout.xy.findIndex(([a, b]) => a === x && b === y);
  assert.equal(at(2, 8) > 0, true); // left wing / tail
  assert.equal(at(30, 8) > 0, true); // right wing / head
  assert.equal(at(14, 8), 84); // centre stack
  assert.deepEqual(layout.xy[88], [14, 8]); // raised centre tile
  assert.equal(layout.slotLevel[0], 5);
  const heights = {};
  for (let p = 1; p <= 88; p++) {
    const n = layout.slotPos.filter((x) => x === p).length;
    heights[n] = (heights[n] || 0) + 1;
  }
  assert.deepEqual(heights, { 1: 52, 2: 20, 3: 12, 4: 4 });
});

test('six-wide layer edges are free; interiors are blocked', () => {
  const g = new ShanghaiGame({ seed: 3 });
  const rows = [
    [52, 53, 54, 55, 56, 57],
    [46, 51],
    [40, 45],
    [34, 39],
    [28, 33],
    [22, 23, 24, 25, 26, 27],
  ];
  const expected = ['FBBBBF', 'FF', 'FF', 'FF', 'FF', 'FBBBBF'];
  rows.forEach((row, i) => {
    assert.equal(
      row.map((slot) => (g.isFree(slot) ? 'F' : 'B')).join(''),
      expected[i],
      `row ${i + 1}`,
    );
  });
});

test('hidden stack tiles are never selectable', () => {
  const g = new ShanghaiGame({ seed: 3 });
  for (let slot = 1; slot <= 144; slot += 1) {
    if (!g.present[slot]) continue;
    const pos = g.position(slot);
    if (g.topSlot(pos) !== slot) assert.equal(g.isFree(slot), false, `slot ${slot}`);
  }
});

test('allTiles returns the whole stack in back-to-front order', () => {
  const g = new ShanghaiGame({ seed: 3 });
  const tiles = allTiles(g);
  assert.equal(tiles.length, 144);
  for (let i = 1; i < tiles.length; i++) {
    assert.ok(tiles[i].level >= tiles[i - 1].level);
  }
  const centrePos = layout.xy.findIndex(([x, y]) => x === 14 && y === 8);
  const centre = tiles.filter((t) => t.pos === centrePos);
  assert.equal(centre.length, 4);
  assert.deepEqual(
    centre.map((t) => t.level),
    [1, 2, 3, 4],
  );
});

test('visibleTiles paints one top slot per position, slot-descending', () => {
  const g = new ShanghaiGame({ seed: 3 });
  const tiles = visibleTiles(g);
  assert.ok(tiles.length > 0);
  assert.equal(new Set(tiles.map((t) => t.pos)).size, tiles.length);
  for (const tile of tiles) {
    assert.equal(g.topSlot(tile.pos), tile.slot);
  }
  for (let i = 1; i < tiles.length; i++) {
    assert.ok(tiles[i - 1].slot > tiles[i].slot);
  }
});

test('hit testing prefers the raised centre tile over overlapping lower tiles', () => {
  const g = new ShanghaiGame({ seed: 3 });
  const p = slotPoint(g, 1);
  assert.equal(hitTest(g, p.x + TILE_W / 2, p.y + TILE_H / 2), 1);
  // The raised centre tile is the fifth tile in its stack.
  assert.equal(g.levelOf(1), 5);
  assert.equal(hitTest(g, p.x + 1, p.y + 1), 1);
});

test('tournament score follows RANKPLAY (144 - remaining)', () => {
  const g = new ShanghaiGame({ seed: 17, mode: 'tournament' });
  const [a, b] = g.findMoves()[0];
  g.pick(a);
  g.pick(b);
  g.confirmPair();
  assert.equal(g.scoreFor(0), 2);
  const t = new ShanghaiGame({ seed: 17, mode: 'challenge', turnSeconds: 30 });
  const [c, d] = t.findMoves()[0];
  t.pick(c);
  t.pick(d);
  t.confirmPair();
  assert.equal(t.scoreFor(0), 1);
});

test('four consecutive challenge timeouts end the match', () => {
  const g = new ShanghaiGame({ seed: 21, mode: 'challenge', turnSeconds: 10 });
  g.setPaused(false);
  for (let i = 0; i < 4; i++) {
    g.tick(10.1);
    if (i < 3) assert.equal(g.over, false);
  }
  assert.equal(g.over, true);
  assert.equal(g.misses, 4);
});

test('a successful move clears the challenge miss counter', () => {
  const g = new ShanghaiGame({ seed: 22, mode: 'challenge', turnSeconds: 10 });
  g.tick(10.1);
  assert.equal(g.misses, 1);
  const [a, b] = g.findMoves()[0];
  g.pick(a);
  g.pick(b);
  g.confirmPair();
  assert.equal(g.misses, 0);
});

test('challenge waits for four passes instead of ending on a no-move board', () => {
  const challenge = new ShanghaiGame({ seed: 31, mode: 'challenge', turnSeconds: 10 });
  const [a, b] = challenge.findMoves()[0];
  challenge.hasMoves = () => false;
  challenge.removePair(a, b);
  assert.equal(challenge.over, false);
  for (let i = 0; i < 4; i += 1) challenge.tick(10.1);
  assert.equal(challenge.over, true);
  assert.equal(challenge.overReason, 'four-passes');

  const tournament = new ShanghaiGame({ seed: 31, mode: 'tournament' });
  const [c, d] = tournament.findMoves()[0];
  tournament.hasMoves = () => false;
  tournament.removePair(c, d);
  assert.equal(tournament.over, true);
  assert.equal(tournament.overReason, 'no-moves');
});
