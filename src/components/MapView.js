import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, Marker, Popup, useMap } from 'react-leaflet';
import { signOut } from 'firebase/auth';
import { auth } from '../firebase';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Import marker icons directly from leaflet package (fixes broken icons in React builds)
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

// Fix for default markers - use imported icons instead of relative paths
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

import { X, Layers, MapPin, Navigation, Menu, LayoutDashboard, FileText, LogOut, User, Plus, Minus, Wifi, WifiOff, Download, AlertCircle } from 'lucide-react';
import OfflineRegionSelector from './OfflineRegionSelector';
import { IndexedDBTileLayer } from '../utils/IndexedDBTileLayer';
import { getPlaceInfoOffline, searchPOIsOffline, isOnline, createOfflinePopupContent } from '../utils/offlineApi';
import { subscribeToOnlineStatus, getOfflineModeInfo, getActionForStatus } from '../utils/offlineState';



// Map layers configuration
const mapLayers = {
  plain: {
    name: 'Plain',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors'
  },
  terrain: {
    name: 'Terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenTopoMap contributors'
  },
  satellite: {
    name: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri'
  },
  dark: {
    name: 'Dark',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '© CartoDB'
  }
};

// Component to handle the IndexedDBTileLayer
const IndexedDBTileLayerController = ({ url, cacheEnabled = true }) => {
  const map = useMap();
  const layerRef = useRef(null);

  useEffect(() => {
    if (!map) return;

    // Remove existing tile layer if present
    if (layerRef.current) {
      map.removeLayer(layerRef.current);
    }

    // Create new IndexedDBTileLayer
    const tileLayer = new IndexedDBTileLayer(url, {
      cacheEnabled: cacheEnabled,
      crossOrigin: 'anonymous',
      maxZoom: 19,
      minZoom: 0
    });

    tileLayer.addTo(map);
    layerRef.current = tileLayer;

    return () => {
      if (layerRef.current) {
        map.removeLayer(layerRef.current);
        layerRef.current = null;
      }
    };
  }, [map, url, cacheEnabled]);

  return null;
};

// Helper function to safely format coordinates
const formatCoord = (value, decimals = 4) => {
  if (value === undefined || value === null) return 'N/A';
  const num = Number(value);
  if (isNaN(num)) return 'N/A';
  return num.toFixed(decimals);
};

// Component to handle map events and location
const MapController = ({ onLocationFound, searchResults, onMarkerClick }) => {
  const map = useMap();
  const [locationSet, setLocationSet] = useState(false);
  
  // 🚨 FETCH LOCK: Prevent re-trigger loop - use ref to track if fetch is in progress
  const isFetchingRef = useRef(false);
  const lastFetchCoordsRef = useRef(null);
  // Track active click to prevent rapid repeated clicks
  const lastClickTimeRef = useRef(0);
  const CLICK_DEBOUNCE_MS = 500; // Prevent clicks within 500ms

  // Function to get place information from coordinates - with proper fetch guard
  const getPlaceInfo = useCallback(async (lat, lng) => {
    // 🚨 DEBOUNCE: Prevent rapid clicks from triggering multiple fetches
    const now = Date.now();
    if (now - lastClickTimeRef.current < CLICK_DEBOUNCE_MS) {
      console.log('⏳ Debouncing click - too soon after last click');
      return {
        offline: true,
        nominatim: {
          name: 'Loading...',
          display_name: 'Please wait...'
        },
        overpass: null,
        offlineMessage: 'Request debounced'
      };
    }
    lastClickTimeRef.current = now;

    // Prevent duplicate fetches for same coordinates
    const coordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    
    // If already fetching this exact location, skip
    if (isFetchingRef.current && lastFetchCoordsRef.current === coordKey) {
      console.log('⏳ Skipping duplicate fetch for', coordKey);
      return {
        offline: true,
        nominatim: {
          name: 'Loading...',
          display_name: 'Fetching location details...'
        },
        overpass: null,
        offlineMessage: 'Request in progress'
      };
    }
    
    // Mark as fetching
    isFetchingRef.current = true;
    lastFetchCoordsRef.current = coordKey;
    
    try {
      const result = await getPlaceInfoOffline(lat, lng);
      
      // 🚨 Reset fetch lock immediately after getting response
      // The offlineApi has its own cooldown, we don't need to keep the lock here
      isFetchingRef.current = false;
      
      return result;
    } catch (error) {
      console.error('Error fetching place info:', error);
      // Reset fetch lock on error too
      isFetchingRef.current = false;
      return {
        offline: true,
        nominatim: {
          name: 'Location',
          display_name: `Latitude: ${lat.toFixed(4)}, Longitude: ${lng.toFixed(4)}`
        },
        overpass: null
      };
    }
    // Removed the finally block with timeout - the offlineApi cooldown handles the rate limiting
  }, []);

  // Function to format category/type
  const formatCategory = useCallback((tags) => {
    if (!tags) return null;

    const categoryMap = {
      amenity: tags.amenity,
      shop: tags.shop,
      building: tags.building,
      leisure: tags.leisure,
      tourism: tags.tourism,
      highway: tags.highway,
      office: tags.office,
      craft: tags.craft
    };

    for (const [, value] of Object.entries(categoryMap)) {
      if (value) {
        return value.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      }
    }
    return null;
  }, []);

  // Function to create popup content
  const createPopupContent = useCallback((placeInfo) => {
    if (!placeInfo) {
      return `
        <div class="p-3 min-w-64">
          <div class="text-center text-gray-500">
            <p class="text-sm">No information available for this location</p>
          </div>
        </div>
      `;
    }

    // Handle offline case
    if (placeInfo.offline && placeInfo.offlineMessage) {
      return `
        <div class="p-3 min-w-64">
          <div class="bg-orange-50 border border-orange-200 rounded-md p-3 mb-3">
            <p class="text-sm text-orange-800">
              📡 ${placeInfo.offlineMessage}
            </p>
          </div>
          <div class="text-center">
            <p class="text-xs text-gray-600 font-mono">
              ${formatCoord(placeInfo.nominatim?.lat)}, ${formatCoord(placeInfo.nominatim?.lon)}
            </p>
          </div>
        </div>
      `;
    }

    const { nominatim, overpass } = placeInfo;
    const tags = overpass?.tags || {};

    // Extract information
    const placeName = tags.name || nominatim.name || nominatim.display_name?.split(',')[0] || 'Unknown Location';
    const category = formatCategory(tags);
    const fullAddress = nominatim.display_name || 'Address not available';
    const phone = tags.phone || tags['contact:phone'];
    const website = tags.website || tags['contact:website'] || tags.url;
    const openingHours = tags.opening_hours;

    // Build address for copying
    let copyableAddress = '';
    if (tags['addr:housenumber'] && tags['addr:street']) {
      copyableAddress = `${tags['addr:housenumber']} ${tags['addr:street']}`;
      if (tags['addr:city']) copyableAddress += `, ${tags['addr:city']}`;
      if (tags['addr:postcode']) copyableAddress += ` ${tags['addr:postcode']}`;
    } else {
      copyableAddress = fullAddress;
    }

    let content = `
      <div class="p-3 min-w-64 max-w-80">
        <!-- Place Name -->
        <h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${placeName}</h3>

        <!-- Category -->
        ${category ? `<div class="inline-block bg-blue-100 text-blue-800 text-xs font-medium px-2 py-1 rounded-full mb-3">${category}</div>` : ''}

        <!-- Full Address -->
        <div class="mb-3">
          <p class="text-sm text-gray-600 leading-relaxed">${fullAddress}</p>
        </div>

        <!-- Contact Information -->
        <div class="space-y-2 mb-3">
    `;

    // Phone
    if (phone) {
      content += `
        <div class="flex items-center space-x-2">
          <svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path>
          </svg>
          <a href="tel:${phone}" class="text-sm text-blue-600 hover:underline">${phone}</a>
        </div>
      `;
    }

    // Website
    if (website) {
      const displayUrl = website.replace(/^https?:\/\//, '').replace(/\/$/, '');
      content += `
        <div class="flex items-center space-x-2">
          <svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9v-9m0-9v9"></path>
          </svg>
          <a href="${website}" target="_blank" class="text-sm text-blue-600 hover:underline">${displayUrl}</a>
        </div>
      `;
    }

    // Opening Hours
    if (openingHours) {
      content += `
        <div class="flex items-start space-x-2">
          <svg class="w-4 h-4 text-gray-500 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path>
          </svg>
          <span class="text-sm text-gray-600">${openingHours}</span>
        </div>
      `;
    }

    content += `
        </div>

        <!-- Copy Address Button -->
        <div class="pt-2 border-t border-gray-200">
          <button
            onclick="navigator.clipboard.writeText('${copyableAddress.replace(/'/g, "\\'")}').then(() => {
              const btn = event.target;
              const originalText = btn.textContent;
              btn.textContent = 'Copied!';
              btn.classList.add('bg-green-100', 'text-green-800');
              btn.classList.remove('bg-gray-100', 'text-gray-700');
              setTimeout(() => {
                btn.textContent = originalText;
                btn.classList.remove('bg-green-100', 'text-green-800');
                btn.classList.add('bg-gray-100', 'text-gray-700');
              }, 2000);
            })"
            class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium py-2 px-3 rounded-md transition-colors flex items-center justify-center space-x-2"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
            </svg>
            <span>Copy Address</span>
          </button>
        </div>
      </div>
    `;

    return content;
  }, [formatCategory]);

  useEffect(() => {
    // Only set location once when component mounts
    if (!locationSet && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords;
          map.setView([latitude, longitude], 13);
          onLocationFound({ lat: latitude, lng: longitude });
          setLocationSet(true);
        },
        (error) => {
          console.error('Error getting location:', error);
          // Default to New York if location access is denied
          map.setView([40.7128, -74.0060], 13);
          onLocationFound({ lat: 40.7128, lng: -74.0060 });
          setLocationSet(true);
        }
      );
    }

    // Add click handler for map
    const handleMapClick = async (e) => {
      const { lat, lng } = e.latlng;

      // Show loading popup
      const loadingPopup = L.popup()
        .setLatLng([lat, lng])
        .setContent(`
          <div class="p-3 min-w-48">
            <div class="flex items-center space-x-2">
              <div class="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
              <span class="text-sm text-gray-600">Fetching place info…</span>
            </div>
          </div>
        `)
        .openOn(map);

      // Get place information
      const placeInfo = await getPlaceInfo(lat, lng);

      // Update popup with actual content
      const content = createPopupContent(placeInfo);
      loadingPopup.setContent(content);
    };

    map.on('click', handleMapClick);

    // Cleanup
    return () => {
      map.off('click', handleMapClick);
    };
  }, [map, onLocationFound, locationSet, createPopupContent]);

  return null;
};

const MapView = ({ user }) => {
  const [currentLayer, setCurrentLayer] = useState('plain');
  const [showLayerSelector, setShowLayerSelector] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [userLocation, setUserLocation] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedMarker, setSelectedMarker] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isOnlineStatus, setIsOnlineStatus] = useState(navigator.onLine);
  const [toast, setToast] = useState(null);
  const [showOfflineSelector, setShowOfflineSelector] = useState(false);
  const [offlineModeInfo, setOfflineModeInfo] = useState(null);
  const mapRef = useRef();

  const handleSignOut = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  const handleLocationFound = (location) => {
    setUserLocation(location);
  };

  // Enhanced network status detection with offline state management
  useEffect(() => {
    // Subscribe to online status changes
    const unsubscribe = subscribeToOnlineStatus((online) => {
      setIsOnlineStatus(online);
      
      // Update offline mode info
      if (!online) {
        setOfflineModeInfo(getOfflineModeInfo());
      }

      if (online) {
        setToast({ 
          message: '🟢 Back online - all features available', 
          type: 'success' 
        });
      } else {
        setToast({ 
          message: '🟠 You are offline - cached tiles will be used', 
          type: 'warning' 
        });
      }
      
      // Auto-dismiss toast after 4 seconds
      setTimeout(() => setToast(null), 4000);
    });

    return () => unsubscribe();
  }, []);

  // Handle region saved callback
  const handleRegionSaved = (regionName, tileCount) => {
    setToast({
      message: `Successfully saved "${regionName}" with ${tileCount} tiles for offline use`,
      type: 'success'
    });
    setTimeout(() => setToast(null), 4000);
  };

  // Function to format category/type
  const formatCategory = (tags) => {
    if (!tags) return null;
    
    const categoryMap = {
      amenity: tags.amenity,
      shop: tags.shop,
      building: tags.building,
      leisure: tags.leisure,
      tourism: tags.tourism,
      highway: tags.highway,
      office: tags.office,
      craft: tags.craft
    };

    for (const [, value] of Object.entries(categoryMap)) {
      if (value) {
        return value.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      }
    }
    return null;
  };

  // Enhanced popup content for search results with API data
  const createEnhancedPopupContent = (placeInfo) => {
    // Handle offline case
    if (placeInfo.offline && placeInfo.offlineMessage) {
      const searchResult = placeInfo.searchResult;
      return `
        <div class="p-3 min-w-64 max-w-80">
          <h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${searchResult.name}</h3>
          <div class="bg-orange-50 border border-orange-200 rounded-md p-3 mb-3">
            <p class="text-sm text-orange-800">
              📡 ${placeInfo.offlineMessage}
            </p>
          </div>
          ${searchResult.address ? `
          <div class="mb-3">
            <p class="text-sm text-gray-600 leading-relaxed">${searchResult.address}</p>
          </div>
          ` : ''}
          <div class="text-center">
            <p class="text-xs text-gray-600 font-mono">
              ${searchResult.lat?.toFixed(4)}, ${searchResult.lng?.toFixed(4)}
            </p>
          </div>
        </div>
      `;
    }

    const { nominatim, overpass, searchResult } = placeInfo;
    const tags = overpass?.tags || {};
    
    // Use search result data as primary, enhance with API data
    const placeName = searchResult.name || tags.name || nominatim.name || 'Unknown Location';
    const category = formatCategory(tags) || searchResult.type?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    const fullAddress = nominatim.display_name || searchResult.address || 'Address not available';
    const phone = tags.phone || tags['contact:phone'] || searchResult.phone;
    const website = tags.website || tags['contact:website'] || tags.url || searchResult.website;
    const openingHours = tags.opening_hours;
    
    // Build address for copying
    let copyableAddress = '';
    if (tags['addr:housenumber'] && tags['addr:street']) {
      copyableAddress = `${tags['addr:housenumber']} ${tags['addr:street']}`;
      if (tags['addr:city']) copyableAddress += `, ${tags['addr:city']}`;
      if (tags['addr:postcode']) copyableAddress += ` ${tags['addr:postcode']}`;
    } else {
      copyableAddress = fullAddress;
    }

    let content = `
      <div class="p-3 min-w-64 max-w-80">
        <!-- Place Name -->
        <h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${placeName}</h3>
        
        <!-- Category -->
        ${category ? `<div class="inline-block bg-blue-100 text-blue-800 text-xs font-medium px-2 py-1 rounded-full mb-3">${category}</div>` : ''}
        
        <!-- Full Address -->
        <div class="mb-3">
          <p class="text-sm text-gray-600 leading-relaxed">${fullAddress}</p>
        </div>
        
        <!-- Contact Information -->
        <div class="space-y-2 mb-3">
    `;

    // Phone
    if (phone) {
      content += `
        <div class="flex items-center space-x-2">
          <svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path>
          </svg>
          <a href="tel:${phone}" class="text-sm text-blue-600 hover:underline">${phone}</a>
        </div>
      `;
    }

    // Website
    if (website) {
      const displayUrl = website.replace(/^https?:\/\//, '').replace(/\/$/, '');
      content += `
        <div class="flex items-center space-x-2">
          <svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9v-9m0-9v9"></path>
          </svg>
          <a href="${website}" target="_blank" class="text-sm text-blue-600 hover:underline">${displayUrl}</a>
        </div>
      `;
    }

    // Opening Hours
    if (openingHours) {
      content += `
        <div class="flex items-start space-x-2">
          <svg class="w-4 h-4 text-gray-500 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path>
          </svg>
          <span class="text-sm text-gray-600">${openingHours}</span>
        </div>
      `;
    }

    content += `
        </div>
        
        <!-- Copy Address Button -->
        <div class="pt-2 border-t border-gray-200">
          <button 
            onclick="navigator.clipboard.writeText('${copyableAddress.replace(/'/g, "\\'")}').then(() => {
              const btn = event.target;
              const originalText = btn.textContent;
              btn.textContent = 'Copied!';
              btn.classList.add('bg-green-100', 'text-green-800');
              btn.classList.remove('bg-gray-100', 'text-gray-700');
              setTimeout(() => {
                btn.textContent = originalText;
                btn.classList.remove('bg-green-100', 'text-green-800');
                btn.classList.add('bg-gray-100', 'text-gray-700');
              }, 2000);
            })"
            class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium py-2 px-3 rounded-md transition-colors flex items-center justify-center space-x-2"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
            </svg>
            <span>Copy Address</span>
          </button>
        </div>
      </div>
    `;

    return content;
  };

  // Basic popup content fallback for search results
  const createBasicPopupContent = (result) => {
    const category = result.type?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    
    let content = `
      <div class="p-3 min-w-64 max-w-80">
        <!-- Place Name -->
        <h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${result.name}</h3>
        
        <!-- Category -->
        ${category ? `<div class="inline-block bg-blue-100 text-blue-800 text-xs font-medium px-2 py-1 rounded-full mb-3">${category}</div>` : ''}
        
        <!-- Address -->
        ${result.address ? `
        <div class="mb-3">
          <p class="text-sm text-gray-600 leading-relaxed">${result.address}</p>
        </div>
        ` : ''}
        
        <!-- Contact Information -->
        <div class="space-y-2 mb-3">
    `;

    // Phone
    if (result.phone) {
      content += `
        <div class="flex items-center space-x-2">
          <svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path>
          </svg>
          <a href="tel:${result.phone}" class="text-sm text-blue-600 hover:underline">${result.phone}</a>
        </div>
      `;
    }

    // Website
    if (result.website) {
      const displayUrl = result.website.replace(/^https?:\/\//, '').replace(/\/$/, '');
      content += `
        <div class="flex items-center space-x-2">
          <svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9v-9m0-9v9"></path>
          </svg>
          <a href="${result.website}" target="_blank" class="text-sm text-blue-600 hover:underline">${displayUrl}</a>
        </div>
      `;
    }

    content += `
        </div>
        
        <!-- Copy Address Button -->
        ${result.address ? `
        <div class="pt-2 border-t border-gray-200">
          <button 
            onclick="navigator.clipboard.writeText('${result.address.replace(/'/g, "\\'")}').then(() => {
              const btn = event.target;
              const originalText = btn.textContent;
              btn.textContent = 'Copied!';
              btn.classList.add('bg-green-100', 'text-green-800');
              btn.classList.remove('bg-gray-100', 'text-gray-700');
              setTimeout(() => {
                btn.textContent = originalText;
                btn.classList.remove('bg-green-100', 'text-green-800');
                btn.classList.add('bg-gray-100', 'text-gray-700');
              }, 2000);
            })"
            class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium py-2 px-3 rounded-md transition-colors flex items-center justify-center space-x-2"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
            </svg>
            <span>Copy Address</span>
          </button>
        </div>
        ` : ''}
      </div>
    `;

    return content;
  };

  const searchNearbyPOIs = async () => {
    if (!searchQuery.trim() || !userLocation) return;

    setLoading(true);
    try {
      const searchResult = await searchPOIsOffline(userLocation, searchQuery);

      if (searchResult.offline || searchResult.results.length === 0) {
        setToast({
          message: searchResult.message || 'No results found',
          type: searchResult.offline ? 'warning' : 'info'
        });
        setTimeout(() => setToast(null), 4000);
        setSearchResults([]);
      } else {
        setSearchResults(searchResult.results);
      }
    } catch (error) {
      console.error('Error searching POIs:', error);
      setToast({
        message: 'Search failed - please try again',
        type: 'error'
      });
      setTimeout(() => setToast(null), 4000);
    }
    setLoading(false);
  };

  const handleSearch = (e) => {
    e.preventDefault();
    searchNearbyPOIs();
  };


  // Fetch guard for handleMarkerClick - prevent repeated calls
  const markerClickRef = useRef(false);
  const lastMarkerClickRef = useRef(null);

  const handleMarkerClick = async (result) => {
    setSelectedMarker(result);
    
    // 🚨 FETCH GUARD: Prevent duplicate clicks on same marker
    const markerKey = `${result.lat?.toFixed(4)},${result.lng?.toFixed(4)}`;
    if (markerClickRef.current && lastMarkerClickRef.current === markerKey) {
      console.log('⏳ Skipping duplicate marker click for', markerKey);
      return;
    }
    
    // Mark as processing
    markerClickRef.current = true;
    lastMarkerClickRef.current = markerKey;
    
    // Navigate to the selected location on the map with better zoom
    if (mapRef.current && result.lat && result.lng) {
      // First animate to the location with a good zoom level
      mapRef.current.setView([result.lat, result.lng], 18, {
        animate: true,
        duration: 1.2
      });
      
      // Wait for animation to complete, then show detailed popup
      setTimeout(async () => {
        // Create a more detailed popup using the existing place info system
        const loadingPopup = L.popup()
          .setLatLng([result.lat, result.lng])
          .setContent(`
            <div class="p-3 min-w-48">
              <div class="flex items-center space-x-2">
                <div class="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                <span class="text-sm text-gray-600">Loading details…</span>
              </div>
            </div>
          `)
          .openOn(mapRef.current);

        // Get detailed place information with offline support
        // Use the guarded getPlaceInfoOffline from offlineApi which has built-in cooldown
        try {
          const placeInfo = await getPlaceInfoOffline(result.lat, result.lng);

          // Create enhanced popup content combining search result and API data
          const enhancedPlaceInfo = {
            ...placeInfo,
            searchResult: result // Include original search result data
          };

          const content = createEnhancedPopupContent(enhancedPlaceInfo);
          loadingPopup.setContent(content);
          
        } catch (error) {
          console.error('Error fetching detailed place info:', error);
          // Fallback to basic search result info
          const basicContent = createBasicPopupContent(result);
          loadingPopup.setContent(basicContent);
        } finally {
          // Reset the fetch guard after a delay
          setTimeout(() => {
            if (lastMarkerClickRef.current === markerKey) {
              markerClickRef.current = false;
            }
          }, 2000);
        }
      }, 1200); // Wait for map animation to complete
    }
  };

  return (
    <div className="relative h-screen">
      {/* Hide Leaflet attribution link */}
      <style>
        {`
          .leaflet-control-attribution {
            display: none !important;
          }
          .leaflet-bottom.leaflet-right {
            display: none !important;
          }
        `}
      </style>
      {/* Sidebar Toggle/Close Button */}
      <button
        onClick={() => setSidebarOpen(!sidebarOpen)}
        className={`absolute top-4 z-[1100] bg-white w-[60px] h-[60px] rounded-full shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 flex items-center justify-center transition-all duration-300 ${
          sidebarOpen ? 'left-[336px]' : 'left-4'
        }`}
      >
        {sidebarOpen ? (
          <X className="h-5 w-5 text-gray-700" />
        ) : (
          <Menu className="h-5 w-5 text-gray-700" />
        )}
      </button>

      {/* Sidebar */}
      <div className={`absolute top-0 left-0 h-full w-80 bg-white shadow-xl z-[1050] transform transition-transform duration-300 ease-in-out ${
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      }`}>
        <div className="flex flex-col h-full">
          {/* Sidebar Header */}
          <div className="flex items-center justify-center p-6 border-b border-gray-200">
            <div className="flex items-center space-x-3">
              <img 
                src="/Logo_transparent.png" 
                alt="Mapify OS Logo" 
                className="h-8 w-auto"
              />
              <span className="text-xl font-bold text-gray-900">Mapify OS</span>
            </div>
          </div>

          {/* Navigation */}
          <div className="flex-1 p-6">
            <nav className="space-y-2">
              <Link
                to="/dashboard"
                className="flex items-center space-x-3 px-3 py-2 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors"
                onClick={() => setSidebarOpen(false)}
              >
                <LayoutDashboard className="h-5 w-5" />
                <span>Dashboard</span>
              </Link>

              <div className="flex items-center space-x-3 px-3 py-2 rounded-md bg-primary-100 text-primary-700">
                <MapPin className="h-5 w-5" />
                <span>Map</span>
              </div>

              <Link
                to="/documentation"
                className="flex items-center space-x-3 px-3 py-2 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors"
                onClick={() => setSidebarOpen(false)}
              >
                <FileText className="h-5 w-5" />
                <span>SDK Documentation</span>
              </Link>
            </nav>
          </div>

          {/* User Info & Sign Out */}
          <div className="p-6 border-t border-gray-200">
            <div className="flex items-center space-x-3 mb-4">
              <div className="bg-gray-100 p-2 rounded-full">
                <User className="h-4 w-4 text-gray-600" />
              </div>
              <span className="text-sm text-gray-700">{user.email}</span>
            </div>
            <button
              onClick={handleSignOut}
              className="flex items-center space-x-2 w-full px-3 py-2 text-red-600 hover:bg-red-50 rounded-md transition-colors"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="absolute inset-0 bg-black bg-opacity-50 z-[1040]"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Animated Search Bar */}
      <div className="absolute top-4 left-20 z-[1000]">
        <form onSubmit={handleSearch}>
          <div className="p-5 overflow-hidden w-[60px] h-[60px] hover:w-[270px] bg-white shadow-[2px_2px_20px_rgba(0,0,0,0.08)] rounded-full flex group items-center hover:duration-300 duration-300">
            <div className="flex items-center justify-center fill-black">
              {loading ? (
                <div className="animate-spin rounded-full h-[22px] w-[22px] border-2 border-black border-t-transparent"></div>
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" id="Isolation_Mode" data-name="Isolation Mode" viewBox="0 0 24 24" width={22} height={22}>
                  <path d="M18.9,16.776A10.539,10.539,0,1,0,16.776,18.9l5.1,5.1L24,21.88ZM10.5,18A7.5,7.5,0,1,1,18,10.5,7.507,7.507,0,0,1,10.5,18Z" />
                </svg>
              )}
            </div>
            <input 
              type="text" 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isOnlineStatus ? "Search hospitals, pharmacies, clinics..." : "Search unavailable offline"}
              className={`outline-none text-[16px] bg-transparent w-full text-black font-normal px-4 placeholder-gray-500 ${!isOnlineStatus ? 'opacity-50 cursor-not-allowed' : ''}`}
              disabled={loading || !isOnlineStatus}
            />
          </div>
        </form>
      </div>

      {/* Layer Selector and Offline Button */}
      <div className="absolute bottom-4 right-4 z-[1000] flex flex-col space-y-2">
        <button
          onClick={() => setShowOfflineSelector(!showOfflineSelector)}
          className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500"
          title="Offline Regions"
        >
          <Download className="h-5 w-5 text-gray-700" />
        </button>
        <div className="relative">
          <button
            onClick={() => setShowLayerSelector(!showLayerSelector)}
            className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <Layers className="h-5 w-5 text-gray-700" />
          </button>

          {showLayerSelector && (
            <div className="absolute right-0 bottom-full mb-2 w-48 bg-white rounded-lg shadow-lg border border-gray-200">
              <div className="p-2">
                <div className="text-sm font-medium text-gray-700 mb-2">Map Layers</div>
                {Object.entries(mapLayers).map(([key, layer]) => (
                  <button
                    key={key}
                    onClick={() => {
                      setCurrentLayer(key);
                      setShowLayerSelector(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${
                      currentLayer === key
                        ? 'bg-primary-100 text-primary-700'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    {layer.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Results Panel */}
      {searchResults.length > 0 && (
        <div className="absolute bottom-4 left-20 w-80 max-h-96 bg-white rounded-lg shadow-lg border border-gray-200 z-[1000] overflow-hidden">
          <div className="p-4 border-b border-gray-200">
            <h3 className="text-lg font-medium text-gray-900">Search Results</h3>
          </div>
          <div className="overflow-y-auto max-h-80">
            {searchResults.map((result) => (
              <div
                key={result.id}
                className={`p-4 border-b border-gray-100 cursor-pointer hover:bg-gray-50 ${
                  selectedMarker?.id === result.id ? 'bg-primary-50' : ''
                }`}
                onClick={() => handleMarkerClick(result)}
              >
                <div className="flex items-start space-x-3">
                  <MapPin className="h-5 w-5 text-primary-600 mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-medium text-gray-900 truncate">
                      {result.name}
                    </h4>
                    <p className="text-sm text-gray-500 capitalize">
                      {result.type}
                    </p>
                    {result.address && (
                      <p className="text-xs text-gray-400 mt-1">
                        {result.address}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Map */}
      <MapContainer
        ref={mapRef}
        center={[40.7128, -74.0060]}
        zoom={13}
        style={{ 
          height: '100%', 
          width: '100%'
        }}
        zoomControl={false}
        attributionControl={false}
      >
        <IndexedDBTileLayerController 
          url={mapLayers[currentLayer].url} 
          cacheEnabled={true}
        />
        
        <MapController
          onLocationFound={handleLocationFound}
          searchResults={searchResults}
          onMarkerClick={handleMarkerClick}
        />

        {/* Offline Region Selector */}
        <OfflineRegionSelector
          isOpen={showOfflineSelector}
          onClose={() => setShowOfflineSelector(false)}
          onRegionSaved={handleRegionSaved}
          currentLayerUrl={mapLayers[currentLayer].url}
        />

        {/* User location marker */}
        {userLocation && (
          <Marker position={[userLocation.lat, userLocation.lng]}>
            <Popup>
              <div className="text-center">
                <Navigation className="h-6 w-6 text-blue-600 mx-auto mb-2" />
                <div className="font-medium">Your Location</div>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Search result markers */}
        {searchResults.map((result) => (
          <Marker
            key={result.id}
            position={[result.lat, result.lng]}
            eventHandlers={{
              click: () => handleMarkerClick(result)
            }}
          >
            <Popup>
              <div className="min-w-0">
                <h3 className="font-medium text-gray-900">{result.name}</h3>
                <p className="text-sm text-gray-500 capitalize">{result.type}</p>
                {result.address && (
                  <p className="text-xs text-gray-400 mt-1">{result.address}</p>
                )}
                {result.phone && (
                  <p className="text-xs text-gray-600 mt-1">
                    <strong>Phone:</strong> {result.phone}
                  </p>
                )}
                {result.website && (
                  <a
                    href={result.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-primary-600 hover:text-primary-800 mt-1 block"
                  >
                    Visit Website
                  </a>
                )}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Custom Zoom Controls */}
      <div className="absolute bottom-4 left-4 z-[1000] flex flex-col space-y-2">
        <button
          onClick={() => {
            if (mapRef.current) {
              mapRef.current.zoomIn();
            }
          }}
          className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors"
          title="Zoom In"
        >
          <Plus className="h-5 w-5 text-gray-700" />
        </button>
        <button
          onClick={() => {
            if (mapRef.current) {
              mapRef.current.zoomOut();
            }
          }}
          className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors"
          title="Zoom Out"
        >
          <Minus className="h-5 w-5 text-gray-700" />
        </button>
      </div>

      {/* Network Status Indicator */}
      <div className="absolute top-20 left-4 z-[1000]">
        <div className={`flex items-center space-x-2 px-3 py-2 rounded-lg shadow-lg border transition-all ${
          isOnlineStatus
            ? 'bg-green-100 text-green-800 border-green-200'
            : 'bg-orange-100 text-orange-800 border-orange-200'
        }`}>
          {isOnlineStatus ? (
            <>
              <Wifi className="h-4 w-4 animate-pulse" />
              <span className="text-sm font-medium">Online</span>
            </>
          ) : (
            <>
              <WifiOff className="h-4 w-4" />
              <span className="text-sm font-medium">Offline Mode</span>
            </>
          )}
        </div>
        
        {/* Offline Mode Details */}
        {!isOnlineStatus && offlineModeInfo && (
          <div className="mt-2 bg-orange-50 border border-orange-200 rounded-lg shadow-lg p-3 w-56">
            <div className="flex items-start space-x-2">
              <AlertCircle className="h-4 w-4 text-orange-600 mt-0.5 flex-shrink-0" />
              <div className="text-sm text-orange-800">
                <p className="font-semibold mb-2">Limited Features Offline</p>
                <p className="text-xs mb-2">You can:</p>
                <ul className="text-xs space-y-1 list-disc list-inside">
                  <li>View cached maps</li>
                  <li>Zoom & pan</li>
                  <li>Add markers</li>
                </ul>
                <p className="text-xs mt-2 text-orange-700">
                  Go online for search, place details, and new tiles
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Toast Notifications */}
      {toast && (
        <div className="absolute top-28 left-4 z-[1200]">
          <div className={`flex items-center space-x-3 px-4 py-3 rounded-lg shadow-lg border ${
            toast.type === 'success'
              ? 'bg-green-50 text-green-800 border-green-200'
              : 'bg-orange-50 text-orange-800 border-orange-200'
          }`}>
            {toast.type === 'success' ? (
              <Wifi className="h-5 w-5 flex-shrink-0" />
            ) : (
              <WifiOff className="h-5 w-5 flex-shrink-0" />
            )}
            <span className="text-sm font-medium">{toast.message}</span>
            <button
              onClick={() => setToast(null)}
              className="ml-2 text-gray-400 hover:text-gray-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default MapView;
