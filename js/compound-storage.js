// Local-first storage wrapper.
//
// Writes go to `primary` (localStorage-backed) synchronously; the user's
// data never waits on the network. If a `secondary` driver is attached
// (firestore after sign-in), writes are mirrored to it best-effort.
// Reads always come from `primary`. On attach, a one-shot bidirectional
// sync fills gaps in either store; on name conflict, local wins.

export function createCompoundStorage(primary, secondary) {
  let sec = secondary;

  function mirror(method, args) {
    if (!sec) return;
    try {
      const r = sec[method](...args);
      if (r && typeof r.catch === 'function') r.catch(e => console.warn(`cloud mirror ${method} failed:`, e));
    } catch (e) {
      console.warn(`cloud mirror ${method} failed:`, e);
    }
  }

  async function syncBidirectional() {
    if (!sec) return;
    // Projects
    const localProj = await primary.listProjects();
    let remoteProj = [];
    try { remoteProj = await sec.listProjects(); } catch (e) { console.warn('cloud listProjects failed:', e); return; }
    const localSet = new Set(localProj);
    const remoteSet = new Set(remoteProj);
    // Pull remote → local for names missing locally.
    for (const name of remoteProj) {
      if (!localSet.has(name)) {
        try { await primary.saveProject(name, await sec.loadProject(name)); } catch (e) { console.warn('pull project failed:', e); }
      }
    }
    // Push local → remote for everything else (local wins on conflict).
    for (const name of localProj) {
      try { await sec.saveProject(name, await primary.loadProject(name)); } catch (e) { console.warn('push project failed:', e); }
    }
    // Stock lists
    const localStock = await primary.listStockLists();
    let remoteStock = [];
    try { remoteStock = await sec.listStockLists(); } catch (e) { console.warn('cloud listStockLists failed:', e); return; }
    for (const name of remoteStock) {
      if (!localStock.includes(name)) {
        try { await primary.saveStockList(name, await sec.loadStockList(name)); } catch (e) { console.warn('pull stock failed:', e); }
      }
    }
    for (const name of localStock) {
      try { await sec.saveStockList(name, await primary.loadStockList(name)); } catch (e) { console.warn('push stock failed:', e); }
    }
    // Constraints: local is canonical, push to remote.
    const localC = await primary.loadConstraints();
    if (localC) {
      try { await sec.saveConstraints(localC); } catch (e) { console.warn('push constraints failed:', e); }
    }
  }

  return {
    async saveProject(name, project) {
      await primary.saveProject(name, project);
      mirror('saveProject', [name, project]);
    },
    async loadProject(name) {
      return await primary.loadProject(name);
    },
    async deleteProject(name) {
      await primary.deleteProject(name);
      mirror('deleteProject', [name]);
    },
    async listProjects() {
      return await primary.listProjects();
    },
    async saveStockList(name, list) {
      await primary.saveStockList(name, list);
      mirror('saveStockList', [name, list]);
    },
    async loadStockList(name) {
      return await primary.loadStockList(name);
    },
    async deleteStockList(name) {
      await primary.deleteStockList(name);
      mirror('deleteStockList', [name]);
    },
    async listStockLists() {
      return await primary.listStockLists();
    },
    async saveConstraints(c) {
      await primary.saveConstraints(c);
      mirror('saveConstraints', [c]);
    },
    async loadConstraints() {
      return await primary.loadConstraints();
    },

    // Attach or detach the secondary driver. Attach triggers sync.
    async setSecondary(driver) {
      sec = driver;
      if (driver) await syncBidirectional();
    },
  };
}
