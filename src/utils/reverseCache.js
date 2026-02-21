const DB_NAME = 'MapifyReverse';
const STORE_NAME = 'reverse';
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('lat', 'lat');
        store.createIndex('lng', 'lng');
        store.createIndex('ts', 'ts');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function roundCoord(v, decimals = 5) {
  const m = Math.pow(10, decimals);
  return Math.round(v * m) / m;
}

export async function putReverse(lat, lng, data) {
  const rlat = roundCoord(lat);
  const rlng = roundCoord(lng);
  const id = `${rlat}_${rlng}`;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const obj = {
      id,
      lat: rlat,
      lng: rlng,
      data,
      ts: Date.now()
    };
    const req = store.put(obj);
    req.onsuccess = () => resolve(obj);
    req.onerror = () => reject(req.error);
  });
}

// Haversine distance in meters
function haversine(lat1, lon1, lat2, lon2) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export async function getNearest(lat, lng, maxDistanceMeters = 1000) {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction([STORE_NAME], 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.openCursor();
    let best = null;
    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        const v = cursor.value;
        const dist = haversine(lat, lng, v.lat, v.lng);
        if (dist <= maxDistanceMeters && (!best || dist < best.dist)) {
          best = { dist, value: v };
        }
        cursor.continue();
      } else {
        if (best) resolve(best.value);
        else resolve(null);
      }
    };
    request.onerror = () => resolve(null);
  });
}

export async function clearAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function count() {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction([STORE_NAME], 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(0);
  });
}

export default { putReverse, getNearest, clearAll, count };
