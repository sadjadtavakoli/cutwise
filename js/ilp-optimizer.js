import solver from 'javascript-lp-solver';
import { stockCost } from './cost.js';
import { sameThickness, sameDim, fits } from './geometry.js';

/**
 * CutWise Optimizer — Cutting Stock ILP formulation
 *
 * Uses ITEM TYPES (not individual items) to keep the ILP small.
 * A "stand" type has demand=16, not 16 separate variables.
 * This makes the ILP solvable with simple solvers.
 *
 * Phase 1: Decompose pieces into item types (direct or glue-up strips)
 * Phase 2: Generate patterns (how many of each type a board provides)
 * Phase 3: Small ILP selects minimum-cost patterns
 */

function expandPieces(pieces) {
  const expanded = [];
  for (const p of pieces) {
    for (let i = 0; i < p.quantity; i++) {
      expanded.push({ ...p, quantity: 1, _id: expanded.length });
    }
  }
  return expanded;
}

// ──────────────────────────────────────────────
// PHASE 1: Create item types
// ──────────────────────────────────────────────

// Builds the item types the pattern generator will pack, plus piece-level
// metadata the ILP uses to express demand as a piece-count — not a
// type-count — so direct + rotated + strip orientations compete as
// substitutes for the same piece instead of adding up as separate orders.
//
// Each piece gets its own pieceKey (p0, p1, ...) and its own demand
// constraint of (qty * n) "strip-units", where n is strips-per-piece
// (1 when no glue-up is emitted). Direct types contribute `n` strip-units
// per unit packed (one direct board-section = one whole piece = n strips
// worth); strip types contribute 1 each. The solver then picks whichever
// orientation or glue-up plan is cheapest per piece produced.
function createItemTypes(pieces, availableStock, constraints) {
  const { overageMargin, kerfWidth, minGlueStripWidth, maxGlueJoints } = constraints;
  const types = [];
  const piecesMeta = [];

  function maxStockWidthForThickness(t) {
    let max = 0;
    for (const s of availableStock) {
      if (sameThickness(s.thickness, t) && s.width > max) max = s.width;
    }
    return max;
  }

  for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
    const piece = pieces[pIdx];
    const pieceKey = `pc${pIdx}`;
    const pw = piece.width + overageMargin;
    const pl = piece.length + overageMargin + kerfWidth;
    const maxW = maxStockWidthForThickness(piece.thickness);

    // Will we emit a glue-up plan?
    const needsGlue = piece.canGlueWidth && !fits(pw, maxW) && maxW >= minGlueStripWidth;
    const nStrips = needsGlue ? Math.ceil(pw / maxW) : 0;
    const glueValid = nStrips > 1 && nStrips - 1 <= maxGlueJoints;
    const n = glueValid ? nStrips : 1;

    piecesMeta.push({ pieceKey, piece, qty: piece.quantity, n });

    // Direct (normal orientation).
    if (fits(pw, maxW)) {
      types.push({
        name: piece.name, width: pw, length: pl, thickness: piece.thickness,
        pieceKey, piece, isDirect: true, isStrip: false, rotated: false,
        stripCount: 0, coeff: n,
        // demand cap used by the pattern generator so it stops packing
        // past what a single piece could ever absorb.
        demand: piece.quantity,
      });
    }

    // Direct (rotated 90°): swap L and W. Only if not grain-sensitive and
    // the rotated form actually differs from the normal form (square-ish
    // pieces don't need a duplicate type).
    const rw = piece.length + overageMargin;
    const rl = piece.width + overageMargin + kerfWidth;
    const rotatedDifferent = !sameDim(pw, rw) || !sameDim(pl, rl);
    if (!piece.grainSensitive && rotatedDifferent && fits(rw, maxW)) {
      types.push({
        name: piece.name, width: rw, length: rl, thickness: piece.thickness,
        pieceKey, piece, isDirect: true, isStrip: false, rotated: true,
        stripCount: 0, coeff: n,
        demand: piece.quantity,
      });
    }

    // Glue-up strips. The pattern generator caps packing at qty * n since
    // that's the most a piece can ever absorb.
    if (glueValid) {
      const stripW = Math.ceil((pw / nStrips) * 100) / 100;
      types.push({
        name: piece.name + '_strip', width: stripW, length: pl, thickness: piece.thickness,
        pieceKey, piece, isDirect: false, isStrip: true, rotated: false,
        stripCount: nStrips, coeff: 1,
        demand: piece.quantity * nStrips,
      });
    }
  }

  return { types, piecesMeta };
}

// ──────────────────────────────────────────────
// PHASE 2: Generate patterns
// ──────────────────────────────────────────────

/**
 * A pattern describes what one board produces: { typeIndex → count }
 * Pattern generation tries to maximize items per board.
 */
function generatePatterns(stockItem, itemTypes, constraints) {
  const { kerfWidth } = constraints;
  const boardW = stockItem.width;
  const boardL = stockItem.length;
  const patterns = [];
  const seenKeys = new Set();
  const MAX_PATTERNS = 200;

  // Filter compatible types
  const compatible = itemTypes
    .map((t, idx) => ({ ...t, typeIdx: idx }))
    .filter(t => sameThickness(t.thickness, stockItem.thickness) &&
                 fits(t.width, boardW) &&
                 fits(t.length, boardL));

  if (compatible.length === 0) return patterns;

  // Column widths to try
  const widthSet = new Set([boardW]);
  for (const t of compatible) widthSet.add(t.width);
  const colWidths = [...widthSet].sort((a, b) => a - b);

  function addPattern(typeCounts, columns) {
    const entries = [...typeCounts.entries()].filter(([, c]) => c > 0);
    if (entries.length === 0) return;
    const key = entries.map(([ti, c]) => `${ti}:${c}`).sort().join('|');
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    // Save column layout for diagram rendering
    const layout = columns ? columns
      .filter(c => c.items && c.items.length > 0)
      .map(c => ({ width: c.width, items: [...c.items] })) : [];
    patterns.push({ stock: stockItem, typeCounts: new Map(entries), cost: stockCost(stockItem), layout });
  }

  /**
   * Pack items into columns, respecting type demands as upper bound.
   * Returns Map<typeIdx, count> of items packed.
   */
  function packColumns(columns, types, sortFn) {
    const sorted = [...types].sort(sortFn);
    const counts = new Map();

    // Track layout: which items go in which column
    for (const col of columns) {
      if (!col.items) col.items = [];
    }

    for (const t of sorted) {
      const currentCount = counts.get(t.typeIdx) || 0;
      if (currentCount >= t.demand) continue;

      for (const col of columns) {
        if (!fits(t.width, col.width)) continue;
        while (fits(t.length, col.remaining) && (counts.get(t.typeIdx) || 0) < t.demand) {
          col.remaining -= t.length;
          counts.set(t.typeIdx, (counts.get(t.typeIdx) || 0) + 1);
          col.items.push({ typeIdx: t.typeIdx, width: t.width, length: t.length, name: t.piece.name, isStrip: t.isStrip, stripCount: t.stripCount });
        }
      }
    }
    return counts;
  }

  const SORTS = [
    (a, b) => b.width - a.width || b.length - a.length,
    (a, b) => a.width - b.width || b.length - a.length,
    (a, b) => (b.length * b.width) - (a.length * a.width),
    (a, b) => b.length - a.length,
  ];

  // Mode A: Rip-only (single and mixed column widths)
  for (const cw of colWidths) {
    if (patterns.length >= MAX_PATTERNS) break;
    const numCols = Math.floor((boardW + kerfWidth) / (cw + kerfWidth));
    if (numCols <= 0) continue;

    for (const sortFn of SORTS) {
      const cols = Array.from({ length: numCols }, () => ({ width: cw, remaining: boardL }));
      { const tc = packColumns(cols, compatible, sortFn); addPattern(tc, cols); }
    }
  }

  // Mixed-width columns
  for (let i = 0; i < colWidths.length && patterns.length < MAX_PATTERNS; i++) {
    for (let j = i + 1; j < colWidths.length && patterns.length < MAX_PATTERNS; j++) {
      const w1 = colWidths[i], w2 = colWidths[j];
      const used1 = w1;
      const remain = boardW - w1 - kerfWidth;
      if (!fits(w2, remain)) continue;
      const n2 = Math.floor((remain + kerfWidth) / (w2 + kerfWidth));
      if (n2 < 1) continue;

      for (const sortFn of SORTS) {
        const cols = [
          { width: w1, remaining: boardL },
          ...Array.from({ length: n2 }, () => ({ width: w2, remaining: boardL })),
        ];
        { const tc = packColumns(cols, compatible, sortFn); addPattern(tc, cols); }
      }

      // Also try n1=n2's width, n2=w1 (reversed counts)
      const remain2 = boardW - w2 - kerfWidth;
      if (fits(w1, remain2)) {
        const n1r = Math.floor((remain2 + kerfWidth) / (w1 + kerfWidth));
        if (n1r >= 1) {
          for (const sortFn of SORTS) {
            const cols = [
              { width: w2, remaining: boardL },
              ...Array.from({ length: n1r }, () => ({ width: w1, remaining: boardL })),
            ];
            { const tc = packColumns(cols, compatible, sortFn); addPattern(tc, cols); }
          }
        }
      }
    }
  }

  // Mode B: Crosscut-first (wide items first, then rip remainder)
  const wideTypes = compatible.filter(t => t.width > boardW * 0.6);
  for (const wideType of wideTypes) {
    if (patterns.length >= MAX_PATTERNS) break;
    // Try placing 1, 2, ... of this wide type via crosscut
    for (let count = 1; count <= Math.min(wideType.demand, Math.floor(boardL / wideType.length)); count++) {
      const remainLen = boardL - count * wideType.length;
      if (remainLen < 1) {
        const tc = new Map([[wideType.typeIdx, count]]);
        const wideCol = { width: boardW, items: [] };
        for (let c = 0; c < count; c++) wideCol.items.push({ typeIdx: wideType.typeIdx, width: wideType.width, length: wideType.length, name: wideType.name });
        addPattern(tc, [wideCol]);
        continue;
      }

      // Build a "crosscut column" for the wide items (full board width)
      function makeWideCol() {
        const col = { width: boardW, items: [] };
        for (let c = 0; c < count; c++) col.items.push({ typeIdx: wideType.typeIdx, width: wideType.width, length: wideType.length, name: wideType.piece.name, isStrip: wideType.isStrip, stripCount: wideType.stripCount });
        return col;
      }

      // Rip remaining area for narrower items
      const narrowTypes = compatible.filter(t => t.typeIdx !== wideType.typeIdx);
      for (const cw of colWidths) {
        if (patterns.length >= MAX_PATTERNS) break;
        const numCols = Math.floor((boardW + kerfWidth) / (cw + kerfWidth));
        if (numCols <= 0) continue;

        for (const sortFn of SORTS) {
          const cols = Array.from({ length: numCols }, () => ({ width: cw, remaining: remainLen }));
          const tc = packColumns(cols, narrowTypes, sortFn);
          tc.set(wideType.typeIdx, (tc.get(wideType.typeIdx) || 0) + count);
          addPattern(tc, [makeWideCol(), ...cols]);
        }
      }

      // Mixed-width rip on remaining
      for (let ii = 0; ii < colWidths.length && patterns.length < MAX_PATTERNS; ii++) {
        for (let jj = ii + 1; jj < colWidths.length && patterns.length < MAX_PATTERNS; jj++) {
          const w1 = colWidths[ii], w2 = colWidths[jj];
          const remain = boardW - w1 - kerfWidth;
          if (!fits(w2, remain)) continue;
          const n2 = Math.floor((remain + kerfWidth) / (w2 + kerfWidth));
          if (n2 < 1) continue;

          for (const sortFn of SORTS) {
            const cols = [
              { width: w1, remaining: remainLen },
              ...Array.from({ length: n2 }, () => ({ width: w2, remaining: remainLen })),
            ];
            const tc = packColumns(cols, narrowTypes, sortFn);
            tc.set(wideType.typeIdx, (tc.get(wideType.typeIdx) || 0) + count);
            addPattern(tc, [makeWideCol(), ...cols]);
          }
        }
      }
    }
  }

  // Mode C: Single-type patterns
  for (const t of compatible) {
    for (const cw of colWidths) {
      if (!fits(t.width, cw)) continue;
      const numCols = Math.floor((boardW + kerfWidth) / (cw + kerfWidth));
      if (numCols <= 0) continue;
      const cols = Array.from({ length: numCols }, () => ({ width: cw, remaining: boardL, items: [] }));
      const tc = new Map();
      for (const col of cols) {
        while (fits(t.length, col.remaining) && (tc.get(t.typeIdx) || 0) < t.demand) {
          col.remaining -= t.length;
          tc.set(t.typeIdx, (tc.get(t.typeIdx) || 0) + 1);
          col.items.push({ typeIdx: t.typeIdx, width: t.width, length: t.length, name: t.piece.name, isStrip: t.isStrip, stripCount: t.stripCount });
        }
      }
      addPattern(tc, cols);
    }
  }

  return patterns;
}

// ──────────────────────────────────────────────
// PHASE 3: ILP solver (small model!)
// ──────────────────────────────────────────────

function solveILP(itemTypes, allPatterns, piecesMeta) {
  if (piecesMeta.length === 0) return { totalCost: 0, patterns: [] };

  const model = {
    optimize: 'cost', opType: 'min',
    constraints: {}, variables: {}, ints: {},
  };

  // Piece-level demand. Different orientations and glue-up plans for the
  // same piece share this one constraint, so they compete as substitutes.
  for (const m of piecesMeta) {
    model.constraints[m.pieceKey] = { min: m.n * m.qty };
  }

  for (let i = 0; i < allPatterns.length; i++) {
    const pat = allPatterns[i];
    const boardArea = pat.stock.length * pat.stock.width;
    let usedArea = 0;
    for (const [ti, count] of pat.typeCounts) {
      usedArea += itemTypes[ti].width * itemTypes[ti].length * count;
    }
    const wastePenalty = boardArea > 0 ? ((boardArea - usedArea) / boardArea) * 0.0001 : 0;

    const variable = { cost: pat.cost + wastePenalty };
    for (const [ti, count] of pat.typeCounts) {
      const t = itemTypes[ti];
      variable[t.pieceKey] = (variable[t.pieceKey] || 0) + count * t.coeff;
    }
    model.variables[`p${i}`] = variable;
    model.ints[`p${i}`] = 1;
  }

  // Stock quantity constraints
  const stockQty = new Map();
  for (let i = 0; i < allPatterns.length; i++) {
    const pat = allPatterns[i];
    if (pat.stock.quantity !== null) {
      const key = pat.stock.name;
      if (!stockQty.has(key)) stockQty.set(key, { max: pat.stock.quantity, indices: [] });
      stockQty.get(key).indices.push(i);
    }
  }
  for (const [key, entry] of stockQty) {
    model.constraints[`sq_${key}`] = { max: entry.max };
    for (const i of entry.indices) model.variables[`p${i}`][`sq_${key}`] = 1;
  }

  const result = solver.Solve(model);
  if (!result.feasible) return null;

  const selected = [];
  for (let i = 0; i < allPatterns.length; i++) {
    const count = result[`p${i}`] || 0;
    for (let j = 0; j < count; j++) selected.push(allPatterns[i]);
  }
  return { totalCost: result.result, patterns: selected };
}

// ──────────────────────────────────────────────
// Output formatting
// ──────────────────────────────────────────────

function formatSolution(solution, itemTypes, piecesMeta, expandedPieces, strategyName) {
  if (!solution || solution.patterns.length === 0) {
    return {
      totalCost: 0, totalCuts: 0, purchases: [], assignments: [],
      unassigned: [...expandedPieces], strategyName, boards: [],
    };
  }

  const assignments = [];
  const purchaseMap = new Map();
  const boards = [];

  // Per-piece bookkeeping. `served` is in strip-units (direct = n per unit,
  // strip = 1 per unit); `completed` is pieces done = floor(served / n).
  const served = new Map();
  const completed = new Map();
  const metaByKey = new Map(piecesMeta.map(m => [m.pieceKey, m]));

  for (const pat of solution.patterns) {
    const key = `${pat.stock.name}::${pat.stock.price}`;
    if (purchaseMap.has(key)) purchaseMap.get(key).quantity += 1;
    else purchaseMap.set(key, { stock: pat.stock, quantity: 1 });

    const boardEntry = { stock: pat.stock, pieces: [], layout: pat.layout || [] };

    for (const [ti, count] of pat.typeCounts) {
      const type = itemTypes[ti];
      const meta = metaByKey.get(type.pieceKey);
      for (let c = 0; c < count; c++) {
        const done = completed.get(type.pieceKey) || 0;
        if (done >= meta.qty) continue; // piece fully served already — excess

        const prevServed = served.get(type.pieceKey) || 0;
        const nowServed = prevServed + type.coeff;
        served.set(type.pieceKey, nowServed);

        if (type.isDirect) {
          // One unit = one whole piece.
          completed.set(type.pieceKey, done + 1);
          boardEntry.pieces.push({
            piece: type.piece,
            rotated: type.rotated,
            glueUp: null,
            sections: [{ width: type.width, length: type.length }],
          });
          assignments.push({
            neededPiece: type.piece,
            sourceStock: pat.stock,
            rotated: type.rotated,
            glueUp: null,
          });
        } else {
          // Strip: emit an assignment only when we cross a piece boundary.
          const piecesNowDone = Math.floor(nowServed / meta.n);
          boardEntry.pieces.push({
            piece: type.piece,
            rotated: false,
            glueUp: { stripCount: meta.n },
            sections: [{ width: type.width, length: type.length }],
          });
          if (piecesNowDone > done) {
            completed.set(type.pieceKey, piecesNowDone);
            assignments.push({
              neededPiece: type.piece,
              sourceStock: pat.stock,
              rotated: false,
              glueUp: { stripCount: meta.n, stockUsed: pat.stock },
            });
          }
        }
      }
    }
    boards.push(boardEntry);
  }

  // Unassigned: any piece-instance whose piece didn't hit its qty.
  const stillNeeded = new Map();
  for (const m of piecesMeta) {
    const gap = m.qty - (completed.get(m.pieceKey) || 0);
    if (gap > 0) stillNeeded.set(m.piece, (stillNeeded.get(m.piece) || 0) + gap);
  }
  const unassigned = [];
  for (const ep of expandedPieces) {
    // Look up by piece-template identity (expanded pieces share .name / dims
    // with the original but not reference; match on the triple).
    for (const [tmpl, gap] of stillNeeded) {
      if (gap > 0 && tmpl.name === ep.name && tmpl.length === ep.length && tmpl.width === ep.width && tmpl.thickness === ep.thickness) {
        unassigned.push(ep);
        stillNeeded.set(tmpl, gap - 1);
        break;
      }
    }
  }

  return {
    totalCost: Math.round(solution.totalCost * 100) / 100,
    totalCuts: assignments.length,
    purchases: Array.from(purchaseMap.values()),
    assignments,
    unassigned,
    strategyName,
    boards,
  };
}

// ──────────────────────────────────────────────
// Main entry point
// ──────────────────────────────────────────────

// Signature for dedupe: round cost to the cent, sort purchases by name.
// Two solutions that would show the user the same card merge into one.
function solutionKey(r) {
  const cents = Math.round(r.totalCost * 100);
  const pur = [...r.purchases]
    .map(p => `${p.quantity}x${p.stock.name}`)
    .sort()
    .join('|');
  return `${cents}::${pur}`;
}

export function ilpOptimize(neededPieces, availableStock, constraints) {
  const expanded = expandPieces(neededPieces);
  if (expanded.length === 0) {
    return [{ totalCost: 0, totalCuts: 0, purchases: [], assignments: [], unassigned: [], strategyName: 'Optimal', boards: [] }];
  }

  // Phase 1: item types + piece-level metadata
  const { types: itemTypes, piecesMeta } = createItemTypes(neededPieces, availableStock, constraints);

  // Phase 2: patterns
  const allPatterns = [];
  for (const stock of availableStock) {
    allPatterns.push(...generatePatterns(stock, itemTypes, constraints));
  }

  if (allPatterns.length === 0) {
    return [formatSolution(null, itemTypes, piecesMeta, expanded, 'No feasible solution')];
  }

  // Which item types are glue-up strips? Used by the "No glue-ups" strategy.
  const stripTypeIndices = new Set();
  itemTypes.forEach((t, i) => { if (t.isStrip) stripTypeIndices.add(i); });

  // Strategy 1: minimize cost outright.
  const optimalResult = formatSolution(
    solveILP(itemTypes, allPatterns, piecesMeta),
    itemTypes, piecesMeta, expanded, 'Optimal',
  );

  // Strategy 2: among equally good solutions, prefer fewer items packed
  //   (i.e., fewer, larger pieces → fewer boards). Tiebreaker only; the
  //   true cost is restored on the returned solution.
  const fewerPats = allPatterns.map(p => {
    let totalItems = 0;
    for (const [, c] of p.typeCounts) totalItems += c;
    return { ...p, origCost: p.cost, cost: p.cost - totalItems * 0.001 };
  });
  const fewerSol = solveILP(itemTypes, fewerPats, piecesMeta);
  if (fewerSol) fewerSol.totalCost = fewerSol.patterns.reduce((s, p) => s + (p.origCost ?? p.cost), 0);
  const fewerResult = formatSolution(fewerSol, itemTypes, piecesMeta, expanded, 'Fewer boards');

  // Strategy 3: cheapest solution that uses no glue-up strips. Dropped if
  //   infeasible (e.g. a piece can only be made via glue-up).
  let noGlueResult = null;
  if (stripTypeIndices.size > 0) {
    const stripFreePats = allPatterns.filter(p => {
      for (const ti of p.typeCounts.keys()) {
        if (stripTypeIndices.has(ti)) return false;
      }
      return true;
    });
    if (stripFreePats.length > 0) {
      const sol = solveILP(itemTypes, stripFreePats, piecesMeta);
      if (sol) noGlueResult = formatSolution(sol, itemTypes, piecesMeta, expanded, 'No glue-ups');
    }
  }

  // Combine, drop infeasibles beyond the primary, dedupe, sort.
  const candidates = [optimalResult, fewerResult, noGlueResult].filter(Boolean);
  const seen = new Set();
  const results = [];
  for (const r of candidates.sort((a, b) => a.totalCost - b.totalCost)) {
    // Drop any infeasible alt — the primary stays so the user sees unassigned.
    if (r !== optimalResult && r.unassigned.length > 0) continue;
    const k = solutionKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    results.push(r);
  }
  return results;
}
