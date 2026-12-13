// Firebase: anonymous sign-in + Firestore history. If the cloud is unreachable
// (or Anonymous sign-in is not enabled yet) everything falls back to this
// browser's local storage, so the app keeps working.
import { APP_VERSION, FIREBASE_SDK, firebaseConfig } from "./config.js";
import { lsGet, lsSet, uid } from "./utils.js";
import { isDesktop } from "./desktop.js";

const CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK}`;
const LOCAL_KEY = "vidaud:history";
const LOCAL_MAX = 200;

export const cloud = { state: "connecting", uid: null, error: null, createdAtMs: null };
const watchers = new Set();

export function onCloud(fn) {
  watchers.add(fn);
  fn(cloud);
  return () => watchers.delete(fn);
}
function setCloud(patch) {
  Object.assign(cloud, patch);
  watchers.forEach((fn) => fn(cloud));
}

let fb = null; // { auth, db, fs, user }

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

function friendlyAuthError(err) {
  const code = String(err?.code || err?.message || "");
  if (code.includes("operation-not-allowed") || code.includes("admin-restricted")) {
    return "Anonymous sign-in is switched off for this Firebase project. In the Firebase console open Authentication, then Sign-in method, and enable Anonymous.";
  }
  if (code.includes("unauthorized-domain")) {
    return "Cloud sync is off for this web address. To turn it on, add it in the Firebase console under Authentication, Settings, Authorized domains. Your history is saved on this device.";
  }
  if (code.includes("network") || code === "timeout") return "Could not reach Firebase. Your history is saved on this device for now.";
  return "Cloud sync is unavailable right now. Your history is saved on this device.";
}

export async function initCloud() {
  if (isDesktop) { // the app keeps its history on this PC and needs no account
    setCloud({ state: "local", error: null });
    return cloud;
  }
  try {
    const [appMod, authMod, fsMod] = await withTimeout(
      Promise.all([
        import(`${CDN}/firebase-app.js`),
        import(`${CDN}/firebase-auth.js`),
        import(`${CDN}/firebase-firestore.js`),
      ]),
      15000
    );
    const app = appMod.initializeApp(firebaseConfig);
    const auth = authMod.getAuth(app);
    let db;
    try {
      db = fsMod.initializeFirestore(app, {
        localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
      });
    } catch {
      db = fsMod.getFirestore(app);
    }

    const user = await withTimeout(
      new Promise((resolve, reject) => {
        const off = authMod.onAuthStateChanged(auth, async (u) => {
          if (u) { off(); resolve(u); return; }
          try { await authMod.signInAnonymously(auth); } catch (e) { off(); reject(e); }
        });
      }),
      15000
    );

    fb = { auth, db, fs: fsMod, user };
    setCloud({ state: "online", uid: user.uid, error: null });
    touchUser().catch((err) => {
      console.warn("[vidaud] Firestore unavailable:", err);
      setCloud({
        state: "local",
        error: "Signed in, but Firestore is not reachable. Create the Firestore database in the Firebase console and deploy firestore.rules. Your history is saved on this device for now.",
      });
    });
  } catch (err) {
    console.warn("[vidaud] cloud unavailable:", err);
    setCloud({ state: "local", error: friendlyAuthError(err) });
  }
  return cloud;
}

export async function getToken(forceRefresh = false) {
  try {
    const user = fb?.auth.currentUser;
    return user ? await user.getIdToken(forceRefresh) : null;
  } catch {
    return null;
  }
}

const userRef = () => fb.fs.doc(fb.db, "users", fb.user.uid);
const histCol = () => fb.fs.collection(fb.db, "users", fb.user.uid, "history");

async function touchUser() {
  const { setDoc, getDoc, serverTimestamp } = fb.fs;
  const ref = userRef();
  await setDoc(ref, { app: "vidaud", version: APP_VERSION, lastSeen: serverTimestamp() }, { merge: true });
  const snap = await getDoc(ref);
  const d = snap.data() || {};
  remoteSettings = d.settings || null; // set before watchers are told we are ready
  if (!d.createdAt) {
    await setDoc(ref, { createdAt: serverTimestamp(), createdAtMs: Date.now() }, { merge: true });
    setCloud({ createdAtMs: Date.now() });
  } else {
    setCloud({ createdAtMs: d.createdAtMs || d.createdAt?.toMillis?.() || null });
  }
}

let remoteSettings = null;
export const loadRemoteSettings = () => remoteSettings;

export function saveRemoteSettings(patch) {
  if (cloud.state !== "online") return;
  fb.fs.setDoc(userRef(), { settings: patch }, { merge: true }).catch((e) => console.warn("settings sync failed", e));
}

export async function getStats() {
  if (cloud.state === "online") {
    try {
      const snap = await fb.fs.getDoc(userRef());
      const s = (snap.data() || {}).stats || {};
      return { downloads: Number(s.downloads) || 0, bytes: Number(s.bytes) || 0 };
    } catch { /* fall through */ }
  }
  const list = lsGet(LOCAL_KEY, []) || [];
  return { downloads: list.length, bytes: list.reduce((n, e) => n + (e.filesize || 0), 0) };
}

// ------------------------------------------------------------------ history
const localSubs = new Set();
const readLocal = () => (lsGet(LOCAL_KEY, []) || []).sort((a, b) => b.createdAtMs - a.createdAtMs);
const writeLocal = (list) => {
  lsSet(LOCAL_KEY, list.slice(0, LOCAL_MAX));
  const sorted = readLocal();
  localSubs.forEach((cb) => cb(sorted));
};

export const historyStore = {
  get mode() { return cloud.state === "online" ? "cloud" : "local"; },

  async add(entry) {
    const id = uid("h");
    const record = { ...entry, createdAtMs: Date.now() };
    if (cloud.state === "online") {
      const { setDoc, doc, serverTimestamp, increment } = fb.fs;
      setDoc(doc(histCol(), id), { ...record, createdAt: serverTimestamp() }).catch((e) => console.warn("history write failed", e));
      setDoc(userRef(), { stats: { downloads: increment(1), bytes: increment(Number(entry.filesize) || 0) } }, { merge: true })
        .catch(() => {});
    } else {
      writeLocal([{ id, ...record }, ...readLocal()]);
    }
    return id;
  },

  /** cb(list | null, error?) — newest first. Returns an unsubscribe function. */
  subscribe(cb, max = 150) {
    if (cloud.state === "online") {
      const { query, orderBy, limit, onSnapshot } = fb.fs;
      const q = query(histCol(), orderBy("createdAtMs", "desc"), limit(max));
      return onSnapshot(
        q,
        (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (err) => { console.warn("history listener error", err); cb(null, err); }
      );
    }
    localSubs.add(cb);
    cb(readLocal());
    return () => localSubs.delete(cb);
  },

  async remove(ids) {
    if (!ids.length) return;
    if (cloud.state === "online") {
      const { writeBatch, doc } = fb.fs;
      for (let i = 0; i < ids.length; i += 400) {
        const batch = writeBatch(fb.db);
        ids.slice(i, i + 400).forEach((id) => batch.delete(doc(histCol(), id)));
        await batch.commit();
      }
    } else {
      const drop = new Set(ids);
      writeLocal(readLocal().filter((e) => !drop.has(e.id)));
    }
  },

  async clear() {
    if (cloud.state === "online") {
      const { getDocs, query, limit, writeBatch } = fb.fs;
      for (;;) {
        const snap = await getDocs(query(histCol(), limit(400)));
        if (snap.empty) break;
        const batch = writeBatch(fb.db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      await fb.fs.setDoc(userRef(), { stats: { downloads: 0, bytes: 0 } }, { merge: true });
    } else {
      writeLocal([]);
    }
  },
};
