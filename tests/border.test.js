import test from 'node:test';
import assert from 'node:assert/strict';
import { sideBorderIsGray } from '../src/render.js';

const occupied = (...keys) => new Set(keys);

test('exposed raised edges are gray only when the tile below is exposed too', () => {
  // p86 is a four-level stack with no same-level left/bottom neighbours and
  // no neighbours under its below tile either: both edges are gray.
  const p86 = occupied('86:1', '86:2', '86:3', '86:4');
  assert.equal(sideBorderIsGray(p86, 86, 4, 'left'), true);
  assert.equal(sideBorderIsGray(p86, 86, 4, 'bottom'), true);

  // p55's below tile has a left neighbour (p54:1) and a bottom neighbour
  // (p74:1), so both borders stay black.
  const p55 = occupied('55:1', '55:2', '54:1', '74:1');
  assert.equal(sideBorderIsGray(p55, 55, 2, 'left'), false);
  assert.equal(sideBorderIsGray(p55, 55, 2, 'bottom'), false);

  // p77 already has a same-level left neighbour, so only the exposed bottom
  // edge can turn gray.
  const p77 = occupied('77:1', '77:2', '85:1');
  assert.equal(sideBorderIsGray(p77, 77, 2, 'left'), false);
  assert.equal(sideBorderIsGray(p77, 77, 2, 'bottom'), true);
});

test('the raised-centre level-5 tile keeps black borders', () => {
  const centre = occupied('88:5', '84:4', '85:4', '86:4', '87:4');
  assert.equal(sideBorderIsGray(centre, 88, 5, 'left'), false);
  assert.equal(sideBorderIsGray(centre, 88, 5, 'bottom'), false);
});
