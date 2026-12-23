import assert from 'node:assert/strict';
import { makeDoc, allElements, allText } from './_mockdom.js';
import {
  renderResultCard,
  buildPieceRow,
  buildStockRow,
} from '../js/ui.js';

const HOSTILE = '<script>alert(1)</script>';
const HOSTILE_ATTR = '" onerror="alert(1)';

function assertNoScript(root, label) {
  const scripts = allElements(root).filter(e => e.tagName === 'SCRIPT');
  assert.equal(scripts.length, 0, `${label}: no <script> descendants`);
}

// --- renderResultCard: assignment names, purchase names, unassigned names
{
  const doc = makeDoc();
  const result = {
    totalCost: 42,
    totalCuts: 3,
    strategyName: 'Test',
    purchases: [{ quantity: 1, stock: { name: HOSTILE } }],
    assignments: [{
      neededPiece: { name: HOSTILE, length: 24, width: 6 },
      sourceStock: { name: HOSTILE },
      glueUp: null,
      rotated: false,
    }],
    unassigned: [{ name: HOSTILE, length: 12, width: 2 }],
    boards: [],
  };
  const card = renderResultCard(doc, result, 0);
  assertNoScript(card, 'renderResultCard');
  const text = allText(card);
  assert.ok(text.includes(HOSTILE), 'hostile name present as literal text');
}

// --- buildPieceRow: piece name
{
  const doc = makeDoc();
  const tr = buildPieceRow(doc, { name: HOSTILE, length: 24, width: 6, thickness: 0.75, quantity: 1, canGlueWidth: true, grainSensitive: false });
  assertNoScript(tr, 'buildPieceRow');
  // Name input should hold the hostile string as its .value, not spawn elements.
  const nameInput = tr.querySelectorAll('input').find(i => i.attributes.class === 'piece-name');
  assert.ok(nameInput, 'piece-name input exists');
  assert.equal(nameInput.value, HOSTILE, 'hostile name lands in .value as-is');
}

// --- buildStockRow: stock name and attribute-escape probe
{
  const doc = makeDoc();
  const tr = buildStockRow(doc, { name: HOSTILE_ATTR, type: 'dimensional', length: 96, width: 5.5, thickness: 0.75, price: 8, quantity: null });
  assertNoScript(tr, 'buildStockRow');
  const nameInput = tr.querySelectorAll('input').find(i => i.attributes.class === 'stock-name');
  assert.equal(nameInput.value, HOSTILE_ATTR, 'attr-escape probe lands in .value as-is');
}

// --- renderResultCard with amp/lt in names (not hostile, just HTML-noisy)
{
  const doc = makeDoc();
  const result = {
    totalCost: 10,
    totalCuts: 1,
    strategyName: 'A & B < C',
    purchases: [{ quantity: 1, stock: { name: 'Lowe\u2019s & Co <Premium>' } }],
    assignments: [],
    unassigned: [],
    boards: [],
  };
  const card = renderResultCard(doc, result, 0);
  const text = allText(card);
  assert.ok(text.includes('Lowe\u2019s & Co <Premium>'), 'ampersand and angle-bracket text preserved verbatim');
  assert.ok(text.includes('A & B < C'), 'strategy name preserved');
}

// --- renderResultCard with an empty-name piece (fallback to "LxW")
{
  const doc = makeDoc();
  const result = {
    totalCost: 10,
    totalCuts: 1,
    strategyName: 'X',
    purchases: [],
    assignments: [{
      neededPiece: { name: '', length: 24, width: 6 },
      sourceStock: { name: 'OK' },
      glueUp: null,
      rotated: false,
    }],
    unassigned: [],
    boards: [],
  };
  const card = renderResultCard(doc, result, 0);
  const text = allText(card);
  assert.ok(text.includes('24') && text.includes('6'), 'fallback label uses dimensions');
}

console.log('test-ui-xss: all passed');
