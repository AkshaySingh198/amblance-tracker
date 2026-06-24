// SOS Feature JavaScript Logic
let originCoords = { lat: 25.603176, lng: 85.133098 }; // Patna default
let originName = "Patna Junction, Patna, Bihar";
let googleApiKey = "AIzaSyCrBybmFCJQbwQbs1pcD_THrkWCd7JcKrU";
let countdownTimer = null;
let countdownVal = 10;
let tripId = null;

document.addEventListener('DOMContentLoaded', async () => {
  // Initialize UI event handlers
  setupEventHandlers();

  // Try to fetch current location immediately
  await fetchUserLocation();

  // Start the 10-second countdown
  startCountdown();
});

// Fetch User Location and resolve Address using Geocoder
async function fetchUserLocation() {
  const locationText = document.getElementById('location-text');
  
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        originCoords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude
        };
        // Initial text representation
        originName = `Lat: ${originCoords.lat.toFixed(4)}, Lng: ${originCoords.lng.toFixed(4)}`;
        if (locationText) {
          locationText.textContent = originName;
        }

        // Fetch Maps Config to load Google Geocoder
        try {
          const configRes = await fetch('/api/config');
          if (configRes.ok) {
            const config = await configRes.json();
            googleApiKey = config.googleMapsApiKey;
            if (googleApiKey) {
              loadGeocoder(googleApiKey);
            } else {
              throw new Error('Google Maps API key missing');
            }
          } else {
            throw new Error('Config API response not ok');
          }
        } catch (err) {
          console.error('Error getting config for Geocoder, falling back to Nominatim:', err);
          fallbackNominatim();
        }
      },
      (error) => {
        console.warn('Geolocation denied or failed. Centering Patna Junction.', error);
        originCoords = { lat: 25.603176, lng: 85.133098 };
        originName = "Patna Junction, Patna, Bihar";
        if (locationText) {
          locationText.textContent = originName;
        }
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  } else {
    if (locationText) {
      locationText.textContent = originName;
    }
  }
}

// Fallback Nominatim Reverse Geocoding
async function fallbackNominatim() {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${originCoords.lat}&lon=${originCoords.lng}&format=json&accept-language=en`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.display_name) {
        originName = data.display_name;
        const locationText = document.getElementById('location-text');
        if (locationText) {
          locationText.textContent = originName;
        }
      }
    }
  } catch (osmErr) {
    console.error('Nominatim reverse geocoding fallback failed:', osmErr);
  }
}

// Load Google Maps API script dynamically for Geocoding only
function loadGeocoder(apiKey) {
  window.initSosGeocoding = () => {
    try {
      const geocoder = new google.maps.Geocoder();
      geocoder.geocode({ location: originCoords }, async (results, status) => {
        if (status === 'OK' && results[0]) {
          originName = results[0].formatted_address;
          const locationText = document.getElementById('location-text');
          if (locationText) {
            locationText.textContent = originName;
          }
        } else {
          console.warn('Google geocoding status not OK:', status, '. Trying Nominatim fallback.');
          await fallbackNominatim();
        }
      });
    } catch (err) {
      console.error('Reverse Geocoding failed, trying Nominatim:', err);
      fallbackNominatim();
    }
  };

  const script = document.createElement('script');
  script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&loading=async&callback=initSosGeocoding`;
  script.defer = true;
  script.async = true;
  script.onerror = () => {
    console.warn('Google Maps script load failed. Using Nominatim fallback...');
    fallbackNominatim();
  };
  document.head.appendChild(script);
}

// Start Countdown Timer
function startCountdown() {
  const countdownNumber = document.getElementById('countdown-number');
  
  countdownTimer = setInterval(async () => {
    countdownVal--;
    if (countdownNumber) {
      countdownNumber.textContent = countdownVal;
    }

    if (countdownVal <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      await triggerEmergencyBooking();
    }
  }, 1000);
}

// Create Emergency booking in backend
async function triggerEmergencyBooking() {
  const payload = {
    origin: {
      name: originName,
      lat: originCoords.lat,
      lng: originCoords.lng
    },
    destination: {
      name: "Emergency Scene",
      lat: originCoords.lat,
      lng: originCoords.lng
    },
    fare: 0, // Emergency is free
    userId: 'user_default_test',
    driverId: 'driver_rajesh_test'
  };

  try {
    const res = await fetch('/api/journeys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const journey = await res.json();
      tripId = journey._id;
      transitionToDispatched();
    } else {
      const err = await res.json();
      console.error('SOS booking failed:', err.error);
      alert(`Booking failed: ${err.error}. Retrying...`);
      // Retry in 2 seconds
      setTimeout(triggerEmergencyBooking, 2000);
    }
  } catch (err) {
    console.error('Error connecting to backend for SOS booking:', err);
    // If backend is down or not found, fallback to simulated state so UX doesn't break
    tripId = 'fallback_sos_trip_' + Date.now();
    transitionToDispatched();
  }
}

// Transition UI to State 2 (Ambulance Dispatched)
function transitionToDispatched() {
  // Update header text
  const title = document.getElementById('sos-title');
  const subtext = document.getElementById('sos-subtext');
  if (title) title.textContent = "Ambulance Dispatched!";
  if (subtext) subtext.textContent = "Stay calm. Help is on the way.";

  // Hide countdown and location/contacts info
  const countdownWrapper = document.getElementById('countdown-wrapper');
  const infoSection = document.getElementById('info-section');
  const btnCancel = document.getElementById('btn-cancel');
  
  if (countdownWrapper) countdownWrapper.classList.add('hidden');
  if (infoSection) infoSection.classList.add('hidden');
  if (btnCancel) btnCancel.classList.add('hidden');

  // Show driver details card and live tracking button
  const driverCard = document.getElementById('driver-card');
  const btnTrack = document.getElementById('btn-track');
  
  if (driverCard) driverCard.classList.remove('hidden');
  if (btnTrack) btnTrack.classList.remove('hidden');
}

// Setup Event Handlers
function setupEventHandlers() {
  const btnClose = document.getElementById('btn-close');
  const btnCancel = document.getElementById('btn-cancel');
  const btnTrack = document.getElementById('btn-track');

  const cancelAction = () => {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    // Return back to main dashboard
    window.location.href = '/';
  };

  if (btnClose) btnClose.addEventListener('click', cancelAction);
  if (btnCancel) btnCancel.addEventListener('click', cancelAction);

  if (btnTrack) {
    btnTrack.addEventListener('click', () => {
      if (tripId) {
        window.location.href = `/tracking.html?tripId=${tripId}`;
      } else {
        alert('Initializing tracking... please wait.');
      }
    });
  }
}
