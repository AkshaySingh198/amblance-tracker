let map;
let googleApiKey = 'AIzaSyCrBybmFCJQbwQbs1pcD_THrkWCd7JcKrU';
let originCoords = null;
let originName = 'Current Location';
let destinationCoords = null;
let destinationName = '';
let chikitsaHospitals = [];
let autocompleteService;
let placesService;
let sessionToken;
let currentMarkers = [];
let routePolyline = null;
let flowPolyline = null;
let flowInterval = null;
let selectedService = 'ALS'; // ALS or BLS
let selectedSize = 'compact'; // compact, standard, large
let currentCategory = 'Normal'; // Normal, Outstation, Rental, SOS
let searchMode = 'all'; // 'all' or 'listed'

// Fare constants
const BASE_FARES = {
  Normal: { ALS: { compact: 450, standard: 650, large: 900 }, BLS: { compact: 300, standard: 450, large: 650 } },
  Outstation: { ALS: { compact: 1200, standard: 1800, large: 2500 }, BLS: { compact: 800, standard: 1200, large: 1800 } },
  Rental: { ALS: { compact: 600, standard: 900, large: 1300 }, BLS: { compact: 400, standard: 600, large: 900 } },
  SOS: { ALS: { compact: 0, standard: 0, large: 0 }, BLS: { compact: 0, standard: 0, large: 0 } } // SOS is emergency (free or flat)
};

document.addEventListener('DOMContentLoaded', async () => {
  // 1. Fetch Configuration from Backend
  try {
    const configRes = await fetch('/api/config');
    const config = await configRes.json();
    googleApiKey = config.googleMapsApiKey;
    
    // 2. Fetch Chikitsa Hospitals
    const hospRes = await fetch('/api/hospitals');
    chikitsaHospitals = await hospRes.json();

    // 3. Load Google Maps Script
    loadGoogleMapsScript(googleApiKey);
  } catch (error) {
    console.error('Initialization error:', error);
  }

  // Set up event listeners for booking UI
  setupUIEventListeners();
});

let isOfflineMode = false;

// Dynamic Loader for Google Maps SDK
function loadGoogleMapsScript(apiKey) {
  // Define callback globally so Maps SDK can find it
  window.initMap = initMap;

  const script = document.createElement('script');
  script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places,marker,geometry&loading=async&callback=initMap`;
  script.defer = true;
  script.async = true;

  let fallbackTriggered = false;
  const triggerFallback = () => {
    if (!fallbackTriggered) {
      fallbackTriggered = true;
      console.warn("Google Maps SDK failed to load. Initiating offline fallback mode...");
      initOfflineFallback();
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

// Intercept attachShadow to customize gmp-place-autocomplete closed shadow DOM styling
(function() {
  const originalAttachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const isAutocomplete = this.localName === "gmp-place-autocomplete";
    if (isAutocomplete) {
      const shadow = originalAttachShadow.call(this, { ...init, mode: "open" });
      
      const style = document.createElement("style");
      style.textContent = `
        :host {
          color-scheme: light !important;
          --gmpx-color-surface: whiteSmoke !important;
          --gmp-mat-color-surface: whiteSmoke !important;
          --gmp-mat-color-on-surface: #1f2937 !important;
          --gmp-mat-color-on-surface-variant: #4b5563 !important;
        }
        .dropdown, [class*="dropdown"], [role="listbox"], .prediction-list, ul {
          background-color: whiteSmoke !important;
          color: #1f2937 !important;
        }
        li, [role="option"], .prediction-item, [class*="item"] {
          background-color: whiteSmoke !important;
          color: #1f2937 !important;
        }
        li:hover, [role="option"]:hover, .prediction-item:hover, [class*="item"]:hover, [class*="selected"], [aria-selected="true"] {
          background-color: #eff6ff !important;
          color: #1f2937 !important;
        }
        .prediction-item span, li span, [role="option"] span, [role="option"] div, span, b, strong {
          color: #1f2937 !important;
        }
      `;
      shadow.appendChild(style);
      return shadow;
    }
    return originalAttachShadow.call(this, init);
  };
})();

// Map Initialization
async function initMap() {
  const { Map } = await google.maps.importLibrary("maps");
  const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary("marker");
  const { PlaceAutocompleteElement, AutocompleteSessionToken } = await google.maps.importLibrary("places");

  const mapElement = document.getElementById('map');
  const loadingElement = document.getElementById('map-loading');
  
  // Create Map centered at default (Patna Junction)
  const defaultLoc = { lat: 25.603176, lng: 85.133098 };
  
  map = new Map(mapElement, {
    center: defaultLoc,
    zoom: 14,
    mapId: 'e7c2ab5764d34734ad883ea9', // Custom Map ID for Advanced Markers
    disableDefaultUI: true,
    zoomControl: false
  });

  // Remove loading overlay
  if (loadingElement) loadingElement.style.opacity = '0';
  setTimeout(() => { if (loadingElement) loadingElement.style.display = 'none'; }, 300);

  // Initialize Autocomplete session token
  sessionToken = new AutocompleteSessionToken();

  // Geolocation
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        originCoords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude
        };
        originName = 'Current Location';

        // Convert lat/lng to original address (word form) using Geocoder
        try {
          const { Geocoder } = await google.maps.importLibrary("geocoding");
          const geocoder = new Geocoder();
          const response = await geocoder.geocode({ location: originCoords });
          if (response.results && response.results[0]) {
            originName = response.results[0].formatted_address;
          } else {
            throw new Error('No results from Google Geocoder');
          }
        } catch (err) {
          console.warn('Google reverse geocoding failed, trying Nominatim fallback:', err);
          try {
            const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${originCoords.lat}&lon=${originCoords.lng}&format=json&accept-language=en`);
            if (res.ok) {
              const data = await res.json();
              if (data && data.display_name) {
                originName = data.display_name;
              }
            }
          } catch (osmErr) {
            console.error('Nominatim reverse geocoding fallback failed:', osmErr);
          }
        }

        // Show address in origin-input (web component input field)
        const originInput = document.getElementById('origin-input');
        if (originInput) {
          const innerInput = originInput.shadowRoot ? originInput.shadowRoot.querySelector('input') : null;
          if (innerInput) {
            innerInput.value = originName;
          } else {
            originInput.value = originName;
          }
        }
        
        // Add Marker for Origin
        addMarker(originCoords, 'Origin', '#329EEA', 'U');

        // Center map on user location
        map.setCenter(originCoords);
        map.setZoom(15);

        // Show nearby hospitals when destination is empty
        showNearbyHospitals(originCoords);
      },
      (error) => {
        console.warn('Geolocation denied or failed. Centering Patna.', error);
        originCoords = defaultLoc;
        addMarker(originCoords, 'Origin', '#329EEA', 'U');
        showNearbyHospitals(originCoords);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  } else {
    originCoords = defaultLoc;
    addMarker(originCoords, 'Origin', '#329EEA', 'U');
    showNearbyHospitals(originCoords);
  }

  // Set up Origin and Destination Inputs as Autocomplete targets
  setupInputsAutocomplete(PlaceAutocompleteElement);
}

// Autocomplete Dropdown Logic
function setupInputsAutocomplete(PlaceAutocompleteElement) {
  const originInput = document.getElementById('origin-input');
  const destInput = document.getElementById('destination-input');
  const dropdown = document.getElementById('custom-autocomplete-dropdown');

  // Use PlaceAutocompleteElement for Origin field
  const originAutocomplete = new PlaceAutocompleteElement({
    componentRestrictions: { country: 'in' }
  });
  
  // Style the element to match design
  originAutocomplete.id = 'origin-input';
  originAutocomplete.style.width = '100%';
  originAutocomplete.style.height = '44px';
  originAutocomplete.style.border = 'none';
  originAutocomplete.style.borderRadius = '16px';
  originAutocomplete.style.backgroundColor = 'var(--input-bg)';
  originAutocomplete.style.paddingLeft = '44px';
  originAutocomplete.style.fontSize = '14px';
  originAutocomplete.style.fontWeight = '500';
  originAutocomplete.style.color = '#0d47a1';
  originAutocomplete.style.outline = 'none';

  // Replace originInput with the new PlaceAutocompleteElement web component in DOM
  originInput.parentNode.replaceChild(originAutocomplete, originInput);

  // Listen to gmp-select event
  originAutocomplete.addEventListener('gmp-select', async (e) => {
    const place = e.placePrediction.toPlace();
    try {
      await place.fetchFields({ fields: ['location', 'displayName'] });
      if (place.location) {
        originCoords = {
          lat: place.location.lat(),
          lng: place.location.lng()
        };
        originName = place.displayName || originAutocomplete.value;
        map.setCenter(originCoords);
        clearAllMarkers();
        addMarker(originCoords, 'Origin', '#329EEA', 'U');
        
        if (destinationCoords) {
          drawRoute();
        } else {
          showNearbyHospitals(originCoords);
        }
      }
    } catch (err) {
      console.error('Error fetching origin details:', err);
    }
  });

  // Destination custom search logic on input
  destInput.addEventListener('input', () => {
    const query = destInput.value.trim();
    if (!query) {
      clearRoute();
      showNearbyHospitals(originCoords);
    }
    fetchPredictions(query);
  });

  // Focus and Blur handlers
  destInput.addEventListener('focus', () => {
    const query = destInput.value.trim();
    fetchPredictions(query);
  });

  // Close dropdown on click outside
  document.addEventListener('click', (e) => {
    if (!destInput.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });
}

// Fetch custom predictions (Chikitsa hospitals + Google Autocomplete)
async function fetchPredictions(query) {
  const dropdown = document.getElementById('custom-autocomplete-dropdown');
  const recommendedItems = document.getElementById('recommended-items');
  const otherItems = document.getElementById('other-items');
  
  recommendedItems.innerHTML = '';
  otherItems.innerHTML = '';

  // 1. Filter local Chikitsa hospitals by query match (match all if query is empty)
  const localMatches = chikitsaHospitals.filter(hosp => 
    !query ||
    hosp.name.toLowerCase().includes(query.toLowerCase()) ||
    hosp.address.toLowerCase().includes(query.toLowerCase())
  );

  if (originCoords) {
    localMatches.forEach(hosp => {
      hosp.distance = calculateDistance(originCoords.lat, originCoords.lng, hosp.latitude, hosp.longitude);
    });
    localMatches.sort((a, b) => a.distance - b.distance);
  }

  if (searchMode === 'listed') {
    // Show only Chikitsa hospitals
    document.getElementById('other-section').style.display = 'none';

    if (localMatches.length > 0) {
      document.getElementById('recommended-section').style.display = 'block';
      
      // Render ALL matching Chikitsa hospitals
      localMatches.forEach(hosp => {
        const itemEl = document.createElement('div');
        itemEl.className = 'dropdown-item';
        itemEl.innerHTML = `
          <img src="media/chikitsa.webp" alt="Chikitsa" class="item-icon-img">
          <div class="item-details">
            <span class="item-name">${hosp.name}</span>
            <span class="item-address">${hosp.address} ${hosp.distance ? `(${hosp.distance.toFixed(1)} km)` : ''}</span>
          </div>
        `;
        itemEl.addEventListener('click', () => {
          selectDestination({
            name: hosp.name,
            lat: hosp.latitude,
            lng: hosp.longitude
          });
        });
        recommendedItems.appendChild(itemEl);
      });
    } else {
      document.getElementById('recommended-section').style.display = 'block';
      recommendedItems.innerHTML = '<div class="dropdown-item" style="color: grey;">No matches found in Chikitsa</div>';
    }

    dropdown.classList.remove('hidden');
    return;
  }

  // Populate recommended list (only the single closest match)
  if (localMatches.length > 0) {
    document.getElementById('recommended-section').style.display = 'block';
    const hosp = localMatches[0];
    const itemEl = document.createElement('div');
    itemEl.className = 'dropdown-item';
    itemEl.innerHTML = `
      <img src="media/chikitsa.webp" alt="Chikitsa" class="item-icon-img">
      <div class="item-details">
        <span class="item-name">${hosp.name}</span>
        <span class="item-address">${hosp.address} ${hosp.distance ? `(${hosp.distance.toFixed(1)} km)` : ''}</span>
      </div>
    `;
    itemEl.addEventListener('click', () => {
      selectDestination({
        name: hosp.name,
        lat: hosp.latitude,
        lng: hosp.longitude
      });
    });
    recommendedItems.appendChild(itemEl);
  } else {
    document.getElementById('recommended-section').style.display = 'none';
  }

  // If query is empty, do not query Places API, show only recommended list
  if (!query) {
    document.getElementById('other-section').style.display = 'none';
    dropdown.classList.remove('hidden');
    return;
  }

  // 2. Fetch from Google Places Autocomplete API using modern AutocompleteSuggestion
  const { AutocompleteSuggestion } = await google.maps.importLibrary("places");
  try {
    const request = {
      input: query,
      includedRegionCodes: ["in"],
      includedPrimaryTypes: ["hospital"],
      sessionToken: sessionToken
    };
    
    const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
    
    if (suggestions && suggestions.length > 0) {
      document.getElementById('other-section').style.display = 'block';
      
      suggestions.forEach(suggestion => {
        const pred = suggestion.placePrediction;
        const mainText = (pred.mainText && pred.mainText.text) ? pred.mainText.text : (pred.text ? pred.text.text : '');
        const secondaryText = (pred.secondaryText && pred.secondaryText.text) ? pred.secondaryText.text : '';

        // Exclude predictions that might duplicate local chikitsa hospitals
        const isDuplicate = localMatches.some(hosp => 
          hosp.name.toLowerCase().includes(mainText.toLowerCase())
        );
        if (isDuplicate) return;

        const itemEl = document.createElement('div');
        itemEl.className = 'dropdown-item';
        itemEl.innerHTML = `
          <div class="item-icon-generic">
          <img style="width:70%" src="media/hospital.gif" alt="hos"></div>
          <div class="item-details">
            <span class="item-name">${mainText}</span>
            <span class="item-address">${secondaryText}</span>
          </div>
        `;
        itemEl.addEventListener('click', async () => {
          // Resolve Google Place details to get lat/lng using new Place API
          const place = pred.toPlace();
          try {
            await place.fetchFields({
              fields: ['location', 'displayName', 'formattedAddress']
            });
            if (place.location) {
              selectDestination({
                name: place.displayName || mainText,
                lat: place.location.lat(),
                lng: place.location.lng()
              });
            }
          } catch (err) {
            console.error('Error fetching place details:', err);
          }
        });
        otherItems.appendChild(itemEl);
      });
    } else if (localMatches.length === 0) {
      document.getElementById('other-section').style.display = 'block';
      otherItems.innerHTML = '<div class="dropdown-item" style="color: grey;">No matches found</div>';
    } else {
      document.getElementById('other-section').style.display = 'none';
    }
  } catch (error) {
    console.error('getSuggestions error:', error);
  }

  dropdown.classList.remove('hidden');
}

// Handle Destination Selection
function selectDestination(dest) {
  destinationCoords = { lat: dest.lat, lng: dest.lng };
  destinationName = dest.name;
  
  document.getElementById('destination-input').value = dest.name;
  document.getElementById('custom-autocomplete-dropdown').classList.add('hidden');

  drawRoute();
}

// Nearby Hospitals Map Rendering (when Destination is empty)
async function showNearbyHospitals(centerCoords) {
  clearAllMarkers();
  
  // Re-add user marker
  addMarker(centerCoords, 'Origin', '#329EEA', 'U');

  // Blend Chikitsa hospitals + Places API results
  // Get Chikitsa hospitals sorted by distance
  const chikitsaList = [...chikitsaHospitals];
  chikitsaList.forEach(hosp => {
    hosp.distance = calculateDistance(centerCoords.lat, centerCoords.lng, hosp.latitude, hosp.longitude);
  });
  // Sort and pick top 3
  chikitsaList.sort((a, b) => a.distance - b.distance);
  // const chikitsaList = chikitsaList.slice(0, 3);

  // Render Chikitsa Markers
  chikitsaList.forEach(hosp => {
    addMarker({ lat: hosp.latitude, lng: hosp.longitude }, hosp.name, '#B3E5FC', 'media/chikitsa.webp', true);
  });

  // Fetch from Places API (hospital) using modern searchNearby
  const { Place, SearchNearbyRankPreference } = await google.maps.importLibrary("places");
  try {
    const { places } = await Place.searchNearby({
      fields: ['location', 'displayName'],
      locationRestriction: {
        center: centerCoords,
        radius: 5000
      },
      includedPrimaryTypes: ['hospital'],
      maxResultCount: 5,
      rankPreference: SearchNearbyRankPreference.DISTANCE
    });

    if (places && places.length > 0) {
      let googleCount = 0;
      places.forEach(place => {
        if (googleCount >= 5) return; // limit to 5 other hospitals
        
        // Exclude duplicate names
        const name = place.displayName || '';
        const isDuplicate = chikitsaList.some(h => h.name.toLowerCase().includes(name.toLowerCase()));
        if (isDuplicate) return;

        const loc = {
          lat: place.location.lat(),
          lng: place.location.lng()
        };
        const hostIcon='media/medical-cross2.gif';
        addMarker(loc, name, '#329EEA', hostIcon,true);
        googleCount++;
      });
    }
  } catch (err) {
    console.error('searchNearby error:', err);
  }
}

// Calculate and Render polyline route from Google Routes API
async function drawRoute() {
  if (!originCoords || !destinationCoords) return;

  clearAllMarkers();
  clearRoute();

  // Add markers
  addMarker(originCoords, 'Your Location', '#329EEA', 'U');
  
  const isChikitsa = chikitsaHospitals.some(h => 
    Math.abs(h.latitude - destinationCoords.lat) < 0.0001 &&
    Math.abs(h.longitude - destinationCoords.lng) < 0.0001
  );

  const destIcon ='media/download (1).gif';
  
  addMarker(destinationCoords, destinationName, isChikitsa ? '#B3E5FC' : '#B3E5FC', destIcon, true);

  try {
    const response = await fetch('/api/routes/recalculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: originCoords, destination: destinationCoords })
    });

    const data = await response.json();
    if (data && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      const encodedPath = route.polyline.encodedPolyline;
      
      // Decode path
      const decodedPath = google.maps.geometry.encoding.decodePath(encodedPath);

      const { Polyline } = await google.maps.importLibrary("maps");

      // Draw base polyline route
      routePolyline = new Polyline({
        path: decodedPath,
        geodesic: true,
        strokeColor: '#3065a1',
        strokeOpacity: 0.35,
        strokeWeight: 6,
        map: map
      });

      // Dotted trail animation using multiple icons at increasing offsets
      const TRAIL_LENGTH = 10;   // number of segments in trail
      const TRAIL_GAP    = 0.8;  // % gap between each segment (controls trail length)
      const SPEED        = 0.8; // % to advance per frame (controls flow speed)

      function buildTrailIcons(headOffset) {
        const icons = [];
        for (let i = 0; i < TRAIL_LENGTH; i++) {
          const segOffset = headOffset - i * TRAIL_GAP;
          if (segOffset < 0) continue;          

          const opacity = (TRAIL_LENGTH - i) / TRAIL_LENGTH; // 1.0 at head → 0.0 at tail
          const scale   = 4 - i * 0.25;                      // thicker at head, thinner at tail

          icons.push({
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              fillColor: '#152e71',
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

      // Overlay polyline — transparent stroke, only icons show
      flowPolyline = new Polyline({
        path: decodedPath,
        geodesic: true,
        strokeOpacity: 0,
        map: map,
        icons: buildTrailIcons(0)
      });

      // Animate
      let head1 = 0, head2 = 33, head3 = 66;

      flowInterval = setInterval(() => {
        head1 = (head1 + SPEED) % 100;
        head2 = (head2 + SPEED) % 100;
        head3 = (head3 + SPEED) % 100;

        flowPolyline.set("icons", [
          ...buildTrailIcons(head1),
          ...buildTrailIcons(head2),
          ...buildTrailIcons(head3)
        ]);
      }, 16);

      // Fit bounds
      const { LatLngBounds } = await google.maps.importLibrary("maps");
      const bounds = new LatLngBounds();
      decodedPath.forEach(point => bounds.extend(point));
      map.fitBounds(bounds, 80);

      // Extract metrics and recalculate fares
      const distanceMeters = route.distanceMeters;
      updateFares(distanceMeters);
    }
  } catch (error) {
    console.error('Route calculation error:', error);
  }
}

// Fare calculator based on distance, category, and ALS/BLS
function updateFares(distanceMeters) {
  const distanceKm = distanceMeters / 1000;
  
  // Update fares dynamically
  const compactFare = calculateDynamicFare('compact', distanceKm);
  const standardFare = calculateDynamicFare('standard', distanceKm);
  const largeFare = calculateDynamicFare('large', distanceKm);

  document.getElementById('fare-compact').textContent = `₹${compactFare}`;
  document.getElementById('fare-standard').textContent = `₹${standardFare}`;
  document.getElementById('fare-large').textContent = `₹${largeFare}`;
}

function calculateDynamicFare(size, distanceKm) {
  if (currentCategory === 'SOS') {
    return 'FREE'; // SOS is state emergency / free service
  }

  const base = BASE_FARES[currentCategory][selectedService][size];
  const perKmRate = selectedService === 'ALS' ? 20 : 15;
  const sizeMultiplier = size === 'compact' ? 1.0 : size === 'standard' ? 1.3 : 1.6;
  
  const fare = Math.round(base + (distanceKm * perKmRate * sizeMultiplier));
  return fare;
}

// UI configuration updates (ALS vs BLS tabs, Categories, Sizes)
function setupUIEventListeners() {
  // ALS vs BLS Switch
  const alsTab = document.getElementById('tab-als');
  const blsTab = document.getElementById('tab-bls');
  
  alsTab.addEventListener('click', () => {
    alsTab.classList.add('active');
    blsTab.classList.remove('active');
    selectedService = 'ALS';
    updateServiceDetailsCard();
  });

  blsTab.addEventListener('click', () => {
    blsTab.classList.add('active');
    alsTab.classList.remove('active');
    selectedService = 'BLS';
    updateServiceDetailsCard();
  });

  // Category Buttons
  const catButtons = document.querySelectorAll('.cat-btn');
  catButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('sos-btn')) {
        window.location.href = 'sos.html';
        return;
      }
      catButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentCategory = btn.getAttribute('data-category');
      
      // Update badge type
      updateServiceDetailsCard();
    });
  });

  // Size Cards Selection
  const sizeCards = document.querySelectorAll('.size-card');
  sizeCards.forEach(card => {
    card.addEventListener('click', () => {
      sizeCards.forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      selectedSize = card.getAttribute('data-size');
    });
  });

  // Proceed Booking Button
  const proceedBtn = document.getElementById('proceed-btn');
  proceedBtn.addEventListener('click', handleBookingSubmit);

  // Segment Selection Switcher (All vs Listed on CM)
  const selectAll = document.getElementById('select-all');
  const selectListed = document.getElementById('select-listed');
  if (selectAll && selectListed) {
    selectAll.addEventListener('click', () => {
      selectAll.classList.add('active');
      selectListed.classList.remove('active');
      searchMode = 'all';
      
      // Re-trigger predictions with current input value
      const query = document.getElementById('destination-input').value.trim();
      if (isOfflineMode) {
        fetchPredictionsOffline(query);
      } else {
        fetchPredictions(query);
      }
    });

    selectListed.addEventListener('click', () => {
      selectListed.classList.add('active');
      selectAll.classList.remove('active');
      searchMode = 'listed';
      
      // Re-trigger predictions with current input value
      const query = document.getElementById('destination-input').value.trim();
      if (isOfflineMode) {
        fetchPredictionsOffline(query);
      } else {
        fetchPredictions(query);
      }
    });
  }
}

// Update Service Details inside Card
function updateServiceDetailsCard() {
  const serviceName = document.getElementById('service-name');
  const serviceBadge = document.getElementById('service-badge');
  const serviceDesc = document.getElementById('service-desc');
  const ventItem = document.getElementById('equip-vent');
  const defibItem = document.getElementById('equip-defib');
  const staffLabel = document.querySelector('#equip-staff .equip-label');

  if (selectedService === 'ALS') {
    serviceName.textContent = 'Advance Life Support';
    serviceBadge.textContent = currentCategory === 'SOS' ? 'EMERGENCY' : 'Critical';
    serviceBadge.className = 'badge badge-critical';
    serviceDesc.textContent = 'Critical cardiac event & life-threatening emergencies.';
    
    // Enable Ventilator & Defibrillator
    ventItem.style.opacity = '1';
    defibItem.style.opacity = '1';
    staffLabel.textContent = 'Paramedic + EMT';
  } else {
    serviceName.textContent = 'Basic Life Support';
    serviceBadge.textContent = currentCategory === 'SOS' ? 'EMERGENCY' : 'Standard';
    serviceBadge.className = 'badge badge-standard';
    serviceDesc.textContent = 'Non-emergency patient transport and basic care.';
    
    // Disable/dim Ventilator & Defibrillator
    ventItem.style.opacity = '0.35';
    defibItem.style.opacity = '0.35';
    staffLabel.textContent = '1 EMT Staff';
  }

  // Recalculate fares
  if (destinationCoords) {
    if (isOfflineMode) {
      const distanceKm = calculateDistance(originCoords.lat, originCoords.lng, destinationCoords.lat, destinationCoords.lng);
      updateFares(distanceKm * 1000);
    } else if (routePolyline) {
      const path = routePolyline.getPath();
      const lengthMeters = google.maps.geometry.spherical.computeLength(path);
      updateFares(lengthMeters);
    }
  } else {
    // Default fallback values
    document.getElementById('fare-compact').textContent = `₹${BASE_FARES[currentCategory][selectedService].compact}`;
    document.getElementById('fare-standard').textContent = `₹${BASE_FARES[currentCategory][selectedService].standard}`;
    document.getElementById('fare-large').textContent = `₹${BASE_FARES[currentCategory][selectedService].large}`;
  }
}

// Handle Book Submit
async function handleBookingSubmit() {
  if (!originCoords) {
    alert('Please wait or input your origin location.');
    return;
  }
  if (!destinationCoords) {
    alert('Please select a destination hospital.');
    return;
  }

  const activeFareElement = document.querySelector(`.size-card[data-size="${selectedSize}"] .size-fare`);
  const fareVal = activeFareElement.textContent.replace('₹', '');
  const fare = fareVal === 'FREE' ? 0 : parseInt(fareVal);

  const payload = {
    origin: {
      name: originName,
      lat: originCoords.lat,
      lng: originCoords.lng
    },
    destination: {
      name: destinationName,
      lat: destinationCoords.lat,
      lng: destinationCoords.lng
    },
    fare: fare,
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
      // Redirect to tracking page
      window.location.href = `/tracking.html?tripId=${journey._id}`;
    } else {
      const err = await res.json();
      alert(`Booking failed: ${err.error}`);
    }
  } catch (error) {
    console.error('Booking save error:', error);
    alert('Failed to connect to the backend server. Make sure MongoDB is running.');
  }
}

// Helper Markers Management
function addMarker(location, title, pinColor, glyph, isCustomEl = false) {
  const pinConfig = {
    background: pinColor,
    borderColor: "#f7a64a",
    scale: 1.2,
  };

  if (isCustomEl && typeof glyph === 'string') {
    pinConfig.glyphSrc = glyph;
  } else if (typeof glyph === 'string') {
    pinConfig.glyphText = glyph;
  }

  const pin = new google.maps.marker.PinElement(pinConfig);

  // Wrap pin element in a drop animation container
  const wrapper = document.createElement('div');
  wrapper.className = 'marker-drop';
  wrapper.appendChild(pin.element);

  const marker = new google.maps.marker.AdvancedMarkerElement({
    map: map,
    position: location,
    title: title,
    content: wrapper
  });

  currentMarkers.push(marker);
  return marker;
}

function clearAllMarkers() {
  currentMarkers.forEach(m => m.map = null);
  currentMarkers = [];
}

function clearRoute() {
  if (routePolyline) {
    routePolyline.setMap(null);
    routePolyline = null;
  }
  if (flowPolyline) {
    flowPolyline.setMap(null);
    flowPolyline = null;
  }
  if (flowInterval) {
    clearInterval(flowInterval);
    flowInterval = null;
  }
}

// Distance computation Helper (Haversine)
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

function renderOfflineSVGMap() {
  const mapElement = document.getElementById('map');
  const svgHtml = `
    <div style="position: relative; width: 100%; height: 100%; background: #0f172a; overflow: hidden;">
      <svg id="offline-svg" width="100%" height="100%" viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" style="display: block;">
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

        <path id="offline-route-line" d="" fill="none" stroke="#3b82f6" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.4" style="display: none;"/>
        <path id="offline-flow-line" d="" fill="none" stroke="#60a5fa" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="10, 15" style="display: none; animation: offline-dash 2.5s linear infinite;"/>
        
        <g id="offline-nearby-markers"></g>

        <g id="offline-origin" transform="translate(0, 0)" style="display: none;">
          <circle r="14" fill="#2196F3" stroke="#ffffff" stroke-width="3"/>
          <text y="4" font-family="system-ui" font-size="12" font-weight="bold" fill="#ffffff" text-anchor="middle">U</text>
        </g>

        <g id="offline-destination" transform="translate(0, 0)" style="display: none;">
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
        OFFLINE FALLBACK MODE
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

function initOfflineFallback() {
  isOfflineMode = true;
  console.log("Initializing Offline Fallback...");
  
  const mapElement = document.getElementById('map');
  const loadingElement = document.getElementById('map-loading');
  if (loadingElement) loadingElement.style.opacity = '0';
  setTimeout(() => { if (loadingElement) loadingElement.style.display = 'none'; }, 300);

  // Setup mock coordinates for Origin
  originCoords = { lat: 25.603176, lng: 85.133098 }; // Patna Junction
  originName = 'Patna Junction, Patna, Bihar (Offline)';

  // Geolocation
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        originCoords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude
        };
        originName = 'Current Location (Offline)';
        updateOfflineUI();
      },
      (error) => {
        console.warn('Geolocation failed offline. Using Patna Junction.', error);
        updateOfflineUI();
      },
      { timeout: 5000 }
    );
  } else {
    updateOfflineUI();
  }

  // Setup inputs for Autocomplete offline
  setupInputsAutocompleteOffline();
}

function updateOfflineUI() {
  const offlineSvg = document.getElementById('offline-svg');
  if (!offlineSvg) {
    renderOfflineSVGMap();
  }

  // Update origin input box
  const originInput = document.getElementById('origin-input');
  if (originInput) {
    originInput.value = originName;
  }

  // Plot Origin marker on SVG
  const originMarkerG = document.getElementById('offline-origin');
  if (originMarkerG && originCoords) {
    const proj = projectLatLngToSVG(originCoords.lat, originCoords.lng);
    originMarkerG.setAttribute('transform', `translate(${proj.x}, ${proj.y})`);
    originMarkerG.style.display = 'block';
  }

  // Draw nearby hospitals if destination is empty
  if (!destinationCoords) {
    showNearbyHospitalsOffline();
  }
}

function setupInputsAutocompleteOffline() {
  const originInput = document.getElementById('origin-input');
  const destInput = document.getElementById('destination-input');
  const dropdown = document.getElementById('custom-autocomplete-dropdown');

  // Origin field offline
  originInput.addEventListener('input', () => {
    originName = originInput.value;
  });

  // Destination custom search logic on input
  destInput.addEventListener('input', () => {
    const query = destInput.value.trim();
    if (!query) {
      clearRouteOffline();
      showNearbyHospitalsOffline();
    }
    fetchPredictionsOffline(query);
  });

  // Focus and Blur handlers
  destInput.addEventListener('focus', () => {
    const query = destInput.value.trim();
    fetchPredictionsOffline(query);
  });

  // Close dropdown on click outside
  document.addEventListener('click', (e) => {
    if (!destInput.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });
}

async function fetchPredictionsOffline(query) {
  const dropdown = document.getElementById('custom-autocomplete-dropdown');
  const recommendedItems = document.getElementById('recommended-items');
  const otherItems = document.getElementById('other-items');
  
  recommendedItems.innerHTML = '';
  otherItems.innerHTML = '';

  // Filter local Chikitsa hospitals by query match (match all if query is empty)
  const localMatches = chikitsaHospitals.filter(hosp => 
    !query ||
    hosp.name.toLowerCase().includes(query.toLowerCase()) ||
    hosp.address.toLowerCase().includes(query.toLowerCase())
  );

  if (originCoords) {
    localMatches.forEach(hosp => {
      hosp.distance = calculateDistance(originCoords.lat, originCoords.lng, hosp.latitude, hosp.longitude);
    });
    localMatches.sort((a, b) => a.distance - b.distance);
  }

  if (searchMode === 'listed') {
    // Show only Chikitsa hospitals
    document.getElementById('other-section').style.display = 'none';

    if (localMatches.length > 0) {
      document.getElementById('recommended-section').style.display = 'block';
      
      // Render ALL matching Chikitsa hospitals
      localMatches.forEach(hosp => {
        const itemEl = document.createElement('div');
        itemEl.className = 'dropdown-item';
        itemEl.innerHTML = `
          <img src="media/chikitsa.webp" alt="Chikitsa" class="item-icon-img">
          <div class="item-details">
            <span class="item-name">${hosp.name}</span>
            <span class="item-address">${hosp.address} ${hosp.distance ? `(${hosp.distance.toFixed(1)} km)` : ''}</span>
          </div>
        `;
        itemEl.addEventListener('click', () => {
          selectDestinationOffline({
            name: hosp.name,
            lat: hosp.latitude,
            lng: hosp.longitude
          });
        });
        recommendedItems.appendChild(itemEl);
      });
    } else {
      document.getElementById('recommended-section').style.display = 'block';
      recommendedItems.innerHTML = '<div class="dropdown-item" style="color: grey;">No matches found in Chikitsa</div>';
    }

    dropdown.classList.remove('hidden');
    return;
  }

  // Populate recommended list (only the single closest match)
  if (localMatches.length > 0) {
    document.getElementById('recommended-section').style.display = 'block';
    const hosp = localMatches[0];
    const itemEl = document.createElement('div');
    itemEl.className = 'dropdown-item';
    itemEl.innerHTML = `
      <img src="media/chikitsa.webp" alt="Chikitsa" class="item-icon-img">
      <div class="item-details">
        <span class="item-name">${hosp.name}</span>
        <span class="item-address">${hosp.address} ${hosp.distance ? `(${hosp.distance.toFixed(1)} km)` : ''}</span>
      </div>
    `;
    itemEl.addEventListener('click', () => {
      selectDestinationOffline({
        name: hosp.name,
        lat: hosp.latitude,
        lng: hosp.longitude
      });
    });
    recommendedItems.appendChild(itemEl);
  } else {
    document.getElementById('recommended-section').style.display = 'none';
  }

  // If query is empty, do not show other items, show only recommended list
  if (!query) {
    document.getElementById('other-section').style.display = 'none';
    dropdown.classList.remove('hidden');
    return;
  }

  // Mock Google predictions (the rest of the matches)
  if (localMatches.length > 1) {
    document.getElementById('other-section').style.display = 'block';
    
    localMatches.slice(1).forEach(hosp => {
      const itemEl = document.createElement('div');
      itemEl.className = 'dropdown-item';
      itemEl.innerHTML = `
        <div class="item-icon-generic">🏥</div>
        <div class="item-details">
          <span class="item-name">${hosp.name}</span>
          <span class="item-address">${hosp.address} ${hosp.distance ? `(${hosp.distance.toFixed(1)} km)` : ''}</span>
        </div>
      `;
      itemEl.addEventListener('click', () => {
        selectDestinationOffline({
          name: hosp.name,
          lat: hosp.latitude,
          lng: hosp.longitude
        });
      });
      otherItems.appendChild(itemEl);
    });
  } else if (localMatches.length === 0) {
    document.getElementById('other-section').style.display = 'block';
    otherItems.innerHTML = '<div class="dropdown-item" style="color: grey;">No matches found</div>';
  } else {
    document.getElementById('other-section').style.display = 'none';
  }

  dropdown.classList.remove('hidden');
}

function selectDestinationOffline(dest) {
  destinationCoords = { lat: dest.lat, lng: dest.lng };
  destinationName = dest.name;
  
  document.getElementById('destination-input').value = dest.name;
  document.getElementById('custom-autocomplete-dropdown').classList.add('hidden');

  drawRouteOffline();
}

function drawRouteOffline() {
  if (!originCoords || !destinationCoords) return;

  const nearbyContainer = document.getElementById('offline-nearby-markers');
  if (nearbyContainer) nearbyContainer.innerHTML = '';

  const originMarkerG = document.getElementById('offline-origin');
  const origProj = projectLatLngToSVG(originCoords.lat, originCoords.lng);
  if (originMarkerG) {
    originMarkerG.setAttribute('transform', `translate(${origProj.x}, ${origProj.y})`);
    originMarkerG.style.display = 'block';
  }

  const destMarkerG = document.getElementById('offline-destination');
  const destProj = projectLatLngToSVG(destinationCoords.lat, destinationCoords.lng);
  if (destMarkerG) {
    destMarkerG.setAttribute('transform', `translate(${destProj.x}, ${destProj.y})`);
    destMarkerG.style.display = 'block';
  }

  const pathD = `M ${origProj.x} ${origProj.y} L ${destProj.x} ${origProj.y} L ${destProj.x} ${destProj.y}`;
  
  const routeLine = document.getElementById('offline-route-line');
  const flowLine = document.getElementById('offline-flow-line');
  
  if (routeLine && flowLine) {
    routeLine.setAttribute('d', pathD);
    routeLine.style.display = 'block';
    
    flowLine.setAttribute('d', pathD);
    flowLine.style.display = 'block';
  }

  const distanceKm = calculateDistance(originCoords.lat, originCoords.lng, destinationCoords.lat, destinationCoords.lng);
  const distanceMeters = distanceKm * 1000;
  
  updateFares(distanceMeters);
}

function showNearbyHospitalsOffline() {
  if (!originCoords) return;

  const nearbyContainer = document.getElementById('offline-nearby-markers');
  if (!nearbyContainer) return;
  nearbyContainer.innerHTML = '';

  clearRouteOffline();

  const destMarkerG = document.getElementById('offline-destination');
  if (destMarkerG) destMarkerG.style.display = 'none';

  const chikitsaList = [...chikitsaHospitals];
  chikitsaList.forEach(hosp => {
    hosp.distance = calculateDistance(originCoords.lat, originCoords.lng, hosp.latitude, hosp.longitude);
  });
  chikitsaList.sort((a, b) => a.distance - b.distance);

  chikitsaList.slice(0, 5).forEach(hosp => {
    const proj = projectLatLngToSVG(hosp.latitude, hosp.longitude);
    
    const pinG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    pinG.setAttribute('transform', `translate(${proj.x}, ${proj.y})`);
    pinG.style.cursor = 'pointer';
    
    pinG.innerHTML = `
      <circle r="12" fill="#0284c7" stroke="#ffffff" stroke-width="2"/>
      <text y="4" font-family="system-ui" font-size="10" fill="#ffffff" text-anchor="middle">🏥</text>
      <title>${hosp.name} (${hosp.distance.toFixed(1)} km)</title>
    `;
    
    pinG.addEventListener('click', () => {
      selectDestinationOffline({
        name: hosp.name,
        lat: hosp.latitude,
        lng: hosp.longitude
      });
    });

    nearbyContainer.appendChild(pinG);
  });
}

function clearRouteOffline() {
  const routeLine = document.getElementById('offline-route-line');
  const flowLine = document.getElementById('offline-flow-line');
  if (routeLine && flowLine) {
    routeLine.style.display = 'none';
    flowLine.style.display = 'none';
  }
}
