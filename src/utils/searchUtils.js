/**
 * Advanced Search Utilities for Mapify OS
 * Provides fuzzy matching, trigram similarity, and natural language query parsing
 */

// ============================================
// SCORING WEIGHTS CONFIGURATION
// These weights determine how search results are ranked
// ============================================
export const SEARCH_WEIGHTS = {
  /** Weight for query-text similarity (0-1) */
  similarity: 0.5,
  /** Weight for proximity to user location (0-1) */
  proximity: 0.3,
  /** Weight for POI importance/data completeness (0-1) */
  importance: 0.2
};

/**
 * Validate and normalize search weights
 * @param {Object} weights - Custom weights
 * @returns {Object} Validated weights
 */
export const validateWeights = (weights = {}) => {
  const defaultWeights = { ...SEARCH_WEIGHTS };
  
  // Validate each weight is between 0 and 1
  for (const key of Object.keys(defaultWeights)) {
    const value = weights[key];
    if (typeof value === 'number' && value >= 0 && value <= 1) {
      defaultWeights[key] = value;
    }
  }
  
  // Ensure weights sum to approximately 1 (normalize if needed)
  const total = defaultWeights.similarity + defaultWeights.proximity + defaultWeights.importance;
  if (total > 0 && Math.abs(total - 1) > 0.01) {
    defaultWeights.similarity /= total;
    defaultWeights.proximity /= total;
    defaultWeights.importance /= total;
  }
  
  return defaultWeights;
};

// ============================================
// SEARCH CONFIGURATION
// ============================================
export const SEARCH_CONFIG = {
  /** Maximum results to return from Overpass API */
  MAX_RESULTS: 50,
  /** Minimum similarity threshold for fuzzy matching (0-1) */
  FUZZY_THRESHOLD: 0.3,
  /** Default search radius in meters */
  DEFAULT_RADIUS: 5000,
  /** Maximum radius in meters */
  MAX_RADIUS: 10000,
  /** Maximum distance for proximity scoring in meters */
  MAX_PROXIMITY_DISTANCE: 5000,
  /** Pre-filter threshold - only fuzzy score if result count below this */
  PREFILTER_THRESHOLD: 100
};

// ============================================
// STOP WORDS - Common words to filter out
// ============================================
export const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'is', 'are', 'was', 'were',
  'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'could', 'should', 'may', 'might', 'must',
  'shall', 'can', 'need', 'dare', 'ought', 'used', 'to', 'of',
  'in', 'for', 'on', 'with', 'at', 'by', 'from', 'up', 'about',
  'into', 'over', 'after', 'beneath', 'under', 'above', 'the',
  'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'ourselves',
  'you', 'your', 'yours', 'yourself', 'yourselves', 'he', 'him',
  'his', 'himself', 'she', 'her', 'hers', 'herself', 'it', 'its',
  'itself', 'they', 'them', 'their', 'theirs', 'themselves',
  'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those',
  'am', 'been', 'being', 'have', 'has', 'had', 'having', 'do',
  'does', 'did', 'doing', 'a', 'an', 'the', 'as', 'if', 'each',
  'how', 'all', 'both', 'any', 'some', 'no', 'nor', 'not', 'only',
  'own', 'same', 'so', 'than', 'too', 'very', 's', 't', 'can',
  'will', 'just', 'don', 'should', 'now', 'near', 'nearby',
  'close', 'around', 'within', 'outside', 'best', 'top', 'good',
  'bad', 'cheap', 'expensive', 'open', 'closed', 'now', 'today',
  'tomorrow', 'yesterday',
  // Location-related stop words - prevent empty results for natural language queries
  'area', 'my area', 'this area', 'the area', 'local', 'local area',
  'near me', 'around me', 'nearby', 'nearby me', 'in my area'
]);

// ============================================
// POI TYPE KEYWORDS - Mapping for category detection
// ============================================
export const POI_KEYWORDS = {
  hospital: [
    'hospital', 'hospitals', 'clinic', 'clinics', 'medical', 'healthcare', 
    'health', 'doctor', 'doctors', 'medical center', 'medical centre',
    'dispensary', 'health center', 'health centre', 'nursing home'
  ],
  pharmacy: [
    'pharmacy', 'pharmacies', 'chemist', 'drugstore', 'medicine', 
    'medical shop', 'pharma', 'medicines', 'otc', 'rx'
  ],
  cafe: [
    'cafe', 'cafes', 'café', 'coffee', 'coffee shop', 'tea', 'beverage'
  ],
  restaurant: [
    'restaurant', 'restaurants', 'food', 'eating', 'diner', 'cafe',
    'cafes', 'bistro', 'eatery', 'food place', 'dining'
  ],
  bar: ['bar', 'bars', 'pub', 'pubs', 'nightclub', 'club', 'clubs', 'lounge'],
  hotel: ['hotel', 'hotels', 'inn', 'inns', 'motel', 'accommodation', 'stay', 'guesthouse', 'lodge'],
  school: [
    'school', 'schools', 'college', 'colleges', 'university', 'universities', 
    'education', 'institute', 'academy', 'kindergarten', 'preschool',
    'primary school', 'secondary school', 'high school'
  ],
  bank: ['bank', 'banks', 'atm', 'banking', 'finance'],
  fuel: ['fuel', 'gas', 'gasoline', 'petrol', 'charging', 'ev', 'fuel station', 'gas station', 'petrol pump'],
  parking: ['parking', 'park', 'garage', 'parking lot', 'car park'],
  park: ['park', 'parks', 'garden', 'gardens', 'nature', 'recreation', 'playground'],
  shop: ['shop', 'shops', 'store', 'stores', 'market', 'mall', 'shopping'],
  police: ['police', 'police station', 'cop', 'law', 'police office', 'thana'],
  fire_station: [
    'fire', 'fire station', 'fire department', 'firestation', 'fire brigade',
    'fire station', 'fire dept', 'firehouse', 'fire house'
  ],
  gym: ['gym', 'fitness', 'workout', 'exercise', 'gymnasium', 'fitness center', 'fitness centre'],
  cinema: ['cinema', 'cinemas', 'movie', 'movies', 'theatre', 'theater', 'multiplex'],
  library: ['library', 'libraries', 'book', 'books', 'reading room'],
  // Additional categories for broader search
  temple: ['temple', 'temples', 'mandir', 'mosque', 'church', 'religious', 'spiritual', 'gurudwara', 'idgaha', 'shrine', 'pagoda'],
  ship: ['ship', 'ships', 'boat', 'boats', 'harbor', 'harbour', 'marina', 'dock', 'jetty', 'port', 'water transport'],
  atm: ['atm', 'cash', 'withdrawal', 'bank machine', 'cash machine'],
  beach: ['beach', 'beaches', 'seaside', 'shore', 'coast', 'sea'],
  museum: ['museum', 'museums', 'gallery', 'art gallery', 'exhibition', 'historical'],
  zoo: ['zoo', 'zoos', 'animal', 'wildlife', 'safari', 'aquarium', 'bird park']
};

// ============================================
// FUZZY CATEGORY DETECTION
// ============================================

/**
 * Find matching category using fuzzy matching
 * Handles partial matches like "res" -> "restaurant"
 * @param {string} word - Input word to match
 * @returns {string|null} Matched category or null
 */
export const findFuzzyCategory = (word) => {
  if (!word || word.length < 3) return null;
  
  const wordLower = word.toLowerCase();
  
  // First try exact match
  for (const [category, keywords] of Object.entries(POI_KEYWORDS)) {
    if (keywords.includes(wordLower)) {
      return category;
    }
  }
  
  // Fuzzy matching for partial inputs
  for (const [category, keywords] of Object.entries(POI_KEYWORDS)) {
    for (const keyword of keywords) {
      // Skip very short keywords for fuzzy matching
      if (keyword.length < 4) continue;
      
      // Check if a prefix of keyword (e.g., "rest" -> "restaurant")
      if (keyword.startsWith(wordLower)) {
        return category;
      }
      
      // Check if word contains keyword or keyword contains word
      if (wordLower.length >= 4 && (keyword.includes(wordLower) || wordLower.includes(keyword))) {
        return category;
      }
      
      // Use Levenshtein similarity for short inputs (like "res", "hosp")
      if (wordLower.length >= 3 && wordLower.length <= 5) {
        const similarity = levenshteinSimilarity(wordLower, keyword);
        // High threshold for short inputs to avoid false positives
        if (similarity >= 0.6) {
          return category;
        }
      }
    }
  }
  
  return null;
};

/**
 * Parse natural language query to extract components WITH FUZZY CATEGORY DETECTION
 * @param {string} query - Natural language query
 * @returns {Object} Parsed query components
 */
export const parseQuery = (query) => {
  if (!query) return { type: null, keywords: [], location: null, filters: [] };
  
  const normalizedQuery = query.toLowerCase().trim();
  const words = normalizedQuery.split(/\s+/);
  const result = {
    type: null,
    keywords: [],
    location: null,
    filters: [],
    originalQuery: query
  };
  
  // Extract POI type - FIRST try exact match, then fuzzy
  for (const [type, keywords] of Object.entries(POI_KEYWORDS)) {
    for (const word of words) {
      if (keywords.includes(word)) {
        result.type = type;
        result.keywords.push(word);
        break;
      }
    }
    if (result.type) break;
  }
  
  // If no exact match found, try fuzzy matching for each word
  if (!result.type) {
    for (const word of words) {
      const fuzzyMatch = findFuzzyCategory(word);
      if (fuzzyMatch) {
        result.type = fuzzyMatch;
        result.keywords.push(word);
        break;
      }
    }
  }
  
  // Extract filters (open, closed, cheap, expensive, etc.)
  const filterWords = ['open', 'closed', '24/7', '24 hours', 'cheap', 'expensive', 'good', 'best', 'top', 'rating'];
  for (const word of words) {
    if (filterWords.includes(word)) {
      result.filters.push(word);
    }
  }
  
  // Extract keywords (non-stop words that aren't type or filter)
  const allKnownWords = Object.values(POI_KEYWORDS).flat().concat(filterWords);
  for (const word of words) {
    if (!STOP_WORDS.has(word) && !allKnownWords.includes(word) && word.length > 2) {
      result.keywords.push(word);
    }
  }
  
  // If no type found, use the main keyword (only if there are non-stop-word keywords)
  const hasValidKeywords = result.keywords.some(kw => kw.length > 2);
  if (!result.type && hasValidKeywords) {
    result.type = 'general';
  }
  
  return result;
};

// ============================================
// CATEGORY TO OSM TYPE MAPPING
// Maps high-level categories to valid OSM amenity tags
// This is the translation layer between NLP categories and OSM tags
// Used for result ranking - matches POI types from Overpass results
// ============================================
export const CATEGORY_TYPE_MAP = {
  // Hospital category - includes clinics, doctors, healthcare facilities
  hospital: [
    'hospital', 'clinic', 'doctors', 'pharmacy', 'dentist', 
    'healthcare', 'medical', 'nursing home', 'dispensary', 'health centre'
  ],
  // Pharmacy category - includes chemists, drugstores
  pharmacy: ['pharmacy', 'chemist', 'drugstore', 'medical shop'],
  // Restaurant category - includes cafes, fast food, bars
  restaurant: [
    'restaurant', 'cafe', 'café', 'fast_food', 'fast food', 
    'food_court', 'food court', 'bar', 'pub', 'bistro', 'eatery', 'diner'
  ],
  // Bar/nightlife category
  bar: ['bar', 'pub', 'nightclub', 'club', 'lounge'],
  // Hotel/accommodation category
  hotel: ['hotel', 'guest_house', 'guest house', 'motel', 'hostel', 'inn', 'lodge'],
  // Education category - schools, colleges, universities
  school: [
    'school', 'college', 'university', 'kindergarten', 'preschool',
    'primary school', 'secondary school', 'high school', 'institute', 'academy', 'education'
  ],
  // Banking category
  bank: ['bank', 'atm', 'banking'],
  // Fuel/charging category
  fuel: ['fuel', 'gas', 'gasoline', 'petrol', 'charging_station', 'charging station'],
  // Parking category
  parking: ['parking', 'parking lot', 'car park', 'garage'],
  // Park/recreation category
  park: ['park', 'garden', 'recreation_ground', 'recreation', 'playground'],
  // Shopping category
  shop: ['supermarket', 'convenience', 'mall', 'shop', 'store', 'market'],
  // Police category
  police: ['police', 'police station'],
  // Fire station category - CRITICAL: maps to amenity=fire_station
  fire_station: ['fire_station', 'fire station', 'fire department', 'fire brigade', 'firehouse'],
  // Gym/fitness category
  gym: ['gym', 'gymnasium', 'fitness_centre', 'fitness centre', 'fitness'],
  // Cinema/theater category
  cinema: ['cinema', 'theatre', 'theater', 'movie', 'multiplex'],
  // Library category
  library: ['library', 'book', 'books']
};

// ============================================
// LEVENSHTEIN DISTANCE
// ============================================

/**
 * Calculate Levenshtein distance between two strings
 * Measures the minimum number of single-character edits required
 * @param {string} str1 - First string
 * @param {string} str2 - Second string
 * @returns {number} Edit distance
 */
export const levenshteinDistance = (str1, str2) => {
  if (!str1 || !str2) return Math.max((str1 || '').length, (str2 || '').length);
  
  const m = str1.length;
  const n = str2.length;
  
  // Create matrix
  const dp = Array(m + 1).fill(null).map(() => Array(n + 1).fill(0));
  
  // Initialize first row and column
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  
  // Fill the matrix
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (str1[i - 1] === str2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(
          dp[i - 1][j],     // deletion
          dp[i][j - 1],     // insertion
          dp[i - 1][j - 1]  // substitution
        );
      }
    }
  }
  
  return dp[m][n];
};

/**
 * Calculate Levenshtein similarity score (0-1)
 * @param {string} str1 - First string
 * @param {string} str2 - Second string
 * @returns {number} Similarity score between 0 and 1
 */
export const levenshteinSimilarity = (str1, str2) => {
  if (!str1 || !str2) return 0;
  
  const distance = levenshteinDistance(str1.toLowerCase(), str2.toLowerCase());
  const maxLen = Math.max(str1.length, str2.length);
  
  if (maxLen === 0) return 1;
  return 1 - distance / maxLen;
};

// ============================================
// TRIGRAM SIMILARITY
// ============================================

/**
 * Generate trigrams from a string
 * @param {string} str - Input string
 * @returns {Set<string>} Set of trigrams
 */
export const generateTrigrams = (str) => {
  if (!str || str.length < 3) return new Set();
  
  const normalized = str.toLowerCase().padStart(2, ' ').padEnd(2, ' ');
  const trigrams = new Set();
  
  for (let i = 0; i < normalized.length - 2; i++) {
    trigrams.add(normalized.slice(i, i + 3));
  }
  
  return trigrams;
};

/**
 * Calculate trigram similarity between two strings
 * Uses Jaccard similarity coefficient
 * @param {string} str1 - First string
 * @param {string} str2 - Second string
 * @returns {number} Similarity score between 0 and 1
 */
export const trigramSimilarity = (str1, str2) => {
  if (!str1 || !str2) return 0;
  
  const trigrams1 = generateTrigrams(str1);
  const trigrams2 = generateTrigrams(str2);
  
  if (trigrams1.size === 0 || trigrams2.size === 0) return 0;
  
  // Calculate Jaccard similarity
  let intersection = 0;
  for (const trigram of trigrams1) {
    if (trigrams2.has(trigram)) intersection++;
  }
  
  const union = trigrams1.size + trigrams2.size - intersection;
  return union > 0 ? intersection / union : 0;
};

// ============================================
// NATURAL LANGUAGE QUERY PARSER
// ============================================

/**
 * Remove stop words from query
 * @param {string} query - Input query
 * @returns {string} Query without stop words
 */
export const removeStopWords = (query) => {
  if (!query) return '';
  
  const words = query.toLowerCase().split(/\s+/);
  const filtered = words.filter(word => !STOP_WORDS.has(word));
  return filtered.join(' ');
};

// ============================================
// COMBINED FUZZY MATCH
// ============================================

/**
 * Calculate combined fuzzy match score
 * Uses weighted combination of Levenshtein and Trigram
 * @param {string} query - Search query
 * @param {string} target - Target string to match against
 * @returns {number} Combined similarity score (0-1)
 */
export const fuzzyMatchScore = (query, target) => {
  if (!query || !target) return 0;
  
  const q = query.toLowerCase().trim();
  const t = target.toLowerCase().trim();
  
  // Exact match - highest score
  if (t.includes(q)) return 1;
  
  // Word-level matching
  const queryWords = q.split(/\s+/);
  const targetWords = t.split(/\s+/);
  
  for (const qw of queryWords) {
    for (const tw of targetWords) {
      if (tw.includes(qw) || qw.includes(tw)) {
        return 0.95;
      }
    }
  }
  
  // Levenshtein similarity (40% weight)
  const levScore = levenshteinSimilarity(q, t);
  
  // Trigram similarity (60% weight)
  const triScore = trigramSimilarity(q, t);
  
  // Combined score with weights
  return (0.4 * levScore) + (0.6 * triScore);
};

/**
 * Check if query matches target with fuzzy matching
 * @param {string} query - Search query
 * @param {string} target - Target string
 * @param {number} threshold - Minimum similarity threshold (default 0.3)
 * @returns {boolean} True if matches
 */
export const isFuzzyMatch = (query, target, threshold = 0.3) => {
  return fuzzyMatchScore(query, target) >= threshold;
};

// ============================================
// RESULT RANKING
// ============================================

/**
 * Calculate distance between two coordinates in meters
 * Uses Haversine formula
 * @param {number} lat1 - Latitude of point 1
 * @param {number} lon1 - Longitude of point 1
 * @param {number} lat2 - Latitude of point 2
 * @param {number} lon2 - Longitude of point 2
 * @returns {number} Distance in meters
 */
export const calculateDistance = (lat1, lon1, lat2, lon2) => {
  // Handle edge cases
  if (lat1 === lat2 && lon1 === lon2) return 0;
  if (!lat1 || !lon1 || !lat2 || !lon2) return Infinity;
  
  const R = 6371000; // Earth's radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) *
    Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
};

/**
 * Normalize distance to a 0-1 score
 * Closer = higher score
 * @param {number} distance - Distance in meters
 * @param {number} maxDistance - Maximum distance to consider (default 5km)
 * @returns {number} Score between 0 and 1
 */
export const distanceScore = (distance, maxDistance = SEARCH_CONFIG.MAX_PROXIMITY_DISTANCE) => {
  if (distance <= 0) return 1;
  if (distance === Infinity) return 0;
  if (distance >= maxDistance) return 0;
  return 1 - (distance / maxDistance);
};

/**
 * Rank search results using weighted scoring
 * @param {Array} results - Array of search results
 * @param {Object} userLocation - User's location {lat, lng}
 * @param {string} query - Original search query
 * @param {Object} weights - Weight configuration (uses SEARCH_WEIGHTS by default)
 * @returns {Array} Ranked results with scores
 */
export const rankResults = (results, userLocation, query, weights = SEARCH_WEIGHTS) => {
  // Edge case handling
  if (!results || results.length === 0) return [];
  
  // Validate and normalize weights
  const validatedWeights = validateWeights(weights);
  
  const parsedQuery = parseQuery(query);
  
  // Check if this is a category-only search (e.g., "restaurant")
  // When a category is detected, we should NOT filter by keyword similarity
  // because the category match is already sufficient
  const hasCategoryType = parsedQuery.type && parsedQuery.type !== 'general';
  
  // Check if keywords are just category words (like "restaurants" for restaurant type)
  // If so, don't apply strict keyword matching
  const categoryKeywords = POI_KEYWORDS[parsedQuery.type] || [];
  const hasOnlyCategoryKeywords = parsedQuery.keywords.length > 0 && 
    parsedQuery.keywords.every(kw => categoryKeywords.includes(kw));
  
  console.log('[rankResults] Category search:', hasCategoryType, 'Keywords:', parsedQuery.keywords, 'Only category keywords:', hasOnlyCategoryKeywords);
  
  // Score each result
  const scoredResults = results.map(result => {
    // Similarity score - starts with category match
    let similarityScore = 0;
    
    if (hasCategoryType && result.type) {
      // Use CATEGORY_TYPE_MAP for proper type matching
      const validTypes = CATEGORY_TYPE_MAP[parsedQuery.type] || [];
      const poiTypeLower = result.type.toLowerCase();
      
      // Check if the POI type matches any valid type for this category
      const typeMatch = validTypes.some(validType => 
        poiTypeLower === validType.toLowerCase() || 
        poiTypeLower.includes(validType.toLowerCase())
      );
      
      if (typeMatch) {
        // Category match gives high base similarity - this is a valid result!
        similarityScore = 0.9;
      }
    }
    
    // Name similarity - ONLY apply for non-category keywords
    // For category searches like "restaurants", don't penalize names that don't contain "restaurants"
    if (result.name && !hasOnlyCategoryKeywords) {
      const searchTerm = parsedQuery.keywords.join(' ');
      if (searchTerm) {
        const nameScore = fuzzyMatchScore(searchTerm, result.name);
        similarityScore = Math.max(similarityScore, nameScore * 0.5);
      }
    }
    
    // Proximity score
    let proximityScore = 0;
    if (userLocation && userLocation.lat && userLocation.lng && result.lat && result.lng) {
      const distance = calculateDistance(
        userLocation.lat, userLocation.lng,
        result.lat, result.lng
      );
      proximityScore = distanceScore(distance);
    }
    
    // Importance score (based on data completeness)
    let importanceScore = 0.5; // default
    if (result.name && result.name !== result.type) importanceScore += 0.1;
    if (result.phone) importanceScore += 0.1;
    if (result.website) importanceScore += 0.1;
    if (result.opening_hours) importanceScore += 0.1;
    importanceScore = Math.min(importanceScore, 1);
    
    // Combined weighted score
    const finalScore = 
      (validatedWeights.similarity * similarityScore) +
      (validatedWeights.proximity * proximityScore) +
      (validatedWeights.importance * importanceScore);
    
    return {
      ...result,
      _score: finalScore,
      _similarityScore: similarityScore,
      _proximityScore: proximityScore,
      _importanceScore: importanceScore
    };
  });
  
  // Sort by score descending
  const sortedResults = scoredResults.sort((a, b) => b._score - a._score);
  
  console.log('[rankResults] Results:', sortedResults.length, 'sample scores:', sortedResults.slice(0, 3).map(r => ({ name: r.name, score: r._score })));
  
  return sortedResults;
};

// ============================================
// FUZZY SEARCH FUNCTION
// ============================================

/**
 * Perform fuzzy search on an array of results
 * Optimized for performance with large result sets
 * @param {Array} results - Array of results to search
 * @param {string} query - Search query
 * @param {number} threshold - Minimum match threshold (default 0.3)
 * @returns {Array} Filtered and sorted results
 */
export const fuzzySearch = (results, query, threshold = SEARCH_CONFIG.FUZZY_THRESHOLD) => {
  // Edge case handling
  if (!results || results.length === 0) return [];
  if (!query) return results;
  
  const normalizedQuery = removeStopWords(query);
  if (!normalizedQuery) return results;
  
  // Performance optimization: For very large result sets, pre-filter by name presence
  // This avoids expensive fuzzy scoring on every result
  let resultsToScore = results;
  if (results.length > SEARCH_CONFIG.PREFILTER_THRESHOLD) {
    const queryLower = normalizedQuery.toLowerCase();
    resultsToScore = results.filter(result => 
      result.name && result.name.toLowerCase().includes(queryLower)
    );
    // If pre-filter removed too many, fall back to all results
    if (resultsToScore.length < 10) {
      resultsToScore = results;
    }
  }
  
  // Score and filter results
  const scoredResults = resultsToScore
    .map(result => ({
      item: result,
      score: fuzzyMatchScore(normalizedQuery, result.name || '')
    }))
    .filter(item => item.score >= threshold)
    .sort((a, b) => b.score - a.score);
  
  return scoredResults.map(item => ({
    ...item.item,
    _matchScore: item.score
  }));
};

// ============================================
// EXPORT
// ============================================

export default {
  levenshteinDistance,
  levenshteinSimilarity,
  trigramSimilarity,
  fuzzyMatchScore,
  isFuzzyMatch,
  removeStopWords,
  parseQuery,
  calculateDistance,
  distanceScore,
  rankResults,
  fuzzySearch,
  STOP_WORDS,
  POI_KEYWORDS,
  CATEGORY_TYPE_MAP,
  SEARCH_WEIGHTS,
  SEARCH_CONFIG,
  validateWeights
};
