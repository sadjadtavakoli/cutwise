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

// Enumerate glue-up recipes that cover targetWidth given a set of candidate
// strip widths. A recipe is a list of (width, count) with 2..maxStrips
// strips total; its covered width minus kerfs between strips must reach
// targetWidth. Recipes are returned sorted by strip count then total width;
// a hard cap keeps the ILP small.
function enumerateGlueRecipes(targetWidth, candidateWidths, maxStrips, kerf) {
  const recipes = [];
  const seen = new Set();
  function addRecipe(selection, totalStrips, totalWidth) {
    const sig = selection
      .map(s => `${s.width.toFixed(4)}x${s.count}`)
      .sort()
      .join('|');
    if (seen.has(sig)) return;
    seen.add(sig);
    recipes.push({ selection: selection.map(s => ({ ...s })), totalStrips, totalWidth });
  }
  function recurse(idx, selection, totalStrips, totalWidth) {
    if (totalStrips >= 2) {
      const covered = totalWidth - (totalStrips - 1) * kerf;
      if (covered + 1e-6 >= targetWidth) addRecipe(selection, totalStrips, totalWidth);
    }
    if (totalStrips >= maxStrips) return;
    for (let i = idx; i < candidateWidths.length; i++) {
      const w = candidateWidths[i];
      const maxCountOfW = Math.min(
        maxStrips - totalStrips,
        Math.ceil(targetWidth / w) + 1,
      );
      for (let c = 1; c <= maxCountOfW; c++) {
        selection.push({ width: w, count: c });
        recurse(i + 1, selection, totalStrips + c, totalWidth + c * w);
        selection.pop();
      }
    }
  }
  recurse(0, [], 0, 0);
  recipes.sort((a, b) => a.totalStrips - b.totalStrips || a.totalWidth - b.totalWidth);
  return recipes.slice(0, 32);
}

// Build the strip types that patterns pack, plus per-piece plans (direct,
// rotated, or any of several glue-up recipes). The ILP later decides which
// plan each piece uses and how many of each strip type patterns must
// produce. Multiple pieces can share a strip type when their dimensions
// line up.
function createItemTypes(pieces, availableStock, constraints) {
  const { overageMargin, kerfWidth, minGlueStripWidth, maxGlueJoints } = constraints;
  const stripTypes = []; // packable items
  const stripKeyToIdx = new Map();
  const piecesMeta = [];

  function findOrAddStripType(width, length, thickness, label, isStripCandidate, displayRotated = false) {
    const key = `${width.toFixed(4)}|${length.toFixed(4)}|${thickness.toFixed(4)}`;
    if (stripKeyToIdx.has(key)) {
      const existing = stripTypes[stripKeyToIdx.get(key)];
      // Upgrade display hints when reused: strip beats direct, rotated beats
      // normal — so the diagram shows the most informative label.
      if (isStripCandidate) existing.isStripCandidate = true;
      if (displayRotated) existing.displayRotated = true;
      return stripKeyToIdx.get(key);
    }
    const idx = stripTypes.length;
    stripTypes.push({
      name: label, width, length, thickness,
      isStripCandidate, displayRotated, demand: 0,
      // Preserved for packer / diagram shape compatibility:
      typeIdx: idx, piece: null, isStrip: isStripCandidate, stripCount: 0,
    });
    stripKeyToIdx.set(key, idx);
    return idx;
  }

  function maxStockWidthFor(t) {
    let m = 0;
    for (const s of availableStock) {
      if (sameThickness(s.thickness, t) && s.width > m) m = s.width;
    }
    return m;
  }
  function stockStripWidthsFor(t) {
    const set = new Set();
    for (const s of availableStock) {
      if (sameThickness(s.thickness, t) && s.width >= minGlueStripWidth) set.add(s.width);
    }
    return [...set].sort((a, b) => a - b);
  }

  for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
    const piece = pieces[pIdx];
    const pieceKey = `pc${pIdx}`;
    const pw = piece.width + overageMargin;
    const pl = piece.length + overageMargin + kerfWidth;
    const maxW = maxStockWidthFor(piece.thickness);
    const plans = [];

    // Plan: direct-normal
    if (fits(pw, maxW)) {
      const tIdx = findOrAddStripType(pw, pl, piece.thickness, piece.name, false);
      stripTypes[tIdx].piece = stripTypes[tIdx].piece || piece;
      plans.push({
        planKey: `${pieceKey}__direct`,
        rotated: false,
        isGlue: false,
        stripConsumption: new Map([[tIdx, 1]]),
      });
    }

    // Plan: direct-rotated (non-grain only, and only when rotated form differs)
    const rw = piece.length + overageMargin;
    const rl = piece.width + overageMargin + kerfWidth;
    const rotatedDifferent = !sameDim(pw, rw) || !sameDim(pl, rl);
    if (!piece.grainSensitive && rotatedDifferent && fits(rw, maxW)) {
      const tIdx = findOrAddStripType(rw, rl, piece.thickness, piece.name, false, true);
      stripTypes[tIdx].piece = stripTypes[tIdx].piece || piece;
      plans.push({
        planKey: `${pieceKey}__rotated`,
        rotated: true,
        isGlue: false,
        stripConsumption: new Map([[tIdx, 1]]),
      });
    }

    // Plans: glue-up recipes (single- and mixed-width)
    if (piece.canGlueWidth) {
      const widths = stockStripWidthsFor(piece.thickness);
      const maxStrips = maxGlueJoints + 1;
      const recipes = enumerateGlueRecipes(pw, widths, maxStrips, kerfWidth);
      for (const r of recipes) {
        const stripConsumption = new Map();
        const stripWidths = [];
        for (const { width, count } of r.selection) {
          const tIdx = findOrAddStripType(width, pl, piece.thickness, piece.name + '_strip', true);
          stripTypes[tIdx].piece = stripTypes[tIdx].piece || piece;
          stripTypes[tIdx].stripCount = Math.max(stripTypes[tIdx].stripCount, r.totalStrips);
          stripConsumption.set(tIdx, (stripConsumption.get(tIdx) || 0) + count);
          for (let k = 0; k < count; k++) stripWidths.push(width);
        }
        const recipeSig = r.selection.map(s => `${s.width.toFixed(2)}x${s.count}`).join('-');
        plans.push({
          planKey: `${pieceKey}__glue_${recipeSig}`,
          rotated: false,
          isGlue: true,
          stripConsumption,
          stripWidths,
          stripCount: r.totalStrips,
        });
      }
    }

    piecesMeta.push({ pieceKey, piece, qty: piece.quantity, plans });
  }

  // Set a per-type demand cap used by the pattern generator. Cap = max
  // strips of this type any set of plans could ever need across all pieces.
  for (const meta of piecesMeta) {
    for (const plan of meta.plans) {
      for (const [ti, count] of plan.stripConsumption) {
        stripTypes[ti].demand += count * meta.qty;
      }
    }
  }

  return { types: stripTypes, piecesMeta };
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
  if (piecesMeta.length === 0) return { totalCost: 0, patterns: [], planCounts: new Map() };

  const model = {
    optimize: 'cost', opType: 'min',
    constraints: {}, variables: {}, ints: {},
  };

  // Piece demand: at least qty pieces must be produced for each piece.
  for (const m of piecesMeta) {
    model.constraints[m.pieceKey] = { min: m.qty };
  }
  // Strip balance: strips produced by patterns >= strips consumed by plans.
  for (let t = 0; t < itemTypes.length; t++) {
    model.constraints[`type_${t}`] = { min: 0 };
  }

  // Pattern variables — supply strips, carry cost.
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
      variable[`type_${ti}`] = (variable[`type_${ti}`] || 0) + count;
    }
    model.variables[`pat_${i}`] = variable;
    model.ints[`pat_${i}`] = 1;
  }

  // Plan variables — consume strips, contribute to piece demand, zero cost.
  const planVarKeys = [];
  for (const meta of piecesMeta) {
    for (const plan of meta.plans) {
      const variable = { cost: 0 };
      variable[meta.pieceKey] = 1;
      for (const [ti, count] of plan.stripConsumption) {
        variable[`type_${ti}`] = (variable[`type_${ti}`] || 0) - count;
      }
      model.variables[plan.planKey] = variable;
      model.ints[plan.planKey] = 1;
      planVarKeys.push({ planKey: plan.planKey, meta, plan });
    }
  }

  // Stock quantity constraints. Owned and paid variants of one stock share
  // a name but have independent quantity caps, so the key includes the
  // isOwned flag to keep them separate.
  const stockQty = new Map();
  for (let i = 0; i < allPatterns.length; i++) {
    const pat = allPatterns[i];
    if (pat.stock.quantity !== null) {
      const key = `${pat.stock.name}::${pat.stock.isOwned ? 'own' : 'buy'}`;
      if (!stockQty.has(key)) stockQty.set(key, { max: pat.stock.quantity, indices: [] });
      stockQty.get(key).indices.push(i);
    }
  }
  for (const [key, entry] of stockQty) {
    const safeKey = key.replace(/[^A-Za-z0-9_]/g, '_');
    model.constraints[`sq_${safeKey}`] = { max: entry.max };
    for (const i of entry.indices) model.variables[`pat_${i}`][`sq_${safeKey}`] = 1;
  }

  const result = solver.Solve(model);
  if (!result.feasible) return null;

  const selected = [];
  let patternCost = 0;
  for (let i = 0; i < allPatterns.length; i++) {
    const count = result[`pat_${i}`] || 0;
    for (let j = 0; j < count; j++) selected.push(allPatterns[i]);
    if (count > 0) patternCost += count * allPatterns[i].cost;
  }
  const planCounts = new Map();
  for (const { planKey, plan } of planVarKeys) {
    const n = result[planKey] || 0;
    if (n > 0) planCounts.set(planKey, { count: n, plan });
  }
  return { totalCost: patternCost, patterns: selected, planCounts };
}

// ──────────────────────────────────────────────
// Output formatting
// ──────────────────────────────────────────────

function formatSolution(solution, itemTypes, piecesMeta, expandedPieces, strategyName) {
  if (!solution || (solution.patterns.length === 0 && (!solution.planCounts || solution.planCounts.size === 0))) {
    return {
      totalCost: 0, totalCuts: 0, purchases: [], assignments: [],
      unassigned: [...expandedPieces], strategyName, boards: [],
    };
  }

  const purchaseMap = new Map();
  const boards = [];

  // Patterns → boards + purchase list.
  for (const pat of solution.patterns) {
    const key = `${pat.stock.name}::${pat.stock.price}`;
    if (purchaseMap.has(key)) purchaseMap.get(key).quantity += 1;
    else purchaseMap.set(key, { stock: pat.stock, quantity: 1 });

    const boardEntry = { stock: pat.stock, pieces: [], layout: pat.layout || [] };
    for (const [ti, count] of pat.typeCounts) {
      const type = itemTypes[ti];
      for (let c = 0; c < count; c++) {
        boardEntry.pieces.push({
          piece: type.piece || { name: type.name, length: type.length, width: type.width, thickness: type.thickness },
          rotated: !!type.displayRotated,
          glueUp: type.isStripCandidate ? { stripCount: type.stripCount || 2 } : null,
          sections: [{ width: type.width, length: type.length }],
        });
      }
    }
    boards.push(boardEntry);
  }

  // Plans → assignments (one per piece served).
  const assignments = [];
  const completedByPiece = new Map();
  if (solution.planCounts) {
    for (const [, { count, plan }] of solution.planCounts) {
      // Which piece does this plan serve?
      const meta = piecesMeta.find(m => plan.planKey.startsWith(m.pieceKey + '__'));
      if (!meta) continue;
      for (let c = 0; c < count; c++) {
        completedByPiece.set(meta.pieceKey, (completedByPiece.get(meta.pieceKey) || 0) + 1);
        // Pick a representative stock for the assignment: the first stock whose
        // board contributed a strip this plan consumes.
        let sourceStock = null;
        for (const ti of plan.stripConsumption.keys()) {
          for (const b of boards) {
            if (b.pieces.some(p => sameDim(p.sections[0].width, itemTypes[ti].width) && sameDim(p.sections[0].length, itemTypes[ti].length))) {
              sourceStock = b.stock;
              break;
            }
          }
          if (sourceStock) break;
        }
        assignments.push({
          neededPiece: meta.piece,
          sourceStock: sourceStock || (boards[0] && boards[0].stock) || null,
          rotated: plan.rotated,
          glueUp: plan.isGlue ? { stripCount: plan.stripCount, stripWidths: plan.stripWidths, stockUsed: sourceStock } : null,
        });
      }
    }
  }

  // Unassigned: any piece whose completed-count < qty.
  const stillNeeded = new Map();
  for (const m of piecesMeta) {
    const gap = m.qty - (completedByPiece.get(m.pieceKey) || 0);
    if (gap > 0) stillNeeded.set(m.piece, gap);
  }
  const unassigned = [];
  for (const ep of expandedPieces) {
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

// Split each stock with on-hand inventory into two "effective stocks":
//   - an owned variant (price 0, quantity = onHand, marked isOwned)
//   - a paid variant (original price, quantity reduced by onHand)
// The optimiser then treats owned boards as free supply while still
// respecting the overall quantity cap.
function expandInventory(availableStock) {
  const out = [];
  for (const s of availableStock) {
    const onHand = s.onHand || 0;
    if (onHand > 0) {
      out.push({ ...s, price: 0, quantity: onHand, isOwned: true });
      if (s.quantity === null || s.quantity > onHand) {
        out.push({ ...s, quantity: s.quantity === null ? null : s.quantity - onHand });
      }
    } else {
      out.push(s);
    }
  }
  return out;
}

export function ilpOptimize(neededPieces, availableStock, constraints) {
  const expanded = expandPieces(neededPieces);
  if (expanded.length === 0) {
    return [{ totalCost: 0, totalCuts: 0, purchases: [], assignments: [], unassigned: [], strategyName: 'Optimal', boards: [] }];
  }

  const effectiveStock = expandInventory(availableStock);

  // Phase 1: item types + piece-level metadata
  const { types: itemTypes, piecesMeta } = createItemTypes(neededPieces, effectiveStock, constraints);

  // Phase 2: patterns
  const allPatterns = [];
  for (const stock of effectiveStock) {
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
