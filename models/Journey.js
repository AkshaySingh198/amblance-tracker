const mongoose = require('mongoose');

const LocationSchema = new mongoose.Schema({
  name: { type: String, required: true },
  lat: { type: Number, required: true },
  lng: { type: Number, required: true }
}, { _id: false });

const JourneySchema = new mongoose.Schema({
  origin: { type: LocationSchema, required: true },
  destination: { type: LocationSchema, required: true },
  fare: { type: Number, required: true },
  userId: { type: String, default: 'user_default' },
  driverId: { type: String, default: 'driver_rajesh' },
  rating: { type: Number, min: 1, max: 5, default: null },
  status: { type: String, enum: ['pending', 'active', 'completed', 'cancelled'], default: 'pending' },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Journey', JourneySchema);
