import { createNeededPiece, createStockItem, createConstraints } from './models.js';
import { optimize } from './optimizer.js';
import { DIMENSIONAL_PRESETS, SHEET_PRESETS } from './presets.js';
import {
  addPieceRow, addStockRow,
  readPiecesFromTable, readStockFromTable,
  readConstraints, setConstraints,
  renderResults, parsePastedPieces,
} from './ui.js';
import { signInWithGoogle, signOut, initAuth, onAuthStateChanged } from './auth.js';
import { createStorage } from './storage.js';
import { createCompoundStorage } from './compound-storage.js';

// --- Storage: local-first, cloud mirror is optional and attached on sign-in.
const localDriver = createStorage(window.localStorage);
const storage = createCompoundStorage(localDriver, null);

const piecesBody = document.getElementById('needed-pieces-body');
const stockBody = document.getElementById('stock-body');
const resultsContainer = document.getElementById('results-container');
const resultsSection = document.getElementById('results-section');

// --- Auth UI elements ---
const signInModal = document.getElementById('sign-in-modal');
const userIndicator = document.getElementById('user-indicator');
const userAvatar = document.getElementById('user-avatar');
const userName = document.getElementById('user-name');

function hideSignInModal() { signInModal.hidden = true; }

document.getElementById('btn-google-sign-in').addEventListener('click', async () => {
  try {
    await signInWithGoogle();
    hideSignInModal();
  } catch (e) {
    alert(e.message || 'Sign-in failed');
  }
});

document.getElementById('btn-modal-cancel').addEventListener('click', (e) => {
  e.preventDefault();
  hideSignInModal();
});

// --- Sign out ---
document.getElementById('btn-sign-out').addEventListener('click', async (e) => {
  e.preventDefault();
  await signOut();
});

// --- Auth state handler ---
async function handleAuthStateChanged(user) {
  if (user) {
    const { createFirestoreStorage } = await import('./firestore-storage.js');
    await storage.setSecondary(createFirestoreStorage(user.uid));
    hideSignInModal();
    userAvatar.src = user.photoURL || '';
    userName.textContent = user.displayName || user.email || 'User';
    userIndicator.hidden = false;
  } else {
    await storage.setSecondary(null);
    userIndicator.hidden = true;
    userAvatar.src = '';
    userName.textContent = '';
  }
  await refreshProjectList();
  await refreshStockList();
  const savedConstraints = await storage.loadConstraints();
  if (savedConstraints) setConstraints(savedConstraints);
}

// --- Needed Pieces ---
document.getElementById('btn-add-piece').addEventListener('click', () => addPieceRow(piecesBody));

document.getElementById('btn-paste-pieces').addEventListener('click', () => {
  const text = prompt('Paste tab-separated data:\nName\\tLength\\tWidth\\tThickness\\tQty\\tCanGlue\\tGrain');
  if (!text) return;
  const pieces = parsePastedPieces(text);
  for (const p of pieces) addPieceRow(piecesBody, p);
});

// --- Available Stock ---
document.getElementById('btn-add-stock').addEventListener('click', () => addStockRow(stockBody));

document.getElementById('btn-load-presets').addEventListener('click', () => {
  for (const p of DIMENSIONAL_PRESETS) addStockRow(stockBody, p);
  for (const p of SHEET_PRESETS) addStockRow(stockBody, p);
});

// --- Scan Label ---
const scanFile = document.getElementById('scan-file');
const scanPreview = document.getElementById('scan-preview');
const scanImageEl = document.getElementById('scan-image');
const scanStatus = document.getElementById('scan-status');

document.getElementById('btn-scan-label').addEventListener('click', () => {
  scanFile.click();
});

scanFile.addEventListener('change', async () => {
  const file = scanFile.files[0];
  if (!file) return;

  scanPreview.hidden = false;
  scanImageEl.src = URL.createObjectURL(file);
  scanStatus.textContent = 'Scanning...';
  scanStatus.className = 'scanning';

  try {
    const { scanImage } = await import('./scanner.js');
    const result = await scanImage(file);

    if (!result.thickness && !result.width && !result.length && !result.price) {
      scanStatus.textContent = "Couldn't read label — try a clearer photo";
      scanStatus.className = 'error';
    } else {
      scanStatus.textContent = 'Done! Review the row below.';
      scanStatus.className = 'success';
      addStockRow(stockBody, {
        name: result.name || '',
        type: result.type || 'dimensional',
        length: result.length || '',
        width: result.width || '',
        thickness: result.thickness || '',
        price: result.price || '',
        quantity: null,
      });
    }
  } catch (e) {
    scanStatus.textContent = 'Scanner unavailable';
    scanStatus.className = 'error';
    console.error('Scan error:', e);
  }

  scanFile.value = '';
});

// --- Project save/load ---
const projectSelect = document.getElementById('project-select');
const projectName = document.getElementById('project-name');

async function refreshProjectList() {
  const names = await storage.listProjects();
  projectSelect.innerHTML = '<option value="">— New project —</option>';
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    projectSelect.appendChild(opt);
  }
}

document.getElementById('btn-save-project').addEventListener('click', async () => {
  const name = projectName.value.trim();
  if (!name) { alert('Enter a project name'); return; }
  const pieces = readPiecesFromTable(piecesBody);
  await storage.saveProject(name, { name, pieces });
  await refreshProjectList();
  projectSelect.value = name;
});

projectSelect.addEventListener('change', async () => {
  const name = projectSelect.value;
  if (!name) return;
  const project = await storage.loadProject(name);
  if (!project) return;
  piecesBody.innerHTML = '';
  for (const p of project.pieces) addPieceRow(piecesBody, p);
  projectName.value = name;
});

document.getElementById('btn-delete-project').addEventListener('click', async () => {
  const name = projectSelect.value;
  if (!name) return;
  if (!confirm(`Delete project "${name}"?`)) return;
  await storage.deleteProject(name);
  await refreshProjectList();
  piecesBody.innerHTML = '';
  projectName.value = '';
});

// --- Stock list save/load ---
const stockSelect = document.getElementById('stock-select');
const stockName = document.getElementById('stock-name');

async function refreshStockList() {
  const names = await storage.listStockLists();
  stockSelect.innerHTML = '<option value="">— New list —</option>';
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    stockSelect.appendChild(opt);
  }
}

document.getElementById('btn-save-stock').addEventListener('click', async () => {
  const name = stockName.value.trim();
  if (!name) { alert('Enter a stock list name'); return; }
  const items = readStockFromTable(stockBody);
  await storage.saveStockList(name, { name, items });
  await refreshStockList();
  stockSelect.value = name;
});

stockSelect.addEventListener('change', async () => {
  const name = stockSelect.value;
  if (!name) return;
  const list = await storage.loadStockList(name);
  if (!list) return;
  stockBody.innerHTML = '';
  for (const item of list.items) addStockRow(stockBody, item);
  stockName.value = name;
});

document.getElementById('btn-delete-stock').addEventListener('click', async () => {
  const name = stockSelect.value;
  if (!name) return;
  if (!confirm(`Delete stock list "${name}"?`)) return;
  await storage.deleteStockList(name);
  await refreshStockList();
  stockBody.innerHTML = '';
  stockName.value = '';
});

// --- Optimize ---
document.getElementById('btn-optimize').addEventListener('click', async () => {
  const rawPieces = readPiecesFromTable(piecesBody);
  const rawStock = readStockFromTable(stockBody);
  const rawConstraints = readConstraints();

  if (rawPieces.length === 0) { alert('Add at least one needed piece'); return; }
  if (rawStock.length === 0) { alert('Add at least one stock item'); return; }

  const pieces = rawPieces.map(p => createNeededPiece(p));
  const stock = rawStock.map(s => createStockItem(s));
  const constraints = createConstraints(rawConstraints);

  await storage.saveConstraints(constraints);
  const results = optimize(pieces, stock, constraints);

  renderResults(resultsContainer, results);
  resultsSection.hidden = false;
  resultsSection.scrollIntoView({ behavior: 'smooth' });
});

// --- Import/Export ---
document.getElementById('btn-export').addEventListener('click', async () => {
  const projects = {};
  const stockLists = {};
  for (const name of await storage.listProjects()) projects[name] = await storage.loadProject(name);
  for (const name of await storage.listStockLists()) stockLists[name] = await storage.loadStockList(name);
  const constraints = await storage.loadConstraints();
  const data = JSON.stringify({ projects, stockLists, constraints }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cutwise-data.json';
  a.click();
  URL.revokeObjectURL(url);
});

const importFile = document.getElementById('import-file');
document.getElementById('btn-import').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (data.projects) {
        for (const [name, project] of Object.entries(data.projects)) await storage.saveProject(name, project);
      }
      if (data.stockLists) {
        for (const [name, stockList] of Object.entries(data.stockLists)) await storage.saveStockList(name, stockList);
      }
      if (data.constraints) await storage.saveConstraints(data.constraints);
      await refreshProjectList();
      await refreshStockList();
      alert('Data imported successfully');
    } catch (e) {
      alert('Import failed: ' + e.message);
    }
  };
  reader.readAsText(file);
  importFile.value = '';
});

// --- Init ---
async function init() {
  addPieceRow(piecesBody);
  addStockRow(stockBody);

  // Load local-first state so the app is useful immediately, before (and
  // without) sign-in.
  await refreshProjectList();
  await refreshStockList();
  const savedConstraints = await storage.loadConstraints();
  if (savedConstraints) setConstraints(savedConstraints);

  try {
    onAuthStateChanged(handleAuthStateChanged);
    await initAuth();
  } catch {
    console.warn('Firebase unavailable — running local-only');
  }
}

init();
