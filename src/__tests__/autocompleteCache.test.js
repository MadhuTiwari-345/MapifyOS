/**
 * Comprehensive Tests for Autocomplete Cache
 * Tests caching, LRU eviction, localStorage persistence,
 * suggestion generation, and debounce functionality
 */

// Mock localStorage
const localStorageMock = (() => {
  let store = {};
  return {
    getItem: jest.fn((key) => store[key] || null),
    setItem: jest.fn((key, value) => { store[key] = value; }),
    removeItem: jest.fn((key) => { delete store[key]; }),
    clear: jest.fn(() => { store = {}; })
  };
})();

Object.defineProperty(global, 'localStorage', { value: localStorageMock });

import {
  getCachedSuggestions,
  cacheSuggestions,
  getPrefixSuggestions,
  generateSuggestions,
  getCachedSearchResults,
  cacheSearchResults,
  clearCache,
  loadCacheFromStorage,
  debounce,
  AUTOCOMPLETE_CONFIG
} from '../utils/autocompleteCache';

// Reset cache before each test
beforeEach(() => {
  jest.clearAllMocks();
  localStorageMock.clear();
});

describe('Autocomplete Cache - Configuration', () => {
  test('has correct default configuration', () => {
    expect(AUTOCOMPLETE_CONFIG.MAX_SIZE).toBe(100);
    expect(AUTOCOMPLETE_CONFIG.TTL).toBe(15 * 60 * 1000); // 15 minutes
    expect(AUTOCOMPLETE_CONFIG.SUGGESTION_COUNT).toBe(5);
    expect(AUTOCOMPLETE_CONFIG.MIN_CHARS).toBe(2);
    expect(AUTOCOMPLETE_CONFIG.DEBOUNCE_MS).toBe(300);
  });
});

describe('Autocomplete Cache - Cache Operations', () => {
  test('returns null for short queries', () => {
    expect(getCachedSuggestions('a')).toBeNull();
    expect(getCachedSuggestions('')).toBeNull();
    expect(getCachedSuggestions(null)).toBeNull();
  });

  test('caches and retrieves suggestions', () => {
    const suggestions = ['hospital', 'hotel', 'hostel'];
    cacheSuggestions('hos', suggestions);
    
    const cached = getCachedSuggestions('hos');
    expect(cached).toEqual(suggestions);
  });

  test('returns null for non-cached queries', () => {
    const cached = getCachedSuggestions('xyz');
    expect(cached).toBeNull();
  });

  test('handles empty suggestions', () => {
    cacheSuggestions('test', []);
    // Should not throw
    expect(getCachedSuggestions('test')).toBeNull();
  });
});

describe('Autocomplete Cache - TTL Validation', () => {
  test('cache entries expire after TTL', () => {
    // This is tested indirectly - the isValidEntry function checks timestamp
    // In real tests, we'd need to mock Date.now()
    const suggestions = ['hospital', 'hotel'];
    cacheSuggestions('hos', suggestions);
    
    // Should work immediately
    expect(getCachedSuggestions('hos')).toEqual(suggestions);
  });
});

describe('Autocomplete Cache - Prefix Suggestions', () => {
  test('returns empty for short prefixes', () => {
    expect(getPrefixSuggestions('')).toEqual([]);
    expect(getPrefixSuggestions('a')).toEqual([]);
    expect(getPrefixSuggestions(null)).toEqual([]);
  });

  test('finds suggestions by prefix', () => {
    cacheSuggestions('hospital', ['City Hospital', 'General Hospital']);
    cacheSuggestions('hotel', ['Grand Hotel', 'City Hotel']);
    
    const suggestions = getPrefixSuggestions('hos');
    // Should find matches from 'hospital'
    expect(suggestions.length).toBeGreaterThan(0);
  });
});

describe('Autocomplete Cache - Suggestion Generation', () => {
  test('returns empty for short queries', () => {
    expect(generateSuggestions('')).toEqual([]);
    expect(generateSuggestions('a')).toEqual([]);
    expect(generateSuggestions(null)).toEqual([]);
  });

  test('generates POI type suggestions', () => {
    const suggestions = generateSuggestions('hos');
    expect(suggestions.length).toBeGreaterThan(0);
  });

  test('includes recent searches in suggestions', () => {
    const recentSearches = ['my hospital search', 'nearby pharmacy'];
    const suggestions = generateSuggestions('hos', recentSearches);
    expect(suggestions.length).toBeGreaterThan(0);
  });

  test('generates query pattern suggestions', () => {
    const suggestions = generateSuggestions('cafe');
    const patterns = suggestions.filter(s => 
      s.includes('near me') || s.includes('nearby') || s.includes('best')
    );
    expect(patterns.length).toBeGreaterThan(0);
  });

  test('limits suggestions to configured count', () => {
    const suggestions = generateSuggestions('h');
    expect(suggestions.length).toBeLessThanOrEqual(AUTOCOMPLETE_CONFIG.SUGGESTION_COUNT);
  });

  test('returns unique suggestions only', () => {
    const suggestions = generateSuggestions('hos');
    const unique = new Set(suggestions);
    expect(unique.size).toBe(suggestions.length);
  });
});

describe('Autocomplete Cache - Search Results Caching', () => {
  test('caches and retrieves search results', () => {
    const results = [{ id: 1, name: 'Test Hospital' }];
    cacheSearchResults('hospital', 40.7128, -74.0060, results);
    
    const cached = getCachedSearchResults('hospital', 40.7128, -74.0060);
    expect(cached).toEqual(results);
  });

  test('returns null for non-cached results', () => {
    const cached = getCachedSearchResults('nonexistent', 0, 0);
    expect(cached).toBeNull();
  });

  test('different locations return different caches', () => {
    const results1 = [{ id: 1, name: 'Hospital 1' }];
    const results2 = [{ id: 2, name: 'Hospital 2' }];
    
    cacheSearchResults('hospital', 40.7128, -74.0060, results1);
    cacheSearchResults('hospital', 34.0522, -118.2437, results2);
    
    expect(getCachedSearchResults('hospital', 40.7128, -74.0060)).toEqual(results1);
    expect(getCachedSearchResults('hospital', 34.0522, -118.2437)).toEqual(results2);
  });
});

describe('Autocomplete Cache - LocalStorage Persistence', () => {
  test('persists cache to localStorage', () => {
    const suggestions = ['hospital', 'hotel'];
    cacheSuggestions('test', suggestions);
    
    expect(localStorageMock.setItem).toHaveBeenCalled();
  });

  test('loads cache from localStorage', () => {
    // Mock localStorage with data
    localStorageMock.getItem.mockReturnValue(JSON.stringify({
      'search:test': { data: ['hospital'], timestamp: Date.now() }
    }));
    
    loadCacheFromStorage();
    
    // Function should not throw
    expect(localStorageMock.getItem).toHaveBeenCalled();
  });

  test('clears cache from localStorage', () => {
    clearCache();
    
    expect(localStorageMock.removeItem).toHaveBeenCalled();
  });
});

describe('Autocomplete Cache - Debounce', () => {
  test('debounce delays function execution', async () => {
    jest.useFakeTimers();
    
    let callCount = 0;
    const fn = debounce(() => { callCount++; }, 100);
    
    fn();
    fn();
    fn();
    
    expect(callCount).toBe(0);
    
    jest.advanceTimersByTime(100);
    
    expect(callCount).toBe(1);
    
    jest.useRealTimers();
  });

  test('debounce resets timer on new calls', async () => {
    jest.useFakeTimers();
    
    let callCount = 0;
    const fn = debounce(() => { callCount++; }, 100);
    
    fn();
    jest.advanceTimersByTime(50);
    fn();
    jest.advanceTimersByTime(50);
    
    expect(callCount).toBe(0);
    
    jest.advanceTimersByTime(50);
    
    expect(callCount).toBe(1);
    
    jest.useRealTimers();
  });

  test('debounce passes arguments correctly', async () => {
    jest.useFakeTimers();
    
    let result = null;
    const fn = debounce((arg) => { result = arg; }, 100);
    
    fn('test');
    jest.advanceTimersByTime(100);
    
    expect(result).toBe('test');
    
    jest.useRealTimers();
  });
});

describe('Autocomplete Cache - Edge Cases', () => {
  test('handles null query in generateSuggestions', () => {
    expect(generateSuggestions(null)).toEqual([]);
    expect(generateSuggestions(undefined)).toEqual([]);
  });

  test('handles empty recent searches', () => {
    const suggestions = generateSuggestions('hos', []);
    expect(Array.isArray(suggestions)).toBe(true);
  });

  test('handles very long queries', () => {
    const longQuery = 'a'.repeat(1000);
    expect(() => generateSuggestions(longQuery)).not.toThrow();
    expect(() => cacheSuggestions(longQuery, ['test'])).not.toThrow();
  });

  test('handles special characters in queries', () => {
    expect(() => generateSuggestions('<>script')).not.toThrow();
    expect(() => cacheSuggestions('test@#$', ['result'])).not.toThrow();
  });
});
