/**
 * Reverse Geocoding Cache for Mapify OS
 * 
 * -cache name cache
 *c cache
 * 
 * 1
 * Provides caching for Nominatim and Overpass API reverse geocoding
 */

// Cache configuration
const CACHE_CONFIG = {
  MAX_SIZE: 200,           // Maximum number of cached locations
  TTL: 24 * 60 * 60 * 1000, // Time to live: 24 hours (longer for static data)
  MIN_PRECISION: 0.0001    // Minimum coordinate change to trigger new fetch (~10m)
};

// In-memory cache
let cache = new Map();
let accessOrder = [];

// ============================================
// COORDINATE UTILITIES
// ============================================

/**
 * Generate cache key from coordinates with precision
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @param {number} precision - Precision level (default 4 decimal places)
 * @returns {string} Cache key
 */
const getCacheKey = (lat, lng, precision = 4) => {
  const p = Math.pow(10, precision);
  const latKey = Math.round(lat * p) / p;
  const lngKey = Math.round(lng * p) / p;
  return `revgeo:${latKey}:${lngKey}`;
};

/**
 * Check if coordinates are close enough to use cached data
 * @param {number} lat1 - Latitude 1
 * @param {number} lng1 - Longitude 1
 * @param {number} lat2 - Latitude 2
 * @param {number} lng2 - Longitude 2
 * @returns {boolean} True if within precision
 */
const isWithinPrecision = (lat1, lng1, lat2, lng2) => {
  return Math.abs(lat1 - lat2) < CACHE_CONFIG.MIN_PRECISION &&
         Math.abs(lng1 - lng2) < CACHE_CONFIG.MIN_PRECISION;
};

// ============================================
// CACHE MANAGEMENT
// ============================================

/**
 * Check if cache entry is still valid
 * @param {Object} entry - Cache entry
 * @returns {boolean} True if valid
 */
const isValidEntry = (entry) => {
  if (!entry) return false;
  return Date.now() - entry.timestamp < CACHE_CONFIG.TTL;
};

/**
 * Evict oldest cache entries if cache is full
 */
const evictIfNeeded = () => {
  while (cache.size >= CACHE_CONFIG.MAX_SIZE && accessOrder.length > 0) {
    const oldestKey = accessOrder.shift();
    cache.delete(oldestKey);
  }
};

/**
 * Update access order for LRU
 * @param {string} key - Cache key
 */
const updateAccessOrder = (key) => {
  const index = accessOrder.indexOf(key);
  if (index > -1) {
    accessOrder.splice(index, 1);
  }
  accessOrder.push(key);
};

// ============================================
// CACHE OPERATIONS
// ============================================

/**
 * Get cached reverse geocoding data
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @returns {Object|null} Cached data or null
 */
export const getCachedReverseGeo = (lat, lng) => {
  if (lat === undefined || lng === undefined || lat === null || lng === null) {
    return null;
  }
  
  const key = getCacheKey(lat, lng);
  const entry = cache.get(key);
  
  if (isValidEntry(entry)) {
    updateAccessOrder(key);
    return entry.data;
  }
  
  // Check for nearby cached entries
  for (const [cacheKey, cacheEntry] of cache.entries()) {
    if (isValidEntry(cacheEntry)) {
      const [, cacheLat, cacheLng] = cacheKey.split(':');
      if (isWithinPrecision(lat, lng, parseFloat(cacheLat), parseFloat(cacheLng))) {
        updateAccessOrder(cacheKey);
        return cacheEntry.data;
      }
    }
  }
  
  return null;
};

/**
 * Cache reverse geocoding data
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @param {Object} data - Data to cache
 */
export const cacheReverseGeo = (lat, lng, data) => {
  if (lat === undefined || lng === undefined || lat === null || lng === null || !data) {
    return;
  }
  
  const key = getCacheKey(lat, lng);
  evictIfNeeded();
  
  cache.set(key, {
    data,
    timestamp: Date.now()
  });
  
  updateAccessOrder(key);
};

/**
 * Clear all cached reverse geocoding data
 */
export const clearReverseGeoCache = () => {
  cache.clear();
  accessOrder = [];
};

// ============================================
// API FETCHING WITH RATE LIMIT HANDLING
// ============================================

// Rate limiting state
let lastNominatimRequest = 0;
let lastOverpassRequest = 0;
const NOMINATIM_MIN_INTERVAL = 2000; // 2 seconds between Nominatim requests
const OVERPASS_MIN_INTERVAL = 5000;  // 5 seconds between Overpass requests

/**
 * Wait for rate limit
 * @param {number} lastRequest - Timestamp of last request
 * @param {number} minInterval - Minimum interval in ms
 * @returns {Promise<void>}
 */
const waitForRateLimit = async (lastRequest, minInterval) => {
  const now = Date.now();
  const timeSinceLastRequest = now - lastRequest;
  if (timeSinceLastRequest < minInterval) {
    await new Promise(resolve => setTimeout(resolve, minInterval - timeSinceLastRequest));
  }
};

/**
 * Safe fetch with error handling for rate limits
 * @param {string} url - URL to fetch
 * @param {Object} options - Fetch options
 * @returns {Object} Response data or error
 */
const safeFetch = async (url, options = {}) => {
  try {
    const response = await fetch(url, options);
    
    // Check for rate limiting (429)
    if (!response.ok) {
      const errorText = await response.text();
      
      // Log the error for debugging
      console.warn(`API Error (${response.status}):`, errorText.substring(0, 200));
      
      // Return error object instead of throwing
      return {
        error: true,
        status: response.status,
        message: response.status === 429 
          ? 'Rate limited - please wait before making more requests'
          : errorText.substring(0, 100),
        isRateLimited: response.status === 429
      };
    }
    
    const contentType = response.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
      return {
        error: true,
        status: response.status,
        message: 'Non-JSON response received',
        isRateLimited: false
      };
    }
    
    return await response.json();
  } catch (error) {
    return {
      error: true,
      status: 0,
      message: error.message,
      isRateLimited: false
    };
  }
};

/**
 * Fetch reverse geocoding data with caching and rate limiting
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @returns {Object} Reverse geocoding data
 */
export const fetchReverseGeo = async (lat, lng) => {
  // Check cache first
  const cached = getCachedReverseGeo(lat, lng);
  if (cached) {
    return { ...cached, cached: true };
  }
  
  // Wait for rate limit
  await waitForRateLimit(lastNominatimRequest, NOMINATIM_MIN_INTERVAL);
  lastNominatimRequest = Date.now();
  
  // Fetch from Nominatim
  const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
  const nominatimData = await safeFetch(nominatimUrl);
  
  if (nominatimData.error) {
    return {
      nominatim: null,
      overpass: null,
      error: nominatimData.message,
      isRateLimited: nominatimData.isRateLimited
    };
  }
  
  // Wait for rate limit before Overpass request
  await waitForRateLimit(lastOverpassRequest, OVERPASS_MIN_INTERVAL);
  lastOverpassRequest = Date.now();
  
  // Fetch from Overpass
  const overpassQuery = `
    [out:json][timeout:10];
    (
      way(around:10,${lat},${lng});
      node(around:10,${lat},${lng});
      relation(around:10,${lat},${lng});
    );
    out tags;
  `;
  
  const overpassUrl = 'https://overpass-api.de/api/interpreter';
  const overpassData = await safeFetch(overpassUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `data=${encodeURIComponent(overpassQuery)}`
  });
  
  let relevantElement = null;
  if (!overpassData.error && overpassData.elements) {
    relevantElement = overpassData.elements.find(element => 
      element.tags && (
        element.tags.name || 
        element.tags.amenity || 
        element.tags.shop || 
        element.tags.building ||
        element.tags.leisure ||
        element.tags.tourism
      )
    );
  }
  
  const result = {
    nominatim: nominatimData,
    overpass: relevantElement,
    error: overpassData.error ? overpassData.message : null,
    isRateLimited: overpassData.isRateLimited || nominatimData.isRateLimited,
    cached: false
  };
  
  // Cache the result
  if (!result.error) {
    cacheReverseGeo(lat, lng, result);
  }
  
  return result;
};

/**
 * Fetch only Nominatim (faster, no rate limit issues)
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @returns {Object} Nominatim data
 */
export const fetchNominatimOnly = async (lat, lng) => {
  // Check cache first
  const cached = getCachedReverseGeo(lat, lng);
  if (cached && cached.nominatim) {
    return { ...cached, cached: true };
  }
  
  // Wait for rate limit
  await waitForRateLimit(lastNominatimRequest, NOMINATIM_MIN_INTERVAL);
  lastNominatimRequest = Date.now();
  
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
  const data = await safeFetch(url);
  
  if (data.error) {
    return { nominatim: null, error: data.message, isRateLimited: data.isRateLimited };
  }
  
  const result = { nominatim: data, cached: false };
  
  // Cache for future use
  cacheReverseGeo(lat, lng, result);
  
  return result;
};

// ============================================
// EXPORT CONFIG
// ============================================

export const REVERSE_GEO_CONFIG = CACHE_CONFIG;

export default {
  getCachedReverseGeo,
  cacheReverseGeo,
  clearReverseGeoCache,
  fetchReverseGeo,
  fetchNominatimOnly,
  REVERSE_GEO_CONFIG
};
