import assert from 'node:assert/strict';
import { EPS, sameThickness, sameDim, fits } from '../js/geometry.js';

// --- sameThickness: exact equal
{
  assert.equal(sameThickness(0.75, 0.75), true, 'exact equal');
  assert.equal(sameThickness(1.5, 1.5), true, 'exact equal thick');
  assert.equal(sameThickness(0, 0), true, 'zero');
}

// --- sameThickness: binary-exact fractions
{
  assert.equal(sameThickness(0.5 + 0.25, 0.75), true, '0.5+0.25 vs 0.75');
  assert.equal(sameThickness(1.5 - 0.75, 0.75), true, '1.5-0.75 vs 0.75');
}

// --- sameThickness: 0.1 + 0.2 trap (floating point imprecision)
{
  // 0.1 + 0.2 === 0.30000000000000004 — this used to fail with ===
  assert.notEqual(0.1 + 0.2, 0.3, 'sanity: JS can\'t do decimals exactly');
  assert.equal(sameThickness(0.1 + 0.2, 0.3), true, '0.1+0.2 matches 0.3');
}

// --- sameThickness: clearly different
{
  assert.equal(sameThickness(0.75, 1.5), false, '0.75 vs 1.5');
  assert.equal(sameThickness(0.25, 0.5), false, '0.25 vs 0.5');
  assert.equal(sameThickness(0, 0.75), false, '0 vs 0.75');
}

// --- sameThickness: just inside epsilon
{
  assert.equal(sameThickness(0.75, 0.75 + EPS / 2), true, 'within EPS');
  assert.equal(sameThickness(0.75, 0.75 - EPS / 2), true, 'within EPS (below)');
}

// --- sameThickness: just outside epsilon
{
  assert.equal(sameThickness(0.75, 0.75 + EPS * 2), false, 'outside EPS');
  assert.equal(sameThickness(0.75, 0.752), false, '0.002 beyond is outside EPS');
}

// --- sameThickness: NaN/negative are false (defensive)
{
  assert.equal(sameThickness(NaN, 0.75), false, 'NaN never matches');
  assert.equal(sameThickness(0.75, NaN), false, 'NaN never matches (swapped)');
  assert.equal(sameThickness(NaN, NaN), false, 'NaN != NaN');
}

// --- sameDim: identical semantics as sameThickness (one knob)
{
  assert.equal(sameDim(96, 96), true);
  assert.equal(sameDim(96, 96 + EPS / 2), true);
  assert.equal(sameDim(96, 96.01), false);
  assert.equal(sameDim(0.1 + 0.2, 0.3), true);
}

// --- fits: a <= b (with tolerance)
{
  assert.equal(fits(5.5, 5.5), true, 'equal fits');
  assert.equal(fits(5.49, 5.5), true, 'smaller fits');
  assert.equal(fits(5.51, 5.5), false, 'larger does not fit');
  // Tolerance eats floating noise at the boundary
  assert.equal(fits(0.1 + 0.2, 0.3), true, 'float noise doesn\'t break boundary');
  // Zero cases
  assert.equal(fits(0, 0), true);
  assert.equal(fits(0, 1), true);
  assert.equal(fits(1, 0), false);
}

// --- Symmetry: sameThickness(a, b) === sameThickness(b, a)
{
  const pairs = [[0.75, 0.75], [0.75, 1.5], [0.1 + 0.2, 0.3], [NaN, 0.75]];
  for (const [a, b] of pairs) {
    assert.equal(sameThickness(a, b), sameThickness(b, a), `symmetric for (${a}, ${b})`);
  }
}

// --- Transitivity-ish: within EPS of one another, three in a chain still match
{
  // 0.750, 0.7504, 0.7508 — pairwise within EPS=0.001? last two differ by 0.0004 so yes
  assert.equal(sameThickness(0.750, 0.7504), true);
  assert.equal(sameThickness(0.7504, 0.7508), true);
  // But 0.750 vs 0.7508 differ by 0.0008, still within 0.001 so yes.
  // A real transitivity failure would be across 2*EPS; test that too:
  assert.equal(sameThickness(0.750, 0.750 + EPS * 2), false, 'two-hop beyond epsilon splits');
}

console.log('test-geometry: all passed');
