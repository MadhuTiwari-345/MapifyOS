import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import { signOut } from 'firebase/auth';
import { auth } from '../firebase';
import L from 'leaflet';
import { X, Layers, MapPin, Navigation, Menu, LayoutDashboard, FileText, LogOut, User, Plus, Minus, Search } from 'lucide-react';
import { searchPOIsDirect, getAutocompleteSuggestions, getRecentSearches } from '../utils/api';
import { fuzzySearch, rankResults, parseQuery } from '../utils/searchUtils';
import { debounce } from '../utils/autocompleteCache';
import { fetchReverseGeo, fetchNominatimOnly } from '../utils/reverseGeocodeCache';
import 'leaflet/dist/leaflet.css';

// Fix for default markers
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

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

// Component to handle map events and location
const MapController = ({ onLocationFound, searchResults, onMarkerClick }) => {
  const map = useMap();
  const [locationSet, setLocationSet] = useState(false);

  // Function to get place information from coordinates (with caching and rate limiting)
  const getPlaceInfo = async (lat, lng) => {
    try {
      // Use cached function with rate limiting
      const result = await fetchReverseGeo(lat, lng);
      
      if (result.error) {
        console.warn('Reverse geocoding error:', result.message);
        return null;
      }
      
      return {
        nominatim: result.nominatim,
        overpass: result.overpass
      };
    } catch (error) {
      console.error('Error fetching place info:', error);
      return null;
    }
  };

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

  const createPopupContent = (placeInfo) => {
    if (!placeInfo) {
      return `<div class="p-3 min-w-64"><div class="text-center text-gray-500"><p class="text-sm">No information available for this location</p></div></div>`;
    }

    const { nominatim, overpass } = placeInfo;
    const tags = overpass?.tags || {};
    
    const placeName = tags.name || nominatim.name || nominatim.display_name?.split(',')[0] || 'Unknown Location';
    const category = formatCategory(tags);
    const fullAddress = nominatim.display_name || 'Address not available';
    const phone = tags.phone || tags['contact:phone'];
    const website = tags.website || tags['contact:website'] || tags.url;
    const openingHours = tags.opening_hours;
    
    let copyableAddress = '';
    if (tags['addr:housenumber'] && tags['addr:street']) {
      copyableAddress = `${tags['addr:housenumber']} ${tags['addr:street']}`;
      if (tags['addr:city']) copyableAddress += `, ${tags['addr:city']}`;
      if (tags['addr:postcode']) copyableAddress += ` ${tags['addr:postcode']}`;
    } else {
      copyableAddress = fullAddress;
    }

    let content = `<div class="p-3 min-w-64 max-w-80"><h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${placeName}</h3>${category ? `<div class="inline-block bg-blue-100 text-blue-800 text-xs font-medium px-2 py-1 rounded-full mb-3">${category}</div>` : ''}<div class="mb-3"><p class="text-sm text-gray-600 leading-relaxed">${fullAddress}</p></div><div class="space-y-2 mb-3">`;

    if (phone) {
      content += `<div class="flex items-center space-x-2"><svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path></svg><a href="tel:${phone}" class="text-sm text-blue-600 hover:underline">${phone}</a></div>`;
    }

    if (website) {
      const displayUrl = website.replace(/^https?:\/\//, '').replace(/\/$/, '');
      content += `<div class="flex items-center space-x-2"><svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9v-9m0-9v9"></path></svg><a href="${website}" target="_blank" class="text-sm text-blue-600 hover:underline">${displayUrl}</a></div>`;
    }

    if (openingHours) {
      content += `<div class="flex items-start space-x-2"><svg class="w-4 h-4 text-gray-500 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg><span class="text-sm text-gray-600">${openingHours}</span></div>`;
    }

    content += `</div><div class="pt-2 border-t border-gray-200"><button onclick="navigator.clipboard.writeText('${copyableAddress.replace(/'/g, "\\'")}').then(() => { const btn = event.target; const originalText = btn.textContent; btn.textContent = 'Copied!'; btn.classList.add('bg-green-100', 'text-green-800'); btn.classList.remove('bg-gray-100', 'text-gray-700'); setTimeout(() => { btn.textContent = originalText; btn.classList.remove('bg-green-100', 'text-green-800'); btn.classList.add('bg-gray-100', 'text-gray-700'); }, 2000); })" class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium py-2 px-3 rounded-md transition-colors flex items-center justify-center space-x-2"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg><span>Copy Address</span></button></div></div>`;

    return content;
  };

  useEffect(() => {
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
          map.setView([40.7128, -74.0060], 13);
          onLocationFound({ lat: 40.7128, lng: -74.0060 });
          setLocationSet(true);
        }
      );
    }

    const handleMapClick = async (e) => {
      const { lat, lng } = e.latlng;
      
      const loadingPopup = L.popup()
        .setLatLng([lat, lng])
        .setContent(`<div class="p-3 min-w-48"><div class="flex items-center space-x-2"><div class="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div><span class="text-sm text-gray-600">Fetching place info…</span></div></div>`)
        .openOn(map);

      const placeInfo = await getPlaceInfo(lat, lng);
      const content = createPopupContent(placeInfo);
      loadingPopup.setContent(content);
    };

    map.on('click', handleMapClick);

    return () => {
      map.off('click', handleMapClick);
    };
  }, [map, onLocationFound, locationSet]);

  return null;
};

const MapView = ({ user }) => {
  const [currentLayer, setCurrentLayer] = useState('plain');
  const [showLayerSelector, setShowLayerSelector] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [userLocation, setUserLocation] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedMarker, setSelectedMarker] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(-1);
  const mapRef = useRef();

  const fetchSuggestions = useCallback(
    debounce(async (query) => {
      if (query.length < 2) {
        setSuggestions([]);
        return;
      }
      try {
        console.time("autocomplete");
        const results = await getAutocompleteSuggestions(query);
        console.timeEnd("autocomplete");
        setSuggestions(results);
        setShowSuggestions(results.length > 0);
      } catch (error) {
        console.error('Error fetching suggestions:', error);
      }
    }, 250),
    []
  );

  const handleInputChange = (e) => {
    const value = e.target.value;
    setSearchQuery(value);
    setSelectedSuggestionIndex(-1);
    fetchSuggestions(value);
  };

  const handleSuggestionClick = (suggestion) => {
    setSearchQuery(suggestion);
    setShowSuggestions(false);
    setSelectedSuggestionIndex(-1);
    setSuggestions([]);
    handleSearchSubmit(suggestion);
  };

  const handleKeyDown = (e) => {
    if (!showSuggestions || suggestions.length === 0) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedSuggestionIndex(prev => 
          prev < suggestions.length - 1 ? prev + 1 : 0
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedSuggestionIndex(prev => 
          prev > 0 ? prev - 1 : suggestions.length - 1
        );
        break;
      case 'Enter':
        e.preventDefault();
        if (selectedSuggestionIndex >= 0 && suggestions[selectedSuggestionIndex]) {
          handleSuggestionClick(suggestions[selectedSuggestionIndex]);
        } else {
          handleSearchSubmit(searchQuery);
        }
        break;
      case 'Escape':
        e.preventDefault();
        setShowSuggestions(false);
        setSelectedSuggestionIndex(-1);
        break;
      default:
        break;
    }
  };

  const handleSearchSubmit = async (query) => {
    if (!query.trim()) return;

    // Use default location if user location not available
    const lat = userLocation?.lat || 40.7128;
    const lng = userLocation?.lng || -74.0060;

    setLoading(true);
    setShowSuggestions(false);
    
    console.time("search");
    try {
      // Parse query to detect POI type
      const parsed = parseQuery(query);
      console.log("Parsed query:", parsed);
      
      // Smart Search: If query matches a known POI category
      if (parsed.type) {
        console.log("POI category detected:", parsed.type);
        
        const result = await searchPOIsDirect(
          lat,
          lng,
          query,
          5000
        );
        
        console.timeEnd("search");
        
        // DEBUG: Log full API response
        console.log("=== DEBUG SEARCH ===");
        console.log("Full API result:", JSON.stringify(result, null, 2));
        console.log("Result.success:", result.success);
        console.log("Result.results:", result.results);
        console.log("Result.results length:", result.results?.length);
        
        // Log sample of results to understand structure
        if (result.results && result.results.length > 0) {
          console.log("Sample POI structure:", JSON.stringify(result.results[0], null, 2));
          
          // Check what types exist in results
          const types = [...new Set(result.results.map(r => r.type))];
          console.log("Unique types in results:", types);
          
          // Count by type
          const typeCounts = {};
          result.results.forEach(r => {
            typeCounts[r.type] = (typeCounts[r.type] || 0) + 1;
          });
          console.log("Type counts:", typeCounts);
          
          // Use the results from the API
          console.log("Setting search results:", result.results.length);
          setSearchResults(result.results);
        } else {
          console.log("No results found or empty results array");
          setSearchResults([]);
        }
      } else {
        // No POI type detected - search is for a place/location
        console.log("No POI type detected, showing location info only");
        setSearchResults([]);
      }
    } catch (error) {
      console.timeEnd("search");
      console.error('Error searching POIs:', error);
      setSearchResults([]);
    }
    setLoading(false);
  };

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

  const handleMarkerClick = async (result) => {
    setSelectedMarker(result);
    
    if (mapRef.current && result.lat && result.lng) {
      mapRef.current.setView([result.lat, result.lng], 18, {
        animate: true,
        duration: 1.2
      });
      
      setTimeout(async () => {
        const loadingPopup = L.popup()
          .setLatLng([result.lat, result.lng])
          .setContent(`<div class="p-3 min-w-48"><div class="flex items-center space-x-2"><div class="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div><span class="text-sm text-gray-600">Loading details…</span></div></div>`)
          .openOn(mapRef.current);

        try {
          const nominatimResponse = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${result.lat}&lon=${result.lng}&zoom=18&addressdetails=1`
          );
          const nominatimData = await nominatimResponse.json();

          const overpassQuery = `[out:json][timeout:10];(way(around:10,${result.lat},${result.lng});node(around:10,${result.lat},${result.lng});relation(around:10,${result.lat},${result.lng}););out tags;`;
          const overpassResponse = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `data=${encodeURIComponent(overpassQuery)}`
          });
          const overpassData = await overpassResponse.json();
          const relevantElement = overpassData.elements.find(element => element.tags && (element.tags.name === result.name || element.tags.amenity || element.tags.shop || element.tags.building || element.tags.leisure || element.tags.tourism));

          const placeInfo = { nominatim: nominatimData, overpass: relevantElement, searchResult: result };
          const content = createPopupContent(placeInfo);
          loadingPopup.setContent(content);
        } catch (error) {
          console.error('Error fetching detailed place info:', error);
          const basicContent = createBasicPopupContent(result);
          loadingPopup.setContent(basicContent);
        }
      }, 1200);
    }
  };

  const createPopupContent = (placeInfo) => {
    if (!placeInfo) return `<div class="p-3 min-w-64"><div class="text-center text-gray-500"><p class="text-sm">No information available</p></div></div>`;
    const { nominatim, overpass, searchResult } = placeInfo;
    const tags = overpass?.tags || {};
    const placeName = searchResult?.name || tags.name || nominatim?.name || 'Unknown Location';
    const category = formatCategory(tags) || searchResult?.type?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    const fullAddress = nominatim?.display_name || searchResult?.address || 'Address not available';
    const phone = tags.phone || tags['contact:phone'] || searchResult?.phone;
    const website = tags.website || tags['contact:website'] || tags.url || searchResult?.website;
    const openingHours = tags.opening_hours;
    let copyableAddress = tags['addr:housenumber'] && tags['addr:street'] ? `${tags['addr:housenumber']} ${tags['addr:street']}${tags['addr:city'] ? ', ' + tags['addr:city'] : ''}${tags['addr:postcode'] ? ' ' + tags['addr:postcode'] : ''}` : fullAddress;
    let content = `<div class="p-3 min-w-64 max-w-80"><h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${placeName}</h3>${category ? `<div class="inline-block bg-blue-100 text-blue-800 text-xs font-medium px-2 py-1 rounded-full mb-3">${category}</div>` : ''}<div class="mb-3"><p class="text-sm text-gray-600 leading-relaxed">${fullAddress}</p></div><div class="space-y-2 mb-3">`;
    if (phone) content += `<div class="flex items-center space-x-2"><svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path></svg><a href="tel:${phone}" class="text-sm text-blue-600 hover:underline">${phone}</a></div>`;
    if (website) { const displayUrl = website.replace(/^https?:\/\//, '').replace(/\/$/, ''); content += `<div class="flex items-center space-x-2"><svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9v-9m0-9v9"></path></svg><a href="${website}" target="_blank" class="text-sm text-blue-600 hover:underline">${displayUrl}</a></div>`; }
    if (openingHours) content += `<div class="flex items-start space-x-2"><svg class="w-4 h-4 text-gray-500 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg><span class="text-sm text-gray-600">${openingHours}</span></div>`;
    content += `</div><div class="pt-2 border-t border-gray-200"><button onclick="navigator.clipboard.writeText('${copyableAddress.replace(/'/g, "\\'")}').then(() => { const btn = event.target; const originalText = btn.textContent; btn.textContent = 'Copied!'; btn.classList.add('bg-green-100', 'text-green-800'); btn.classList.remove('bg-gray-100', 'text-gray-700'); setTimeout(() => { btn.textContent = originalText; btn.classList.remove('bg-green-100', 'text-green-800'); btn.classList.add('bg-gray-100', 'text-gray-700'); }, 2000); })" class="w-full bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-medium py-2 px-3 rounded-md transition-colors flex items-center justify-center space-x-2"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg><span>Copy Address</span></button></div></div>`;
    return content;
  };

  const createBasicPopupContent = (result) => {
    const category = result.type?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    let content = `<div class="p-3 min-w-64 max-w-80"><h3 class="font-bold text-lg text-gray-900 mb-2 leading-tight">${result.name}</h3>${category ? `<div class="inline-block bg-blue-100 text-blue-800 text-xs font-medium px-2 py-1 rounded-full mb-3">${category}</div>` : ''}${result.address ? `<div class="mb-3"><p class="text-sm text-gray-600 leading-relaxed">${result.address}</p></div>` : ''}<div class="space-y-2 mb-3">`;
    if (result.phone) content += `<div class="flex items-center space-x-2"><svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path></svg><a href="tel:${result.phone}" class="text-sm text-blue-600 hover:underline">${result.phone}</a></div>`;
    if (result.website) { const displayUrl = result.website.replace(/^https?:\/\//, '').replace(/\/$/, ''); content += `<div class="flex items-center space-x-2"><svg class="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9v-9m0-9v9"></path></svg><a href="${result.website}" target="_blank" class="text-sm text-blue-600 hover:underline">${displayUrl}</a></div>`; }
    content += `</div>${result.address ? `<div class="pt-2 border-t border-gray-200"><button onclick="navigator.clipboard.writeText('${result.address.replace(/'/g, "\\'")}').then(() => { const btn = event.target; const originalText = btn.textContent; btn.textContent = 'Copied!'; btn.classList.add('bg-green-100', 'text-green-800'); btn.classList.remove('bg-gray-100', 'text-gray-700'); setTimeout(() => { btn.textContent = originalText; btn.classList.remove('bg-green-100', 'text-green-800'); btn.classList.add('bg-gray-100', 'text-gray-700'); }, 2000); })" class="w-full bg-gray-100 hover text-gray-700 text-sm font-medium py-2 px:bg-gray-200-3 rounded-md transition-colors flex items-center justify-center space-x-2"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg><span>Copy Address</span></button></div>` : ''}</div>`;
    return content;
  };

  const formatCategory = (tags) => {
    if (!tags) return null;
    const categoryMap = { amenity: tags.amenity, shop: tags.shop, building: tags.building, leisure: tags.leisure, tourism: tags.tourism, highway: tags.highway, office: tags.office, craft: tags.craft };
    for (const [, value] of Object.entries(categoryMap)) { if (value) return value.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()); }
    return null;
  };

  return (
    <div className="relative h-screen">
      <style>{`.leaflet-control-attribution { display: none !important; } .leaflet-bottom.leaflet-right { display: none !important; }`}</style>
      
      <button onClick={() => setSidebarOpen(!sidebarOpen)} className={`absolute top-4 z-[1100] bg-white w-[60px] h-[60px] rounded-full shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 flex items-center justify-center transition-all duration-300 ${sidebarOpen ? 'left-[336px]' : 'left-4'}`}>
        {sidebarOpen ? <X className="h-5 w-5 text-gray-700" /> : <Menu className="h-5 w-5 text-gray-700" />}
      </button>

      <div className={`absolute top-0 left-0 h-full w-80 bg-white shadow-xl z-[1050] transform transition-transform duration-300 ease-in-out ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-center p-6 border-b border-gray-200">
            <div className="flex items-center space-x-3">
              <img src="/Logo_transparent.png" alt="Mapify OS Logo" className="h-8 w-auto" />
              <span className="text-xl font-bold text-gray-900">Mapify OS</span>
            </div>
          </div>
          <div className="flex-1 p-6">
            <nav className="space-y-2">
              <Link to="/dashboard" className="flex items-center space-x-3 px-3 py-2 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors" onClick={() => setSidebarOpen(false)}>
                <LayoutDashboard className="h-5 w-5" />
                <span>Dashboard</span>
              </Link>
              <div className="flex items-center space-x-3 px-3 py-2 rounded-md bg-primary-100 text-primary-700">
                <MapPin className="h-5 w-5" />
                <span>Map</span>
              </div>
              <Link to="/documentation" className="flex items-center space-x-3 px-3 py-2 rounded-md text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors" onClick={() => setSidebarOpen(false)}>
                <FileText className="h-5 w-5" />
                <span>SDK Documentation</span>
              </Link>
            </nav>
          </div>
          <div className="p-6 border-t border-gray-200">
            <div className="flex items-center space-x-3 mb-4">
              <div className="bg-gray-100 p-2 rounded-full"><User className="h-4 w-4 text-gray-600" /></div>
              <span className="text-sm text-gray-700">{user.email}</span>
            </div>
            <button onClick={handleSignOut} className="flex items-center space-x-2 w-full px-3 py-2 text-red-600 hover:bg-red-50 rounded-md transition-colors">
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>

      {sidebarOpen && <div className="absolute inset-0 bg-black bg-opacity-50 z-[1040]" onClick={() => setSidebarOpen(false)} />}

      {/* Advanced Search Bar with Autocomplete */}
      <div className="absolute top-4 left-20 z-[1000]">
        <form onSubmit={(e) => { e.preventDefault(); handleSearchSubmit(searchQuery); }}>
          <div className="p-5 overflow-hidden w-[60px] h-[60px] hover:w-[320px] bg-white shadow-[2px_2px_20px_rgba(0,0,0,0.08)] rounded-full flex group items-center hover:duration-300 duration-300 relative">
            <div className="flex items-center justify-center fill-black">
              {loading ? <div className="animate-spin rounded-full h-[22px] w-[22px] border-2 border-black border-t-transparent"></div> : <svg xmlns="http://www.w3.org/2000/svg" id="Isolation_Mode" data-name="Isolation Mode" viewBox="0 0 24 24" width={22} height={22}><path d="M18.9,16.776A10.539,10.539,0,1,0,16.776,18.9l5.1,5.1L24,21.88ZM10.5,18A7.5,7.5,0,1,1,18,10.5,7.507,7.507,0,0,1,10.5,18Z" /></svg>}
            </div>
            <input type="text" value={searchQuery} onChange={handleInputChange} onKeyDown={handleKeyDown} onFocus={() => { if (suggestions.length > 0) setShowSuggestions(true); }} placeholder="Search hospitals, pharmacies, cafes..." className="outline-none text-[16px] bg-transparent w-full text-black font-normal px-4 placeholder-gray-500" disabled={loading} />
          </div>
        </form>
        
        {showSuggestions && suggestions.length > 0 && (
          <div className="absolute top-16 left-0 w-80 bg-white rounded-lg shadow-lg border border-gray-200 overflow-hidden z-[1100]">
            {suggestions.map((suggestion, index) => (
              <div 
                key={index} 
                className={`px-4 py-3 cursor-pointer border-b border-gray-100 last:border-b-0 ${index === selectedSuggestionIndex ? 'bg-blue-100' : 'hover:bg-gray-50'}`}
                onClick={() => handleSuggestionClick(suggestion)}
              >
                <div className="flex items-center space-x-3">
                  <Search className={`h-4 w-4 ${index === selectedSuggestionIndex ? 'text-blue-600' : 'text-gray-400'}`} />
                  <span className={`text-sm ${index === selectedSuggestionIndex ? 'text-blue-800 font-medium' : 'text-gray-700'}`}>{suggestion}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="absolute bottom-4 right-4 z-[1000]">
        <div className="relative">
          <button onClick={() => setShowLayerSelector(!showLayerSelector)} className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500">
            <Layers className="h-5 w-5 text-gray-700" />
          </button>
          {showLayerSelector && (
            <div className="absolute right-0 bottom-full mb-2 w-48 bg-white rounded-lg shadow-lg border border-gray-200">
              <div className="p-2">
                <div className="text-sm font-medium text-gray-700 mb-2">Map Layers</div>
                {Object.entries(mapLayers).map(([key, layer]) => (
                  <button key={key} onClick={() => { setCurrentLayer(key); setShowLayerSelector(false); }} className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${currentLayer === key ? 'bg-primary-100 text-primary-700' : 'text-gray-700 hover:bg-gray-100'}`}>
                    {layer.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {searchResults.length > 0 && (
        <div className="absolute bottom-4 left-20 w-80 max-h-96 bg-white rounded-lg shadow-xl border-2 border-blue-500 z-[1100] overflow-hidden">
          <div className="p-4 border-b border-gray-200"><h3 className="text-lg font-medium text-gray-900">Search Results</h3></div>
          <div className="overflow-y-auto max-h-80">
            {searchResults.map((result) => (
              <div key={result.id} className={`p-4 border-b border-gray-100 cursor-pointer hover:bg-gray-50 ${selectedMarker?.id === result.id ? 'bg-primary-50' : ''}`} onClick={() => handleMarkerClick(result)}>
                <div className="flex items-start space-x-3">
                  <MapPin className="h-5 w-5 text-primary-600 mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-medium text-gray-900 truncate">{result.name}</h4>
                    <p className="text-sm text-gray-500 capitalize">{result.type}</p>
                    {result.address && <p className="text-xs text-gray-400 mt-1">{result.address}</p>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <MapContainer ref={mapRef} center={[40.7128, -74.0060]} zoom={13} style={{ height: '100%', width: '100%' }} zoomControl={false} attributionControl={false}>
        <TileLayer url={mapLayers[currentLayer].url} attribution="" />
        <MapController onLocationFound={handleLocationFound} searchResults={searchResults} onMarkerClick={handleMarkerClick} />
        {userLocation && <Marker position={[userLocation.lat, userLocation.lng]}><Popup><div className="text-center"><Navigation className="h-6 w-6 text-blue-600 mx-auto mb-2" /><div className="font-medium">Your Location</div></div></Popup></Marker>}
        {searchResults.map((result) => (
          <Marker key={result.id} position={[result.lat, result.lng]} eventHandlers={{ click: () => handleMarkerClick(result) }}>
            <Popup>
              <div className="min-w-0">
                <h3 className="font-medium text-gray-900">{result.name}</h3>
                <p className="text-sm text-gray-500 capitalize">{result.type}</p>
                {result.address && <p className="text-xs text-gray-400 mt-1">{result.address}</p>}
                {result.phone && <p className="text-xs text-gray-600 mt-1"><strong>Phone:</strong> {result.phone}</p>}
                {result.website && <a href={result.website} target="_blank" rel="noopener noreferrer" className="text-xs text-primary-600 hover:text-primary-800 mt-1 block">Visit Website</a>}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      <div className="absolute bottom-4 left-4 z-[1000] flex flex-col space-y-2">
        <button onClick={() => { if (mapRef.current) mapRef.current.zoomIn(); }} className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors" title="Zoom In"><Plus className="h-5 w-5 text-gray-700" /></button>
        <button onClick={() => { if (mapRef.current) mapRef.current.zoomOut(); }} className="bg-white p-3 rounded-lg shadow-lg hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors" title="Zoom Out"><Minus className="h-5 w-5 text-gray-700" /></button>
      </div>
    </div>
  );
};

export default MapView;
