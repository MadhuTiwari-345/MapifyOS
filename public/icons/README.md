# Leaflet Marker Icons

This directory should contain the Leaflet marker icon assets for offline support.

## Setup Instructions

To enable offline marker icons, add these three files to this directory:

1. **marker-icon.png** - Standard marker icon (24x41px)
2. **marker-icon-2x.png** - High-resolution marker icon (48x82px)
3. **marker-shadow.png** - Shadow for marker icon (41x41px)

### Option 1: Copy from node_modules (Recommended)

```bash
# From project root, run:
cp node_modules/leaflet/dist/images/marker-* public/icons/
```

### Option 2: Download from CDN

If you prefer to download manually:
- marker-icon.png: https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png
- marker-icon-2x.png: https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png
- marker-shadow.png: https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png

## Current Behavior

The MapView component is configured to use local icons first (`/icons/marker-*.png`), with automatic fallback to CDN URLs if local files are not available. This provides:

- ✅ **Offline Support**: Maps will display properly when offline and local icons exist
- ✅ **CDN Fallback**: If icons are missing, the CDN is used automatically
- ✅ **No Console Errors**: Setup suppresses 404 errors gracefully

## Verification

Once icons are in place:
1. Open the map offline at http://localhost:3000/map
2. Check browser console - no 404 errors for marker icons
3. Markers should display with proper icon imagery
