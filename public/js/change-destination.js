// Change Destination and Cancel request features
let sessionToken = null;
let selectedPlaceCoords = null;
let selectedPlaceName = "";
let recommendedHospitals = [];

document.addEventListener('DOMContentLoaded', () => {
  setupCancelFeature();
  setupChangeDestFeature();
  loadRecommendedHospitals();
});

// Load recommended hospitals for local suggestions
async function loadRecommendedHospitals() {
  try {
    const res = await fetch('/api/hospitals');
    if (res.ok) {
      recommendedHospitals = await res.json();
    }
  } catch (err) {
    console.error("Failed to load recommended hospitals list:", err);
  }
}

// Cancel Request (Phase 1)
function setupCancelFeature() {
  const cancelBookingBtn = document.getElementById('cancel-booking-btn');
  if (cancelBookingBtn) {
    cancelBookingBtn.addEventListener('click', async () => {
      const confirmCancel = confirm("Are you sure you want to cancel this emergency ambulance request?");
      if (!confirmCancel) return;

      try {
        const res = await fetch(`/api/journeys/${tripId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'cancelled' })
        });

        if (res.ok) {
          alert("Your request has been cancelled.");
          window.location.href = '/';
        } else {
          alert("Cancellation failed. Please try again.");
        }
      } catch (err) {
        console.error("Error cancelling journey:", err);
        alert("Failed to connect to the backend server. Returning to home.");
        window.location.href = '/';
      }
    });
  }
}

// Change Destination (Phase 2)
function setupChangeDestFeature() {
  const btnChangeDest = document.getElementById('btn-change-dest');
  const modal = document.getElementById('change-destination-modal');
  const btnClose = document.getElementById('cancel-change-dest-btn');
  const btnConfirm = document.getElementById('confirm-change-dest-btn');
  const changeDestInput = document.getElementById('change-dest-input');
  const dropdown = document.getElementById('change-dest-dropdown');
  const recSection = document.getElementById('change-dest-recommended-section');
  const recItems = document.getElementById('change-dest-recommended-items');
  const otherSection = document.getElementById('change-dest-other-section');
  const otherItems = document.getElementById('change-dest-other-items');

  if (!btnChangeDest || !modal) return;

  // Open modal
  btnChangeDest.addEventListener('click', () => {
    modal.classList.remove('hidden');
    changeDestInput.value = '';
    selectedPlaceCoords = null;
    selectedPlaceName = "";
    btnConfirm.setAttribute('disabled', 'true');
    dropdown.classList.add('hidden');
    recItems.innerHTML = '';
    otherItems.innerHTML = '';
    recSection.style.display = 'none';
    otherSection.style.display = 'none';
  });

  // Close modal
  const closeModal = () => {
    modal.classList.add('hidden');
  };
  if (btnClose) btnClose.addEventListener('click', closeModal);

  // Focus input: Initialize Places session token
  changeDestInput.addEventListener('focus', async () => {
    if (!sessionToken && typeof google !== 'undefined' && google.maps && google.maps.importLibrary) {
      try {
        const { AutocompleteSessionToken } = await google.maps.importLibrary("places");
        sessionToken = new AutocompleteSessionToken();
      } catch (err) {
        console.warn("Failed to load AutocompleteSessionToken class:", err);
      }
    }
  });

  // Input listener: Fetch local and remote suggestions
  changeDestInput.addEventListener('input', async () => {
    const query = changeDestInput.value.trim();
    
    // Clear items first
    recItems.innerHTML = '';
    otherItems.innerHTML = '';
    recSection.style.display = 'none';
    otherSection.style.display = 'none';

    if (!query) {
      dropdown.classList.add('hidden');
      return;
    }

    // 1. Filter local recommended hospitals first
    const localMatches = recommendedHospitals.filter(h => 
      h.name.toLowerCase().includes(query.toLowerCase()) || 
      h.address.toLowerCase().includes(query.toLowerCase())
    );

    if (localMatches.length > 0) {
      recSection.style.display = 'block';
      localMatches.forEach(hosp => {
        const itemEl = document.createElement('div');
        itemEl.className = 'dropdown-item';
        itemEl.innerHTML = `
          <div class="item-icon-generic">
            <img style="width:70%" src="media/hospital.gif" alt="hos">
          </div>
          <div class="item-details">
            <span class="item-name">⭐ ${hosp.name}</span>
            <span class="item-address">${hosp.address}</span>
          </div>
        `;
        
        itemEl.addEventListener('click', () => {
          changeDestInput.value = hosp.name;
          dropdown.classList.add('hidden');
          selectedPlaceCoords = { lat: hosp.latitude, lng: hosp.longitude };
          selectedPlaceName = hosp.name;
          btnConfirm.removeAttribute('disabled');
        });
        recItems.appendChild(itemEl);
      });
    }

    // 2. Fetch from Google Places Autocomplete API
    if (typeof google !== 'undefined' && google.maps && google.maps.importLibrary) {
      try {
        const { AutocompleteSuggestion } = await google.maps.importLibrary("places");
        const request = {
          input: query,
          includedRegionCodes: ["in"],
          includedPrimaryTypes: ["hospital"],
          sessionToken: sessionToken
        };

        const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
        
        if (suggestions && suggestions.length > 0) {
          let hasOtherSuggestions = false;
          
          suggestions.forEach(suggestion => {
            const pred = suggestion.placePrediction;
            const mainText = (pred.mainText && pred.mainText.text) ? pred.mainText.text : (pred.text ? pred.text.text : '');
            const secondaryText = (pred.secondaryText && pred.secondaryText.text) ? pred.secondaryText.text : '';

            // Avoid showing duplicates of local recommended hospitals
            const isDuplicate = localMatches.some(lh => lh.name.toLowerCase() === mainText.toLowerCase());
            if (isDuplicate) return;

            hasOtherSuggestions = true;
            const itemEl = document.createElement('div');
            itemEl.className = 'dropdown-item';
            itemEl.innerHTML = `
              <div class="item-icon-generic">
                <img style="width:70%" src="media/hospital.gif" alt="hos">
              </div>
              <div class="item-details">
                <span class="item-name">${mainText}</span>
                <span class="item-address">${secondaryText}</span>
              </div>
            `;

            itemEl.addEventListener('click', async () => {
              changeDestInput.value = mainText;
              dropdown.classList.add('hidden');

              try {
                const place = pred.toPlace();
                await place.fetchFields({ fields: ['location', 'displayName'] });
                
                if (place.location) {
                  selectedPlaceCoords = {
                    lat: place.location.lat(),
                    lng: place.location.lng()
                  };
                  selectedPlaceName = place.displayName || mainText;
                  btnConfirm.removeAttribute('disabled');
                }
              } catch (err) {
                console.error("Error fetching place details:", err);
              }
            });
            otherItems.appendChild(itemEl);
          });

          if (hasOtherSuggestions) {
            otherSection.style.display = 'block';
          }
        }
      } catch (err) {
        console.error("Google Places Autocomplete error:", err);
      }
    }

    // Toggle dropdown visibility
    if (localMatches.length > 0 || otherItems.children.length > 0) {
      dropdown.classList.remove('hidden');
    } else {
      dropdown.classList.add('hidden');
    }
  });

  // Confirm Redirection Click
  btnConfirm.addEventListener('click', async () => {
    if (!selectedPlaceCoords || !journeyData || !journeyData.destination) return;

    const prevDest = journeyData.destination;
    let isSame = false;

    // Compare with current destination (Job 1)
    if (typeof google !== 'undefined' && google.maps && google.maps.geometry && google.maps.geometry.spherical) {
      const dist = google.maps.geometry.spherical.computeDistanceBetween(
        new google.maps.LatLng(selectedPlaceCoords.lat, selectedPlaceCoords.lng),
        new google.maps.LatLng(prevDest.lat, prevDest.lng)
      );
      // Under 5 meters is treated as the same location
      if (dist < 5.0) {
        isSame = true;
      }
    } else {
      // Fallback coordinate comparison
      const diffLat = Math.abs(selectedPlaceCoords.lat - prevDest.lat);
      const diffLng = Math.abs(selectedPlaceCoords.lng - prevDest.lng);
      if (diffLat < 0.0001 && diffLng < 0.0001) {
        isSame = true;
      }
    }

    if (isSame) {
      alert("Same as previous.");
      closeModal();
      return;
    }

    // New destination (Job 2): Update backend
    try {
      const res = await fetch(`/api/journeys/${tripId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destination: {
            name: selectedPlaceName,
            lat: selectedPlaceCoords.lat,
            lng: selectedPlaceCoords.lng
          }
        })
      });

      if (res.ok) {
        const updatedTrip = await res.json();
        
        // Update local object
        journeyData.destination = updatedTrip.destination;

        // Show toast alert
        const banner = document.getElementById('trip-alert-banner');
        const alertMsg = document.getElementById('alert-message');
        if (banner && alertMsg) {
          banner.classList.remove('hidden');
          alertMsg.textContent = `Ambulance redirected to ${selectedPlaceName}!`;
          setTimeout(() => {
            banner.classList.add('hidden');
          }, 3500);
        }

        // Update destination UI labels
        document.getElementById('modal-dest-name').textContent = selectedPlaceName;
        const sheetDestName = document.getElementById('sheet-dest-name');
        if (sheetDestName) {
          sheetDestName.textContent = selectedPlaceName;
        }
        const destNameElements = document.querySelectorAll('.destination-name');
        destNameElements.forEach(el => {
          el.textContent = selectedPlaceName;
        });

        // Recalculate route and redraw mainMap (Phase 2)
        if (currentPhase === 2) {
          const freshOrigin = lastKnownLocation || journeyData.origin;
          await loadAndDrawPhase2Route(freshOrigin);
          simRouteIndex = 0; // restart driving steps along new path
          if (!isSimulationActive) {
            startLocalPhase2Simulation();
          }
        }

        closeModal();
      } else {
        alert("Failed to redirect ambulance. Please try again.");
      }
    } catch (err) {
      console.error("Error updating destination:", err);
      alert("Failed to connect to the backend server. Please check connection.");
    }
  });

  // Click outside to hide suggestion dropdown
  document.addEventListener('click', (e) => {
    if (e.target !== changeDestInput && !dropdown.contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });
}
