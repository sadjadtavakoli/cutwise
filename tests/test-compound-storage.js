// CW08: compound storage writes to primary (local) synchronously, mirrors to
// secondary (cloud) best-effort when attached. Reads come from primary.
// Save / delete / export never fail when secondary is missing.
import assert from 'node:assert/strict';
import { createCompoundStorage } from '../js/compound-storage.js';

function makeDriver(name, { throwOnSave = false, throwOnLoad = false } = {}) {
  const projects = new Map();
  const stocks = new Map();
  let constraints = null;
  const log = [];
  return {
    name,
    _projects: projects, _stocks: stocks,
    log,
    async saveProject(n, p) { log.push(['saveProject', n]); if (throwOnSave) throw new Error('save fail'); projects.set(n, p); },
    async loadProject(n) { log.push(['loadProject', n]); if (throwOnLoad) throw new Error('load fail'); return projects.get(n) ?? null; },
    async deleteProject(n) { log.push(['deleteProject', n]); projects.delete(n); },
    async listProjects() { log.push(['listProjects']); return [...projects.keys()]; },
    async saveStockList(n, s) { log.push(['saveStockList', n]); stocks.set(n, s); },
    async loadStockList(n) { log.push(['loadStockList', n]); return stocks.get(n) ?? null; },
    async deleteStockList(n) { log.push(['deleteStockList', n]); stocks.delete(n); },
    async listStockLists() { log.push(['listStockLists']); return [...stocks.keys()]; },
    async saveConstraints(c) { log.push(['saveConstraints']); constraints = c; },
    async loadConstraints() { log.push(['loadConstraints']); return constraints; },
  };
}

// Make non-async methods for a synchronous (localStorage-style) driver
function makeSyncDriver() {
  const d = makeDriver('sync');
  for (const m of ['saveProject', 'loadProject', 'deleteProject', 'listProjects', 'saveStockList', 'loadStockList', 'deleteStockList', 'listStockLists', 'saveConstraints', 'loadConstraints']) {
    const orig = d[m];
    d[m] = (...args) => { // strip async
      const result = orig.apply(d, args);
      // orig returns a promise; unwrap synchronously by awaiting at call sites
      return result;
    };
  }
  return d;
}

// --- Primary-only: writes land on primary; no crash when secondary absent.
{
  const primary = makeSyncDriver();
  const s = createCompoundStorage(primary, null);
  await s.saveProject('P1', { name: 'P1', pieces: [] });
  assert.deepEqual([...primary._projects.keys()], ['P1']);
  const loaded = await s.loadProject('P1');
  assert.deepEqual(loaded, { name: 'P1', pieces: [] });
}

// --- With secondary: writes land on both.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  const s = createCompoundStorage(primary, secondary);
  await s.saveProject('P1', { name: 'P1', pieces: [] });
  // Primary written synchronously
  assert.deepEqual([...primary._projects.keys()], ['P1']);
  // Secondary may lag — settle its microtasks and check.
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual([...secondary._projects.keys()], ['P1']);
}

// --- Reads come from primary, not secondary.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  await secondary.saveProject('P1', { from: 'cloud' });
  // Primary has nothing.
  const s = createCompoundStorage(primary, secondary);
  const loaded = await s.loadProject('P1');
  assert.equal(loaded, null, 'load reads local, not cloud');
}

// --- Delete propagates to both.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  await primary.saveProject('P1', { name: 'P1', pieces: [] });
  await secondary.saveProject('P1', { name: 'P1', pieces: [] });
  const s = createCompoundStorage(primary, secondary);
  await s.deleteProject('P1');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(primary._projects.has('P1'), false);
  assert.equal(secondary._projects.has('P1'), false);
}

// --- Secondary failure must not break primary writes.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud', { throwOnSave: true });
  const s = createCompoundStorage(primary, secondary);
  await s.saveProject('P1', { name: 'P1', pieces: [] });
  assert.deepEqual([...primary._projects.keys()], ['P1'], 'primary succeeded despite cloud failure');
}

// --- setSecondary(driver) attaches a cloud driver live; a sync pulls remote
//     items missing locally so the user sees their cloud work.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  await secondary.saveProject('CloudOnly', { from: 'cloud' });
  await primary.saveProject('LocalOnly', { from: 'local' });
  const s = createCompoundStorage(primary, null);
  await s.setSecondary(secondary); // triggers sync
  // Now local contains both.
  const localNames = [...primary._projects.keys()].sort();
  assert.deepEqual(localNames, ['CloudOnly', 'LocalOnly']);
  // Cloud also contains both (push-up).
  const cloudNames = [...secondary._projects.keys()].sort();
  assert.deepEqual(cloudNames, ['CloudOnly', 'LocalOnly']);
}

// --- Conflict policy: if a name exists in BOTH local and cloud with different
//     contents, local wins on sync (user's recent local work isn't clobbered).
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  await primary.saveProject('Shared', { source: 'local-newer' });
  await secondary.saveProject('Shared', { source: 'cloud-older' });
  const s = createCompoundStorage(primary, null);
  await s.setSecondary(secondary);
  const local = await primary.loadProject('Shared');
  assert.deepEqual(local, { source: 'local-newer' }, 'local wins on conflict');
  const cloud = await secondary.loadProject('Shared');
  assert.deepEqual(cloud, { source: 'local-newer' }, 'cloud gets overwritten');
}

// --- setSecondary(null) detaches; subsequent writes only touch primary.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  const s = createCompoundStorage(primary, secondary);
  await s.setSecondary(null);
  await s.saveProject('P1', { name: 'P1', pieces: [] });
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual([...primary._projects.keys()], ['P1']);
  assert.deepEqual([...secondary._projects.keys()], []);
}

// --- All four record types (projects, stockLists, constraints) propagate.
{
  const primary = makeSyncDriver();
  const secondary = makeDriver('cloud');
  const s = createCompoundStorage(primary, secondary);
  await s.saveStockList('SL', { name: 'SL', items: [] });
  await s.saveConstraints({ kerfWidth: 0.1 });
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual([...secondary._stocks.keys()], ['SL']);
  assert.deepEqual(await secondary.loadConstraints(), { kerfWidth: 0.1 });
}

console.log('test-compound-storage: all passed');
