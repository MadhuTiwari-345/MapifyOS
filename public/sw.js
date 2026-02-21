/* eslint-disable no-restricted-globals */
// ============ TILE CACHING CONFIG ============
const TILE_DB_NAME = 'MapifyTiles';
const TILE_STORE_NAME = 'tiles';
const DB_VERSION = 3;
const MAX_TILES = 10000;
const MAX_STORAGE_SIZE = 450 * 1024 * 1024;
const EVICTION_THRESHOLD = 0.85;

// ============ REVERSE GEOCODE CACHING CONFIG ============
const REVERSE_DB_NAME = 'MapifyReverse';
const REVERSE_STORE_NAME = 'reverse';
const REVERSE_DB_VERSION = 1;

// ============ HELPER FUNCTIONS FOR REVERSE GEOCODE CACHE ============

function roundCoord(v, decimals = 5) {
  const m = Math.pow(10, decimals);
  return Math.round(v * m) / m;
}

function openReverseDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(REVERSE_DB_NAME, REVERSE_DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(REVERSE_STORE_NAME)) {
        const store = db.createObjectStore(REVERSE_STORE_NAME, { keyPath: 'id' });
        store.createIndex('lat', 'lat');
        store.createIndex('lng', 'lng');
        store.createIndex('ts', 'ts');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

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

async function getReverseCache(lat, lng) {
  const rlat = roundCoord(lat);
  const rlng = roundCoord(lng);
  const id = `${rlat}_${rlng}`;
  
  const db = await openReverseDB();
  
  return new Promise((resolve) => {
    const tx = db.transaction([REVERSE_STORE_NAME], 'readonly');
    const store = tx.objectStore(REVERSE_STORE_NAME);
    
    const exactRequest = store.get(id);
    exactRequest.onsuccess = () => {
      if (exactRequest.result) {
        console.log('[SW] Reverse cache HIT (exact):', id);
        resolve(exactRequest.result.data);
        return;
      }
      
      const cursorRequest = store.openCursor();
      let best = null;
      cursorRequest.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          const v = cursor.value;
          const dist = haversine(lat, lng, v.lat, v.lng);
          if (dist <= 1000 && (!best || dist < best.dist)) {
            best = { dist, value: v };
          }
          cursor.continue();
        } else {
          if (best) {
            console.log('[SW] Reverse cache HIT (nearest):', best.value.id, `(${Math.round(best.dist)}m)`);
            resolve(best.value.data);
          } else {
            console.log('[SW] Reverse cache MISS:', id);
            resolve(null);
          }
        }
      };
      cursorRequest.onerror = () => resolve(null);
    };
    exactRequest.onerror = () => resolve(null);
  });
}

async function putReverseCache(lat, lng, data) {
  const rlat = roundCoord(lat);
  const rlng = roundCoord(lng);
  const id = `${rlat}_${rlng}`;
  
  const db = await openReverseDB();
  
  return new Promise((resolve, reject) => {
    const tx = db.transaction([REVERSE_STORE_NAME], 'readwrite');
    const store = tx.objectStore(REVERSE_STORE_NAME);
    const obj = {
      id,
      lat: rlat,
      lng: rlng,
      data,
      ts: Date.now()
    };
    const req = store.put(obj);
    req.onsuccess = () => {
      console.log('[SW] Reverse cache STORED:', id);
      resolve(obj);
    };
    req.onerror = () => reject(req.error);
  });
}

// ============ TILE CACHING FUNCTIONS ============

const cachingProgress = new Map();

function openTileDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(TILE_DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(TILE_STORE_NAME)) {
        const store = db.createObjectStore(TILE_STORE_NAME, { keyPath: 'tileKey' });
        store.createIndex('lastAccessed', 'lastAccessed');
        store.createIndex('regionId', 'regionId');
        store.createIndex('url', 'url');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeTile(tileKey, url, blob, regionId = null, contentType = 'image/png') {
  try {
    const parsed = new URL(url);
    if (parsed.pathname === '/reverse' || parsed.pathname.startsWith('/reverse')) {
      console.warn('[SW] Skipping caching for reverse geocoding URL:', url);
      return;
    }
  } catch (e) {}
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);
  await new Promise((resolve, reject) => {
    const request = store.put({
      tileKey,
      url,
      blob,
      lastAccessed: Date.now(),
      regionId,
      contentType,
      size: blob.size
    });
    request.onsuccess = resolve;
    request.onerror = reject;
  });
}

async function getTile(tileKey) {
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readonly');
  const store = transaction.objectStore(TILE_STORE_NAME);
  return new Promise((resolve, reject) => {
    const request = store.get(tileKey);
    request.onsuccess = () => {
      const result = request.result;
      if (result) {
        const updateTransaction = db.transaction([TILE_STORE_NAME], 'readwrite');
        const updateStore = updateTransaction.objectStore(TILE_STORE_NAME);
        updateStore.put({ ...result, lastAccessed: Date.now() });
        resolve({ blob: result.blob, contentType: result.contentType || 'image/png' });
      } else {
        resolve(null);
      }
    };
    request.onerror = reject;
  });
}

async function getTileWithoutUpdate(tileKey) {
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readonly');
  const store = transaction.objectStore(TILE_STORE_NAME);
  return new Promise((resolve, reject) => {
    const request = store.get(tileKey);
    request.onsuccess = () => {
      const result = request.result;
      if (result) {
        resolve({ blob: result.blob, contentType: result.contentType || 'image/png' });
      } else {
        resolve(null);
      }
    };
    request.onerror = reject;
  });
}

async function evictOldTiles(maxTiles = MAX_TILES, maxSize = MAX_STORAGE_SIZE) {
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);
  const index = store.index('lastAccessed');

  const countRequest = store.count();
  const count = await new Promise(resolve => {
    countRequest.onsuccess = () => resolve(countRequest.result);
  });

  let totalSize = 0;
  await new Promise(resolve => {
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        totalSize += cursor.value.size || 0;
        cursor.continue();
      } else {
        resolve();
      }
    };
  });

  const needEvictionByCount = count > maxTiles;
  const needEvictionBySize = totalSize > (maxSize * EVICTION_THRESHOLD);
  
  if (!needEvictionByCount && !needEvictionBySize) {
    return;
  }

  let toDelete = 0;
  if (needEvictionByCount) {
    toDelete = Math.ceil(count * 0.1);
    console.warn(`LRU: Evicting ${toDelete} tiles (count limit: ${count}/${maxTiles})`);
  } else if (needEvictionBySize) {
    const targetSize = maxSize * 0.75;
    const toFreeSize = totalSize - targetSize;
    console.warn(`LRU: Evicting tiles for size (${(totalSize/(1024*1024)).toFixed(1)}MB / ${(maxSize/(1024*1024)).toFixed(0)}MB)`);
    const avgTileSize = totalSize / count;
    toDelete = Math.ceil(toFreeSize / avgTileSize);
  }

  const deletionTransaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const deletionStore = deletionTransaction.objectStore(TILE_STORE_NAME);
  const deletionIndex = deletionStore.index('lastAccessed');
  
  let deleted = 0;
  await new Promise((resolve) => {
    const cursorRequest = deletionIndex.openCursor();
    cursorRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && deleted < toDelete) {
        cursor.delete();
        deleted++;
        cursor.continue();
      } else {
        resolve();
      }
    };
    cursorRequest.onerror = () => resolve();
  });

  console.log(`LRU: Deleted ${deleted} tiles`);
}

async function getStorageStats() {
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readonly');
  const store = transaction.objectStore(TILE_STORE_NAME);
  
  const count = await new Promise(resolve => {
    const request = store.count();
    request.onsuccess = () => resolve(request.result);
  });

  let totalSize = 0;
  await new Promise(resolve => {
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        totalSize += cursor.value.size || 0;
        cursor.continue();
      } else {
        resolve();
      }
    };
  });

  return {
    tileCount: count,
    totalSize,
    totalSizeMB: (totalSize / (1024 * 1024)).toFixed(2)
  };
}

async function deleteTilesForRegion(regionId) {
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);
  const index = store.index('regionId');

  return new Promise((resolve, reject) => {
    const request = index.openCursor(IDBKeyRange.only(regionId));
    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      } else {
        resolve();
      }
    };
    request.onerror = reject;
  });
}

async function clearAllTiles() {
  const db = await openTileDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);
  return new Promise((resolve, reject) => {
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = reject;
  });
}

function isOnline() {
  return navigator.onLine;
}

function getTileKeyFromUrl(url) {
  try {
    const urlObj = new URL(url);
    const pathMatch = urlObj.pathname.match(/\/(\d+)\/(\d+)\/(\d+)/);
    if (pathMatch) {
      return `${pathMatch[1]}/${pathMatch[2]}/${pathMatch[3]}`;
    }
    return urlObj.pathname;
  } catch (e) {
    return url;
  }
}

function sendProgressUpdate(regionId, progress) {
  self.clients.matchAll().then(clients => {
    clients.forEach(client => {
      client.postMessage({
        type: 'CACHING_PROGRESS',
        regionId,
        ...progress
      });
    });
  });
}

self.addEventListener('install', (event) => {
  console.log('[SW] Installing Service Worker');
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open('static-v1');
      await cache.add('/fallback-tile.png').catch(() => {
        console.log('[SW] Fallback tile will be served from data URL');
      });
      console.log('[SW] Installation completed, skipping waiting');
    })()
  );
});

self.addEventListener('activate', (event) => {
  console.log('[SW] Activating Service Worker');
  event.waitUntil(
    self.clients.claim().then(() => {
      console.log('[SW] Claimed all clients - full control acquired');
      return self.clients.matchAll();
    }).then((clients) => {
      clients.forEach(client => {
        client.postMessage({
          type: 'SW_ACTIVATED',
          message: 'Service Worker is now active and controlling this page'
        });
      });
    })
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  
  const isNominatimProxy = url.pathname === '/api/nominatim-proxy' || url.pathname.startsWith('/api/nominatim-proxy');

  if (isNominatimProxy) {
    event.respondWith((async () => {
      try {
        const urlObj = new URL(event.request.url);
        const lat = urlObj.searchParams.get('lat');
        const lon = urlObj.searchParams.get('lon');
        
        if (!lat || !lon) {
          console.error('[SW] Missing lat or lon parameter:', { lat, lon, search: urlObj.search });
          return new Response(JSON.stringify({ 
            error: 'Missing lat/lon parameter',
            received: { lat, lon, fullUrl: event.request.url }
          }), { status: 400, headers: { 'Content-Type': 'application/json' } });
        }
        
        const latNum = parseFloat(lat);
        const lonNum = parseFloat(lon);
        
        console.log('[SW] Proxying Nominatim request for:', latNum, lonNum);
        
        // ========== CHECK INDEXEDDB CACHE FIRST ==========
        const cachedData = await getReverseCache(latNum, lonNum);
        if (cachedData) {
          console.log('[SW] Returning cached reverse geocode result');
          return new Response(JSON.stringify(cachedData), {
            headers: { 
              'Content-Type': 'application/json',
              'X-From-Cache': 'IndexedDB'
            }
          });
        }
        
        // ========== CACHE MISS - CHECK IF ONLINE ==========
        const onlineStatus = isOnline();
        
        if (!onlineStatus) {
          console.log('[SW] Offline - no cached reverse geocode available');
          return new Response(JSON.stringify({
            error: 'Reverse geocoding unavailable offline',
            lat: latNum,
            lon: lonNum,
            display_name: `Latitude: ${latNum.toFixed(4)}, Longitude: ${lonNum.toFixed(4)}`
          }), { status: 503, headers: { 'Content-Type': 'application/json' } });
        }
        
        const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=18&addressdetails=1&format=json`;
        
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const response = await fetch(nominatimUrl, {
              headers: { 
                'User-Agent': 'MapifyOS/1.0 (https://mapifyos.netlify.app; contact@mapifyos.app)', 
                'Accept': 'application/json',
                'Accept-Language': 'en-US,en;q=0.9'
              }
            });
            
            const contentType = response.headers.get('content-type') || '';
            
            if (!response.ok) {
              console.error('[SW] Nominatim API error:', response.status, response.statusText);
              if (response.status === 429 || response.status === 503) {
                await new Promise(r => setTimeout(r, (attempt + 1) * 1000));
                continue;
              }
              return new Response(JSON.stringify({ error: `API error: ${response.status}` }), { status: response.status, headers: { 'Content-Type': 'application/json' } });
            }
            
            if (contentType.includes('text/xml') || contentType.includes('application/xml')) {
              console.error('[SW] Nominatim returned XML instead of JSON, content-type:', contentType);
              return new Response(JSON.stringify({ error: 'Nominatim returned XML instead of JSON' }), { status: 502, headers: { 'Content-Type': 'application/json' } });
            }
            
            // ========== STORE SUCCESSFUL RESULT IN CACHE ==========
            try {
              const data = await response.clone().json();
              await putReverseCache(latNum, lonNum, data);
            } catch (cacheErr) {
              console.warn('[SW] Failed to cache reverse geocode result:', cacheErr.message);
            }
            
            return response;
          } catch (e) {
            console.error('[SW] Nominatim fetch error:', e.message);
            if (attempt < 2) await new Promise(r => setTimeout(r, (attempt + 1) * 1000));
          }
        }
        
        // All retries failed - try cache as last resort
        const lastResortCache = await getReverseCache(latNum, lonNum);
        if (lastResortCache) {
          console.log('[SW] Returning stale cache after network failure');
          return new Response(JSON.stringify(lastResortCache), {
            headers: { 
              'Content-Type': 'application/json',
              'X-From-Cache': 'IndexedDB-Stale'
            }
          });
        }
        
        return new Response(JSON.stringify({ error: 'Service unavailable after 3 attempts' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      } catch (err) {
        console.error('[SW] Nominatim proxy error:', err);
        
        try {
          const urlObj = new URL(event.request.url);
          const lat = parseFloat(urlObj.searchParams.get('lat'));
          const lon = parseFloat(urlObj.searchParams.get('lon'));
          if (!isNaN(lat) && !isNaN(lon)) {
            const fallbackCache = await getReverseCache(lat, lon);
            if (fallbackCache) {
              return new Response(JSON.stringify(fallbackCache), {
                headers: { 
                  'Content-Type': 'application/json',
                  'X-From-Cache': 'IndexedDB-Fallback'
                }
              });
            }
          }
        } catch (cacheErr) {}
        
        return new Response(JSON.stringify({ error: err.message || 'Proxy error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
    })());

    return;
  }

  const isReverseRequest = url.pathname === '/reverse' || url.pathname.startsWith('/reverse') || url.hostname.includes('nominatim');

  if (isReverseRequest) {
    const REVERSE_CACHE = 'reverse-cache-v1';
    event.respondWith((async () => {
      const cache = await caches.open(REVERSE_CACHE);
      try {
        const response = await fetch(event.request);
        const contentType = response.headers.get('content-type') || '';
        if (response.ok && contentType.includes('application/json')) {
          cache.put(event.request, response.clone()).catch(err => console.warn('[SW] Failed to cache reverse response:', err));
        }
        return response;
      } catch (err) {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        return new Response(JSON.stringify({ error: 'Reverse geocoding unavailable offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
    })());

    return;
  }

  const isTileRequest = (
    url.pathname.match(/\/\d+\/\d+\/\d+\.(png|jpg|jpeg|webp)$/i) ||
    url.hostname === 'tile.openstreetmap.org' ||
    url.hostname.endsWith('.tile.openstreetmap.org') ||
    url.hostname.includes('opentopomap') ||
    url.hostname.includes('arcgisonline') ||
    url.hostname.includes('cartocdn')
  ) && !isReverseRequest;

  if (isTileRequest) {
    event.respondWith(
      (async () => {
        const tileKey = getTileKeyFromUrl(event.request.url);
        const onlineStatus = isOnline();

        try {
          const cachedTile = await getTile(tileKey);
          if (cachedTile && cachedTile.blob) {
            console.log(`[Cache HIT] ${tileKey}`);
            return new Response(cachedTile.blob, {
              headers: { 
                'Content-Type': cachedTile.contentType || 'image/png',
                'Cache-Control': 'public, max-age=31536000',
                'X-From': 'IndexedDB'
              }
            });
          }

          if (Math.random() < 0.01) {
            console.log(`[Cache MISS] ${tileKey} - Online: ${onlineStatus}`);
          }

          if (onlineStatus) {
            try {
              const response = await fetch(event.request);
              if (response.ok) {
                const blob = await response.clone().blob();
                const contentType = response.headers.get('content-type') || 'image/png';
                
                storeTile(tileKey, event.request.url, blob, null, contentType)
                  .then(() => evictOldTiles())
                  .catch(err => {
                    if (err.name === 'QuotaExceededError') {
                      console.warn('[SW] Storage quota exceeded, performing aggressive eviction...');
                      evictOldTiles(MAX_TILES * 0.5)
                        .then(() => {
                          return storeTile(tileKey, event.request.url, blob, null, contentType);
                        })
                        .catch(retryErr => console.warn('[SW] Failed to cache tile after eviction:', retryErr));
                    } else {
                      console.warn('[SW] Failed to cache tile:', err);
                    }
                  });
                
                return response;
              } else {
                console.warn(`[Network] Tile request returned ${response.status}`);
                return new Response(
                  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                  { 
                    headers: { 'Content-Type': 'image/png', 'X-From': 'Placeholder-Failed' },
                    status: 200
                  }
                );
              }
            } catch (networkError) {
              console.error('[Network] Fetch failed:', networkError.message);
              return new Response(
                'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                { 
                  headers: { 'Content-Type': 'image/png', 'X-From': 'Placeholder-NetworkError' },
                  status: 200
                }
              );
            }
          } else {
            console.log(`[Offline] Tile ${tileKey} not cached, returning placeholder`);
            return new Response(
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
              { 
                headers: { 'Content-Type': 'image/png', 'X-From': 'Placeholder-Offline' },
                status: 200
              }
            );
          }
        } catch (error) {
          console.error('[SW Fetch] Fatal error:', error);
          return new Response(
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            { 
              headers: { 'Content-Type': 'image/png', 'X-From': 'Placeholder-Error' },
              status: 200
            }
          );
        }
      })()
    );
  }
});

self.addEventListener('message', (event) => {
  const { type, tiles, regionId, tileKeys } = event.data || {};

  if (!type) {
    console.debug('Service Worker: Received message without type field');
    return;
  }

  switch (type) {
    case 'SAVE_REGION_TILES':
      handleSaveRegionTiles(tiles, regionId);
      break;
      
    case 'GET_STORAGE_STATS':
      getStorageStats().then(stats => {
        self.clients.matchAll().then(clients => {
          clients.forEach(client => {
            client.postMessage({
              type: 'STORAGE_STATS',
              stats
            });
          });
        });
      });
      break;
      
    case 'DELETE_REGION_TILES':
      deleteTilesForRegion(regionId).then(() => {
        self.clients.matchAll().then(clients => {
          clients.forEach(client => {
            client.postMessage({
              type: 'REGION_DELETED',
              regionId
            });
          });
        });
      });
      break;
      
    case 'CLEAR_ALL_TILES':
      clearAllTiles().then(() => {
        self.clients.matchAll().then(clients => {
          clients.forEach(client => {
            client.postMessage({
              type: 'ALL_TILES_CLEARED'
            });
          });
        });
      });
      break;
      
    case 'CHECK_TILES_CACHED':
      checkTilesCached(tileKeys, regionId);
      break;
      
    default:
      console.log('Unknown message type:', type);
  }
});

async function handleSaveRegionTiles(tiles, regionId) {
  if (!tiles || tiles.length === 0) {
    sendProgressUpdate(regionId, { 
      status: 'complete', 
      total: 0, 
      cached: 0,
      failed: 0 
    });
    return;
  }

  const total = tiles.length;
  let cached = 0;
  let failed = 0;
  let quotaWarning = false;
  const batchSize = 10;
  
  cachingProgress.set(regionId, { total, cached: 0, failed: 0, status: 'in_progress' });
  
  sendProgressUpdate(regionId, { 
    status: 'started', 
    total, 
    cached: 0, 
    failed: 0 
  });

  for (let i = 0; i < tiles.length; i += batchSize) {
    const batch = tiles.slice(i, i + batchSize);
    
    await Promise.all(batch.map(async (tile) => {
      try {
        const response = await fetch(tile.url);
        if (response.ok) {
          const blob = await response.blob();
          const contentType = response.headers.get('content-type') || 'image/png';
          
          try {
            await storeTile(tile.key, tile.url, blob, regionId, contentType);
            cached++;
          } catch (storageError) {
            if (storageError.name === 'QuotaExceededError') {
              if (!quotaWarning) {
                quotaWarning = true;
                console.warn('Storage quota exceeded, evicting old tiles...');
                await evictOldTiles(MAX_TILES * 0.5);
              }
              
              try {
                await storeTile(tile.key, tile.url, blob, regionId, contentType);
                cached++;
              } catch (retryError) {
                console.warn('Still cannot cache after eviction:', tile.url);
                failed++;
              }
            } else {
              throw storageError;
            }
          }
        } else {
          failed++;
        }
      } catch (error) {
        console.error('Failed to cache tile:', tile.url, error);
        failed++;
      }
    }));

    sendProgressUpdate(regionId, { 
      status: 'in_progress', 
      total, 
      cached: cached + failed, 
      failed,
      progress: Math.round(((cached + failed) / total) * 100)
    });
  }

  await evictOldTiles();

  sendProgressUpdate(regionId, { 
    status: 'complete', 
    total, 
    cached, 
    failed,
    progress: 100
  });
  
  cachingProgress.delete(regionId);
}

async function checkTilesCached(tileKeys, regionId) {
  const results = [];
  
  for (const key of tileKeys) {
    try {
      const cached = await getTileWithoutUpdate(key);
      results.push({ key, cached: !!cached });
    } catch (error) {
      results.push({ key, cached: false, error: true });
    }
  }
  
  self.clients.matchAll().then(clients => {
    clients.forEach(client => {
      client.postMessage({
        type: 'TILES_CHECKED',
        regionId,
        results
      });
    });
  });
}
