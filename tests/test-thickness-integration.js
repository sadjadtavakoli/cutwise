// Regression: a piece whose thickness came from float arithmetic (0.1 + 0.2)
// must still match compatible stock (thickness 0.3). Pre-CW02 the ilp used
// strict === and silently dropped such stock.
import assert from 'node:assert/strict';
import { optimize } from '../js/optimizer.js';
import { createNeededPiece, createStockItem, createConstraints } from '../js/models.js';

const constraints = createConstraints();

// 0.1 + 0.2 === 0.30000000000000004. Before CW02 this piece would see
// no compatible stock and unassigned would be non-empty.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.1 + 0.2 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.3, price: 5 })];
  const results = optimize(pieces, stock, constraints);
  const best = results[0];
  assert.equal(best.unassigned.length, 0, 'float-noise thickness still finds stock');
  assert.ok(best.totalCost > 0, 'and it actually buys');
}

// Mirror: stock with float-noise thickness, piece at 0.3 — same regression.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.3 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.1 + 0.2, price: 5 })];
  const best = optimize(pieces, stock, constraints)[0];
  assert.equal(best.unassigned.length, 0, 'piece side of the equality works too');
}

// Clearly different thicknesses still don't match (regression against widening EPS too far).
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 1.5, price: 5 })];
  const best = optimize(pieces, stock, constraints)[0];
  assert.equal(best.unassigned.length, 1, '0.75 piece cannot use 1.5 stock');
}

// Two stocks at effectively the same thickness (one exact, one float-noise) are
// both considered for the same piece.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [
    createStockItem({ name: 'cheap', type: 'dimensional', length: 48, width: 3.5, thickness: 0.5 + 0.25, price: 3 }),
    createStockItem({ name: 'expensive', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 9 }),
  ];
  const best = optimize(pieces, stock, constraints)[0];
  assert.equal(best.purchases[0].stock.name, 'cheap', 'binary-exact float thickness matches and picks cheap');
}

console.log('test-thickness-integration: all passed');
