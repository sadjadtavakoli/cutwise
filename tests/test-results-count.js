// CW04: optimize returns an honest, deduplicated, cost-sorted set of
// strategies — never padded with duplicates to a fixed length.
import assert from 'node:assert/strict';
import { optimize } from '../js/optimizer.js';
import { createNeededPiece, createStockItem, createConstraints } from '../js/models.js';

const K = createConstraints();

function purchasesSig(r) {
  return [...r.purchases]
    .map(p => `${p.quantity}x${p.stock.name}`)
    .sort()
    .join('|');
}

// --- Single piece, single stock: there's one answer.
{
  const pieces = [createNeededPiece({ name: 'P', length: 24, width: 3, thickness: 0.75 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 5 })];
  const results = optimize(pieces, stock, K);
  assert.ok(results.length >= 1 && results.length <= 3, 'between 1 and 3 results');
  // Deduped
  const seen = new Set();
  for (const r of results) {
    const key = `${Math.round(r.totalCost * 100)}::${purchasesSig(r)}`;
    assert.ok(!seen.has(key), `no duplicate solution: ${key}`);
    seen.add(key);
  }
}

// --- Sorted ascending by cost, always
{
  const pieces = [
    createNeededPiece({ name: 'A', length: 24, width: 5, thickness: 0.75, canGlueWidth: true }),
    createNeededPiece({ name: 'B', length: 12, width: 4, thickness: 0.75, quantity: 2 }),
  ];
  const stock = [
    createStockItem({ name: '1x6 8ft', type: 'dimensional', length: 96, width: 5.5, thickness: 0.75, price: 8 }),
    createStockItem({ name: '1x4 8ft', type: 'dimensional', length: 96, width: 3.5, thickness: 0.75, price: 5.5 }),
    createStockItem({ name: '1x8 4ft', type: 'dimensional', length: 48, width: 7.25, thickness: 0.75, price: 7 }),
  ];
  const results = optimize(pieces, stock, K);
  assert.ok(results.length >= 1, 'at least one result');
  for (let i = 1; i < results.length; i++) {
    assert.ok(results[i - 1].totalCost <= results[i].totalCost + 1e-6,
      `results sorted ascending: ${results[i - 1].totalCost} <= ${results[i].totalCost}`);
  }
}

// --- No duplicate cost+purchases
{
  const pieces = [createNeededPiece({ name: 'P', length: 10, width: 4, thickness: 0.75, quantity: 3 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 48, width: 5.5, thickness: 0.75, price: 8 })];
  const results = optimize(pieces, stock, K);
  const keys = results.map(r => `${Math.round(r.totalCost * 100)}::${purchasesSig(r)}`);
  assert.equal(new Set(keys).size, keys.length, 'all results distinct by (cost, purchases)');
}

// --- "No glue-ups" strategy: when a glue-up is cheaper, there must still be
//     a strip-free alternative in results (even if more expensive), AND an
//     all-direct-fit scenario must not surface a redundant glue-up card.
{
  // A 10"-wide piece: can be glued from two 1x6 strips, or taken directly from 1x12.
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 10, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x6 4ft', type: 'dimensional', length: 48, width: 5.5, thickness: 0.75, price: 5 }),
    createStockItem({ name: '1x12 4ft', type: 'dimensional', length: 48, width: 11.25, thickness: 0.75, price: 14 }),
  ];
  const results = optimize(pieces, stock, K);
  const strategyNames = results.map(r => r.strategyName);
  // Among the strategies at least one must be strip-free: the 1x12 plan.
  const stripFree = results.find(r => r.assignments.every(a => !a.glueUp));
  assert.ok(stripFree, 'a strip-free plan is offered when feasible');
  // The strip-free plan buys 1x12 at $14; the glue-up buys 2× 1x6 at $10.
  const glueUp = results.find(r => r.assignments.some(a => a.glueUp));
  if (glueUp) {
    assert.ok(glueUp.totalCost < stripFree.totalCost, 'glue-up is cheaper than strip-free when both exist');
  }
  // Sanity: no strategy name appears twice
  assert.equal(new Set(strategyNames).size, strategyNames.length, 'strategy names distinct');
}

// --- No glue-up feasible (no stock wide enough and none within glue-up rules)
//     → results should NOT include a "No glue-ups" phantom result.
{
  const pieces = [createNeededPiece({ name: 'Wide', length: 24, width: 20, thickness: 0.75, canGlueWidth: true })];
  const stock = [createStockItem({ name: '1x4', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 4 })];
  const results = optimize(pieces, stock, K);
  // Whatever strategies survive, none is a strip-free solution that fits.
  for (const r of results) {
    if (r.assignments.length > 0) {
      const anyGlue = r.assignments.some(a => a.glueUp);
      // If there's a feasible assignment, it MUST involve glue-ups (no direct 20" stock)
      assert.ok(anyGlue || r.unassigned.length > 0,
        'no feasible strip-free plan silently claims to fit 20" piece into 1x4 stock');
    }
  }
}

// --- Length never exceeds 3 (contract) and never pads with duplicates
{
  const pieces = [createNeededPiece({ name: 'P', length: 10, width: 2, thickness: 0.75 })];
  const stock = [createStockItem({ name: 'S', type: 'dimensional', length: 24, width: 2.5, thickness: 0.75, price: 3 })];
  const results = optimize(pieces, stock, K);
  assert.ok(results.length <= 3, 'at most 3 results');
  // Pointer-identity: results[i] !== results[j] for any i != j
  for (let i = 0; i < results.length; i++) {
    for (let j = i + 1; j < results.length; j++) {
      assert.notEqual(results[i], results[j], 'no reference-duplicated entries');
    }
  }
}

console.log('test-results-count: all passed');
