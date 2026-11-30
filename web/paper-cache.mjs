const storeName = "translations";
const paperPrefix = id => "paper/" + id + "/";
const settingsKey = id => paperPrefix(id) + "settings";
const translationPrefix = id => paperPrefix(id) + "text/";
const aliasKey = id => "pdf/" + id;

async function textKey(text, prefix) {
  const bytes = new TextEncoder().encode(prefix + text);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
}

export function createPaperCache() {
  const hot = new Map();
  const preferences = new Map();
  const aliases = new Map();
  let opening;

  function database() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("paper-window-translations", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(() => null);
    return opening;
  }

  function readEntry(db, key) {
    return new Promise((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function write(update) {
    const db = await database();
    if (!db) throw new Error("Local translation storage is unavailable.");
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      update(transaction.objectStore(storeName));
    });
  }

  function remember(key, value) {
    if (hot.size >= 1000 && !hot.has(key)) hot.delete(hot.keys().next().value);
    hot.set(key, value);
  }

  async function open(version) {
    let id = aliases.get(version) || version;
    let settings = preferences.get(id);
    try {
      const db = await database();
      if (db) {
        const alias = await readEntry(db, aliasKey(version));
        if (typeof alias === "string") id = alias;
        settings = await readEntry(db, settingsKey(id)) || preferences.get(id);
      }
    } catch (error) { console.warn(error); }
    return { id, mode: settings?.mode ?? null, ignoreLegacy: Boolean(settings?.ignoreLegacy) };
  }

  async function read(paper, text) {
    try {
      const hash = await textKey(text, "en|zh-CN|2|");
      const key = translationPrefix(paper.id) + hash;
      if (hot.has(key)) return hot.get(key);
      const db = await database();
      if (!db) return null;
      let value = await readEntry(db, key);
      if (!value && !paper.ignoreLegacy) {
        // Versions 6 and 7 stored shared translations without a paper identifier.
        value = await readEntry(db, hash) || await readEntry(db, await textKey(text, "MyMemory|en|zh-CN|1|"));
      }
      if (typeof value === "string" && value) return value;
    } catch (error) { console.warn(error); }
    return null;
  }

  async function save(paper, text, value) {
    try {
      const key = translationPrefix(paper.id) + await textKey(text, "en|zh-CN|2|");
      remember(key, value);
      await write(store => store.put(value, key));
      return true;
    } catch (error) {
      console.warn(error);
      return false;
    }
  }

  async function saveMode(paper) {
    const settings = { mode: paper.mode, ignoreLegacy: paper.ignoreLegacy };
    preferences.set(paper.id, settings);
    try { await write(store => store.put(settings, settingsKey(paper.id))); }
    catch (error) { console.warn(error); }
  }

  async function linkVersion(paper, version) {
    if (paper.id === version) return;
    aliases.set(version, paper.id);
    try { await write(store => store.put(paper.id, aliasKey(version))); }
    catch (error) { console.warn(error); }
  }

  async function clearPaper(paper) {
    const prefix = translationPrefix(paper.id);
    const settings = { mode: "source", ignoreLegacy: true };
    await write(store => {
      store.delete(IDBKeyRange.bound(prefix, prefix + "\uffff"));
      store.put(settings, settingsKey(paper.id));
    });
    for (const key of hot.keys())
      if (key.startsWith(prefix)) hot.delete(key);
    preferences.set(paper.id, settings);
    Object.assign(paper, settings);
  }

  async function clearAll() {
    await write(store => store.clear());
    hot.clear();
    preferences.clear();
    aliases.clear();
  }

  return { open, read, save, saveMode, linkVersion, clearPaper, clearAll };
}
