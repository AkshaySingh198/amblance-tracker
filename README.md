# 🚑 Chikitsa Mitra — Ambulance Booking & Live Tracking System

A full-stack, real-time emergency healthcare routing and ambulance booking platform that connects patients to nearby hospitals and tracks ambulance dispatches in real-time. Designed with premium visual aesthetics, robust error failovers, and modular routing.

---

## 🌟 Key Features

*   **Smart Booking Dashboard (`index.html`)**: Interactive booking UI utilizing Google Maps, allowing users to select pickup points, choose ambulance types (ALS/BLS), customize vehicle size, and view estimated fares.
*   **Instant SOS Flow (`sos.html`)**: A critical 10-second cancelable emergency flow that automatically resolves the user's location and dispatches an ambulance at flat zero-rate.
*   **Live Tracking Engine (`tracking.html`)**: Real-time map displaying driver movements through multiple phases (En Route to Patient $\rightarrow$ Onboard to Hospital) with dynamically rotating vehicle markers.
*   **Mid-Trip Redirection (`change-destination.js`)**: Real-time destination changes during active transits, recalculating paths, fares, and tracking states on the fly.
*   **Admin Simulator (`simulator.html`)**: Real-time vehicle simulation interface that updates active coordinates in MongoDB and synchronizes across clients via Firebase / local BroadcastChannel fallbacks.
*   **Resilient API Failovers**: Automated geocoding fallback to OpenStreetMap Nominatim and local-first browser simulation when external API keys or databases are unavailable.

---

## 🛠️ Technology Stack

*   **Backend**: Node.js, Express.js
*   **Database**: MongoDB (Mongoose ODM)
*   **Real-time Synced Layer**: Firebase Realtime Database
*   **Frontend**: Vanilla HTML5, CSS3, Vanilla ES6 JavaScript
*   **Map & Location Services**: Google Maps JavaScript SDK, Places API, Google Routes API

---

## 📁 Project Directory Structure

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

## 🚀 Getting Started

### 📋 Prerequisites
*   [Node.js](https://nodejs.org/) (v16+ recommended)
*   [MongoDB](https://www.mongodb.com/) (running locally or via MongoDB Atlas connection string)

### 📥 Installation & Setup

1. **Clone the Repository**
   ```bash
   git clone <repository_url>
   cd map-respose
   ```

2. **Install Dependencies**
   ```bash
   npm install
   ```

3. **Configure Environment Variables**
   Create a `.env` file in the root directory based on the following keys:
   ```env
   # Server configuration
   PORT=3000
   MONGODB_URI=mongodb://127.0.0.1:27017/chikitsa

   # Google Maps Platform Key
   GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_MAPS_API_KEY

   # Firebase Configuration (Optional: client-side simulation is used if blank)
   FIREBASE_API_KEY=YOUR_FIREBASE_API_KEY
   FIREBASE_AUTH_DOMAIN=YOUR_FIREBASE_AUTH_DOMAIN
   FIREBASE_DATABASE_URL=YOUR_FIREBASE_DATABASE_URL
   FIREBASE_PROJECT_ID=YOUR_FIREBASE_PROJECT_ID
   FIREBASE_STORAGE_BUCKET=YOUR_FIREBASE_STORAGE_BUCKET
   FIREBASE_MESSAGING_SENDER_ID=YOUR_FIREBASE_SESSAGING_SENDER_ID
   FIREBASE_APP_ID=YOUR_FIREBASE_APP_ID
   ```

4. **Run the Server**
   * **Development Mode** (with nodemon reloading):
     ```bash
     npm run dev
     ```
   * **Production Start**:
     ```bash
     npm start
     ```
   The application will be running at `http://localhost:3000`.

---

## 📡 API Reference (`/api/*`)

All REST endpoints are handled securely in [routes/api.js](file:///c:/Users/as770/webdev/map-respose/routes/api.js):

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/config` | `GET` | Returns active Google Maps and Firebase config credentials. |
| `/api/hospitals` | `GET` | Fetches local hospitals list from `chikitsa.json`. |
| `/api/journeys` | `GET` | Lists all active journeys (used for Simulator selection). |
| `/api/journeys` | `POST` | Creates a new booking journey (origins, destinations, active status). |
| `/api/journeys/:id` | `GET` | Fetches details and status of a specific journey. |
| `/api/journeys/:id` | `PUT` | Updates journey details (destination updates, status changes, ratings). |
| `/api/routes/recalculate` | `POST` | Proxies Google Routes API request to calculate paths, distances, and polylines. |

---

## 🛡️ Resiliency & Fallback Strategy

The application is built to handle connection issues and API key limitations gracefully:

1. **Google Maps SDK Loader Failure**: Automatically switches to an offline fallback simulation showing static location maps and local mock data.
2. **Google Geocoding Service Failover**: If the Google Geocoder returns a `REQUEST_DENIED` status, it immediately routes requests to **OpenStreetMap's Nominatim Reverse Geocoding API** to fetch address labels.
3. **Database & Firebase Interruptions**: Seamlessly falls back to local browser storage/BroadcastChannel communication if real-time cloud connections are interrupted.
