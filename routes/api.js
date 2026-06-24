const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const Journey = require('../models/Journey');

// Google Maps API Key from env
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || '';

// Path to chikitsa.json
const chikitsaPath = path.join(__dirname, '..', 'data', 'chikitsa.json');

// Helper to read chikitsa.json
function getChikitsaHospitals() {
  try {
    if (fs.existsSync(chikitsaPath)) {
      const rawData = fs.readFileSync(chikitsaPath, 'utf8');
      const data = JSON.parse(rawData);
      return data.hospitals || [];
    }
  } catch (error) {
    console.error('Error reading chikitsa.json:', error);
  }
  return [];
}

// GET /api/hospitals - Retrieve hospitals from chikitsa.json
router.get('/hospitals', (req, res) => {
  const hospitals = getChikitsaHospitals();
  res.json(hospitals);
});

// GET /api/journeys - List active journeys (for the simulator)
router.get('/journeys', async (req, res) => {
  try {
    const journeys = await Journey.find({ status: 'active' }).sort({ createdAt: -1 });
    res.json(journeys);
  } catch (error) {
    console.error('Error listing journeys:', error);
    res.status(500).json({ error: 'Server error listing journeys.' });
  }
});

// POST /api/journeys - Create a new journey
router.post('/journeys', async (req, res) => {
  try {
    const { origin, destination, fare, userId, driverId } = req.body;
    
    if (!origin || !destination || (fare === undefined || fare === null)) {
      return res.status(400).json({ error: 'Missing required journey fields.' });
    }

    const journey = new Journey({
      origin,
      destination,
      fare,
      userId,
      driverId,
      status: 'active'
    });

    await journey.save();
    res.status(201).json(journey);
  } catch (error) {
    console.error('Error creating journey:', error);
    res.status(500).json({ error: 'Server error creating journey.' });
  }
});

// GET /api/journeys/:id - Get journey details
router.get('/journeys/:id', async (req, res) => {
  try {
    const journey = await Journey.findById(req.params.id);
    if (!journey) {
      return res.status(404).json({ error: 'Journey not found.' });
    }
    res.json(journey);
  } catch (error) {
    console.error('Error fetching journey:', error);
    res.status(500).json({ error: 'Server error fetching journey.' });
  }
});

router.put('/journeys/:id', async (req, res) => {
  try {
    const { status, rating, destination } = req.body;
    const updateData = {};
    if (status) updateData.status = status;
    if (rating !== undefined) updateData.rating = rating;
    if (destination) updateData.destination = destination;

    const journey = await Journey.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    );

    if (!journey) {
      return res.status(404).json({ error: 'Journey not found.' });
    }
    res.json(journey);
  } catch (error) {
    console.error('Error updating journey:', error);
    res.status(500).json({ error: 'Server error updating journey.' });
  }
});

// POST /api/routes/recalculate - Proxy Google Routes API requests
router.post('/routes/recalculate', async (req, res) => {
  try {
    const { origin, destination } = req.body;
    if (!origin || !destination) {
      return res.status(400).json({ error: 'Missing origin or destination coordinates.' });
    }

    const requestBody = {
      origin: {
        location: { latLng: { latitude: origin.lat, longitude: origin.lng } }
      },
      destination: {
        location: { latLng: { latitude: destination.lat, longitude: destination.lng } }
      },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      computeAlternativeRoutes: false,
      languageCode: 'en-IN',
      units: 'METRIC'
    };

    const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_MAPS_API_KEY,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'
      },
      body: JSON.stringify(requestBody)
    });

    const data = await response.json();
    res.json(data);
  } catch (error) {
    console.error('Routes API proxy error:', error);
    res.status(500).json({ error: 'Failed to fetch driving route.' });
  }
});

// GET /api/config - Safe Endpoint to supply configuration parameters to the frontend
router.get('/config', (req, res) => {
  res.json({
    googleMapsApiKey: GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '',
    firebase: {
      apiKey: process.env.FIREBASE_API_KEY || '',
      authDomain: process.env.FIREBASE_AUTH_DOMAIN || '',
      databaseURL: process.env.FIREBASE_DATABASE_URL || '',
      projectId: process.env.FIREBASE_PROJECT_ID || '',
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
      appId: process.env.FIREBASE_APP_ID || ''
    }
  });
});

module.exports = router;
