// IndexedDB utilities for offline tile storage

const DB_NAME = 'MapifyTiles';
const DB_VERSION = 3;
const TILE_STORE_NAME = 'tiles';
const REGIONS_STORE_NAME = 'regions';

// Storage limits configuration
const DEFAULT_MAX_STORAGE_MB = 500; // 500MB default limit
const DEFAULT_MAX_TILE_COUNT = 10000; // 10,000 tiles default
const EVICTION_THRESHOLD = 0.9; // Trigger eviction at 90% of limits

let dbInstance = null;

// Configurable storage limits (can be adjusted at runtime)
let maxStorageSizeMB = DEFAULT_MAX_STORAGE_MB;
let maxTileCount = DEFAULT_MAX_TILE_COUNT;

// Track eviction status for UI updates
let evictionInProgress = false;
let lastEvictionInfo = null;

/**
 * Set storage limits
 */
export function setStorageLimits(sizeMB, tileCount) {
  maxStorageSizeMB = sizeMB;
  maxTileCount = tileCount;
  console.log(`📦 Storage limits set to ${maxStorageSizeMB}MB / ${maxTileCount} tiles`);
}

/**
 * Get current storage limits
 */
export function getStorageLimits() {
  return {
    maxStorageSizeMB,
    maxTileCount,
    evictionThreshold: EVICTION_THRESHOLD
  };
}

/**
 * Get eviction status
 */
export function getEvictionStatus() {
  return {
    inProgress: evictionInProgress,
    lastEviction: lastEvictionInfo
  };
}

// Initialize IndexedDB
export function initDB() {
  return new Promise((resolve, reject) => {
    if (dbInstance) {
      resolve(dbInstance);
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      dbInstance = request.result;
      resolve(dbInstance);
    };

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      // Tiles store
      if (!db.objectStoreNames.contains(TILE_STORE_NAME)) {
        const tileStore = db.createObjectStore(TILE_STORE_NAME, { keyPath: 'tileKey' });
        tileStore.createIndex('lastAccessed', 'lastAccessed');
        tileStore.createIndex('regionId', 'regionId');
        tileStore.createIndex('url', 'url');
      }

      // Regions store
      if (!db.objectStoreNames.contains(REGIONS_STORE_NAME)) {
        const regionStore = db.createObjectStore(REGIONS_STORE_NAME, { keyPath: 'id', autoIncrement: true });
        regionStore.createIndex('name', 'name');
        regionStore.createIndex('bounds', 'bounds');
      }
    };
  });
}

// Store a tile
export async function storeTile(tileKey, url, blob, regionId = null, contentType = 'image/png') {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);

  return new Promise((resolve, reject) => {
    const request = store.put({
      tileKey,
      url,
      blob,
      lastAccessed: Date.now(),
      regionId,
      size: blob.size,
      contentType
    });

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Get a tile
export async function getTile(tileKey) {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readonly');
  const store = transaction.objectStore(TILE_STORE_NAME);

  return new Promise((resolve, reject) => {
    const request = store.get(tileKey);

    request.onsuccess = () => {
      const result = request.result;
      if (result) {
        // Update last accessed time
        updateTileAccessTime(tileKey);
        resolve({ blob: result.blob, contentType: result.contentType || 'image/png' });
      } else {
        resolve(null);
      }
    };
    request.onerror = () => reject(request.error);
  });
}

// Update tile access time
async function updateTileAccessTime(tileKey) {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);

  return new Promise((resolve, reject) => {
    const getRequest = store.get(tileKey);
    getRequest.onsuccess = () => {
      const tile = getRequest.result;
      if (tile) {
        tile.lastAccessed = Date.now();
        const putRequest = store.put(tile);
        putRequest.onsuccess = resolve;
        putRequest.onerror = reject;
      } else {
        resolve();
      }
    };
    getRequest.onerror = reject;
  });
}

// Get all tiles for a region
export async function getTilesForRegion(regionId) {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readonly');
  const store = transaction.objectStore(TILE_STORE_NAME);
  const index = store.index('regionId');

  return new Promise((resolve, reject) => {
    const request = index.getAll(regionId);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Delete tiles for a region
export async function deleteTilesForRegion(regionId) {
  const db = await initDB();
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
    request.onerror = () => reject(request.error);
  });
}

// LRU eviction - remove oldest tiles to stay under storage limit
export async function evictOldTiles(maxTiles = 10000) {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);
  const index = store.index('lastAccessed');

  return new Promise((resolve, reject) => {
    const countRequest = store.count();
    countRequest.onsuccess = () => {
      const count = countRequest.result;
      if (count <= maxTiles) {
        resolve();
        return;
      }

      const toDelete = count - maxTiles;
      let deleted = 0;
      const cursorRequest = index.openCursor();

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
      cursorRequest.onerror = reject;
    };
    countRequest.onerror = reject;
  });
}

/**
 * Smart automatic eviction - considers both tile count AND storage size
 * Uses LRU (Least Recently Used) strategy with region awareness
 * @param {Object} options - Eviction options
 * @param {number} options.maxSizeMB - Maximum storage size in MB (default: 500)
 * @param {number} options.maxTiles - Maximum number of tiles (default: 10000)
 * @param {string} options.protectedRegionId - Region ID to protect from eviction
 * @returns {Object} Eviction result with deleted count and freed space
 */
export async function autoEvict(options = {}) {
  const { 
    maxSizeMB = maxStorageSizeMB, 
    maxTiles = maxTileCount,
    protectedRegionId = null 
  } = options;

  // Prevent concurrent eviction
  if (evictionInProgress) {
    console.log('⏳ Eviction already in progress, skipping...');
    return { success: false, reason: 'eviction_in_progress' };
  }

  evictionInProgress = true;
  const startTime = Date.now();

  try {
    // Get current storage stats
    const stats = await getStorageStats();
    const currentSizeMB = parseFloat(stats.totalSizeMB);
    const currentTileCount = stats.tileCount;

    // Check if eviction is needed
    const sizeThreshold = maxSizeMB * EVICTION_THRESHOLD;
    const tileThreshold = maxTiles * EVICTION_THRESHOLD;

    if (currentSizeMB < sizeThreshold && currentTileCount < tileThreshold) {
      console.log(`📦 Storage within limits (${currentSizeMB}MB / ${maxSizeMB}MB, ${currentTileCount} / ${maxTiles} tiles)`);
      evictionInProgress = false;
      return { success: true, reason: 'within_limits', evicted: 0, freedMB: 0 };
    }

    console.log(`🔄 Starting automatic eviction: ${currentSizeMB}MB / ${maxSizeMB}MB, ${currentTileCount} / ${maxTiles} tiles`);

    const db = await initDB();
    const transaction = db.transaction([TILE_STORE_NAME, REGIONS_STORE_NAME], 'readwrite');
    const tileStore = transaction.objectStore(TILE_STORE_NAME);
    const regionStore = transaction.objectStore(REGIONS_STORE_NAME);

    // Get all regions to find oldest ones for eviction priority
    const regions = await new Promise((resolve, reject) => {
      const request = regionStore.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = reject;
    });

    // Sort regions by creation time (oldest first)
    regions.sort((a, b) => a.createdAt - b.createdAt);

    // Find tiles to evict (LRU order, excluding protected region)
    const index = tileStore.index('lastAccessed');
    const tilesToEvict = [];
    let totalEvictedSize = 0;
    let targetSizeBytes = (currentSizeMB * 1024 * 1024) - (maxSizeMB * 1024 * 1024 * 0.7); // Target 70% after eviction
    let targetTileCount = currentTileCount - Math.floor(maxTiles * 0.3); // Target 70% capacity

    const cursorRequest = index.openCursor();
    
    await new Promise((resolve, reject) => {
      cursorRequest.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          const tile = cursor.value;
          
          // Skip if tile belongs to protected region
          if (protectedRegionId && tile.regionId === protectedRegionId) {
            cursor.continue();
            return;
          }

          // Check if we need to evict more
          const needsEvictionBySize = totalEvictedSize < targetSizeBytes;
          const needsEvictionByCount = tilesToEvict.length < (currentTileCount - targetTileCount);

          if (needsEvictionBySize || needsEvictionByCount) {
            tilesToEvict.push(tile.tileKey);
            totalEvictedSize += tile.size || 0;
          }

          if (needsEvictionBySize || needsEvictionByCount) {
            cursor.continue();
          } else {
            resolve();
          }
        } else {
          resolve();
        }
      };
      cursorRequest.onerror = reject;
    });

    // Delete evicted tiles
    let deletedCount = 0;
    for (const tileKey of tilesToEvict) {
      await new Promise((resolve, reject) => {
        const request = tileStore.delete(tileKey);
        request.onsuccess = () => {
          deletedCount++;
          resolve();
        };
        request.onerror = reject;
      });
    }

    const freedMB = (totalEvictedSize / (1024 * 1024)).toFixed(2);
    const duration = Date.now() - startTime;

    // Update eviction info
    lastEvictionInfo = {
      timestamp: Date.now(),
      evictedCount: deletedCount,
      freedMB: freedMB,
      reason: 'auto_eviction',
      duration: duration
    };

    console.log(`✅ Eviction complete: removed ${deletedCount} tiles, freed ${freedMB}MB in ${duration}ms`);

    evictionInProgress = false;
    return {
      success: true,
      evicted: deletedCount,
      freedMB: freedMB,
      remainingTiles: currentTileCount - deletedCount,
      duration: duration
    };

  } catch (error) {
    console.error('❌ Error during automatic eviction:', error);
    evictionInProgress = false;
    return { success: false, reason: 'error', error: error.message };
  }
}

/**
 * Region-aware eviction - evict tiles from oldest regions first
 * @param {number} targetTilesToRemove - Number of tiles to remove
 * @param {string} protectedRegionId - Region to protect from eviction
 * @returns {Object} Eviction result
 */
export async function evictByRegion(targetTilesToRemove, protectedRegionId = null) {
  if (evictionInProgress) {
    return { success: false, reason: 'eviction_in_progress' };
  }

  evictionInProgress = true;

  try {
    const db = await initDB();
    const transaction = db.transaction([TILE_STORE_NAME, REGIONS_STORE_NAME], 'readwrite');
    const tileStore = transaction.objectStore(TILE_STORE_NAME);
    const regionStore = transaction.objectStore(REGIONS_STORE_NAME);

    // Get all regions sorted by creation time (oldest first)
    const regions = await new Promise((resolve, reject) => {
      const request = regionStore.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = reject;
    });

    regions.sort((a, b) => a.createdAt - b.createdAt);

    let deletedCount = 0;
    let freedSize = 0;

    // Iterate through regions and evict from oldest
    for (const region of regions) {
      if (deletedCount >= targetTilesToRemove) break;
      if (region.id === protectedRegionId) continue;

      const regionTiles = await new Promise((resolve, reject) => {
        const index = tileStore.index('regionId');
        const request = index.getAll(region.id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });

      // Sort tiles by last accessed (oldest first)
      regionTiles.sort((a, b) => a.lastAccessed - b.lastAccessed);

      // Delete oldest tiles from this region
      for (const tile of regionTiles) {
        if (deletedCount >= targetTilesToRemove) break;

        await new Promise((resolve, reject) => {
          const request = tileStore.delete(tile.tileKey);
          request.onsuccess = () => {
            deletedCount++;
            freedSize += tile.size || 0;
            resolve();
          };
          request.onerror = reject;
        });
      }
    }

    const freedMB = (freedSize / (1024 * 1024)).toFixed(2);
    
    lastEvictionInfo = {
      timestamp: Date.now(),
      evictedCount: deletedCount,
      freedMB: freedMB,
      reason: 'region_eviction'
    };

    evictionInProgress = false;
    return {
      success: true,
      evicted: deletedCount,
      freedMB: freedMB
    };

  } catch (error) {
    console.error('Error during region eviction:', error);
    evictionInProgress = false;
    return { success: false, reason: 'error', error: error.message };
  }
}

/**
 * Pin/unpin a tile to prevent eviction
 * @param {string} tileKey - Tile key to pin
 * @param {boolean} pinned - Whether to pin or unpin
 */
export async function setTilePinned(tileKey, pinned = true) {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);

  return new Promise((resolve, reject) => {
    const getRequest = store.get(tileKey);
    getRequest.onsuccess = () => {
      const tile = getRequest.result;
      if (tile) {
        tile.pinned = pinned;
        tile.pinnedAt = pinned ? Date.now() : null;
        const putRequest = store.put(tile);
        putRequest.onsuccess = resolve;
        putRequest.onerror = reject;
      } else {
        resolve(); // Tile not found
      }
    };
    getRequest.onerror = reject;
  });
}

/**
 * Check if storage is approaching limits
 * @returns {Object} Status with percentages
 */
export async function getStorageStatus() {
  const stats = await getStorageStats();
  const limits = getStorageLimits();
  
  const sizePercent = (stats.totalSizeMB / limits.maxStorageSizeMB) * 100;
  const tilePercent = (stats.tileCount / limits.maxTileCount) * 100;
  const isApproaching = sizePercent >= (limits.evictionThreshold * 100) || 
                        tilePercent >= (limits.evictionThreshold * 100);
  const isAtLimit = sizePercent >= 100 || tilePercent >= 100;

  return {
    current: {
      tiles: stats.tileCount,
      sizeMB: parseFloat(stats.totalSizeMB),
      sizeBytes: stats.totalSize
    },
    limits: limits,
    usage: {
      sizePercent: sizePercent.toFixed(1),
      tilePercent: tilePercent.toFixed(1)
    },
    status: isAtLimit ? 'at_limit' : isApproaching ? 'approaching' : 'ok',
    evictionNeeded: isApproaching
  };
}

// Get storage statistics
export async function getStorageStats() {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readonly');
  const store = transaction.objectStore(TILE_STORE_NAME);

  return new Promise((resolve, reject) => {
    const countRequest = store.count();
    const sizeRequest = store.openCursor();

    let totalSize = 0;
    let tileCount = 0;

    countRequest.onsuccess = () => {
      tileCount = countRequest.result;
    };

    sizeRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        totalSize += cursor.value.size || 0;
        cursor.continue();
      } else {
        resolve({
          tileCount,
          totalSize,
          totalSizeMB: (totalSize / (1024 * 1024)).toFixed(2)
        });
      }
    };

    sizeRequest.onerror = reject;
    countRequest.onerror = reject;
  });
}

// Clear all tiles
export async function clearAllTiles() {
  const db = await initDB();
  const transaction = db.transaction([TILE_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(TILE_STORE_NAME);

  return new Promise((resolve, reject) => {
    const request = store.clear();
    request.onsuccess = resolve;
    request.onerror = reject;
  });
}

// Region management
export async function saveRegion(name, bounds, tileCount) {
  const db = await initDB();
  const transaction = db.transaction([REGIONS_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(REGIONS_STORE_NAME);

  return new Promise((resolve, reject) => {
    const request = store.add({
      name,
      bounds,
      tileCount,
      createdAt: Date.now()
    });

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getAllRegions() {
  const db = await initDB();
  const transaction = db.transaction([REGIONS_STORE_NAME], 'readonly');
  const store = transaction.objectStore(REGIONS_STORE_NAME);

  return new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function deleteRegion(regionId) {
  const db = await initDB();
  const transaction = db.transaction([REGIONS_STORE_NAME], 'readwrite');
  const store = transaction.objectStore(REGIONS_STORE_NAME);

  return new Promise((resolve, reject) => {
    const request = store.delete(regionId);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
