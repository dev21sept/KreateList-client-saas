const mongoose = require('mongoose');

const sellerGroupProfileSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  marketplace: {
    type: String,
    required: true
  },
  productGroup: {
    type: String,
    required: true
  },
  productSubgroup: {
    type: String,
    default: ''
  },
  // Observed title field order (e.g. ['brand','style','size','color']) and what share of the
  // analyzed titles actually follow it - never a guess, only what was actually counted.
  titlePattern: {
    fieldOrder: [String],
    matchCount: Number,
    sampleCount: Number,
    avgLength: Number
  },
  descriptionPattern: {
    avgLength: Number,
    commonOpeningWords: [String],
    conditionKeywords: [String],
    sampleCount: Number
  },
  pricing: {
    median: Number,
    p25: Number,
    p75: Number,
    commonEndings: [String],
    topEnding: String,
    topEndingCount: Number,
    sampleCount: Number
  },
  // Only what's actually captured on a Listing today (shippingPrice, not a service/policy name).
  shipping: {
    freeRatio: Number,
    sampleCount: Number
  },
  // Never fabricated when weight/dimension data is missing - sampleCount reflects how many of the
  // group's listings actually had that field set, distinct from the group's total listing count.
  package: {
    medianWeightOz: Number,
    weightSampleCount: Number,
    medianDimensions: { length: Number, width: Number, height: Number },
    dimensionSampleCount: Number
  },
  // createdAt is the only reliable timestamp on Listing - this is an activity window, not a
  // "published at this time and it sold better" claim.
  listingTime: {
    commonWeekdays: [Number],
    commonHours: [Number],
    concentrationRatio: Number,
    sampleCount: Number
  },
  evidenceCount: {
    type: Number,
    default: 0
  },
  updatedAt: {
    type: Date,
    default: Date.now
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

sellerGroupProfileSchema.index({ user: 1, marketplace: 1, productGroup: 1, productSubgroup: 1 }, { unique: true });

module.exports = mongoose.models.SellerGroupProfile || mongoose.model('SellerGroupProfile', sellerGroupProfileSchema);
