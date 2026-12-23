// CW05: the ILP must consider both orientations for pieces that are not
// grain-sensitive, honour grainSensitive by never rotating, and emit a
// correct `rotated` flag on the assignment and in the diagram.
//
// Stock geometry note: a piece fits "rotated" when its length lies along
// the stock's *width* axis — i.e. `piece.length <= stock.width AND
// piece.width <= stock.length`. So the test fixtures use stock that is
// shorter but wider than the piece.
import assert from 'node:assert/strict';
import { optimize } from '../js/optimizer.js';
import { createNeededPiece, createStockItem, createConstraints } from '../js/models.js';

const K = createConstraints({ overageMargin: 0, kerfWidth: 0 });

// --- Non-grain 7×4 piece: direct fails (7 > stock.length 5), rotation puts
//     the 7" dimension along the stock's 8" width.
{
  const pieces = [createNeededPiece({ name: 'Rail', length: 7, width: 4, thickness: 0.75, grainSensitive: false, canGlueWidth: false })];
  const stock = [createStockItem({ name: 'WideShort', type: 'dimensional', length: 5, width: 8, thickness: 0.75, price: 9 })];
  const results = optimize(pieces, stock, K);
  const best = results[0];
  assert.equal(best.unassigned.length, 0, 'rotation finds the fit');
  assert.equal(best.assignments.length, 1);
  assert.equal(best.assignments[0].rotated, true, 'assignment flagged rotated');
}

// --- Grain-sensitive version of the same piece MUST stay unassigned.
{
  const pieces = [createNeededPiece({ name: 'Rail', length: 7, width: 4, thickness: 0.75, grainSensitive: true, canGlueWidth: false })];
  const stock = [createStockItem({ name: 'WideShort', type: 'dimensional', length: 5, width: 8, thickness: 0.75, price: 9 })];
  const results = optimize(pieces, stock, K);
  const best = results[0];
  assert.equal(best.unassigned.length, 1, 'grain-sensitive piece stays unassigned');
}

// --- Rotation does not double the piece supply. qty=1 non-grain piece with both
//     orientations in the type list must still require only one copy of the piece.
{
  const pieces = [createNeededPiece({ name: 'P', length: 8, width: 4, thickness: 0.75, grainSensitive: false, canGlueWidth: false })];
  // Stock big enough both ways; the ILP could in principle "claim" the piece
  // was served from both orientations but must not.
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 20, thickness: 0.75, price: 5 })];
  const results = optimize(pieces, stock, K);
  const best = results[0];
  assert.equal(best.assignments.length, 1, 'exactly one piece assigned (not two from both orientations)');
  assert.equal(best.unassigned.length, 0);
}

// --- Mixed batch: one grain-sensitive, one non-grain, same dims. The grain
//     piece must use long-axis stock; the free piece can rotate into the
//     shorter wider stock.
{
  const pieces = [
    createNeededPiece({ name: 'Grain',   length: 7, width: 4, thickness: 0.75, grainSensitive: true,  canGlueWidth: false }),
    createNeededPiece({ name: 'FreeRot', length: 7, width: 4, thickness: 0.75, grainSensitive: false, canGlueWidth: false }),
  ];
  const stock = [
    createStockItem({ name: 'WideShort', type: 'dimensional', length: 5, width: 8, thickness: 0.75, price: 4 }),
    createStockItem({ name: 'LongNarrow', type: 'dimensional', length: 10, width: 5, thickness: 0.75, price: 5 }),
  ];
  const results = optimize(pieces, stock, K);
  const best = results[0];
  assert.equal(best.unassigned.length, 0, 'both pieces assigned');
  const grainAssign = best.assignments.find(a => a.neededPiece.name === 'Grain');
  const freeAssign = best.assignments.find(a => a.neededPiece.name === 'FreeRot');
  assert.ok(grainAssign, 'grain piece placed');
  assert.ok(freeAssign, 'free piece placed');
  assert.equal(grainAssign.rotated, false, 'grain-sensitive piece not rotated');
}

// --- Square-ish piece (L === W) should not emit a bogus "rotated" variant;
//     it fits identically either way.
{
  const pieces = [createNeededPiece({ name: 'Sq', length: 6, width: 6, thickness: 0.75, grainSensitive: false, canGlueWidth: false })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 8, width: 7, thickness: 0.75, price: 3 })];
  const results = optimize(pieces, stock, K);
  const best = results[0];
  assert.equal(best.assignments.length, 1);
}

// --- Diagram board.pieces[i].rotated matches the assignment's rotated flag.
{
  const pieces = [createNeededPiece({ name: 'Rail', length: 7, width: 4, thickness: 0.75, grainSensitive: false, canGlueWidth: false })];
  const stock = [createStockItem({ name: 'WideShort', type: 'dimensional', length: 5, width: 8, thickness: 0.75, price: 9 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.boards.length, 1);
  assert.equal(best.boards[0].pieces.length, 1);
  assert.equal(best.boards[0].pieces[0].rotated, true, 'board.pieces carries rotated=true');
}

// --- qty=3 non-grain pieces served via rotation: exactly 3 assignments.
{
  const pieces = [createNeededPiece({ name: 'P', length: 7, width: 4, thickness: 0.75, quantity: 3, grainSensitive: false, canGlueWidth: false })];
  // Each board of this stock fits one rotated 7×4 (7 along width-axis, 4 along length).
  const stock = [createStockItem({ name: 'WideShort', type: 'dimensional', length: 5, width: 8, thickness: 0.75, price: 9 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.equal(best.assignments.length, 3, 'three rotated pieces produced');
  for (const a of best.assignments) assert.equal(a.rotated, true);
}

// --- When BOTH orientations fit but rotated yields cheaper plan (more pieces
//     per board), the ILP should pick rotated. Four 3×1 pieces into a 4×3
//     stock: normally they'd stack 4 across (stock.width=3, piece.width=1
//     gives 3 slots; 4 pieces don't fit). Rotated they go 3-long × 1-wide
//     into width-3 (fits 3 across, one per length unit = 4 slots).
{
  const pieces = [createNeededPiece({ name: 'Slat', length: 3, width: 1, thickness: 0.75, quantity: 4, grainSensitive: false, canGlueWidth: false })];
  const stock = [createStockItem({ name: '4x3', type: 'dimensional', length: 4, width: 3, thickness: 0.75, price: 4 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0, 'all 4 slats fit when rotation is allowed');
}

console.log('test-rotation: all passed');
