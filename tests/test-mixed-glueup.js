// CW06: a piece may be served by any of several glue-up recipes, including
// mixed-width recipes composed of strips of different stock widths. The ILP
// picks the cheapest recipe per piece. Single-width glue-ups remain a
// special case.
import assert from 'node:assert/strict';
import { optimize } from '../js/optimizer.js';
import { createNeededPiece, createStockItem, createConstraints } from '../js/models.js';

const K = createConstraints({ overageMargin: 0, kerfWidth: 0 });

// --- Target panel 9" wide: 1x4 (3.5) + 1x6 (5.5) sum to 9". Stock lengths
//     match piece length so each stock board yields only ONE strip — forces
//     the solver to use the mixed recipe instead of ripping two strips from
//     one board.
{
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 9, thickness: 0.75, canGlueWidth: true, grainSensitive: false })];
  const stock = [
    createStockItem({ name: '1x4-2ft',  type: 'dimensional', length: 24, width: 3.5,  thickness: 0.75, price: 3 }),
    createStockItem({ name: '1x6-2ft',  type: 'dimensional', length: 24, width: 5.5,  thickness: 0.75, price: 5 }),
    createStockItem({ name: '1x12-2ft', type: 'dimensional', length: 24, width: 11.25, thickness: 0.75, price: 20 }),
  ];
  const results = optimize(pieces, stock, K);
  const best = results[0];
  assert.equal(best.unassigned.length, 0);
  // Mixed glue-up (1x4 + 1x6) = $8 beats direct 1x12 = $20 and beats two 1x6 = $10.
  assert.ok(best.totalCost <= 8 + 1e-6, `expected ~8, got ${best.totalCost}`);
  const names = best.purchases.map(p => p.stock.name).sort();
  assert.deepEqual(names, ['1x4-2ft', '1x6-2ft']);
}

// --- Target 11": two 1x6 (5.5 + 5.5 = 11) just reaches. Short stock so each
//     board yields one strip.
{
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 11, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x4-2ft',  type: 'dimensional', length: 24, width: 3.5,  thickness: 0.75, price: 3 }),
    createStockItem({ name: '1x6-2ft',  type: 'dimensional', length: 24, width: 5.5,  thickness: 0.75, price: 5 }),
    createStockItem({ name: '1x12-2ft', type: 'dimensional', length: 24, width: 11.25, thickness: 0.75, price: 20 }),
  ];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.ok(best.totalCost <= 10 + 1e-6, `expected <=10, got ${best.totalCost}`);
}

// --- maxGlueJoints = 1 means at most TWO strips. A recipe needing three
//     strips (3× 1x4 for 10" target) must be rejected.
{
  const tightK = createConstraints({ overageMargin: 0, kerfWidth: 0, maxGlueJoints: 1 });
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 10, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x4-4ft', type: 'dimensional', length: 48, width: 3.5, thickness: 0.75, price: 3 }),
  ];
  // 1x4 alone (3.5) can't reach 10 even with 2 strips (7). Not feasible.
  const best = optimize(pieces, stock, tightK)[0];
  assert.ok(best.unassigned.length === 1, 'three-strip recipe forbidden by maxGlueJoints=1');
}

// --- maxGlueJoints = 1, target 7": 2x 1x4 (7.0) just reaches. Short stock
//     (24"; same as piece length) forces one strip per board = 2 boards = $6.
{
  const tightK = createConstraints({ overageMargin: 0, kerfWidth: 0, maxGlueJoints: 1 });
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 7, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x4-2ft', type: 'dimensional', length: 24, width: 3.5, thickness: 0.75, price: 3 }),
  ];
  const best = optimize(pieces, stock, tightK)[0];
  assert.equal(best.unassigned.length, 0);
  assert.ok(best.totalCost <= 6 + 1e-6, `two 1x4 at $6, got ${best.totalCost}`);
}

// --- minGlueStripWidth prunes narrow strips. A 1x2 (1.5") stock must be
//     ignored as a glue-up candidate when min=2. Stock length = piece
//     length so each board produces exactly one strip.
{
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 6, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x2-2ft', type: 'dimensional', length: 24, width: 1.5, thickness: 0.75, price: 1 }),  // excluded by min
    createStockItem({ name: '1x6-2ft', type: 'dimensional', length: 24, width: 5.5, thickness: 0.75, price: 5 }),
  ];
  const best = optimize(pieces, stock, K)[0];
  // If 1x2 glue-up were allowed, cost would be ~$4 (four 1x2 strips).
  // With min=2 it's excluded; must buy 2x 1x6 = $10.
  assert.ok(best.totalCost >= 10 - 1e-6, `minGlueStripWidth excludes narrow strips: cost ${best.totalCost}`);
}

// --- Single-width equal-strip glue-up (the original behaviour) still works.
//     Short stock (24") → one strip per board.
{
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 10, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x6-2ft', type: 'dimensional', length: 24, width: 5.5, thickness: 0.75, price: 5 }),
  ];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  // Two 1x6 glued = $10.
  assert.ok(best.totalCost <= 10 + 1e-6, `two-strip 1x6 glue-up: cost ${best.totalCost}`);
}

// --- qty=2 pieces: one 8ft 1x4 yields two 24" strips (covers both pieces'
//     3.5" contribution); same for 1x6. Mixed wins at $6 + $10 = $16.
{
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 9, thickness: 0.75, canGlueWidth: true, quantity: 2 })];
  const stock = [
    createStockItem({ name: '1x4-8ft',  type: 'dimensional', length: 96, width: 3.5,  thickness: 0.75, price: 6 }),
    createStockItem({ name: '1x6-8ft',  type: 'dimensional', length: 96, width: 5.5,  thickness: 0.75, price: 10 }),
    createStockItem({ name: '1x12-8ft', type: 'dimensional', length: 96, width: 11.25, thickness: 0.75, price: 40 }),
  ];
  const best = optimize(pieces, stock, K)[0];
  assert.equal(best.unassigned.length, 0);
  assert.ok(best.totalCost <= 16 + 1e-6, `expected <=16, got ${best.totalCost}`);
}

// --- Dominated-recipe pruning: 3x 1x4 ($9) is beaten by 1x4 + 1x6 ($8).
//     Short stock to isolate the cost difference.
{
  const pieces = [createNeededPiece({ name: 'Panel', length: 24, width: 9, thickness: 0.75, canGlueWidth: true })];
  const stock = [
    createStockItem({ name: '1x4', type: 'dimensional', length: 24, width: 3.5, thickness: 0.75, price: 3 }),
    createStockItem({ name: '1x6', type: 'dimensional', length: 24, width: 5.5, thickness: 0.75, price: 5 }),
  ];
  const best = optimize(pieces, stock, K)[0];
  assert.ok(best.totalCost <= 8 + 1e-6, `mixed recipe picked: cost ${best.totalCost}`);
  const names = best.purchases.map(p => p.stock.name).sort();
  assert.deepEqual(names, ['1x4', '1x6']);
}

console.log('test-mixed-glueup: all passed');
