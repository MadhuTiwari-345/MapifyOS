/**
 * Autocomplete Cache System for Mapify OS
 * Provides in-memory caching with localStorage persistence
 */

// Cache configuration
const CACHE_CONFIG = {
  MAX_SIZE: 100,           // Maximum number of cached queries
  TTL: 15 * 60 * 1000,    // Time to live: 15 minutes
  SUGGESTION_COUNT: 5,    // Number of suggestions to return
  MIN_CHARS: 2,            // Minimum characters for autocomplete
  DEBOUNCE_MS: 300        // Debounce delay for input
};

// In-memory cache
let cache = new Map();
let accessOrder = [];

// ============================================
// CACHE MANAGEMENT
// ============================================

/**
 * Generate cache key from normalized query
 * @param {string} query - Search query
 * @returns {string} Cache key
 */
const getCacheKey = (query) => {
  return `search:${query.toLowerCase().trim()}`;
};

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
 * Get cached suggestions for a query
 * @param {string} query - Search query
 * @returns {Array|null} Cached suggestions or null
 */
export const getCachedSuggestions = (query) => {
  if (!query || query.length < CACHE_CONFIG.MIN_CHARS) return null;
  
  const key = getCacheKey(query);
  const entry = cache.get(key);
  
  if (isValidEntry(entry)) {
    updateAccessOrder(key);
    return entry.data;
  }
  
  // Return partial match if exists
  const partialKey = Array.from(cache.keys()).find(k => k.startsWith(key));
  if (partialKey) {
    const partialEntry = cache.get(partialKey);
    if (isValidEntry(partialEntry)) {
      return partialEntry.data;
    }
  }
  
  return null;
};

/**
 * Cache suggestions for a query
 * @param {string} query - Search query
 * @param {Array} suggestions - Array of suggestions
 */
export const cacheSuggestions = (query, suggestions) => {
  if (!query || !suggestions || suggestions.length === 0) return;
  
  const key = getCacheKey(query);
  evictIfNeeded();
  
  cache.set(key, {
    data: suggestions,
    timestamp: Date.now()
  });
  
  updateAccessOrder(key);
  
  // Also persist to localStorage
  persistToStorage();
};

/**
 * Get prefix-based suggestions
 * @param {string} prefix - Search prefix
 * @returns {Array} Matching suggestions
 */
export const getPrefixSuggestions = (prefix) => {
  if (!prefix || prefix.length < CACHE_CONFIG.MIN_CHARS) return [];
  
  const normalizedPrefix = prefix.toLowerCase().trim();
  const suggestions = [];
  
  // Check cache for matching prefix
  for (const [key, entry] of cache.entries()) {
    if (isValidEntry(entry) && key.includes(normalizedPrefix)) {
      suggestions.push(...entry.data.slice(0, CACHE_CONFIG.SUGGESTION_COUNT));
    }
  }
  
  // Sort by frequency and return unique
  const uniqueSuggestions = [...new Set(suggestions)];
  return uniqueSuggestions.slice(0, CACHE_CONFIG.SUGGESTION_COUNT);
};

// ============================================
// LOCALSTORAGE PERSISTENCE
// ============================================

/**
 * Persist cache to localStorage
 */
const persistToStorage = () => {
  try {
    const cacheData = {};
    for (const [key, entry] of cache.entries()) {
      if (isValidEntry(entry)) {
        cacheData[key] = entry;
      }
    }
    localStorage.setItem('mapify_search_cache', JSON.stringify(cacheData));
  } catch (e) {
    console.warn('Failed to persist search cache:', e);
  }
};

/**
 * Load cache from localStorage
 */
export const loadCacheFromStorage = () => {
  try {
    const stored = localStorage.getItem('mapify_search_cache');
    if (stored) {
      const cacheData = JSON.parse(stored);
      cache = new Map();
      accessOrder = [];
      
      for (const [key, entry] of Object.entries(cacheData)) {
        if (isValidEntry(entry)) {
          cache.set(key, entry);
          accessOrder.push(key);
        }
      }
    }
  } catch (e) {
    console.warn('Failed to load search cache:', e);
  }
};

/**
 * Clear all cached data
 */
export const clearCache = () => {
  cache.clear();
  accessOrder = [];
  try {
    localStorage.removeItem('mapify_search_cache');
  } catch (e) {
    console.warn('Failed to clear search cache:', e);
  }
};

// ============================================
// AUTOCOMPLETE HELPERS
// ============================================

/**
 * Generate autocomplete suggestions from POI types and recent searches
 * @param {string} query - Input query
 * @param {Array} recentSearches - Recent search history
 * @returns {Array} Suggestion array
 */
export const generateSuggestions = (query, recentSearches = []) => {
  if (!query || query.length < CACHE_CONFIG.MIN_CHARS) return [];
  
  const normalizedQuery = query.toLowerCase().trim();
  const suggestions = [];
  
  // POI type suggestions
  const poiTypes = [
    { type: 'hospital', label: 'Hospitals' },
    { type: 'pharmacy', label: 'Pharmacies' },
    { type: 'clinic', label: 'Clinics' },
    { type: 'restaurant', label: 'Restaurants' },
    { type: 'cafe', label: 'Cafes' },
    { type: 'hotel', label: 'Hotels' },
    { type: 'bank', label: 'Banks & ATMs' },
    { type: 'fuel', label: 'Fuel Stations' },
    { type: 'parking', label: 'Parking' },
    { type: 'park', label: 'Parks' },
    { type: 'school', label: 'Schools' },
    { type: 'police', label: 'Police Stations' },
    { type: 'fire_station', label: 'Fire Stations' },
    { type: 'gym', label: 'Gyms & Fitness' },
    { type: 'cinema', label: 'Cinemas' },
    { type: 'library', label: 'Libraries' }
  ];
  
  // Add type suggestions matching query
  for (const poi of poiTypes) {
    if (poi.type.includes(normalizedQuery) || poi.label.toLowerCase().includes(normalizedQuery)) {
      suggestions.push(poi.label);
    }
  }
  
  // Add recent searches matching query
  for (const search of recentSearches) {
    if (search.toLowerCase().includes(normalizedQuery)) {
      suggestions.push(search);
    }
  }
  
  // Add common query patterns
  const patterns = [
    `${query} near me`,
    `${query} nearby`,
    `best ${query}`,
    `${query} in my area`
  ];
  
  suggestions.push(...patterns.filter(p => 
    p.toLowerCase().includes(normalizedQuery)
  ));
  
  return [...new Set(suggestions)].slice(0, CACHE_CONFIG.SUGGESTION_COUNT);
};

/**
 * Debounce function for input handling
 * @param {Function} func - Function to debounce
 * @param {number} wait - Wait time in ms
 * @returns {Function} Debounced function
 */
export const debounce = (func, wait = CACHE_CONFIG.DEBOUNCE_MS) => {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => func.apply(this, args), wait);
  };
};

// ============================================
// QUERY CACHING FOR SEARCH RESULTS
// ============================================

// Search result cache (separate from autocomplete)
const searchCache = new Map();
const searchAccessOrder = [];

/**
 * Get cached search results
 * @param {string} query - Search query
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @returns {Object|null} Cached results or null
 */
export const getCachedSearchResults = (query, lat, lng) => {
  const key = `results:${query.toLowerCase().trim()}:${lat}:${lng}`;
  const entry = searchCache.get(key);
  
  if (isValidEntry(entry)) {
    const idx = searchAccessOrder.indexOf(key);
    if (idx > -1) {
      searchAccessOrder.splice(idx, 1);
    }
    searchAccessOrder.push(key);
    return entry.data;
  }
  
  return null;
};

/**
 * Cache search results
 * @param {string} query - Search query
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @param {Array} results - Search results
 */
export const cacheSearchResults = (query, lat, lng, results) => {
  const key = `results:${query.toLowerCase().trim()}:${lat}:${lng}`;
  
  // Evict if needed
  while (searchCache.size >= CACHE_CONFIG.MAX_SIZE && searchAccessOrder.length > 0) {
    const oldestKey = searchAccessOrder.shift();
    searchCache.delete(oldestKey);
  }
  
  searchCache.set(key, {
    data: results,
    timestamp: Date.now()
  });
  
  const idx = searchAccessOrder.indexOf(key);
  if (idx > -1) {
    searchAccessOrder.splice(idx, 1);
  }
  searchAccessOrder.push(key);
};

// Initialize cache on load
loadCacheFromStorage();

// ============================================
// EXPORT CONFIG
// ============================================

export const AUTOCOMPLETE_CONFIG = CACHE_CONFIG;

export default {
  getCachedSuggestions,
  cacheSuggestions,
  getPrefixSuggestions,
  generateSuggestions,
  debounce,
  getCachedSearchResults,
  cacheSearchResults,
  clearCache,
  loadCacheFromStorage,
  AUTOCOMPLETE_CONFIG
};
