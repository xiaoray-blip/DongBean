// One origin-local database. No API key, remote process or crawler is required.
const DATABASE = "dongbean-personal";
const STORES = ["candidates", "episodes", "meta", "exposures"] as const;
export type PersonalStore = typeof STORES[number];
type Tables = Record<PersonalStore, IDBObjectStore>;
const RESET = "dongbean-personal-erase-v1";
let connection: Promise<IDBDatabase> | undefined;
const sessions = new WeakMap<AbortSignal, string>();
let generation = 0;
let clearing: Promise<void> | undefined;
const active = new Set<IDBTransaction>();

function cancelled() {
  return new DOMException("Personal storage session ended", "AbortError");
}

function open() {
  if (connection) return connection;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion < 1) {
        db.createObjectStore("candidates");
        db.createObjectStore("episodes").createIndex("timestamp", "timestamp");
        db.createObjectStore("meta");
      }
      if (oldVersion < 2) db.createObjectStore("exposures").createIndex("ts", "ts");
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error("A different version of the local database is still open"));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onclose = db.onversionchange = () => {
        if (connection === opening) connection = undefined;
        db.close();
      };
      resolve(db);
    };
  });
  connection = opening;
  void opening.catch(() => { if (connection === opening) connection = undefined; });
  return opening;
}

export function idbResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function abort(tx: IDBTransaction) {
  try { tx.abort(); } catch { /* Transaction already terminated. */ }
}

// The callback may await IDB requests only. Resolve after oncomplete, never
// after just the first successful put. A rejected callback aborts every store.
async function transaction<T>(
  db: IDBDatabase, signal: AbortSignal, stores: PersonalStore[], mode: IDBTransactionMode,
  action: (tables: Tables) => Promise<T>
): Promise<T> {
  signal.throwIfAborted();
  const tx = db.transaction(stores, mode, {durability:"strict"});
  const stop = () => abort(tx);
  signal.addEventListener("abort",stop,{once:true});
  active.add(tx);
  const complete = new Promise<void>((resolve,reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? cancelled());
  });
  try {
    const tables = Object.fromEntries(stores.map(key => [key,tx.objectStore(key)])) as Tables;
    const result = await action(tables);
    await complete;
    signal.throwIfAborted();
    return result;
  } catch (error) {
    stop();
    await complete.catch(() => {});
    throw error;
  } finally {
    active.delete(tx);
    signal.removeEventListener("abort",stop);
  }
}

export async function personalTxn<T>(
  signal: AbortSignal, stores: PersonalStore[], mode: IDBTransactionMode,
  action: (db: Tables) => Promise<T>
): Promise<T> {
  signal.throwIfAborted();
  const version = generation;
  if (clearing) await clearing;
  signal.throwIfAborted();
  const db = await open();
  const fence = localStorage.getItem(RESET) ?? "";
  if (generation !== version || fence.startsWith("pending") ||
      (sessions.has(signal) && sessions.get(signal) !== fence)) throw cancelled();
  sessions.set(signal, fence);
  return transaction(db,signal,stores,mode,async tables => {
    // Recheck after acquiring the transaction, including cross-window races.
    if (fence !== (localStorage.getItem(RESET) ?? "")) throw cancelled();
    const result = await action(tables);
    if (fence !== (localStorage.getItem(RESET) ?? "")) throw cancelled();
    return result;
  });
}

// A crash between the user's reset and the commit must never rehydrate the
// old profile. This key contains no profile data and survives a failed clear.
export function recoverPersonalStore(): Promise<void> {
  if (clearing) return clearing;
  try {
    return localStorage.getItem(RESET)?.startsWith("pending") ? erasePersonalStore() : Promise.resolve();
  } catch (error) { return Promise.reject(error); }
}

export function erasePersonalStore(): Promise<void> {
  if (clearing) return clearing;
  generation++;
  for (const tx of active) abort(tx);
  const erase = async () => {
    const id = crypto.randomUUID();
    localStorage.setItem(RESET, "pending:" + id);
    const db = await open();
    await transaction(db,new AbortController().signal,[...STORES],"readwrite",async tables => {
      await Promise.all(STORES.map(name => idbResult(tables[name].clear())));
    });
    if (localStorage.getItem(RESET) === "pending:" + id) localStorage.setItem(RESET, "done:" + id);
  };
  clearing = erase().finally(() => { clearing = undefined; });
  return clearing;
}
