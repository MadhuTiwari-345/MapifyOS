/* eslint-disable no-unused-vars */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { Download, X, Map, Check, Trash2, HardDrive, Code, AlertTriangle } from 'lucide-react';
import { saveRegion, getAllRegions, deleteRegion, getStorageStats, clearAllTiles } from '../utils/offlineStorage';

// Configuration constants
const MAX_REGION_SIZE_MB = 200; // Maximum size per region
const MAX_TILES_PER_REGION = 5000; // Maximum tiles per region
const AVG_TILE_SIZE_KB = 50; // Average tile size in KB for estimation

const OfflineRegionSelector = ({ isOpen, onClose, onRegionSaved, currentLayerUrl }) => {
  const map = useMap();
  const [isDrawing, setIsDrawing] = useState(false);
  const [rectangle, setRectangle] = useState(null);
  const [savedRegions, setSavedRegions] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const [regionName, setRegionName] = useState('');
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [storageStats, setStorageStats] = useState(null);
  const [isLoadingStats, setIsLoadingStats] = useState(false);
  const [estimatedSize, setEstimatedSize] = useState(null);
  const [tilesToDownload, setTilesToDownload] = useState(0);
  const drawingRef = useRef(false);
  const startPointRef = useRef(null);

  const loadSavedRegions = async () => {
    try {
      const regions = await getAllRegions();
      setSavedRegions(regions);
    } catch (error) {
      console.error('Error loading saved regions:', error);
    }
  };

  const loadStorageStats = useCallback(async () => {
    setIsLoadingStats(true);
    try {
      // Try to get from service worker first
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        // Create a promise that resolves when we get the response
        const stats = await new Promise((resolve, reject) => {
          const timeoutId = setTimeout(() => {
            // Timeout - fallback to direct IndexedDB
            reject(new Error('Service worker timeout'));
          }, 5000);
          
          const handleMessage = (event) => {
            if (event.data && event.data.type === 'STORAGE_STATS') {
              clearTimeout(timeoutId);
              navigator.serviceWorker.removeEventListener('message', handleMessage);
              resolve(event.data.stats);
            }
          };
          
          navigator.serviceWorker.addEventListener('message', handleMessage);
          
          navigator.serviceWorker.controller.postMessage({
            type: 'GET_STORAGE_STATS'
          });
        });
        
        setStorageStats(stats);
      } else {
        // Fallback to direct IndexedDB access
        const stats = await getStorageStats();
        setStorageStats(stats);
      }
    } catch (error) {
      console.warn('Error loading storage stats from service worker, using direct access:', error);
      try {
        const stats = await getStorageStats();
        setStorageStats(stats);
      } catch (dbError) {
        console.error('Error loading storage stats from IndexedDB:', dbError);
      }
    } finally {
      setIsLoadingStats(false);
    }
  }, []);

  // Load saved regions and storage stats on mount
  useEffect(() => {
    loadSavedRegions();
    loadStorageStats();
  }, [loadStorageStats]);

  // Listen for service worker messages
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const handleMessage = (event) => {
      const { type, progress, total, cached, failed, status, stats } = event.data;

      if (type === 'CACHING_PROGRESS') {
        setDownloadProgress({
          progress: progress || 0,
          total,
          cached,
          failed,
          status
        });

        if (status === 'complete') {
          setIsSaving(false);
          setTimeout(() => {
            setDownloadProgress(null);
            loadStorageStats();
          }, 2000);
        }
      } else if (type === 'STORAGE_STATS' && stats) {
        setStorageStats(stats);
        setIsLoadingStats(false);
      } else if (type === 'REGION_DELETED') {
        loadSavedRegions();
        loadStorageStats();
      } else if (type === 'ALL_TILES_CLEARED') {
        setStorageStats({ tileCount: 0, totalSize: 0, totalSizeMB: '0.00' });
        loadSavedRegions();
      }
    };

    navigator.serviceWorker.addEventListener('message', handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
  }, [loadStorageStats]);

  // Calculate tiles for a bounding box
  const calculateTilesForBounds = (bounds, zoomLevels = [10, 11, 12, 13, 14, 15]) => {
    const tiles = [];
    const { _southWest: sw, _northEast: ne } = bounds;

    zoomLevels.forEach(zoom => {
      const minTileX = Math.floor((sw.lng + 180) / 360 * Math.pow(2, zoom));
      const maxTileX = Math.floor((ne.lng + 180) / 360 * Math.pow(2, zoom));
      const minTileY = Math.floor((1 - Math.log(Math.tan(ne.lat * Math.PI / 180) + 1 / Math.cos(ne.lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, zoom));
      const maxTileY = Math.floor((1 - Math.log(Math.tan(sw.lat * Math.PI / 180) + 1 / Math.cos(sw.lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, zoom));

      for (let x = minTileX; x <= maxTileX; x++) {
        for (let y = minTileY; y <= maxTileY; y++) {
          // Use the current layer's URL template
          const url = currentLayerUrl
            .replace('{z}', zoom)
            .replace('{x}', x)
            .replace('{y}', y)
            .replace('{s}', 'a'); // Default to 'a' for subdomains

          tiles.push({
            key: `${zoom}/${x}/${y}`,
            url: url,
            zoom,
            x,
            y
          });
        }
      }
    });

    return tiles;
  };

  // Estimate download size and update state
  const updateEstimatedSize = (bounds) => {
    const tiles = calculateTilesForBounds(bounds);
    const estimatedSizeMB = (tiles.length * AVG_TILE_SIZE_KB) / 1024;
    
    setTilesToDownload(tiles.length);
    setEstimatedSize(estimatedSizeMB);
  };

  // Start drawing rectangle
  const startDrawing = () => {
    setIsDrawing(true);
    drawingRef.current = true;

    const handleMouseDown = (e) => {
      if (!drawingRef.current) return;

      startPointRef.current = e.latlng;

      const handleMouseMove = (e) => {
        if (rectangle) {
          map.removeLayer(rectangle);
        }

        const bounds = L.latLngBounds(startPointRef.current, e.latlng);
        const newRectangle = L.rectangle(bounds, {
          color: '#3b82f6',
          weight: 2,
          fillColor: '#3b82f6',
          fillOpacity: 0.1,
          dashArray: '5, 5'
        }).addTo(map);

        setRectangle(newRectangle);
        updateEstimatedSize(bounds);
      };

      const handleMouseUp = () => {
        map.off('mousemove', handleMouseMove);
        map.off('mouseup', handleMouseUp);
        drawingRef.current = false;
        setIsDrawing(false);
      };

      map.on('mousemove', handleMouseMove);
      map.on('mouseup', handleMouseUp);
    };

    map.on('mousedown', handleMouseDown);
  };

  // Cancel drawing
  const cancelDrawing = () => {
    if (rectangle) {
      map.removeLayer(rectangle);
      setRectangle(null);
    }
    setIsDrawing(false);
    setEstimatedSize(null);
    setTilesToDownload(0);
    drawingRef.current = false;
    startPointRef.current = null;
  };

  // Save selected region
  const saveSelectedRegion = async () => {
    if (!rectangle || !regionName.trim()) return;

    // Validate size limits
    if (tilesToDownload > MAX_TILES_PER_REGION) {
      alert(`Region is too large! Maximum ${MAX_TILES_PER_REGION.toLocaleString()} tiles allowed. This region has ~${tilesToDownload.toLocaleString()} tiles.\n\nTry selecting a smaller area.`);
      return;
    }

    if (estimatedSize > MAX_REGION_SIZE_MB) {
      alert(`Region is too large! Maximum ${MAX_REGION_SIZE_MB}MB allowed. This region would be ~${estimatedSize.toFixed(1)}MB.\n\nTry selecting a smaller area.`);
      return;
    }

    setIsSaving(true);
    try {
      const bounds = rectangle.getBounds();
      const tiles = calculateTilesForBounds(bounds);

      // Save region to IndexedDB
      const regionId = await saveRegion(regionName, bounds, tiles.length);

      // Send tiles to service worker for caching
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'SAVE_REGION_TILES',
          tiles: tiles,
          regionId: regionId
        });
      }

      // Update UI
      await loadSavedRegions();
      setRegionName('');
      cancelDrawing();

      // Notify parent component
      if (onRegionSaved) {
        onRegionSaved(regionName, tiles.length);
      }

    } catch (error) {
      console.error('Error saving region:', error);
    } finally {
      setIsSaving(false);
    }
  };

  // Delete a saved region
  const deleteSavedRegion = async (regionId) => {
    try {
      await deleteRegion(regionId);
      await loadSavedRegions();
    } catch (error) {
      console.error('Error deleting region:', error);
    }
  };

  // Zoom to a saved region
  const zoomToRegion = (region) => {
    const bounds = L.latLngBounds(
      [region.bounds._southWest.lat, region.bounds._southWest.lng],
      [region.bounds._northEast.lat, region.bounds._northEast.lng]
    );
    map.fitBounds(bounds);
  };

  if (!isOpen) return null;

  const handleClearAllTiles = async () => {
    if (window.confirm('Are you sure you want to delete ALL cached tiles? This cannot be undone.')) {
      try {
        await clearAllTiles();
        setStorageStats({ tileCount: 0, totalSize: 0, totalSizeMB: '0.00' });
        await loadSavedRegions();
      } catch (error) {
        console.error('Error clearing tiles:', error);
      }
    }
  };

  return (
    <div className="absolute top-4 right-4 z-[1100] bg-white rounded-lg shadow-lg border border-gray-200 w-96 max-h-[600px] overflow-hidden flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-gray-200 flex-shrink-0">
        <h3 className="text-lg font-semibold text-gray-900 flex items-center space-x-2">
          <Map className="h-5 w-5 text-blue-600" />
          <span>Offline Regions</span>
        </h3>
        <button
          onClick={onClose}
          className="text-gray-400 hover:text-gray-600"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        <div className="p-4 space-y-4">
          {/* Storage Stats */}
          {storageStats && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center space-x-2">
                <HardDrive className="h-4 w-4 text-blue-600" />
                <span className="text-sm font-medium text-blue-900">Storage Used</span>
              </div>
              <div className="flex justify-between text-sm text-blue-700">
                <span>{storageStats.tileCount.toLocaleString()} tiles cached</span>
                <span className="font-semibold">{storageStats.totalSizeMB} MB</span>
              </div>
              <div className="w-full bg-blue-200 rounded-full h-2">
                <div 
                  className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${Math.min((storageStats.totalSize / (500 * 1024 * 1024)) * 100, 100)}%` }}
                ></div>
              </div>
              {storageStats.totalSizeMB > 0 && (
                <button
                  onClick={handleClearAllTiles}
                  className="w-full text-xs text-blue-600 hover:text-blue-800 font-medium py-1 mt-2 hover:bg-blue-100 rounded"
                >
                  Clear all tiles
                </button>
              )}
            </div>
          )}

          {/* Download Progress */}
          {downloadProgress && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-green-900">
                  {downloadProgress.status === 'complete' ? '✅ Done' : 'Downloading...'}
                </span>
                <span className="text-xs text-green-700">
                  {downloadProgress.cached} / {downloadProgress.total}
                </span>
              </div>
              <div className="w-full bg-green-200 rounded-full h-2">
                <div 
                  className="bg-green-600 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${downloadProgress.progress || 0}%` }}
                ></div>
              </div>
              {downloadProgress.failed > 0 && (
                <p className="text-xs text-orange-700">
                  ⚠️ {downloadProgress.failed} tile{downloadProgress.failed !== 1 ? 's' : ''} failed to cache
                </p>
              )}
            </div>
          )}

          {/* Drawing Controls */}
          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700">
              📍 Select Region to Download
            </label>
            {!isDrawing ? (
              <button
                onClick={startDrawing}
                className="w-full flex items-center justify-center space-x-2 px-3 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors font-medium"
              >
                <Download className="h-4 w-4" />
                <span>Draw Region</span>
              </button>
            ) : (
              <div className="text-sm text-blue-600 text-center py-3 bg-blue-50 rounded-md border border-blue-200">
                📌 Click and drag on the map to select an area
              </div>
            )}
          </div>

          {/* Region Name Input */}
          {rectangle && (
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700">
                Region Name
              </label>
              <input
                type="text"
                value={regionName}
                onChange={(e) => setRegionName(e.target.value)}
                placeholder="e.g., Downtown Manhattan"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          {/* Estimated Size Warning */}
          {rectangle && estimatedSize !== null && (
            <div className={`rounded-lg p-3 border ${
              estimatedSize > MAX_REGION_SIZE_MB 
                ? 'bg-red-50 border-red-200' 
                : estimatedSize > MAX_REGION_SIZE_MB * 0.8
                ? 'bg-yellow-50 border-yellow-200'
                : 'bg-blue-50 border-blue-200'
            }`}>
              <div className="flex items-start space-x-2">
                {estimatedSize > MAX_REGION_SIZE_MB ? (
                  <AlertTriangle className="h-4 w-4 text-red-600 mt-0.5 flex-shrink-0" />
                ) : null}
                <div className="text-sm">
                  <p className={`font-medium ${
                    estimatedSize > MAX_REGION_SIZE_MB 
                      ? 'text-red-900' 
                      : estimatedSize > MAX_REGION_SIZE_MB * 0.8
                      ? 'text-yellow-900'
                      : 'text-blue-900'
                  }`}>
                    📊 Estimated Size: {estimatedSize.toFixed(1)} MB
                  </p>
                  <p className={`text-xs mt-1 ${
                    estimatedSize > MAX_REGION_SIZE_MB 
                      ? 'text-red-700' 
                      : estimatedSize > MAX_REGION_SIZE_MB * 0.8
                      ? 'text-yellow-700'
                      : 'text-blue-700'
                  }`}>
                    {tilesToDownload.toLocaleString()} tiles • Limit: {MAX_REGION_SIZE_MB}MB
                  </p>
                  {estimatedSize > MAX_REGION_SIZE_MB && (
                    <p className="text-xs mt-1 text-red-700 font-semibold">
                      ⚠️ Region exceeds size limit. Select a smaller area.
                    </p>
                  )}
                  {estimatedSize > MAX_REGION_SIZE_MB * 0.8 && estimatedSize <= MAX_REGION_SIZE_MB && (
                    <p className="text-xs mt-1 text-yellow-700">
                      ⚠️ Region is approaching size limit
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Save/Cancel Buttons */}
          {rectangle && (
            <div className="flex space-x-2">
              <button
                onClick={saveSelectedRegion}
                disabled={!regionName.trim() || isSaving || estimatedSize > MAX_REGION_SIZE_MB || tilesToDownload > MAX_TILES_PER_REGION}
                className="flex-1 flex items-center justify-center space-x-2 px-3 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors font-medium"
                title={estimatedSize > MAX_REGION_SIZE_MB ? 'Region exceeds size limit' : tilesToDownload > MAX_TILES_PER_REGION ? 'Region exceeds tile limit' : ''}
              >
                {isSaving ? (
                  <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
                ) : (
                  <Check className="h-4 w-4" />
                )}
                <span>{isSaving ? 'Caching...' : 'Save & Cache'}</span>
              </button>
              <button
                onClick={cancelDrawing}
                className="px-3 py-2 bg-gray-400 text-white rounded-md hover:bg-gray-500 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Saved Regions */}
          <div className="space-y-2">
            <h4 className="text-sm font-medium text-gray-700">📚 Your Offline Regions</h4>
            <div className="max-h-48 overflow-y-auto space-y-2">
              {savedRegions.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-6 bg-gray-50 rounded-md">
                  No regions saved yet
                </p>
              ) : (
                savedRegions.map((region) => (
                  <div
                    key={region.id}
                    className="flex items-center justify-between p-3 bg-gray-50 hover:bg-gray-100 rounded-md border border-gray-200 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">
                        {region.name}
                      </p>
                      <p className="text-xs text-gray-500">
                        {region.tileCount.toLocaleString()} tiles • {new Date(region.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex space-x-1 ml-2">
                      <button
                        onClick={() => zoomToRegion(region)}
                        className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-white rounded transition-colors"
                        title="Zoom to region"
                      >
                        <Map className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => deleteSavedRegion(region.id)}
                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-white rounded transition-colors"
                        title="Delete region"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Help/Info Section */}
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs text-gray-600 space-y-1">
            <div className="flex items-start space-x-2">
              <Code className="h-4 w-4 text-gray-400 mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-medium text-gray-700">How it works:</p>
                <p className="mt-1">1. Draw a region on the map above</p>
                <p>2. Give it a name and hit "Save & Cache"</p>
                <p>3. Tiles will download in the background</p>
                <p>4. View cached regions offline</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OfflineRegionSelector;
