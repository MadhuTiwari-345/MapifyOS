import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { initDB, getStorageStats } from './utils/offlineStorage';

// Initialize offline storage when app starts
const initOfflineFunctionality = async () => {
  try {
    // Initialize IndexedDB
    console.log('📦 Initializing offline storage...');
    await initDB();
    console.log('✅ IndexedDB initialized successfully');
    
    // Get initial storage stats
    const stats = await getStorageStats();
    console.log(`📊 Storage stats: ${stats.tileCount} tiles cached (${stats.totalSizeMB} MB)`);
    
    // Critical: Log cache control
    if (stats.tileCount === 0) {
      console.warn('⚠️ No tiles cached! To enable offline:');
      console.warn('1. Navigate the map while ONLINE');
      console.warn('2. Tiles will auto-cache as you pan/zoom');
      console.warn('3. Or use "Download" button to pre-cache a region');
      console.warn('4. Then turn off WiFi to test offline');
    } else {
      console.log('✅ Tiles cached! You can now test offline mode');
    }
  } catch (error) {
    console.warn('⚠️ Failed to initialize offline storage:', error);
  }
};

// Run offline initialization
initOfflineFunctionality();

// Register service worker for offline functionality
// Works in both production and development for testing
if ('serviceWorker' in navigator) {
  // One-time developer helper: if URL contains ?swfix=1, clear bad '/reverse' cache
  // and unregister service workers to force a clean install.
  async function runOneTimeSwFix() {
    try {
      const params = new URLSearchParams(window.location.search);
      if (!params.get('swfix')) return;

      console.log('[swfix] Running one-time service worker + cache cleanup');

      // Delete tile entry with tileKey '/reverse' from IndexedDB (if present)
      await new Promise((resolve) => {
        const req = indexedDB.open('MapifyTiles', 2);
        req.onsuccess = () => {
          try {
            const db = req.result;
            const tx = db.transaction('tiles', 'readwrite');
            const store = tx.objectStore('tiles');
            const del = store.delete('/reverse');
            del.onsuccess = () => {
              console.log('[swfix] Deleted /reverse entry from MapifyTiles (if it existed)');
              resolve();
            };
            del.onerror = () => {
              console.warn('[swfix] Could not delete /reverse (may not exist)');
              resolve();
            };
          } catch (e) {
            console.warn('[swfix] IndexedDB error:', e);
            resolve();
          }
        };
        req.onerror = () => {
          console.warn('[swfix] Failed to open MapifyTiles DB');
          resolve();
        };
      });

      // Unregister all service workers controlled for this origin
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        try {
          await reg.unregister();
          console.log('[swfix] Unregistered Service Worker:', reg.scope);
        } catch (e) {
          console.warn('[swfix] Failed to unregister SW:', e);
        }
      }

      // Reload page without the swfix param to avoid repeated runs
      params.delete('swfix');
      const newSearch = params.toString();
      const newUrl = window.location.origin + window.location.pathname + (newSearch ? ('?' + newSearch) : '');
      console.log('[swfix] Reloading page to install updated Service Worker');
      window.location.replace(newUrl);
    } catch (error) {
      console.warn('[swfix] Error during SW fix:', error);
    }
  }

  runOneTimeSwFix().catch(() => {});

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((registration) => {
        console.log('✅ Service Worker registered successfully:', registration.scope);
        console.log('📱 Offline map tile caching enabled');
        
        // Force update check immediately
        registration.update().then(() => {
          console.log('✅ Service Worker updated (if new version available)');
        }).catch(err => {
          console.warn('Service Worker update check failed:', err);
        });
        
        // Check for updates periodically
        setInterval(() => {
          registration.update().catch(err => {
            console.warn('Service Worker update check failed:', err);
          });
        }, 60000); // Check every minute during dev (every hour in production)
      })
      .catch((error) => {
        console.warn('⚠️ Service Worker registration failed:', error);
        console.log('📡 Offline tile caching will not be available');
      });
  });
} else {
  console.warn('⚠️ Browser does not support Service Workers - offline functionality unavailable');
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Expose a console helper to test reverse geocoding quickly:
// In DevTools Console: await window.testReverse(28.66, 77.09)
window.testReverse = async (lat, lng) => {
  try {
    const mod = await import('./utils/offlineApi');
    const res = await mod.getPlaceInfoOffline(lat, lng);
    console.log('[testReverse]', res);
    return res;
  } catch (e) {
    console.error('[testReverse] Error:', e);
    throw e;
  }
};
