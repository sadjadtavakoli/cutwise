// CW07: stock may carry `onHand` boards. The first N copies are free;
// anything beyond that costs the usual amount.
import assert from 'node:assert/strict';
import { optimize } from '../js/optimizer.js';
import { createNeededPiece, createStockItem, createConstraints } from '../js/models.js';

const K = createConstraints({ overageMargin: 0, kerfWidth: 0 });

// --- Default onHand is 0; behaviour identical to today.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 5 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.equal(best.totalCost, 5, 'onHand omitted → price applies');
}

// --- onHand=1, single piece fits in one board → cost = 0.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 5, onHand: 1 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.equal(best.totalCost, 0, 'free board covers the piece');
  // Purchase list reports "owned" variant for the one used board.
  assert.equal(best.purchases.length, 1);
  assert.ok(best.purchases[0].stock.isOwned, 'the board shown is the owned variant');
}

// --- onHand=1 but two boards needed → cost = 1 paid board.
{
  // Two pieces each need their own board (board holds only one piece along length).
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75, quantity: 2 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 24, width: 3.5, thickness: 0.75, price: 5, onHand: 1 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.equal(best.totalCost, 5, 'one free + one paid board');
  // One owned, one paid.
  const owned = best.purchases.filter(p => p.stock.isOwned).reduce((n, p) => n + p.quantity, 0);
  const paid  = best.purchases.filter(p => !p.stock.isOwned).reduce((n, p) => n + p.quantity, 0);
  assert.equal(owned, 1);
  assert.equal(paid, 1);
}

// --- onHand covers full demand → cost = 0 with multiple owned boards.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75, quantity: 2 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 24, width: 3.5, thickness: 0.75, price: 5, onHand: 2 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.equal(best.totalCost, 0);
}

// --- onHand > needed: excess owned boards don't appear in purchases.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 5, onHand: 5 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.totalCost, 0);
  const totalBoards = best.purchases.reduce((n, p) => n + p.quantity, 0);
  assert.equal(totalBoards, 1, 'only the one board actually used is listed');
}

// --- onHand of one stock steers the ILP toward using it over cheaper purchases.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [
    createStockItem({ name: 'cheap-buy',  type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 1 }),
    createStockItem({ name: 'expensive-own', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 100, onHand: 1 }),
  ];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.totalCost, 0, 'free owned board is preferred over cheapest buy');
  assert.equal(best.purchases[0].stock.name, 'expensive-own');
}

// --- onHand + hardwood pricing: free hardwood board is zero-cost regardless of board-foot calc.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 1 })];
  const stock = [createStockItem({ name: 'W', type: 'hardwood', length: 48, width: 4, thickness: 1, price: 10, onHand: 1 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.totalCost, 0, 'hardwood BF math does not apply to owned boards');
}

// --- onHand with explicit quantity cap: owned and buyable caps are separate.
//     Demand 2, quantity=2, onHand=1 → one free + one paid fits exactly.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75, quantity: 2 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 24, width: 3.5, thickness: 0.75, price: 7, quantity: 2, onHand: 1 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0, 'both pieces fit within the cap');
  assert.equal(best.totalCost, 7, 'one free, one paid');
  const owned = best.purchases.filter(p => p.stock.isOwned).reduce((n, p) => n + p.quantity, 0);
  const paid  = best.purchases.filter(p => !p.stock.isOwned).reduce((n, p) => n + p.quantity, 0);
  assert.equal(owned, 1, 'owned cap applied');
  assert.equal(paid, 1, 'paid cap applied');
}

// --- Over-demand under quantity cap: solver reports infeasible (all unassigned,
//     cost 0). Documents current behaviour; future work could soften this.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75, quantity: 5 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 24, width: 3.5, thickness: 0.75, price: 7, quantity: 2, onHand: 1 })];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 5, 'infeasible: all unassigned');
  assert.equal(best.totalCost, 0);
}

// --- onHand defaults to 0 after a round-trip through JSON (persistence safety).
{
  const stock = createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 5 });
  const roundTripped = createStockItem(JSON.parse(JSON.stringify(stock)));
  assert.equal(roundTripped.onHand, 0, 'default reapplied on load');
}

console.log('test-inventory: all passed');
