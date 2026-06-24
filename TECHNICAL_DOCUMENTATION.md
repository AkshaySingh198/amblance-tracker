# Technical Documentation: Chikitsa Mitra - Ambulance Booking & Live Tracking System

A full-stack, real-time emergency healthcare routing and ambulance booking platform that connects patients to nearby hospitals and tracks ambulance dispatches in real-time.

---


### Tech Stack
- **Backend**: Node.js, Express.js
- **Database**: MongoDB (Mongoose ODM)
- **Frontend**: Vanilla JavaScript, HTML5, CSS3
- **APIs & Services**: Google Maps Platform (Maps JavaScript API, Places API, Place Autocomplete API), OpenStreetMap Nominatim API (Fallback Geocoding)

### Project Directory Structure
```
map-respose/
├── server.js                     # Express application entry point
├── .env                          # Environment variables configuration
├── TECHNICAL_DOCUMENTATION.md    # System technical documentation
├── data/
│   └── chikitsa.json             # Seed data for recommended/listed hospitals
├── models/
│   └── Journey.js                # Mongoose Schema for booking journeys
├── routes/
│   └── api.js                    # REST API endpoints for hospitals, journeys, and config
└── public/                       # Frontend assets
    ├── index.html                # Booking dashboard main UI
    ├── sos.html                  # SOS emergency booking UI
    ├── tracking.html             # Live map tracking UI
    ├── simulator.html            # Admin dashboard for trip simulation
    ├── css/
    │   ├── index.css             # Main stylesheet (glassmorphism dashboard)
    │   ├── sos.css               # SOS countdown stylesheet (pulsing animations)
    │   ├── tracking.css          # Live tracking stylesheet
    │   └── simulator.css         # Simulation UI stylesheet
    └── js/
        ├── app.js                # Dashboard controller and map setup
        ├── sos.js                # SOS countdown, geocoding & booking controller
        ├── tracking.js           # Live tracking page core engine
        ├── change-destination.js # Mid-trip destination alteration logic
        └── simulator.js          # Simulated vehicle movement engine
```

---

## Database Models

### Journey Schema ([Journey.js](file:///c:/Users/as770/webdev/map-respose/models/Journey.js))
Represents a trip booked by a user, including coordinates, pricing, active driver details, and current booking state.

| Field | Type | Description |
| :--- | :--- | :--- |
| `origin` | `LocationSchema` | Nested object containing `{ name, lat, lng }` of the starting position |
| `destination` | `LocationSchema` | Nested object containing `{ name, lat, lng }` of the target hospital |
| `fare` | `Number` | Total trip cost in INR (₹) (set to `0` for flat-rate SOS emergencies) |
| `userId` | `String` | Unique identifier for the user (default: `'user_default'`) |
| `driverId` | `String` | Assigned driver identifier (default: `'driver_rajesh'`) |
| `rating` | `Number` | Optional post-trip user review (1 to 5 stars) |
| `status` | `String` | Current journey phase: `'pending'`, `'active'`, `'completed'`, or `'cancelled'` |
| `createdAt` | `Date` | Time stamp of booking creation |

---

## Core System Modules

### 1. **Booking Dashboard Home Page (`index.html` & `app.js`)**
- **Dynamic Maps Initialization**:
  - Dynamically injects Google Maps SDK using key requested from `/api/config`.
  - Centers map viewport on current location using browser Geolocation API.
- **Customized Autocomplete Suggestions**:
  - The destination search combines locally-served recommended hospitals (`/api/hospitals`) and external Google Places Autocomplete API queries.
  - Custom UI matches local branding with details on hospital distance.
- **Service Configuration Bottom Sheet**:
  - Allows selecting Ambulance type: **ALS** (Advance Life Support) or **BLS** (Basic Life Support) with toggleable equipment list.
  - Allows choosing ambulance size (**Compact SUV**, **Standard Van**, or **Large Box Truck**) dynamically updating the calculated fare.
  - Triggers booking creation and redirects to live tracking on completion.

### 2. **SOS Emergency Booking Flow (`sos.html` & `sos.js`)**
- **Instant SOS Dispatch**:
  - Provides a critical 10-second cancelable countdown timer with pulsing audio-visual effects.
  - Fetches the user's coordinates and runs reverse-geocoding (with automatic API fallback).
- **Silent DB Booking**:
  - Creates a flat-rate SOS booking in MongoDB on countdown expiry.
  - Updates UI to display allocated driver details ("Rajesh", Contact info, Vehicle details) and enables real-time tracking navigation.

### 3. **Live Tracking Engine (`tracking.html` & `tracking.js`)**
Tracks journey progress across two consecutive simulation phases:
- **Phase 1: Driver En Route to Patient**:
  - Displays the driver moving from their starting location to the patient's pickup coordinates.
  - Renders a **Cancel Request** button that updates the MongoDB journey status to `'cancelled'` and redirects home.
- **Phase 2: Patient Onboard En Route to Hospital**:
  - Promotes state automatically once the driver arrives.
  - Guides driver toward the destination hospital.
  - Renders a **Change Destination** button.
- **Marker Orientation**:
  - High-resolution ambulance marker rotates dynamically along the calculated route bearing, keeping the vehicle correctly oriented.
- **Map Container Optimization**:
  - Reuses the global `mainMap` and `driverMarker` instances to prevent redrawing and resource leaks between phases.

### 4. **Mid-Trip Destination Alteration (`change-destination.js`)**
- Allows users in Phase 2 of tracking to select a new destination hospital mid-trip.
- Renders an inline modal overlay with Google Places Autocomplete styling.
- Ensures validations are met:
  - If the new destination is identical to the current one, it raises a warning dialog and continues tracking.
  - If the destination changes, it makes a PUT request `/api/journeys/:id` updating the database coordinates, recalculating the route, resetting simulation intervals, and redrawing the new path on the map.

### 5. **Admin Journey Simulator (`simulator.html` & `simulator.js`)**
- Interactive panel used to mock ambulance movements along routes.
- Feeds real-time coordinate updates back to the database, simulating vehicle velocity, bearing angles, and path coordinates.

---

## Geocoding API Failover Strategy

To bypass Google Maps Geocoding API key restrictions (e.g. `GEOCODER_GEOCODE: REQUEST_DENIED`), the codebase employs an automated failover strategy to **OpenStreetMap's Nominatim Reverse Geocoding API**.

```mermaid
graph TD
  A[Request Reverse Geocoding] --> B{Google Geocoding Service}
  B -- Success (OK) --> C[Format Address & Update UI]
  B -- Fails / Request Denied --> D[Fallback: Fetch from OpenStreetMap Nominatim]
  D -- Success --> C
  D -- Fails --> E[Use Coordinate Strings/Default Patna, Bihar]
```

This ensures the user's current coordinates or destination changes will resolve to human-readable locations (e.g., `"Patna Junction, Patna, Bihar"`) regardless of Google Maps project billing or API limitations.

---

## API Endpoints (`routes/api.js`)

### 1. Configuration
- **`GET /api/config`**: Returns the active Google Maps API key defined in environment variables.

### 2. Hospital Management
- **`GET /api/hospitals`**: Returns list of recommended hospitals, read from `data/chikitsa.json`.

### 3. Journey Operations
- **`POST /api/journeys`**: Creates a new booking. Flat rates apply for Category: `SOS` (fare set to `0`).
- **`GET /api/journeys/:id`**: Fetches the status, coordinates, and details of a specific journey.
- **`PUT /api/journeys/:id`**: Updates journey fields (such as changing destination coordinates or modifying status to `'cancelled'`).

---

## Error Handling & Resiliency

| Failure Scenario | Resolution Mechanism |
| :--- | :--- |
| **Google Maps Script Fails to Load** | Trigger offline simulation fallback. Displays static local maps and operates via simulated arrays. |
| **Geolocation Denied by Browser** | Revert to Patna Junction (`25.603176, 85.133098`) as the default starting position. |
| **Google Geocoder Request Denied** | Instantly redirect requests to Nominatim (`nominatim.openstreetmap.org`) API. |
| **Database Connection Interruption** | Log errors, bypass write blockers for mock simulations, and continue frontend countdowns seamlessly. |
