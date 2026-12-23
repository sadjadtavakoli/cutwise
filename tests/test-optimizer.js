import assert from 'node:assert/strict';
import { optimize } from '../js/optimizer.js';
import { createNeededPiece, createStockItem, createConstraints } from '../js/models.js';

const constraints = createConstraints();

// Returns 1..3 distinct solutions, sorted by cost ascending
{
  const pieces = [
    createNeededPiece({ name: 'Shelf', length: 36, width: 10, thickness: 0.75, canGlueWidth: true }),
    createNeededPiece({ name: 'Side', length: 24, width: 5, thickness: 0.75, quantity: 2 }),
  ];
  const stock = [
    createStockItem({ name: '1x12 4ft', type: 'dimensional', length: 48, width: 11.25, thickness: 0.75, price: 14.00 }),
    createStockItem({ name: '1x6 8ft', type: 'dimensional', length: 96, width: 5.5, thickness: 0.75, price: 8.50 }),
    createStockItem({ name: '1x6 4ft', type: 'dimensional', length: 48, width: 5.5, thickness: 0.75, price: 5.00 }),
  ];

  const results = optimize(pieces, stock, constraints);
  assert.ok(results.length >= 1 && results.length <= 3, '1..3 results');

  for (const r of results) {
    assert.ok(typeof r.totalCost === 'number');
    assert.ok(typeof r.totalCuts === 'number');
    assert.ok(Array.isArray(r.purchases));
    assert.ok(Array.isArray(r.assignments));
    assert.ok(Array.isArray(r.unassigned));
    assert.ok(r.strategyName && typeof r.strategyName === 'string');
  }

  for (let i = 1; i < results.length; i++) {
    assert.ok(results[i - 1].totalCost <= results[i].totalCost + 1e-6, 'ascending by cost');
  }
}

// Simple project: at least one result (no padding to 3 required anymore)
{
  const pieces = [createNeededPiece({ name: 'A', length: 24, width: 5, thickness: 0.75 })];
  const stock = [createStockItem({ name: '1x6', type: 'dimensional', length: 48, width: 5.5, thickness: 0.75, price: 5.00 })];

  const results = optimize(pieces, stock, constraints);
  assert.ok(results.length >= 1 && results.length <= 3, 'simple: 1..3 results');
}

console.log('test-optimizer: all passed');
