// API utility functions for Mapify OS

import {
  fuzzySearch,
  rankResults,
  parseQuery,
  SEARCH_WEIGHTS,
  SEARCH_CONFIG,
  POI_KEYWORDS
} from './searchUtils';
import {
  cacheSuggestions,
  getCachedSuggestions,
  generateSuggestions,
  getCachedSearchResults,
  cacheSearchResults,
  AUTOCOMPLETE_CONFIG
} from './autocompleteCache';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || '';

// Multiple Overpass API endpoints for fallback (rate limiting protection)
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter'
];

// Rate limiting state
let lastRequestTime = 0;
const MIN_REQUEST_INTERVAL = 5000; // 5 seconds between requests to same endpoint

// Track recent searches for autocomplete
let recentSearches = [];

/**
 * Load recent searches from localStorage
 */
export const loadRecentSearches = () => {
  try {
    const stored = localStorage.getItem('mapify_recent_searches');
    if (stored) {
      recentSearches = JSON.parse(stored);
    }
  } catch (e) {
    console.warn('Failed to load recent searches:', e);
  }
};

/**
 * Save recent searches to localStorage
 */
const saveRecentSearches = () => {
  try {
    localStorage.setItem('mapify_recent_searches', JSON.stringify(recentSearches.slice(0, 10)));
  } catch (e) {
    console.warn('Failed to save recent searches:', e);
  }
};

/**
 * Add a search to recent searches
 * @param {string} query - Search query
 */
export const addToRecentSearches = (query) => {
  if (!query) return;
  
  // Remove if already exists
  recentSearches = recentSearches.filter(s => s.toLowerCase() !== query.toLowerCase());
  
  // Add to beginning
  recentSearches.unshift(query);
  
  // Keep only last 10
  recentSearches = recentSearches.slice(0, 10);
  
  saveRecentSearches();
};

/**
 * Get recent searches
 * @returns {Array} Recent searches
 */
export const getRecentSearches = () => {
  return recentSearches;
};

/**
 * Get autocomplete suggestions
 * @param {string} query - Input query
 * @returns {Promise<Array>} Array of suggestions
 */
export const getAutocompleteSuggestions = async (query) => {
  if (!query || query.length < AUTOCOMPLETE_CONFIG.MIN_CHARS) {
    return [];
  }
  
  // Check cache first
  const cached = getCachedSuggestions(query);
  if (cached) {
    return cached;
  }
  
  // Generate new suggestions
  const suggestions = generateSuggestions(query, recentSearches);
  
  // Cache the results
  if (suggestions.length > 0) {
    cacheSuggestions(query, suggestions);
  }
  
  return suggestions;
};

/**
 * Search for nearby POIs using the Mapify OS API
 * @param {string} apiKey - User's API key
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {string} type - POI type (hospital, pharmacy, etc.)
 * @param {number} radius - Search radius in meters
 * @returns {Promise<Object>} Search results
 */
export const searchPOIs = async (apiKey, lat, lon, type = 'hospital', radius = 3000) => {
  try {
    const url = `${API_BASE_URL}/search?lat=${lat}&lon=${lon}&type=${type}&radius=${radius}`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`API request failed: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    console.error('Error searching POIs:', error);
    throw error;
  }
};

/**
 * Enhanced search with fuzzy matching and smart ranking
 * @param {string} apiKey - User's API key
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {string} query - Search query (natural language)
 * @param {number} radius - Search radius in meters
 * @returns {Promise<Object>} Enhanced search results
 */
export const fuzzySearchPOIs = async (apiKey, lat, lon, query, radius = 3000) => {
  // Check cache first
  const cachedResults = getCachedSearchResults(query, lat, lon);
  if (cachedResults) {
    return cachedResults;
  }
  
  try {
    // Parse the natural language query
    const parsedQuery = parseQuery(query);
    
    // Determine POI type from query
    let poiType = parsedQuery.type || 'hospital';
    
    // Map general to amenity
    if (poiType === 'general') {
      poiType = 'hospital'; // default
    }
    
    // Make the API request
    const url = `${API_BASE_URL}/search?lat=${lat}&lon=${lon}&type=${poiType}&radius=${radius}`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`API request failed: ${response.status}`);
    }

    const data = await response.json();
    let results = data.results || [];
    
    // Apply fuzzy matching if we have results and query has keywords
    if (results.length > 0 && parsedQuery.keywords.length > 0) {
      const searchTerm = parsedQuery.keywords.join(' ');
      
      // Apply fuzzy search to filter and score results
      results = fuzzySearch(results, searchTerm, SEARCH_CONFIG.FUZZY_THRESHOLD);
      
      // Apply weighted ranking
      results = rankResults(results, { lat, lng: lon }, query, SEARCH_WEIGHTS);
    }
    
    // Add to recent searches
    addToRecentSearches(query);
    
    // Cache the results
    const enhancedResults = {
      success: true,
      results: results,
      count: results.length,
      query: query,
      parsedQuery: parsedQuery,
      cached: false
    };
    
    cacheSearchResults(query, lat, lon, enhancedResults);
    
    return enhancedResults;
  } catch (error) {
    console.error('Error in fuzzy search:', error);
    throw error;
  }
};

/**
 * Fetch from Overpass API with rate limiting and fallback
 * @param {string} query - Overpass QL query
 * @param {number} retryCount - Current retry count
 * @returns {Promise<Object>} API response data
 */
const fetchOverpassAPI = async (overpassQuery, retryCount = 0) => {
  // Rate limiting - wait between requests
  const now = Date.now();
  const timeSinceLastRequest = now - lastRequestTime;
  if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
    await new Promise(resolve => setTimeout(resolve, MIN_REQUEST_INTERVAL - timeSinceLastRequest));
  }
  
  const endpoint = OVERPASS_ENDPOINTS[retryCount % OVERPASS_ENDPOINTS.length];
  
  try {
    lastRequestTime = Date.now();
    
    // Debug: Log the query being sent
    console.log('[Overpass] Sending query to:', endpoint);
    console.log('[Overpass] Query:', overpassQuery.substring(0, 200) + '...');
    
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `data=${encodeURIComponent(overpassQuery)}`
    });

    if (!response.ok) {
      // Rate limited - try next endpoint
      if (response.status === 429 || response.status === 504) {
        if (retryCount < OVERPASS_ENDPOINTS.length - 1) {
          console.warn(`Overpass API rate limited (${response.status}), trying fallback endpoint ${retryCount + 2}/${OVERPASS_ENDPOINTS.length}`);
          return fetchOverpassAPI(overpassQuery, retryCount + 1);
        }
      }
      throw new Error(`Overpass API request failed: ${response.status}`);
    }

    const data = await response.json();
    console.log('[Overpass] Response elements:', data.elements?.length || 0);
    return data;
  } catch (error) {
    // Try next endpoint on error
    if (retryCount < OVERPASS_ENDPOINTS.length - 1) {
      console.warn(`Overpass API error, trying fallback endpoint ${retryCount + 2}/${OVERPASS_ENDPOINTS.length}:`, error.message);
      return fetchOverpassAPI(overpassQuery, retryCount + 1);
    }
    throw error;
  }
};

/**
 * Extended POI type mappings for comprehensive OSM search
 * Includes multiple tag variations for better coverage
 */
const POI_TYPE_MAPPINGS = {
  hospital: [
    'amenity=hospital',
    'amenity=clinic', 
    'amenity=doctors',
    'healthcare',
    'amenity=dentist'
  ],
  pharmacy: [
    'amenity=pharmacy',
    'shop=drugstore',
    'amenity=chemist'
  ],
  cafe: [
    'amenity=cafe',
    'amenity=fast_food',
    'amenity=restaurant',
    'shop=coffee',
    'amenity=ice_cream',
    'amenity=food_court'
  ],
  restaurant: [
    'amenity=restaurant',
    'amenity=cafe',
    'amenity=fast_food',
    'amenity=food_court'
  ],
  bar: [
    'amenity=bar',
    'amenity=pub',
    'amenity=nightclub'
  ],
  hotel: [
    'tourism=hotel',
    'tourism=guest_house',
    'tourism=hostel',
    'tourism=motel'
  ],
  school: [
    'amenity=school',
    'amenity=college',
    'amenity=university',
    'building=school'
  ],
  bank: [
    'amenity=bank',
    'amenity=atm'
  ],
  fuel: [
    'amenity=fuel',
    'shop=gas',
    'amenity=charging_station'
  ],
  parking: [
    'amenity=parking',
    'leisure=parking'
  ],
  park: [
    'leisure=park',
    'tourism=park',
    'landuse=recreation_ground',
    'leisure=garden'
  ],
  shop: [
    'shop=supermarket',
    'shop=convenience',
    'shop=mall',
    'shop=*'
  ],
  police: [
    'amenity=police'
  ],
  fire_station: [
    'amenity=fire_station'
  ],
  gym: [
    'leisure=fitness_centre',
    'leisure=gym',
    'leisure=sports_centre',
    'sport=gym',
    'amenity=gym'
  ],
  cinema: [
    'amenity=cinema',
    'amenity=theatre',
    'amenity=theater'
  ],
  library: [
    'amenity=library'
  ],
  // Additional categories for broader search
  temple: [
    'amenity=place_of_worship',
    'historic=shrine',
    'religion=buddhist',
    'religion=hindu',
    'religion=muslim',
    'religion=christian',
    'religion=sikh'
  ],
  ship: [
    'leisure=marina',
    'harbour=yes',
    'port=harbour',
    'waterway=dock'
  ],
  beach: [
    'natural=beach',
    'leisure=beach'
  ],
  museum: [
    'tourism=museum',
    'tourism=gallery'
  ],
  zoo: [
    'tourism=zoo',
    'tourism=aquarium',
    'leisure=water_park'
  ],
  // General search
  general: [
    'amenity=restaurant',
    'amenity=cafe',
    'amenity=fast_food',
    'amenity=hospital',
    'amenity=clinic',
    'amenity=pharmacy',
    'amenity=bank',
    'amenity=atm',
    'amenity=fuel',
    'amenity=parking',
    'shop=supermarket',
    'shop=convenience'
  ],
  // Default fallback for unmapped types
  default: [
    'amenity=*',
    'shop=*'
  ]
};

/**
 * Build Overpass query for POI search
 * @param {string} poiType - POI type category
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {number} radius - Search radius in meters
 * @returns {string} Overpass QL query
 */
const buildOverpassQuery = (poiType, lat, lon, radius) => {
  // Get tags for this POI type
  const tags = POI_TYPE_MAPPINGS[poiType] || POI_TYPE_MAPPINGS.default;
  
  // Build query parts for each tag
  const queryParts = tags.map(tag => {
    const equalsIndex = tag.indexOf('=');
    if (equalsIndex === -1) {
      // No value specified, search for any value of this key
      const key = tag;
      return `
        node["${key}"](around:${radius},${lat},${lon});
        way["${key}"](around:${radius},${lat},${lon});
      `;
    }
    
    const key = tag.substring(0, equalsIndex);
    const value = tag.substring(equalsIndex + 1);
    
    if (value === '*') {
      // Wildcard - any value for this key
      return `
        node["${key}"](around:${radius},${lat},${lon});
        way["${key}"](around:${radius},${lat},${lon});
      `;
    }
    
    // Specific key=value
    return `
      node["${key}"="${value}"](around:${radius},${lat},${lon});
      way["${key}"="${value}"](around:${radius},${lat},${lon});
      relation["${key}"="${value}"](around:${radius},${lat},${lon});
    `;
  }).join('\n');
  
  return `
    [out:json][timeout:25];
    (${queryParts});
    out center;
  `;
};

/**
 * Process Overpass API response into POI objects
 * @param {Array} elements - Overpass API response elements
 * @param {string} poiType - The POI type that was searched
 * @returns {Array} Processed POI results
 */
const processOverpassResults = (elements, poiType) => {
  if (!elements || elements.length === 0) {
    return [];
  }
  
  return elements
    .filter(element => element.lat && element.lng || element.center)
    .map(element => {
      const tags = element.tags || {};
      
      // Determine the actual type from tags
      let type = tags.amenity || tags.shop || tags.tourism || tags.leisure || poiType;
      
      // Clean up type name
      if (type) {
        type = type.replace(/_/g, ' ');
      }
      
      return {
        id: element.id,
        name: tags.name || `${poiType.charAt(0).toUpperCase() + poiType.slice(1)}`,
        type: type,
        lat: element.lat || element.center?.lat,
        lng: element.lon || element.center?.lon,
        address: tags['addr:full'] || 
                 (tags['addr:housenumber'] && tags['addr:street'] 
                  ? `${tags['addr:housenumber']} ${tags['addr:street']}` 
                  : '') ||
                 tags['addr:street'] || '',
        phone: tags.phone || tags['contact:phone'] || '',
        website: tags.website || tags['contact:website'] || tags.url || '',
        opening_hours: tags.opening_hours || ''
      };
    })
    .slice(0, SEARCH_CONFIG.MAX_RESULTS);
};

/**
 * Search POIs using Overpass API directly (frontend-side)
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {string} query - Search query (natural language)
 * @param {number} radius - Search radius in meters (default from config)
 * @returns {Promise<Object>} Search results with fuzzy matching
 */
export const searchPOIsDirect = async (lat, lon, searchQuery, radius = SEARCH_CONFIG.DEFAULT_RADIUS) => {
  // Validate inputs
  if (!lat || !lon) {
    console.error('[searchPOIsDirect] Invalid location:', { lat, lon });
    return {
      success: false,
      results: [],
      count: 0,
      error: 'Invalid location coordinates'
    };
  }
  
  console.log('[searchPOIsDirect] Searching for:', searchQuery, 'at', lat, lon, 'radius:', radius);
  
  // Check cache first
  const cachedResults = getCachedSearchResults(searchQuery, lat, lon);
  if (cachedResults) {
    console.log('[searchPOIsDirect] Cache HIT');
    return { ...cachedResults, cached: true };
  }
  
  try {
    // Parse the natural language query
    const parsedQuery = parseQuery(searchQuery);
    console.log('[searchPOIsDirect] Parsed query:', parsedQuery);
    
    // Determine POI type from query
    let poiType = parsedQuery.type || 'hospital';
    
    // Keep general as-is to search multiple POI types
    
    // Build search terms for fuzzy matching
    const searchTerms = parsedQuery.keywords.length > 0 
      ? parsedQuery.keywords.join(' ')
      : searchQuery.trim();
    
    // Build Overpass query
    const overpassQuery = buildOverpassQuery(poiType, lat, lon, radius);
    
    // Fetch from Overpass API
    const data = await fetchOverpassAPI(overpassQuery);
    
    // Process results
    let results = processOverpassResults(data.elements || [], poiType);
    console.log('[searchPOIsDirect] Raw results after processing:', results.length);
    
    // Check if we have results
    if (results.length === 0) {
      console.warn('[searchPOIsDirect] No results found for:', poiType, 'at', lat, lon);
    }
    
    // FIX: Only apply fuzzy matching when there are EXPLICIT non-category keywords in the query
    // For category-only queries (e.g., "restaurant"), skip fuzzy matching and just rank by distance
    // We need to check if keywords are ONLY category words (like "restaurants" for restaurant type)
    const typeKeywords = POI_KEYWORDS[parsedQuery.type] || [];
    const nonCategoryKeywords = parsedQuery.keywords 
      ? parsedQuery.keywords.filter(kw => {
          const kwLower = kw.toLowerCase();
          return !typeKeywords.includes(kwLower);
        })
      : [];
    
    const hasNonCategoryKeywords = nonCategoryKeywords.length > 0;
    
    console.log('[searchPOIsDirect] hasNonCategoryKeywords:', hasNonCategoryKeywords, 'nonCategoryKeywords:', nonCategoryKeywords);
    
    if (results.length > 0) {
      if (hasNonCategoryKeywords) {
        // Apply fuzzy search only when user specified additional keywords beyond the category
        // (e.g., "italian restaurant" - keywords: ["italian"])
        const searchTerm = nonCategoryKeywords.join(' ');
        results = fuzzySearch(results, searchTerm, SEARCH_CONFIG.FUZZY_THRESHOLD);
      }
      
      // Always rank results by multi-factor scoring
      // For category-only searches, use higher proximity weight
      const weights = hasNonCategoryKeywords 
        ? SEARCH_WEIGHTS 
        : { similarity: 0.0, proximity: 0.7, importance: 0.3 };
      
      results = rankResults(results, { lat, lng: lon }, searchQuery, weights);
    }
    
    // Add to recent searches
    addToRecentSearches(searchQuery);
    
    // Cache the results
    const enhancedResults = {
      success: true,
      results: results,
      count: results.length,
      query: searchQuery,
      parsedQuery: parsedQuery,
      searchLocation: { lat, lon, radius },
      cached: false
    };
    
    cacheSearchResults(searchQuery, lat, lon, enhancedResults);
    
    return enhancedResults;
  } catch (error) {
    console.error('[searchPOIsDirect] Error:', error);
    return {
      success: false,
      results: [],
      count: 0,
      error: error.message
    };
  }
};

/**
 * Generate a new API key
 * @param {string} idToken - Firebase ID token
 * @param {string} name - Key name
 * @returns {Promise<Object>} Generated key info
 */
export const generateApiKey = async (idToken, name) => {
  try {
    const response = await fetch(`${API_BASE_URL}/generateKey`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ name })
    });

    if (!response.ok) {
      throw new Error(`Failed to generate API key: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    console.error('Error generating API key:', error);
    throw error;
  }
};

/**
 * Revoke an API key
 * @param {string} idToken - Firebase ID token
 * @param {string} keyId - Key ID to revoke
 * @returns {Promise<Object>} Success response
 */
export const revokeApiKey = async (idToken, keyId) => {
  try {
    const response = await fetch(`${API_BASE_URL}/revokeKey`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ keyId })
    });

    if (!response.ok) {
      throw new Error(`Failed to revoke API key: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    console.error('Error revoking API key:', error);
    throw error;
  }
};

/**
 * Get usage statistics
 * @param {string} idToken - Firebase ID token
 * @returns {Promise<Object>} Usage statistics
 */
export const getUsageStats = async (idToken) => {
  try {
    const response = await fetch(`${API_BASE_URL}/usage`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`Failed to get usage stats: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    console.error('Error getting usage stats:', error);
    throw error;
  }
};

// POI type mappings for search queries
export const POI_TYPES = {
  hospital: 'hospital',
  pharmacy: 'pharmacy',
  clinic: 'clinic',
  restaurant: 'restaurant',
  fuel: 'fuel',
  bank: 'bank',
  school: 'school',
  police: 'police',
  fire_station: 'fire_station',
  atm: 'atm',
  hotel: 'hotel',
  gas_station: 'fuel',
  drugstore: 'pharmacy'
};

/**
 * Parse search query to determine POI type
 * @param {string} query - Search query
 * @returns {string} POI type
 */
export const parsePOIType = (query) => {
  const parsed = parseQuery(query);
  return parsed.type || 'hospital';
};

// Initialize recent searches on load
loadRecentSearches();
