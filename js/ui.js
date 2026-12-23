import { renderDiagrams, wireAssignListHover } from './diagram.js';

// DOM construction never flows user-supplied text through innerHTML.
// textContent and .value property assignment are both XSS-safe; only
// static boilerplate (class names, headings) is ever interpolated.

function td(doc, child) {
  const el = doc.createElement('td');
  if (child) el.appendChild(child);
  return el;
}

function input(doc, { type, className, value, step, min, placeholder, checked }) {
  const el = doc.createElement('input');
  el.setAttribute('type', type);
  el.setAttribute('class', className);
  if (step != null) el.setAttribute('step', String(step));
  if (min != null) el.setAttribute('min', String(min));
  if (placeholder != null) el.setAttribute('placeholder', placeholder);
  if (type === 'checkbox') el.checked = !!checked;
  else el.value = value == null ? '' : String(value);
  return el;
}

function removeButton(doc) {
  const btn = doc.createElement('button');
  btn.setAttribute('class', 'btn-remove');
  btn.setAttribute('title', 'Remove');
  btn.textContent = '\u00d7'; // ×
  return btn;
}

// Pure constructor so tests can hand in a mock document.
export function buildPieceRow(doc, piece = {}) {
  const tr = doc.createElement('tr');
  tr.appendChild(td(doc, input(doc, { type: 'text',   className: 'piece-name',      value: piece.name })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'piece-length',    value: piece.length,    step: 0.125, min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'piece-width',     value: piece.width,     step: 0.125, min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'piece-thickness', value: piece.thickness, step: 0.125, min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'piece-qty',       value: piece.quantity ?? 1, step: 1, min: 1 })));
  tr.appendChild(td(doc, input(doc, { type: 'checkbox', className: 'piece-glue',  checked: piece.canGlueWidth ?? true })));
  tr.appendChild(td(doc, input(doc, { type: 'checkbox', className: 'piece-grain', checked: piece.grainSensitive })));
  tr.appendChild(td(doc, removeButton(doc)));
  return tr;
}

export function buildStockRow(doc, stock = {}) {
  const tr = doc.createElement('tr');
  tr.appendChild(td(doc, input(doc, { type: 'text', className: 'stock-name', value: stock.name })));

  const typeTd = doc.createElement('td');
  const sel = doc.createElement('select');
  sel.setAttribute('class', 'stock-type');
  for (const [v, label] of [['dimensional', 'Dimensional'], ['hardwood', 'Hardwood'], ['sheet', 'Sheet']]) {
    const opt = doc.createElement('option');
    opt.setAttribute('value', v);
    opt.textContent = label;
    sel.appendChild(opt);
  }
  sel.value = stock.type || 'dimensional';
  typeTd.appendChild(sel);
  tr.appendChild(typeTd);

  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'stock-length',    value: stock.length,    step: 0.125, min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'stock-width',     value: stock.width,     step: 0.125, min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'stock-thickness', value: stock.thickness, step: 0.125, min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'stock-price',     value: stock.price,     step: 0.01,  min: 0 })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'stock-qty',       value: stock.quantity ?? '', step: 1, min: 1, placeholder: '\u221e' })));
  tr.appendChild(td(doc, input(doc, { type: 'number', className: 'stock-onhand',    value: stock.onHand ?? 0,    step: 1, min: 0, placeholder: '0' })));
  tr.appendChild(td(doc, removeButton(doc)));
  return tr;
}

export function addPieceRow(tbody, piece = {}) {
  const tr = buildPieceRow(document, piece);
  tr.querySelector('.btn-remove').addEventListener('click', () => tr.remove());
  tbody.appendChild(tr);
}

export function addStockRow(tbody, stock = {}) {
  const tr = buildStockRow(document, stock);
  tr.querySelector('.btn-remove').addEventListener('click', () => tr.remove());
  tbody.appendChild(tr);
}

export function readPiecesFromTable(tbody) {
  const pieces = [];
  for (const tr of tbody.querySelectorAll('tr')) {
    const length = parseFloat(tr.querySelector('.piece-length').value);
    const width = parseFloat(tr.querySelector('.piece-width').value);
    const thickness = parseFloat(tr.querySelector('.piece-thickness').value);
    if (isNaN(length) || isNaN(width) || isNaN(thickness)) continue;
    pieces.push({
      name: tr.querySelector('.piece-name').value.trim(),
      length,
      width,
      thickness,
      quantity: parseInt(tr.querySelector('.piece-qty').value) || 1,
      canGlueWidth: tr.querySelector('.piece-glue').checked,
      grainSensitive: tr.querySelector('.piece-grain').checked,
    });
  }
  return pieces;
}

export function readStockFromTable(tbody) {
  const items = [];
  for (const tr of tbody.querySelectorAll('tr')) {
    const length = parseFloat(tr.querySelector('.stock-length').value);
    const width = parseFloat(tr.querySelector('.stock-width').value);
    const thickness = parseFloat(tr.querySelector('.stock-thickness').value);
    const price = parseFloat(tr.querySelector('.stock-price').value);
    if (isNaN(length) || isNaN(width) || isNaN(thickness) || isNaN(price)) continue;
    const qtyVal = tr.querySelector('.stock-qty').value;
    const onHandEl = tr.querySelector('.stock-onhand');
    const onHandVal = onHandEl ? onHandEl.value : '';
    items.push({
      name: tr.querySelector('.stock-name').value.trim(),
      type: tr.querySelector('.stock-type').value,
      length,
      width,
      thickness,
      price,
      quantity: qtyVal ? parseInt(qtyVal) : null,
      onHand: onHandVal ? parseInt(onHandVal) || 0 : 0,
    });
  }
  return items;
}

export function readConstraints() {
  const kerf = parseFloat(document.getElementById('kerf-width').value);
  const minGlue = parseFloat(document.getElementById('min-glue-strip').value);
  const maxJoints = parseInt(document.getElementById('max-glue-joints').value);
  const overage = parseFloat(document.getElementById('overage-margin').value);
  return {
    kerfWidth: isNaN(kerf) ? 0.125 : kerf,
    minGlueStripWidth: isNaN(minGlue) ? 2 : minGlue,
    maxGlueJoints: isNaN(maxJoints) ? 4 : maxJoints,
    overageMargin: isNaN(overage) ? 0.5 : overage,
  };
}

export function setConstraints(c) {
  document.getElementById('kerf-width').value = c.kerfWidth;
  document.getElementById('min-glue-strip').value = c.minGlueStripWidth;
  document.getElementById('max-glue-joints').value = c.maxGlueJoints;
  document.getElementById('overage-margin').value = c.overageMargin;
}

function pieceLabel(p) {
  return p.name || `${p.length}"\u00d7${p.width}"`;
}

// Build one result card. Pure: takes a document, returns an element.
// All user-supplied names flow through textContent, never innerHTML.
export function renderResultCard(doc, result, index) {
  const card = doc.createElement('div');
  card.setAttribute('class', 'result-card' + (index === 0 ? ' best' : ''));

  // Header
  const header = doc.createElement('div');
  header.setAttribute('class', 'result-header');
  const left = doc.createElement('div');
  const cost = doc.createElement('span');
  cost.setAttribute('class', 'result-cost');
  cost.textContent = `$${Number(result.totalCost).toFixed(2)}`;
  const meta = doc.createElement('span');
  meta.setAttribute('class', 'result-meta');
  meta.textContent = `${result.totalCuts} cut${result.totalCuts !== 1 ? 's' : ''}`;
  left.appendChild(cost);
  left.appendChild(meta);
  const strategy = doc.createElement('div');
  strategy.setAttribute('class', 'result-meta');
  strategy.textContent = result.strategyName || '';
  header.appendChild(left);
  header.appendChild(strategy);
  card.appendChild(header);

  // Purchase list
  const purchaseTitle = doc.createElement('div');
  purchaseTitle.setAttribute('class', 'result-section-title');
  purchaseTitle.textContent = 'Purchase List';
  card.appendChild(purchaseTitle);
  const purchaseUl = doc.createElement('ul');
  purchaseUl.setAttribute('class', 'result-list');
  for (const p of result.purchases || []) {
    const li = doc.createElement('li');
    const ownedTag = p.stock.isOwned ? ' (owned)' : '';
    li.textContent = `${p.quantity}\u00d7 ${p.stock.name}${ownedTag}`;
    purchaseUl.appendChild(li);
  }
  card.appendChild(purchaseUl);

  // Cut diagrams container
  const diagTitle = doc.createElement('div');
  diagTitle.setAttribute('class', 'result-section-title');
  diagTitle.textContent = 'Cut Diagrams';
  card.appendChild(diagTitle);
  const diagContainer = doc.createElement('div');
  diagContainer.setAttribute('class', 'diagram-container');
  card.appendChild(diagContainer);

  // Assignments
  const assignTitle = doc.createElement('div');
  assignTitle.setAttribute('class', 'result-section-title');
  assignTitle.textContent = 'Cut Assignments';
  card.appendChild(assignTitle);
  const assignUl = doc.createElement('ul');
  assignUl.setAttribute('class', 'result-list assign-list');
  for (const a of result.assignments || []) {
    const li = doc.createElement('li');
    const parts = [pieceLabel(a.neededPiece), ' \u2190 ', a.sourceStock.name];
    if (a.glueUp) parts.push(` (glue-up: ${a.glueUp.stripCount} strips)`);
    if (a.rotated) parts.push(' (rotated)');
    li.textContent = parts.join('');
    assignUl.appendChild(li);
  }
  card.appendChild(assignUl);

  // Unassigned warning
  if (result.unassigned && result.unassigned.length > 0) {
    const warn = doc.createElement('div');
    warn.setAttribute('class', 'unassigned-warning');
    const names = result.unassigned.map(pieceLabel).join(', ');
    warn.textContent = `Could not fit: ${names}`;
    card.appendChild(warn);
  }

  return card;
}

export function renderResults(container, results) {
  // Clear children safely without parsing an HTML string.
  while (container.firstChild) container.removeChild(container.firstChild);
  results.forEach((result, i) => {
    const card = renderResultCard(document, result, i);
    container.appendChild(card);
    if (result.boards && result.boards.length > 0) {
      const diagramContainer = card.querySelector('.diagram-container');
      const assignList = card.querySelector('.assign-list');
      renderDiagrams(diagramContainer, result.boards, assignList);
      wireAssignListHover(assignList, diagramContainer);
    }
  });
}

export function parsePastedPieces(text) {
  const rows = text.trim().split('\n');
  return rows.map(row => {
    const cols = row.split('\t');
    return {
      name: cols[0] || '',
      length: parseFloat(cols[1]) || 0,
      width: parseFloat(cols[2]) || 0,
      thickness: parseFloat(cols[3]) || 0,
      quantity: parseInt(cols[4]) || 1,
      canGlueWidth: cols[5] !== 'false' && cols[5] !== 'no' && cols[5] !== '0',
      grainSensitive: cols[6] === 'true' || cols[6] === 'yes' || cols[6] === '1',
    };
  }).filter(p => p.length > 0 && p.width > 0 && p.thickness > 0);
}
