let tripId = '';
let journeyData = null;
let googleApiKey ='AIzaSyCrBybmFCJQbwQbs1pcD_THrkWCd7JcKrU';
let firebaseConfig = null;

// Map & Marker variables for Phase 1 (Driver to Patient Origin)
let mainMap = null;
let driverMarker = null;
let originMarker = null;
let activePolyline = null;
let mainFlowPolyline = null;
let mainFlowInterval = null;
let activeEncodedPolyline = '';
let activeDecodedPath = []; // Array of {lat, lng}

// Map & Marker variables for Phase 2 (Patient Origin to Hospital Destination)
let destMap = null;
let destDriverMarker = null;
let destHospitalMarker = null;
let destPolyline = null;
let destFlowPolyline = null;
let destFlowInterval = null;
let destEncodedPolyline = '';
let destDecodedPath = [];

// State variables
let currentPhase = 1; // 1 = Driver to Origin, 2 = Origin to Hospital
let driftCounter = 0;
let isSosJourney = false;
let lastKnownLocation = null;
let previousLocation = null;
let isRecalculating = false;
let userRating = 5;
let isMapVisible = false;
let adInterval = null;
let currentAdSlide = 0;

// Simulation variables (Local Fallback)
let simulationInterval = null;
let simRouteIndex = 0;
let isSimulationActive = false;

document.addEventListener('DOMContentLoaded', async () => {
  // Extract Trip ID from URL
  const urlParams = new URLSearchParams(window.location.search);
  tripId = urlParams.get('tripId');
  if (!tripId) {
    alert('No Trip ID provided. Redirecting to home.');
    window.location.href = '/';
    return;
  }

  // 1. Fetch Journey Data from MongoDB
  try {
    const journeyRes = await fetch(`/api/journeys/${tripId}`);
    if (!journeyRes.ok) {
      throw new Error('Journey not found');
    }
    journeyData = await journeyRes.json();
    document.getElementById('modal-dest-name').textContent = journeyData.destination.name;
    document.getElementById('modal-fare').textContent = `₹${journeyData.fare}`;
    
    // Check if it's an SOS journey
    isSosJourney = journeyData.fare === 0 && journeyData.destination && journeyData.destination.name === "Emergency Scene";
    if (isSosJourney) {
      // Hide the hospital details card completely
      const hospCard = document.querySelector('.hospital-detail-card');
      if (hospCard) {
        hospCard.style.setProperty('display', 'none', 'important');
      }
      
      // Update destination display text
      const destNameElements = document.querySelectorAll('.destination-name');
      destNameElements.forEach(el => {
        el.textContent = "Emergency Scene";
      });
      const sheetDestName = document.getElementById('sheet-dest-name');
      if (sheetDestName) {
        sheetDestName.textContent = "Emergency Scene";
      }
      const sheetDestAddress = document.getElementById('sheet-dest-address');
      if (sheetDestAddress) {
        sheetDestAddress.style.display = 'none';
      }
      
      // Update final modal text
      const modalText = document.querySelector('#confirm-journey-modal p');
      if (modalText) {
        modalText.innerHTML = 'The ambulance has arrived at your location.';
      }
    } else {
      // Set destination name on driver details sheet immediately
      const sheetDestName = document.getElementById('sheet-dest-name');
      if (sheetDestName) {
        sheetDestName.textContent = journeyData.destination.name;
      }
      const destNameElements = document.querySelectorAll('.destination-name');
      destNameElements.forEach(el => {
        el.textContent = journeyData.destination.name;
      });
      populateDestinationAddress();
    }
  } catch (error) {
    console.error('Error fetching journey data:', error);
    alert('Error loading journey details. Returning to home.');
    window.location.href = '/';
    return;
  }

  // 2. Fetch Config & Load Maps SDK
  try {
    const configRes = await fetch('/api/config');
    const config = await configRes.json();
    googleApiKey = config.googleMapsApiKey;
    firebaseConfig = null; //replace with config.firebase

    loadGoogleMapsScript(googleApiKey);
  } catch (error) {
    console.error('Error loading config:', error);
  }

  // 3. Setup UI Event Listeners
  setupTrackingUI();
});

let isOfflineMode = false;

function loadGoogleMapsScript(apiKey) {
  // Define callback globally so Maps SDK can find it
  window.initTrackingMaps = initTrackingMaps;

  const script = document.createElement('script');
  script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=marker,geometry&loading=async&callback=initTrackingMaps`;
  script.defer = true;
  script.async = true;

  let fallbackTriggered = false;
  const triggerFallback = () => {
    if (!fallbackTriggered) {
      fallbackTriggered = true;
      console.warn("Google Maps SDK failed to load in tracking. Initiating offline tracking fallback...");
      initOfflineTrackingFallback();
    }
  };

  script.onerror = () => {
    triggerFallback();
  };

  // 4 second timeout fallback
  setTimeout(() => {
    if (typeof google === 'undefined' || !google.maps) {
      triggerFallback();
    }
  }, 4000);

  document.head.appendChild(script);
}

// Global Maps classes (loaded asynchronously)
let MapClass, AdvancedMarkerElementClass, PinElementClass, PolylineClass, LatLngBoundsClass;

async function initTrackingMaps() {
  const { Map, Polyline, LatLngBounds } = await google.maps.importLibrary("maps");
  const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary("marker");
  
  MapClass = Map;
  PolylineClass = Polyline;
  LatLngBoundsClass = LatLngBounds;
  AdvancedMarkerElementClass = AdvancedMarkerElement;
  PinElementClass = PinElement;

  const mapEl = document.getElementById('map');
  const loadingEl = document.getElementById('loading-overlay');

  // Center Map around Patient's Origin
  const patientOrigin = { lat: journeyData.origin.lat, lng: journeyData.origin.lng };

  mainMap = new MapClass(mapEl, {
    center: patientOrigin,
    zoom: 15,
    mapId: 'e7c2ab5764d34734ad883ea9',
    disableDefaultUI: true
  });

  // Remove loading overlay
  if (loadingEl) loadingEl.style.display = 'none';

  // Setup Base Markers
  // User/Patient Location
  const patientPin = new PinElementClass({
    background: '#2196F3',
   borderColor: "#f7a64a",

    glyphColor: '#ffffff',
    glyphText: 'U'
  });
  originMarker = new AdvancedMarkerElementClass({
    map: mainMap,
    position: patientOrigin,
    title: 'Your Location',
    content: patientPin
  });

  // Calculate Driver starting position (e.g. 1.2km north-west of user location for demo)
  const driverStartLoc = {
    lat: patientOrigin.lat + 0.008,
    lng: patientOrigin.lng - 0.007
  };

  // Create 3D Driver Marker (Ambulance PNG)
  const img = document.createElement('img');
  img.src = 'media/ambulance.png';
  img.style.width = '60px';
  img.style.height = '60px';
  img.style.transformOrigin = 'center center';
  img.style.transform = 'translateY(30px)';

  driverMarker = new AdvancedMarkerElementClass({
    map: mainMap,
    position: driverStartLoc,
    title: 'Ambulance',
    content: img
  });

  // Request Path from Driver Start to Patient Origin (Phase 1 Route)
  await calculateAndDrawPhase1Route(driverStartLoc, patientOrigin);

  // Initialize tracking data listener
  initializeLiveTracking(driverStartLoc);

  // Populate destination address using Geocoding if needed
  populateDestinationAddress();
}

// Helper to construct trail animation icons
function buildTrailIcons(headOffset) {
  const icons = [];
  const TRAIL_LENGTH = 10;   // number of segments in trail
  const TRAIL_GAP    = 0.8;  // % gap between each segment (controls trail length)

  for (let i = 0; i < TRAIL_LENGTH; i++) {
    const segOffset = headOffset - i * TRAIL_GAP;
    if (segOffset < 0) continue;          

    const opacity = (TRAIL_LENGTH - i) / TRAIL_LENGTH; // 1.0 at head → 0.0 at tail
    const scale   = 4 - i * 0.25;                      // thicker at head, thinner at tail

    icons.push({
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        fillColor: "#152e71",
        fillOpacity: opacity,
        strokeWeight: 0,
        scale: Math.max(scale, 1)
      },
      offset: segOffset.toFixed(2) + "%",
      repeat: "0%"
    });
  }
  return icons;
}

// Phase 1 Route Calculations
async function calculateAndDrawPhase1Route(startLoc, endLoc) {
  try {
    const res = await fetch('/api/routes/recalculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: startLoc, destination: endLoc })
    });
    const data = await res.json();
    if (data && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      activeEncodedPolyline = route.polyline.encodedPolyline;
      
      // Decode with native Google Maps geometry library
      const decodedPoints = google.maps.geometry.encoding.decodePath(activeEncodedPolyline);
      activeDecodedPath = decodedPoints.map(p => ({ lat: p.lat(), lng: p.lng() }));

      // Set Map Polyline
      if (activePolyline) activePolyline.setMap(null);
      if (mainFlowPolyline) mainFlowPolyline.setMap(null);
      if (mainFlowInterval) clearInterval(mainFlowInterval);

      // Draw base route polyline
      activePolyline = new PolylineClass({
        path: activeDecodedPath,
        geodesic: true,
        strokeColor: '#3065a1',
        strokeOpacity: 0.35,
        strokeWeight: 6,
        map: mainMap
      });

      // Overlay polyline — transparent stroke, only icons show
      mainFlowPolyline = new PolylineClass({
        path: activeDecodedPath,
        geodesic: true,
        strokeOpacity: 0,
        map: mainMap,
        icons: buildTrailIcons(0)
      });

      // Animate dotted trail
      let head1 = 0, head2 = 33, head3 = 66;
      const SPEED = 0.8;

      mainFlowInterval = setInterval(() => {
        head1 = (head1 + SPEED) % 100;
        head2 = (head2 + SPEED) % 100;
        head3 = (head3 + SPEED) % 100;

        mainFlowPolyline.set("icons", [
          ...buildTrailIcons(head1),
          ...buildTrailIcons(head2),
          ...buildTrailIcons(head3)
        ]);
      }, 16);

      // Fit bounds
      const bounds = new google.maps.LatLngBounds();
      activeDecodedPath.forEach(p => bounds.extend(p));
      mainMap.fitBounds(bounds, 50);

      // Update ETA
      const durationSeconds = parseInt(route.duration.replace('s', ''));
      updateETADisplay(durationSeconds);
      
      const distanceText = (route.distanceMeters / 1000).toFixed(1) + ' KM';
      document.getElementById('distance-text').textContent = distanceText;
    }
  } catch (error) {
    console.error('Error drawing Phase 1 route:', error);
  }
}

// Connect to Firebase Realtime DB, or fall back to high-fidelity local simulator
function initializeLiveTracking(driverStartCoords) {
  const isFirebaseEnabled = firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL;
  
  if (isFirebaseEnabled) {
    try {
      firebase.initializeApp(firebaseConfig);
      const database = firebase.database();
      const tripRef = database.ref(`trips/${tripId}/location`);

      // Write initial simulated coordinates to DB if not present
      tripRef.set({
        lat: driverStartCoords.lat,
        lng: driverStartCoords.lng,
        timestamp: Date.now()
      });

      // Listen to DB updates
      tripRef.on('value', (snapshot) => {
        const val = snapshot.val();
        if (val && val.lat && val.lng) {
          handleLocationUpdate(val.lat, val.lng);
        }
      });
      console.log('Firebase Realtime Database Tracking initialized.');
    } catch (err) {
      console.error('Firebase DB failed to initialize, falling back to Local Simulation.', err);
      startLocalSimulation();
    }
  } else {
    // FALLBACK: Run local simulator directly in browser context
    console.log('No Firebase credentials found. Running High-Fidelity Local Simulation fallback.');
    startLocalSimulation();
  }
}

// Local simulation fallback
function startLocalSimulation() {
  if (isSimulationActive) return;
  isSimulationActive = true;
  simRouteIndex = 0;
  
  // Connect simulation loop
  // Tick every 10 seconds 
  // For better demo presentation, we also allow the driver simulator dashboard tab to command updates
  simulationInterval = setInterval(() => {
    simulateDriverStep();
  }, 10000);

  // Trigger first step immediately
  simulateDriverStep();

  // Listen to BroadcastChannel for updates from Simulator tab
  try {
    const channel = new BroadcastChannel(`ambulance_trip_${tripId}`);
    channel.onmessage = (event) => {
      const { type, lat, lng } = event.data;
      if (type === 'LOCATION_UPDATE') {
        handleLocationUpdate(lat, lng);
      }
    };
  } catch (e) {
    console.warn('BroadcastChannel not supported.', e);
  }
}

// Simulate driver advancing along the polyline path
function simulateDriverStep() {
  let targetPath = currentPhase === 1 ? activeDecodedPath : destDecodedPath;
  if (!targetPath || targetPath.length === 0) return;

  if (simRouteIndex >= targetPath.length) {
    // Reached current target
    if (currentPhase === 1) {
      // Driver arrived at patient origin!
      clearInterval(simulationInterval);
      isSimulationActive = false;
      
      if (isSosJourney) {
        // SOS Booking: Arrived at Emergency Scene! Show completion modal.
        document.getElementById('trip-alert-banner').classList.remove('hidden');
        document.getElementById('alert-message').textContent = 'Ambulance has arrived at the emergency scene!';
        handleLocationUpdate(journeyData.origin.lat, journeyData.origin.lng);
        setTimeout(() => {
          showJourneyConfirmation();
        }, 1000);
      } else {
        // Notify arrival and show button to enable Phase 2
        document.getElementById('trip-alert-banner').classList.remove('hidden');
        document.getElementById('alert-message').textContent = 'Ambulance has arrived! Patient is boarding.';
        document.getElementById('destination-tracking-control').classList.remove('hidden');
        
        // Pin driver directly to patient origin
        handleLocationUpdate(journeyData.origin.lat, journeyData.origin.lng);
      }
    } else {
      // Driver arrived at hospital destination!
      clearInterval(simulationInterval);
      isSimulationActive = false;
      handleLocationUpdate(journeyData.destination.lat, journeyData.destination.lng);
      
      // Journey completed popup
      showJourneyConfirmation();
    }
    return;
  }

  // Get current step coord
  const step = targetPath[simRouteIndex];
  handleLocationUpdate(step.lat, step.lng);
  
  // Advance index (skips a few coordinates if path is too dense, to simulate driving speed)
  simRouteIndex += Math.max(1, Math.floor(targetPath.length / 12)); 
}

// Handle coordinate updates (Firebase event or local simulator tick)
async function handleLocationUpdate(lat, lng) {
  const newLocation = { lat, lng };
  lastKnownLocation = newLocation;

  // Update active marker on the map
  if (isOfflineMode) {
    const driverG = document.getElementById('offline-driver-main');
    if (driverG) {
      const proj = projectLatLngToSVG(lat, lng);
      driverG.setAttribute('transform', `translate(${proj.x}, ${proj.y})`);
    }
  } else {
    // Both Phase 1 and Phase 2 share mainMap and driverMarker in this layout version
    if (driverMarker) {
      driverMarker.position = newLocation;
      if (previousLocation) {
        const bearing = getBearing(previousLocation.lat, previousLocation.lng, lat, lng);
        updateMarkerRotation(driverMarker, bearing);
      }
    }
    if (mainMap) mainMap.panTo(newLocation);
  }
  previousLocation = newLocation;

  // Calculate snap distance and check off-route drift
  const targetPath = currentPhase === 1 ? activeDecodedPath : destDecodedPath;

  if (targetPath && targetPath.length > 1 && !isRecalculating) {
    const minDistanceMeters = isOfflineMode ? 
      getDistanceToPolylineOffline(newLocation, targetPath) : 
      getDistanceToPolyline(newLocation, targetPath);
    console.log(`Driver distance to polyline: ${minDistanceMeters.toFixed(1)} meters.`);

    // Update Distance panel metric
    const targetEndpoint = currentPhase === 1 ? journeyData.origin : journeyData.destination;
    const distanceToTarget = isOfflineMode ?
      calculateDistance(lat, lng, targetEndpoint.lat, targetEndpoint.lng) * 1000 :
      google.maps.geometry.spherical.computeDistanceBetween(
        new google.maps.LatLng(lat, lng),
        new google.maps.LatLng(targetEndpoint.lat, targetEndpoint.lng)
      );
    document.getElementById('distance-text').textContent = (distanceToTarget / 1000).toFixed(1) + ' KM';

    // Update ETA timer
    const speedMps = 11.1; // ~40km/hr average speed
    const durationSeconds = Math.max(10, Math.round(distanceToTarget / speedMps));
    updateETADisplay(durationSeconds);

    // DRIFT/OFF-ROUTE DETECTION
    if (minDistanceMeters > 30) {
      driftCounter++;
      console.warn(`Drift detected! Counter: ${driftCounter}/2`);
      
      // Trigger Warning alert on screen
      document.getElementById('trip-alert-banner').classList.remove('hidden');
      document.getElementById('alert-message').textContent = `⚠️ Driver is drifting off-route (${minDistanceMeters.toFixed(0)}m).`;

      if (driftCounter >= 2) {
        console.log('Driver is OFF-ROUTE. Recalculating route...');
        isRecalculating = true;
        driftCounter = 0;
        document.getElementById('alert-message').textContent = `🔄 Recalculating route and ETA...`;
        
        await triggerRouteRecalculation(newLocation);
      }
    } else {
      driftCounter = 0; // reset
      if (document.getElementById('trip-alert-banner').classList.contains('hidden') === false) {
        document.getElementById('trip-alert-banner').classList.add('hidden');
      }
    }
  }
}

// Snapping algorithm: Calculates minimum perpendicular distance from coordinate to polyline path
function getDistanceToPolyline(point, path) {
  let minDistance = Infinity;

  const latLngPoint = new google.maps.LatLng(point.lat, point.lng);

  for (let i = 0; i < path.length - 1; i++) {
    const p1 = new google.maps.LatLng(path[i].lat, path[i].lng);
    const p2 = new google.maps.LatLng(path[i+1].lat, path[i+1].lng);

    // Calculate distance of point to segment p1-p2
    const d = getDistanceToSegment(latLngPoint, p1, p2);
    if (d < minDistance) {
      minDistance = d;
    }
  }
  return minDistance;
}

// Distance from point to segment
function getDistanceToSegment(p, a, b) {
  const spherical = google.maps.geometry.spherical;
  
  // Calculate distances
  const dAB = spherical.computeDistanceBetween(a, b);
  const dAP = spherical.computeDistanceBetween(a, p);
  const dBP = spherical.computeDistanceBetween(b, p);

  // If segment is a single point
  if (dAB < 0.1) return dAP;

  // Check if projection falls outside segment endpoints
  // projection of AP onto AB: cos(theta) * dAP
  // Using law of cosines to find angle PAB
  const cosPAB = (dAP*dAP + dAB*dAB - dBP*dBP) / (2 * dAP * dAB);
  
  if (cosPAB < 0) {
    // Closer to endpoint A
    return dAP;
  }
  
  const cosPBA = (dBP*dBP + dAB*dAB - dAP*dAP) / (2 * dBP * dAB);
  if (cosPBA < 0) {
    // Closer to endpoint B
    return dBP;
  }

  // Perpendicular distance = sin(theta) * dAP
  const sinPAB = Math.sqrt(1 - cosPAB * cosPAB);
  return dAP * sinPAB;
}

// Recalculate route using backend api proxy
async function triggerRouteRecalculation(currentLoc) {
  try {
    const targetEndpoint = currentPhase === 1 ? journeyData.origin : journeyData.destination;
    
    if (isOfflineMode) {
      throw new Error("Offline Mode Recalculation Triggered");
    }

    const res = await fetch('/api/routes/recalculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: currentLoc, destination: targetEndpoint })
    });
    
    const data = await res.json();
    if (data && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      const encoded = route.polyline.encodedPolyline;
      const decodedPoints = google.maps.geometry.encoding.decodePath(encoded);
      const decodedPath = decodedPoints.map(p => ({ lat: p.lat(), lng: p.lng() }));

      if (currentPhase === 1) {
        activeEncodedPolyline = encoded;
        activeDecodedPath = decodedPath;
        if (activePolyline) activePolyline.setMap(null);
        if (mainFlowPolyline) mainFlowPolyline.setMap(null);
        if (mainFlowInterval) clearInterval(mainFlowInterval);

        activePolyline = new PolylineClass({
          path: activeDecodedPath,
          geodesic: true,
          strokeColor: '#3065a1',
          strokeOpacity: 0.35,
          strokeWeight: 6,
          map: mainMap
        });

        mainFlowPolyline = new PolylineClass({
          path: activeDecodedPath,
          geodesic: true,
          strokeOpacity: 0,
          map: mainMap,
          icons: buildTrailIcons(0)
        });

        let head1 = 0, head2 = 33, head3 = 66;
        mainFlowInterval = setInterval(() => {
          head1 = (head1 + 0.8) % 100;
          head2 = (head2 + 0.8) % 100;
          head3 = (head3 + 0.8) % 100;
          mainFlowPolyline.set("icons", [
            ...buildTrailIcons(head1),
            ...buildTrailIcons(head2),
            ...buildTrailIcons(head3)
          ]);
        }, 16);
      } else {
        destEncodedPolyline = encoded;
        destDecodedPath = decodedPath;
        if (destPolyline) destPolyline.setMap(null);
        if (destFlowPolyline) destFlowPolyline.setMap(null);
        if (destFlowInterval) clearInterval(destFlowInterval);

        destPolyline = new PolylineClass({
          path: destDecodedPath,
          geodesic: true,
          strokeColor: '#3065a1',
          strokeOpacity: 0.35,
          strokeWeight: 6,
          map: mainMap
        });

        destFlowPolyline = new PolylineClass({
          path: destDecodedPath,
          geodesic: true,
          strokeOpacity: 0,
          map: mainMap,
          icons: buildTrailIcons(0)
        });

        let head1 = 0, head2 = 33, head3 = 66;
        destFlowInterval = setInterval(() => {
          head1 = (head1 + 0.8) % 100;
          head2 = (head2 + 0.8) % 100;
          head3 = (head3 + 0.8) % 100;
          destFlowPolyline.set("icons", [
            ...buildTrailIcons(head1),
            ...buildTrailIcons(head2),
            ...buildTrailIcons(head3)
          ]);
        }, 16);
      }

      // Update ETA details
      const durationSeconds = parseInt(route.duration.replace('s', ''));
      updateETADisplay(durationSeconds);
      
      const distanceText = (route.distanceMeters / 1000).toFixed(1) + ' KM';
      document.getElementById('distance-text').textContent = distanceText;

      document.getElementById('trip-alert-banner').classList.remove('hidden');
      document.getElementById('alert-message').textContent = '✅ New route calculated successfully!';
      setTimeout(() => {
        document.getElementById('trip-alert-banner').classList.add('hidden');
      }, 3000);
    }
  } catch (err) {
    console.warn('Recalculation failed or bypassed (offline). Generating offline recalculation route:', err);
    const targetEndpoint = currentPhase === 1 ? journeyData.origin : journeyData.destination;
    const newPath = generateOfflineMockPath(currentLoc, targetEndpoint, 12);
    
    if (currentPhase === 1) {
      activeDecodedPath = newPath;
      drawOfflineRoute(activeDecodedPath, 'main');
    } else {
      destDecodedPath = newPath;
      drawOfflineRoute(destDecodedPath, 'main');
    }

    // Update ETA details offline
    const distanceKm = calculateDistance(currentLoc.lat, currentLoc.lng, targetEndpoint.lat, targetEndpoint.lng);
    const speedMps = 11.1;
    const durationSeconds = Math.max(10, Math.round((distanceKm * 1000) / speedMps));
    updateETADisplay(durationSeconds);
    
    document.getElementById('distance-text').textContent = distanceKm.toFixed(1) + ' KM';

    document.getElementById('trip-alert-banner').classList.remove('hidden');
    document.getElementById('alert-message').textContent = '✅ New route calculated offline!';
    setTimeout(() => {
      document.getElementById('trip-alert-banner').classList.add('hidden');
    }, 3000);
  } finally {
    isRecalculating = false;
    simRouteIndex = 0;
  }
}

// Phase 2: Start Tracking from Patient Origin to Hospital Destination
async function startPhase2Tracking() {
  currentPhase = 2;
  simRouteIndex = 0;
  isMapVisible = false;

  // Hide the phase 2 boarding trigger prompt
  document.getElementById('destination-tracking-control').classList.add('hidden');

  // Hide cancel booking container (as Phase 2 has started)
  const cancelBookingContainer = document.getElementById('cancel-booking-container');
  if (cancelBookingContainer) {
    cancelBookingContainer.classList.add('hidden');
  }

  // Show map toggle control
  document.getElementById('map-toggle-control').classList.remove('hidden');

  // By default, hide main map container and show ads container
  const mainMapContainer = document.querySelector('.map-container');
  if (mainMapContainer) {
    mainMapContainer.classList.add('hidden');
  }
  const adsContainer = document.getElementById('ads-container');
  if (adsContainer) {
    adsContainer.classList.remove('hidden');
  }

  // Start ad carousel rotation
  startAdCarousel();

  // Set the toggle button text to "Show Map" and make it blue
  const btnToggleMap = document.getElementById('btn-toggle-map');
  if (btnToggleMap) {
    btnToggleMap.textContent = 'Show Map';
    btnToggleMap.style.backgroundColor = 'var(--primary-color)';
  }

  // Clear Phase 1 route polylines and animations
  if (activePolyline) activePolyline.setMap(null);
  if (mainFlowPolyline) mainFlowPolyline.setMap(null);
  if (mainFlowInterval) clearInterval(mainFlowInterval);
  if (simulationInterval) clearInterval(simulationInterval);
  isSimulationActive = false;

  // Stop Firebase listener from Phase 1 if any
  if (firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL) {
    try {
      const database = firebase.database();
      const tripRef = database.ref(`trips/${tripId}/location`);
      tripRef.off('value');
    } catch (e) {
      console.warn("Could not turn off Firebase listener:", e);
    }
  }

  // Alert
  document.getElementById('trip-alert-banner').classList.remove('hidden');
  document.getElementById('alert-message').textContent = 'Tracking paused.';
  setTimeout(() => {
    document.getElementById('trip-alert-banner').classList.add('hidden');
  }, 4000);
}

// Medical Ads Carousel Control Helpers
function startAdCarousel() {
  if (adInterval) clearInterval(adInterval);
  const slides = document.querySelectorAll('.ad-slide');
  const dots = document.querySelectorAll('.carousel-dots .dot');
  if (slides.length === 0) return;

  const showNextSlide = () => {
    slides[currentAdSlide].classList.remove('active');
    dots[currentAdSlide].classList.remove('active');
    currentAdSlide = (currentAdSlide + 1) % slides.length;
    slides[currentAdSlide].classList.add('active');
    dots[currentAdSlide].classList.add('active');
  };

  adInterval = setInterval(showNextSlide, 4000);

  // Bind dot click events once
  dots.forEach((dot, idx) => {
    if (!dot.dataset.listenerSet) {
      dot.dataset.listenerSet = "true";
      dot.addEventListener('click', () => {
        clearInterval(adInterval);
        slides[currentAdSlide].classList.remove('active');
        dots[currentAdSlide].classList.remove('active');
        currentAdSlide = idx;
        slides[currentAdSlide].classList.add('active');
        dots[currentAdSlide].classList.add('active');
        adInterval = setInterval(showNextSlide, 4000);
      });
    }
  });
}

function stopAdCarousel() {
  if (adInterval) {
    clearInterval(adInterval);
    adInterval = null;
  }
}

// Local simulation helper for Phase 2
function startLocalPhase2Simulation() {
  isSimulationActive = true;
  if (simulationInterval) clearInterval(simulationInterval);
  simulationInterval = setInterval(() => {
    simulateDriverStep();
  }, 10000);
  simulateDriverStep();
}

// Helper to calculate and draw Phase 2 route dynamically
async function loadAndDrawPhase2Route(originCoords) {
  // Clear any existing Phase 2 polylines/markers first
  if (destPolyline) {
    destPolyline.setMap(null);
    destPolyline = null;
  }
  if (destFlowPolyline) {
    destFlowPolyline.setMap(null);
    destFlowPolyline = null;
  }
  if (destFlowInterval) {
    clearInterval(destFlowInterval);
    destFlowInterval = null;
  }
  if (destHospitalMarker) {
    destHospitalMarker.map = null;
    destHospitalMarker = null;
  }

  const patientOrigin = originCoords;
  const hospitalDest = { lat: journeyData.destination.lat, lng: journeyData.destination.lng };

  if (isOfflineMode) {
    destDecodedPath = generateOfflineMockPath(patientOrigin, hospitalDest, 20);
    
    // Clear Phase 1 SVG lines if any
    const routeLineMain = document.getElementById('offline-route-line-main');
    const flowLineMain = document.getElementById('offline-flow-line-main');
    if (routeLineMain) routeLineMain.style.display = 'none';
    if (flowLineMain) flowLineMain.style.display = 'none';

    // Draw Phase 2 route on main SVG
    drawOfflineRoute(destDecodedPath, 'main');

    // Show hospital marker on main SVG
    const hospG = document.getElementById('offline-hospital-main');
    if (hospG) {
      const pHosp = projectLatLngToSVG(hospitalDest.lat, hospitalDest.lng);
      hospG.setAttribute('transform', `translate(${pHosp.x}, ${pHosp.y})`);
      hospG.style.display = 'block';
    }
  } else {
    // Show spinner overlay inside map during API call
    const loadingOverlay = document.getElementById('loading-overlay');
    if (loadingOverlay) {
      loadingOverlay.classList.remove('hidden');
    }

    try {
      const res = await fetch('/api/routes/recalculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: patientOrigin, destination: hospitalDest })
      });
      const data = await res.json();
      if (data && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        destEncodedPolyline = route.polyline.encodedPolyline;
        const decodedPoints = google.maps.geometry.encoding.decodePath(destEncodedPolyline);
        destDecodedPath = decodedPoints.map(p => ({ lat: p.lat(), lng: p.lng() }));
      }
    } catch (error) {
      console.error('Error calculating Phase 2 route:', error);
    } finally {
      if (loadingOverlay) {
        loadingOverlay.classList.add('hidden');
      }
    }

    const icon = document.createElement("img");
  icon.src = "media/download (1).gif";
  icon.style.width = "26px";
  icon.style.height = "26px";
    // Add Hospital marker to mainMap
    if (typeof PinElementClass !== 'undefined' && typeof AdvancedMarkerElementClass !== 'undefined') {
      const hospPin = new PinElementClass({
        background: '#B3E5FC',
        borderColor: '#f7a64a',
        glyph: icon
      });
      destHospitalMarker = new AdvancedMarkerElementClass({
        map: mainMap,
        position: hospitalDest,
        title: journeyData.destination.name,
        content: hospPin
      });
    }

    // Draw base route polyline on mainMap
    if (destDecodedPath && destDecodedPath.length > 0) {
      destPolyline = new PolylineClass({
        path: destDecodedPath,
        geodesic: true,
        strokeColor: '#3065a1',
        strokeOpacity: 0.35,
        strokeWeight: 6,
        map: mainMap
      });

      // Overlay polyline — transparent stroke, only icons show
      destFlowPolyline = new PolylineClass({
        path: destDecodedPath,
        geodesic: true,
        strokeOpacity: 0,
        map: mainMap,
        icons: buildTrailIcons(0)
      });

      // Animate dotted trail
      let head1 = 0, head2 = 33, head3 = 66;
      const SPEED = 0.8;

      destFlowInterval = setInterval(() => {
        head1 = (head1 + SPEED) % 100;
        head2 = (head2 + SPEED) % 100;
        head3 = (head3 + SPEED) % 100;

        destFlowPolyline.set("icons", [
          ...buildTrailIcons(head1),
          ...buildTrailIcons(head2),
          ...buildTrailIcons(head3)
        ]);
      }, 16);

      // Fit bounds
      const bounds = new google.maps.LatLngBounds();
      destDecodedPath.forEach(p => bounds.extend(p));
      mainMap.fitBounds(bounds, 50);
    }
  }
}


// On-demand Map toggle and initialization logic
let destMapInitialized = false;

async function toggleDestinationMap() {
  const mainMapContainer = document.querySelector('.map-container');
  const adsContainer = document.getElementById('ads-container');
  const btnToggleMap = document.getElementById('btn-toggle-map');
  if (!mainMapContainer || !btnToggleMap || !adsContainer) return;

  isMapVisible = !isMapVisible;

  if (isMapVisible) {
    // Show Map, Hide Ads
    adsContainer.classList.add('hidden');
    stopAdCarousel();

    mainMapContainer.classList.remove('hidden');
    btnToggleMap.textContent = 'Hide Map';
    btnToggleMap.style.backgroundColor = '#ef4444'; // Red

    // Alert
    document.getElementById('trip-alert-banner').classList.remove('hidden');
    document.getElementById('alert-message').textContent = 'Recalculating fresh route to hospital...';

    // Trigger map resize
    if (!isOfflineMode && mainMap) {
      google.maps.event.trigger(mainMap, 'resize');
    }

    // Dynamic Route Fetch & Draw from current location
    const freshOrigin = lastKnownLocation || { lat: journeyData.origin.lat, lng: journeyData.origin.lng };
    await loadAndDrawPhase2Route(freshOrigin);

    document.getElementById('alert-message').textContent = 'Live tracking active!';
    setTimeout(() => {
      document.getElementById('trip-alert-banner').classList.add('hidden');
    }, 3000);

    // Resume tracking & simulation
    if (firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL) {
      try {
        const database = firebase.database();
        const tripRef = database.ref(`trips/${tripId}/location`);

        // Set initial location
        tripRef.set({
          lat: freshOrigin.lat,
          lng: freshOrigin.lng,
          timestamp: Date.now()
        });

        // Listen for database updates
        tripRef.on('value', (snapshot) => {
          const val = snapshot.val();
          if (val && val.lat && val.lng) {
            handleLocationUpdate(val.lat, val.lng);
          }
        });
        console.log('Firebase tracking resumed.');
      } catch (err) {
        console.error('Firebase DB tracking failed to resume:', err);
        startLocalPhase2Simulation();
      }
    } else {
      startLocalPhase2Simulation();
    }
  } else {
    // Hide Map, Show Ads
    mainMapContainer.classList.add('hidden');
    adsContainer.classList.remove('hidden');
    startAdCarousel();

    btnToggleMap.textContent = 'Show Map';
    btnToggleMap.style.backgroundColor = 'var(--primary-color)'; // Blue

    // Pause tracking & simulation
    if (simulationInterval) {
      clearInterval(simulationInterval);
      simulationInterval = null;
    }
    isSimulationActive = false;

    // Disconnect Firebase listener
    if (firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL) {
      try {
        const database = firebase.database();
        const tripRef = database.ref(`trips/${tripId}/location`);
        tripRef.off('value');
      } catch (e) {
        console.warn("Could not turn off Firebase listener:", e);
      }
    }

    // Clear polylines and animations from map to release resources and stay clean
    if (destPolyline) {
      destPolyline.setMap(null);
      destPolyline = null;
    }
    if (destFlowPolyline) {
      destFlowPolyline.setMap(null);
      destFlowPolyline = null;
    }
    if (destFlowInterval) {
      clearInterval(destFlowInterval);
      destFlowInterval = null;
    }

    document.getElementById('trip-alert-banner').classList.remove('hidden');
    document.getElementById('alert-message').textContent = 'Live map tracking paused (Map hidden to save cost).';
    setTimeout(() => {
      document.getElementById('trip-alert-banner').classList.add('hidden');
    }, 3000);
  }
}

function initializeDestinationMap() {
  if (destMapInitialized) return;

  const destMapEl = document.getElementById('dest-map');
  const patientOrigin = { lat: journeyData.origin.lat, lng: journeyData.origin.lng };
  const hospitalDest = { lat: journeyData.destination.lat, lng: journeyData.destination.lng };

  if (isOfflineMode) {
    renderOfflineDestSVGMap();
    drawOfflineRoute(destDecodedPath, 'dest');
    
    // Position driver offline SVG marker
    const driverG = document.getElementById('offline-driver-dest');
    if (driverG && lastKnownLocation) {
      const proj = projectLatLngToSVG(lastKnownLocation.lat, lastKnownLocation.lng);
      driverG.setAttribute('transform', `translate(${proj.x}, ${proj.y})`);
    }
  } else {
    destMap = new MapClass(destMapEl, {
      center: lastKnownLocation || patientOrigin,
      zoom: 14,
      mapId: 'e7c2ab5764d34734ad883ea9',
      disableDefaultUI: true
    });


    const icon = document.createElement("img");
  icon.src = "media/download (1).gif";
  icon.style.width = "26px";
  icon.style.height = "26px";
    // Add Hospital marker to destMap
    const hospPin = new PinElementClass({
      background: '#B3E5FC',
      borderColor: '#f7a64a',
      glyph: icon,
    });
    destHospitalMarker = new AdvancedMarkerElementClass({
      map: destMap,
      position: hospitalDest,
      title: journeyData.destination.name,
      content: hospPin
    });

    // Add Ambulance marker to destMap
    const img2 = document.createElement('img');
    img2.src = 'media/ambulance.png';
    img2.style.width = '60px';
    img2.style.height = '60px';
    img2.style.transformOrigin = 'center center';
    img2.style.transform = 'translateY(30px)';

    destDriverMarker = new AdvancedMarkerElementClass({
      map: destMap,
      position: lastKnownLocation || patientOrigin,
      title: 'Ambulance',
      content: img2
    });

    // Draw base route polyline
    if (destDecodedPath && destDecodedPath.length > 0) {
      destPolyline = new PolylineClass({
        path: destDecodedPath,
        geodesic: true,
        strokeColor: '#3065a1',
        strokeOpacity: 0.35,
        strokeWeight: 6,
        map: destMap
      });

      // Overlay polyline — transparent stroke, only icons show
      destFlowPolyline = new PolylineClass({
        path: destDecodedPath,
        geodesic: true,
        strokeOpacity: 0,
        map: destMap,
        icons: buildTrailIcons(0)
      });

      // Animate dotted trail
      let head1 = 0, head2 = 33, head3 = 66;
      const SPEED = 0.8;

      destFlowInterval = setInterval(() => {
        head1 = (head1 + SPEED) % 100;
        head2 = (head2 + SPEED) % 100;
        head3 = (head3 + SPEED) % 100;

        destFlowPolyline.set("icons", [
          ...buildTrailIcons(head1),
          ...buildTrailIcons(head2),
          ...buildTrailIcons(head3)
        ]);
      }, 16);

      // Fit bounds
      const bounds = new google.maps.LatLngBounds();
      destDecodedPath.forEach(p => bounds.extend(p));
      destMap.fitBounds(bounds, 40);
    }
  }

  destMapInitialized = true;
}

// Cancel tracking button logic (simply hides map panel, keeping journey active)
function cancelDestinationTracking() {
  const mainMapContainer = document.querySelector('.map-container');
  const btnToggleMap = document.getElementById('btn-toggle-map');
  if (mainMapContainer) {
    mainMapContainer.classList.add('hidden');
  }
  if (btnToggleMap) {
    btnToggleMap.textContent = 'Show Map';
    btnToggleMap.style.backgroundColor = 'var(--primary-color)';
  }
  
  document.getElementById('trip-alert-banner').classList.remove('hidden');
  document.getElementById('alert-message').textContent = 'Live map tracking hidden. Journey is still active.';
  setTimeout(() => {
    document.getElementById('trip-alert-banner').classList.add('hidden');
  }, 3000);
}

// Display journey completed confirmation modal
function showJourneyConfirmation() {
  const modal = document.getElementById('confirm-journey-modal');
  modal.classList.remove('hidden');
}

// Save Journey and display final JSON output
async function finalizeJourney() {
  // Update journey in MongoDB
  try {
    const res = await fetch(`/api/journeys/${tripId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'completed',
        rating: userRating
      })
    });
    
    if (res.ok) {
      const updatedJourney = await res.json();
      
      // Open JSON Summary Overlay
      document.getElementById('confirm-journey-modal').classList.add('hidden');
      const summaryOverlay = document.getElementById('journey-summary-overlay');
      summaryOverlay.classList.remove('hidden');
      
      //  print JSON
      document.getElementById('journey-json-output').textContent = JSON.stringify(updatedJourney, null, 2);
    }
  } catch (err) {
    console.error('Error finalising journey:', err);
    alert('Failed to save ratings to MongoDB.');
  }
}

// ETA formatting helper
function updateETADisplay(durationSeconds) {
  const minutes = Math.ceil(durationSeconds / 60);
  document.getElementById('eta-text').textContent = `${minutes} min`;
}

// UI Setup & Bindings
function setupTrackingUI() {
  // Re-center button
  document.getElementById('re-center-btn').addEventListener('click', () => {
    if (mainMap && lastKnownLocation) {
      mainMap.panTo(lastKnownLocation);
      mainMap.setZoom(16);
    }
  });

  // Track to hospital button (Phase 2 trigger)
  document.getElementById('track-to-hospital-btn').addEventListener('click', startPhase2Tracking);

  // Cancel tracking button
  const cancelBtn = document.getElementById('cancel-dest-tracking-btn');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', cancelDestinationTracking);
  }

  // Toggle destination map button
  document.getElementById('btn-toggle-map').addEventListener('click', toggleDestinationMap);

  // Stars rating logic in modal
  const stars = document.querySelectorAll('.modal-star');
  stars.forEach(star => {
    star.addEventListener('click', () => {
      userRating = parseInt(star.getAttribute('data-rating'));
      
      // Update star coloring
      stars.forEach(s => {
        const r = parseInt(s.getAttribute('data-rating'));
        if (r <= userRating) {
          s.classList.add('active');
        } else {
          s.classList.remove('active');
        }
      });
    });
  });

  // Set default 5 star rating coloring
  stars.forEach(s => s.classList.add('active'));

  // Confirm close button
  document.getElementById('confirm-close-btn').addEventListener('click', finalizeJourney);
}

// Fetch destination hospital address from chikitsa.json or Google Geocoder
async function populateDestinationAddress() {
  if (!journeyData || !journeyData.destination) return;
  const destName = journeyData.destination.name;
  const destCoords = { lat: journeyData.destination.lat, lng: journeyData.destination.lng };
  const destAddressEl = document.getElementById('sheet-dest-address');
  if (!destAddressEl) return;

  // 1. Try local hospitals from chikitsa.json first
  try {
    const res = await fetch('/api/hospitals');
    if (res.ok) {
      const hospitals = await res.json();
      const match = hospitals.find(h => 
        h.name.toLowerCase() === destName.toLowerCase() || 
        (Math.abs(h.latitude - destCoords.lat) < 0.0001 && Math.abs(h.longitude - destCoords.lng) < 0.0001)
      );
      if (match && match.address) {
        destAddressEl.textContent = match.address;
        return;
      }
    }
  } catch (e) {
    console.error('Error fetching hospitals for address lookup:', e);
  }

  // 2. Fallback to Google Geocoding API if online
  if (!isOfflineMode && typeof google !== 'undefined' && google.maps && google.maps.importLibrary) {
    try {
      const { Geocoder } = await google.maps.importLibrary("geocoding");
      const geocoder = new Geocoder();
      const response = await geocoder.geocode({ location: destCoords });
      if (response.results && response.results[0]) {
        destAddressEl.textContent = response.results[0].formatted_address;
        return;
      } else {
        throw new Error('No results from Google Geocoder');
      }
    } catch (err) {
      console.warn('Reverse geocoding destination with Google failed, trying Nominatim fallback:', err);
    }
  }

  // 2.5. Fallback to OpenStreetMap Nominatim API
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${destCoords.lat}&lon=${destCoords.lng}&format=json&accept-language=en`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.display_name) {
        destAddressEl.textContent = data.display_name;
        return;
      }
    }
  } catch (osmErr) {
    console.error('Nominatim reverse geocoding fallback failed:', osmErr);
  }

  // 3. Fallback text
  destAddressEl.textContent = 'Patna, Bihar';
}

// ==========================================
// OFFLINE FALLBACK IMPLEMENTATION
// ==========================================

const OFFLINE_BOUNDS = {
  minLat: 25.55,
  maxLat: 25.65,
  minLng: 85.00,
  maxLng: 85.20
};

function projectLatLngToSVG(lat, lng) {
  const x = ((lng - OFFLINE_BOUNDS.minLng) / (OFFLINE_BOUNDS.maxLng - OFFLINE_BOUNDS.minLng)) * 800;
  const y = 600 - ((lat - OFFLINE_BOUNDS.minLat) / (OFFLINE_BOUNDS.maxLat - OFFLINE_BOUNDS.minLat)) * 600;
  return { x, y };
}

function generateOfflineMockPath(start, end, steps = 15) {
  const path = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    path.push({
      lat: start.lat + (end.lat - start.lat) * t,
      lng: start.lng + (end.lng - start.lng) * t
    });
  }
  return path;
}

function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function renderOfflineTrackingSVGMap() {
  const mapElement = document.getElementById('map');
  const svgHtml = `
    <div style="position: relative; width: 100%; height: 100%; background: #0f172a; overflow: hidden;">
      <svg id="offline-svg-main" width="100%" height="100%" viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" style="display: block;">
        <defs>
          <pattern id="street-grid" width="100" height="100" patternUnits="userSpaceOnUse">
            <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#1e293b" stroke-width="4"/>
            <path d="M 0 0 L 100 100" fill="none" stroke="#1e293b" stroke-width="1.5" opacity="0.3"/>
          </pattern>
        </defs>
        
        <rect width="100%" height="100%" fill="url(#street-grid)"/>
        
        <rect x="80" y="320" width="160" height="120" rx="12" fill="#065f46" opacity="0.4"/>
        <text x="160" y="385" font-family="'Outfit', sans-serif" font-size="14" fill="#34d399" text-anchor="middle" font-weight="600">Eco Park (Offline)</text>
        
        <path d="M -50 120 Q 250 80 500 150 T 850 100" fill="none" stroke="#0c4a6e" stroke-width="50" stroke-linecap="round" opacity="0.5"/>
        <text x="500" y="140" font-family="'Outfit', sans-serif" font-size="14" fill="#38bdf8" font-weight="600" transform="rotate(5 500 140)">Ganges River</text>

        <line x1="0" y1="280" x2="800" y2="280" stroke="#1e293b" stroke-width="18"/>
        <line x1="0" y1="280" x2="800" y2="280" stroke="#334155" stroke-dasharray="8, 8" stroke-width="2"/>
        
        <line x1="450" y1="0" x2="450" y2="600" stroke="#1e293b" stroke-width="18"/>
        <line x1="450" y1="0" x2="450" y2="600" stroke="#334155" stroke-dasharray="8, 8" stroke-width="2"/>

        <line x1="150" y1="0" x2="150" y2="600" stroke="#1e293b" stroke-width="12"/>
        <line x1="650" y1="0" x2="650" y2="600" stroke="#1e293b" stroke-width="12"/>

        <path id="offline-route-line-main" d="" fill="none" stroke="#3b82f6" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.4" style="display: none;"/>
        <path id="offline-flow-line-main" d="" fill="none" stroke="#60a5fa" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="10, 15" style="display: none; animation: offline-dash 2.5s linear infinite;"/>

        <g id="offline-origin-main" transform="translate(0, 0)" style="display: none;">
          <circle r="14" fill="#2196F3" stroke="#ffffff" stroke-width="3"/>
          <text y="4" font-family="system-ui" font-size="12" font-weight="bold" fill="#ffffff" text-anchor="middle">U</text>
        </g>

        <g id="offline-driver-main" transform="translate(0, 0)" style="display: none;">
          <circle r="16" fill="#ef4444" stroke="#ffffff" stroke-width="3"/>
          <text y="5" font-family="system-ui" font-size="14" fill="#ffffff" text-anchor="middle">🚑</text>
        </g>

        <g id="offline-hospital-main" transform="translate(0, 0)" style="display: none;">
          <circle r="16" fill="#ef4444" stroke="#ffffff" stroke-width="3"/>
          <text y="5" font-family="system-ui" font-size="12" fill="#ffffff" text-anchor="middle">🏥</text>
        </g>
      </svg>
      <style>
        @keyframes offline-dash {
          to {
            stroke-dashoffset: -100;
          }
        }
      </style>
      <div style="position: absolute; top: 12px; right: 12px; background: rgba(15, 23, 42, 0.85); color: #f43f5e; padding: 6px 12px; border-radius: 20px; font-size: 11px; font-weight: bold; border: 1px solid rgba(244, 63, 94, 0.3); display: flex; align-items: center; gap: 6px; box-shadow: 0 4px 6px rgba(0,0,0,0.2);">
        <span style="display: inline-block; width: 8px; height: 8px; background: #f43f5e; border-radius: 50%; animation: pulse-offline 1.5s infinite;"></span>
        OFFLINE TRACKING MODE
      </div>
      <style>
        @keyframes pulse-offline {
          0% { transform: scale(0.95); opacity: 0.5; }
          50% { transform: scale(1.2); opacity: 1; }
          100% { transform: scale(0.95); opacity: 0.5; }
        }
      </style>
    </div>
  `;
  mapElement.innerHTML = svgHtml;
}

function renderOfflineDestSVGMap() {
  const mapElement = document.getElementById('dest-map');
  const svgHtml = `
    <div style="position: relative; width: 100%; height: 100%; background: #0f172a; overflow: hidden;">
      <svg id="offline-svg-dest" width="100%" height="100%" viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" style="display: block;">
        <defs>
          <pattern id="street-grid" width="100" height="100" patternUnits="userSpaceOnUse">
            <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#1e293b" stroke-width="4"/>
            <path d="M 0 0 L 100 100" fill="none" stroke="#1e293b" stroke-width="1.5" opacity="0.3"/>
          </pattern>
        </defs>
        
        <rect width="100%" height="100%" fill="url(#street-grid)"/>
        
        <rect x="80" y="320" width="160" height="120" rx="12" fill="#065f46" opacity="0.4"/>
        <text x="160" y="385" font-family="'Outfit', sans-serif" font-size="14" fill="#34d399" text-anchor="middle" font-weight="600">Eco Park (Offline)</text>
        
        <path d="M -50 120 Q 250 80 500 150 T 850 100" fill="none" stroke="#0c4a6e" stroke-width="50" stroke-linecap="round" opacity="0.5"/>

        <line x1="0" y1="280" x2="800" y2="280" stroke="#1e293b" stroke-width="18"/>
        <line x1="0" y1="280" x2="800" y2="280" stroke="#334155" stroke-dasharray="8, 8" stroke-width="2"/>
        
        <line x1="450" y1="0" x2="450" y2="600" stroke="#1e293b" stroke-width="18"/>
        <line x1="450" y1="0" x2="450" y2="600" stroke="#334155" stroke-dasharray="8, 8" stroke-width="2"/>

        <path id="offline-route-line-dest" d="" fill="none" stroke="#3b82f6" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.4" style="display: none;"/>
        <path id="offline-flow-line-dest" d="" fill="none" stroke="#60a5fa" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="10, 15" style="display: none; animation: offline-dash 2.5s linear infinite;"/>

        <g id="offline-hospital-dest" transform="translate(0, 0)" style="display: none;">
          <circle r="16" fill="#ef4444" stroke="#ffffff" stroke-width="3"/>
          <text y="5" font-family="system-ui" font-size="12" fill="#ffffff" text-anchor="middle">🏥</text>
        </g>

        <g id="offline-driver-dest" transform="translate(0, 0)" style="display: none;">
          <circle r="16" fill="#ef4444" stroke="#ffffff" stroke-width="3"/>
          <text y="5" font-family="system-ui" font-size="14" fill="#ffffff" text-anchor="middle">🚑</text>
        </g>
      </svg>
    </div>
  `;
  mapElement.innerHTML = svgHtml;
}

function initOfflineTrackingFallback() {
  isOfflineMode = true;
  console.log("Initializing Offline Tracking Fallback...");
  
  const loadingEl = document.getElementById('loading-overlay');
  if (loadingEl) loadingEl.style.display = 'none';

  renderOfflineTrackingSVGMap();

  const patientOrigin = { lat: journeyData.origin.lat, lng: journeyData.origin.lng };
  const driverStartLoc = {
    lat: patientOrigin.lat + 0.008,
    lng: patientOrigin.lng - 0.007
  };

  activeDecodedPath = generateOfflineMockPath(driverStartLoc, patientOrigin, 15);
  drawOfflineRoute(activeDecodedPath, 'main');

  initializeLiveTracking(driverStartLoc);
}

function drawOfflineRoute(pathPoints, mode = 'main') {
  if (pathPoints.length === 0) return;

  if (mode === 'main') {
    const originG = document.getElementById('offline-origin-main');
    const driverG = document.getElementById('offline-driver-main');
    
    const patientOrigin = { lat: journeyData.origin.lat, lng: journeyData.origin.lng };
    const pOrig = projectLatLngToSVG(patientOrigin.lat, patientOrigin.lng);
    
    if (originG) {
      originG.setAttribute('transform', `translate(${pOrig.x}, ${pOrig.y})`);
      originG.style.display = 'block';
    }
    
    if (driverG && pathPoints[0]) {
      const pDriver = projectLatLngToSVG(pathPoints[0].lat, pathPoints[0].lng);
      driverG.setAttribute('transform', `translate(${pDriver.x}, ${pDriver.y})`);
      driverG.style.display = 'block';
    }

    if (currentPhase === 2) {
      const hospG = document.getElementById('offline-hospital-main');
      if (hospG) {
        const hospitalDest = { lat: journeyData.destination.lat, lng: journeyData.destination.lng };
        const pHosp = projectLatLngToSVG(hospitalDest.lat, hospitalDest.lng);
        hospG.setAttribute('transform', `translate(${pHosp.x}, ${pHosp.y})`);
        hospG.style.display = 'block';
      }
    }

    let pathD = `M ${projectLatLngToSVG(pathPoints[0].lat, pathPoints[0].lng).x} ${projectLatLngToSVG(pathPoints[0].lat, pathPoints[0].lng).y}`;
    for (let i = 1; i < pathPoints.length; i++) {
      const p = projectLatLngToSVG(pathPoints[i].lat, pathPoints[i].lng);
      pathD += ` L ${p.x} ${p.y}`;
    }
    
    const routeLine = document.getElementById('offline-route-line-main');
    const flowLine = document.getElementById('offline-flow-line-main');
    if (routeLine && flowLine) {
      routeLine.setAttribute('d', pathD);
      routeLine.style.display = 'block';
      flowLine.setAttribute('d', pathD);
      flowLine.style.display = 'block';
    }
  } else {
    const hospG = document.getElementById('offline-hospital-dest');
    const driverG = document.getElementById('offline-driver-dest');
    
    const hospitalDest = { lat: journeyData.destination.lat, lng: journeyData.destination.lng };
    const pHosp = projectLatLngToSVG(hospitalDest.lat, hospitalDest.lng);
    
    if (hospG) {
      hospG.setAttribute('transform', `translate(${pHosp.x}, ${pHosp.y})`);
      hospG.style.display = 'block';
    }
    
    if (driverG && pathPoints[0]) {
      const pDriver = projectLatLngToSVG(pathPoints[0].lat, pathPoints[0].lng);
      driverG.setAttribute('transform', `translate(${pDriver.x}, ${pDriver.y})`);
      driverG.style.display = 'block';
    }

    let pathD = `M ${projectLatLngToSVG(pathPoints[0].lat, pathPoints[0].lng).x} ${projectLatLngToSVG(pathPoints[0].lat, pathPoints[0].lng).y}`;
    for (let i = 1; i < pathPoints.length; i++) {
      const p = projectLatLngToSVG(pathPoints[i].lat, pathPoints[i].lng);
      pathD += ` L ${p.x} ${p.y}`;
    }
    
    const routeLine = document.getElementById('offline-route-line-dest');
    const flowLine = document.getElementById('offline-flow-line-dest');
    if (routeLine && flowLine) {
      routeLine.setAttribute('d', pathD);
      routeLine.style.display = 'block';
      flowLine.setAttribute('d', pathD);
      flowLine.style.display = 'block';
    }
  }
}

function getDistanceToPolylineOffline(point, path) {
  let minDistance = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const d = getDistanceToSegmentOffline(point, path[i], path[i+1]);
    if (d < minDistance) {
      minDistance = d;
    }
  }
  return minDistance;
}

function getDistanceToSegmentOffline(p, a, b) {
  const dAP = calculateDistance(a.lat, a.lng, p.lat, p.lng) * 1000;
  const dBP = calculateDistance(b.lat, b.lng, p.lat, p.lng) * 1000;
  const dAB = calculateDistance(a.lat, a.lng, b.lat, b.lng) * 1000;
  
  if (dAB < 0.1) return dAP;
  
  const x1 = a.lng, y1 = a.lat;
  const x2 = b.lng, y2 = b.lat;
  const px = p.lng, py = p.lat;
  
  const dx = x2 - x1;
  const dy = y2 - y1;
  
  const t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  
  if (t < 0) {
    return dAP;
  } else if (t > 1) {
    return dBP;
  }
  
  const projLat = y1 + t * dy;
  const projLng = x1 + t * dx;
  
  return calculateDistance(projLat, projLng, p.lat, p.lng) * 1000;
}

// Calculate bearing between two coordinates
function getBearing(startLat, startLng, destLat, destLng) {
  const lat1 = (startLat * Math.PI) / 180;
  const lng1 = (startLng * Math.PI) / 180;
  const lat2 = (destLat * Math.PI) / 180;
  const lng2 = (destLng * Math.PI) / 180;

  const y = Math.sin(lng2 - lng1) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) -
            Math.sin(lat1) * Math.cos(lat2) * Math.cos(lng2 - lng1);
  
  let brng = Math.atan2(y, x);
  brng = (brng * 180) / Math.PI;
  return (brng + 360) % 360;
}

// Rotate any image/PNG to a bearing angle, returns a data URL
function getRotatedMarkerUrl(imageUrl, bearing, size = 60) {
  return new Promise((resolve) => {
    const canvas  = document.createElement('canvas');
    canvas.width  = size;
    canvas.height = size;
    const ctx     = canvas.getContext('2d');
    const img     = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate((bearing * Math.PI) / 180 + Math.PI);   // rotate to heading aligned with route
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
      ctx.restore();
      resolve(canvas.toDataURL());
    };

    img.src = imageUrl;
  });
}

// Update the marker content dynamically with the rotated image
async function updateMarkerRotation(marker, bearing) {
  const rotatedUrl = await getRotatedMarkerUrl('media/ambulance.png', bearing);
  
  // Update marker content element src
  if (marker.content && marker.content.tagName === 'IMG') {
    marker.content.src = rotatedUrl;
  } else {
    const img = document.createElement('img');
    img.src = rotatedUrl;
    img.style.width = '60px';
    img.style.height = '60px';
    img.style.transformOrigin = 'center center';
    img.style.transform = 'translateY(30px)';
    marker.content = img;
  }
}
