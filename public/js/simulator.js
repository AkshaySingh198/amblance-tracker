let activeTrip = null;
let firebaseConfig = null;
let databaseRef = null;
let simulationInterval = null;
let routeCoordinates = [];
let routeIndex = 0;
let driftUpdatesLeft = 0;
let tickSpeedMs = 10000; // default 10s
let currentPhase = 1; // 1 = Driver -> Origin, 2 = Origin -> Hospital

// Broadcast channel for local fallback
let broadcastChannel = null;

document.addEventListener('DOMContentLoaded', async () => {
  // 1. Fetch Config & Firebase
  try {
    const configRes = await fetch('/api/config');
    const config = await configRes.json();
    firebaseConfig =null; //replace with config.firebase
    
    if (firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL) {
      firebase.initializeApp(firebaseConfig);
      databaseRef = firebase.database();
      logToConsole('Firebase Connected successfully.');
    } else {
      logToConsole('No Firebase keys configured or invalid. Operating in Local BroadcastChannel mode.', 'warn');
    }
  } catch (error) {
    console.error('Config fetch failed:', error);
  }

  // 2. Fetch Active Journeys
  fetchActiveTrips();

  // 3. Setup UI Controls
  setupSimulatorControls();
});

// Fetch active trips from MongoDB
async function fetchActiveTrips() {
  const container = document.getElementById('trips-container');
  const loading = document.getElementById('trip-list-loading');
  container.innerHTML = '';

  try {
    const res = await fetch('/api/journeys');
    const journeys = await res.json();
    
    if (loading) loading.style.display = 'none';

    if (journeys.length === 0) {
      container.innerHTML = '<div style="color: #94a3b8; font-size: 13px;">No active trips in database. Start a booking first!</div>';
      return;
    }

    journeys.forEach(trip => {
      const el = document.createElement('div');
      el.className = 'trip-item';
      el.innerHTML = `
        <div class="trip-id">ID: ${trip._id}</div>
        <div class="trip-endpoints">
          <strong>From:</strong> ${trip.origin.name}<br>
          <strong>To:</strong> ${trip.destination.name}
        </div>
      `;
      el.addEventListener('click', () => {
        // Mark active
        document.querySelectorAll('.trip-item').forEach(i => i.classList.remove('active'));
        el.classList.add('active');
        
        selectTrip(trip);
      });
      container.appendChild(el);
    });
  } catch (error) {
    console.error('Error fetching journeys:', error);
    if (loading) loading.textContent = 'Error loading trips.';
  }
}

// Select trip to simulate
function selectTrip(trip) {
  activeTrip = trip;
  
  // Open channel
  if (broadcastChannel) broadcastChannel.close();
  broadcastChannel = new BroadcastChannel(`ambulance_trip_${trip._id}`);

  // Display panel
  document.getElementById('empty-state').style.display = 'none';
  document.getElementById('sim-content').style.display = 'block';

  document.getElementById('active-trip-id').textContent = trip._id;
  document.getElementById('active-trip-origin').textContent = trip.origin.name;
  document.getElementById('active-trip-dest').textContent = trip.destination.name;
  document.getElementById('active-trip-status').textContent = trip.status;

  // Reset simulation state
  stopSimulation();
  logToConsole(`Loaded trip: ${trip._id}`);
}

// Setup Event Listeners
function setupSimulatorControls() {
  const btnStartP1 = document.getElementById('btn-start-p1');
  const btnStartP2 = document.getElementById('btn-start-p2');
  const btnDrift = document.getElementById('btn-drift');
  const btnStop = document.getElementById('btn-stop');
  const speedSlider = document.getElementById('speed-slider');
  const speedLabel = document.getElementById('speed-label');

  btnStartP1.addEventListener('click', () => startSimulationPhase(1));
  btnStartP2.addEventListener('click', () => startSimulationPhase(2));
  btnDrift.addEventListener('click', triggerDrift);
  btnStop.addEventListener('click', stopSimulation);

  speedSlider.addEventListener('input', () => {
    const val = speedSlider.value;
    // Maps slider 1-10 to intervals from 1s to 10s
    tickSpeedMs = val * 1000;
    speedLabel.textContent = `${val}s`;
    
    // Restart simulation loop if running
    if (simulationInterval) {
      clearInterval(simulationInterval);
      simulationInterval = setInterval(simulationTick, tickSpeedMs);
      logToConsole(`Simulation speed updated to: ${val}s intervals`);
    }
  });
}

// Start Phase simulation
async function startSimulationPhase(phase) {
  if (!activeTrip) return;
  stopSimulation();
  
  currentPhase = phase;
  logToConsole(`Starting Phase ${phase} Route Calculation...`);

  let origin = null;
  let destination = null;

  if (phase === 1) {
    // Phase 1: Spawn Driver 1.2km NW of patient origin
    const patientOrigin = { lat: activeTrip.origin.lat, lng: activeTrip.origin.lng };
    origin = {
      lat: patientOrigin.lat + 0.008,
      lng: patientOrigin.lng - 0.007
    };
    destination = patientOrigin;
    logToConsole(`Phase 1 Driver Spawn: [${origin.lat.toFixed(5)}, ${origin.lng.toFixed(5)}]`);
  } else {
    // Phase 2: Patient Origin to Hospital
    origin = { lat: activeTrip.origin.lat, lng: activeTrip.origin.lng };
    destination = { lat: activeTrip.destination.lat, lng: activeTrip.destination.lng };
    logToConsole(`Phase 2 Patient Pickup: [${origin.lat.toFixed(5)}, ${origin.lng.toFixed(5)}]`);
  }

  // Fetch route polyline from backend recalculation proxy
  try {
    const res = await fetch('/api/routes/recalculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin, destination })
    });
    
    const data = await res.json();
    if (data && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      const encoded = route.polyline.encodedPolyline;
      routeCoordinates = decodePolyline(encoded);
      routeIndex = 0;

      logToConsole(`Route found! ${routeCoordinates.length} path coordinates decoded.`, 'success');
      
      // Start Sim Loop
      simulationInterval = setInterval(simulationTick, tickSpeedMs);
      simulationTick(); // trigger first immediately
    } else {
      logToConsole('No route could be calculated by Routes API. Generating offline mock path...', 'warn');
      routeCoordinates = generateOfflineMockPath(origin, destination, 20);
      routeIndex = 0;
      simulationInterval = setInterval(simulationTick, tickSpeedMs);
      simulationTick();
    }
  } catch (error) {
    logToConsole(`Route calculation error: ${error.message}. Generating offline mock path...`, 'warn');
    routeCoordinates = generateOfflineMockPath(origin, destination, 20);
    routeIndex = 0;
    simulationInterval = setInterval(simulationTick, tickSpeedMs);
    simulationTick();
  }
}

// Tick Simulation Coordinates
function simulationTick() {
  if (routeCoordinates.length === 0) return;

  if (routeIndex >= routeCoordinates.length) {
    logToConsole(`Simulated Driver reached target destination!`, 'success');
    
    // Publish exact final coordinates to ensure completion
    const finalCoord = routeCoordinates[routeCoordinates.length - 1];
    publishLocation(finalCoord.lat, finalCoord.lng);
    
    stopSimulation();
    return;
  }

  let coord = routeCoordinates[routeIndex];
  let lat = coord.lat;
  let lng = coord.lng;

  // Check if user clicked "Simulate Drift"
  if (driftUpdatesLeft > 0) {
    // Drift the coordinate by ~80 meters away from the line
    lat += 0.0007;
    lng -= 0.0007;
    driftUpdatesLeft--;
    logToConsole(`⚠️ Simulated Off-Route Drift: sending coordinate [${lat.toFixed(5)}, ${lng.toFixed(5)}] (${driftUpdatesLeft} updates left).`, 'warn');
  } else {
    logToConsole(`Driving step: sending coord [${lat.toFixed(5)}, ${lng.toFixed(5)}] (${routeIndex + 1}/${routeCoordinates.length})`);
  }

  // Publish
  publishLocation(lat, lng);

  // Advance step (skip coordinates if path is dense to simulate speed)
  routeIndex += Math.max(1, Math.floor(routeCoordinates.length / 12)); 
}

// Publish coordinates to Firebase and BroadcastChannel
function publishLocation(lat, lng) {
  const timestamp = Date.now();
  
  // 1. Send to BroadcastChannel (Local tab-to-tab)
  if (broadcastChannel) {
    broadcastChannel.postMessage({
      type: 'LOCATION_UPDATE',
      lat,
      lng,
      timestamp
    });
  }

  // 2. Send to Firebase if configured
  if (databaseRef) {
    databaseRef.ref(`trips/${activeTrip._id}/location`).set({
      lat,
      lng,
      timestamp
    }).catch(err => {
      console.error('Firebase save failed:', err);
    });
  }
}

// Trigger Off-Route event (sets flag for next 2 coordinates to be drifted)
function triggerDrift() {
  if (!simulationInterval) {
    logToConsole('Cannot drift. Please start a simulation first.', 'warn');
    return;
  }
  driftUpdatesLeft = 2;
  logToConsole('⚠️ Drift Triggered! The next 2 coordinates sent will be shifted >30m off-route.', 'warn');
}

// Stop simulation loop
function stopSimulation() {
  if (simulationInterval) {
    clearInterval(simulationInterval);
    simulationInterval = null;
  }
  routeCoordinates = [];
  routeIndex = 0;
  driftUpdatesLeft = 0;
  logToConsole('Simulation stopped/reset.');
}

// Simple client-side polyline decoder
function decodePolyline(encoded) {
  if (!encoded) return [];
  let len = encoded.length;
  let index = 0;
  let array = [];
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    let dlat = ((result & 1) ? ~(result >> 1) : (result >> 1));
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    let dlng = ((result & 1) ? ~(result >> 1) : (result >> 1));
    lng += dlng;

    array.push({ lat: lat * 1e-5, lng: lng * 1e-5 });
  }
  return array;
}

// Console helper
function logToConsole(message, type = '') {
  const consoleEl = document.getElementById('console-logs');
  const logItem = document.createElement('div');
  logItem.className = `log-item ${type}`;
  
  const timeStr = new Date().toLocaleTimeString();
  logItem.textContent = `[${timeStr}] ${message}`;
  
  consoleEl.appendChild(logItem);
  consoleEl.scrollTop = consoleEl.scrollHeight;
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
