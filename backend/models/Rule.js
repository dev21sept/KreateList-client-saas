const mongoose = require('mongoose');

const ruleSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  name: {
    type: String,
    required: [true, 'Please add a rule name']
  },
  title_sequence: {
    type: [String],
    default: []
  },
  description_prompt: {
    type: String,
    default: ''
  },
  description_template: {
    type: String,
    default: ''
  },
  condition_note: {
    type: String,
    default: ''
  },
  fulfillmentPolicyId: {
    type: String,
    default: ''
  },
  paymentPolicyId: {
    type: String,
    default: ''
  },
  returnPolicyId: {
    type: String,
    default: ''
  },
  locationKey: {
    type: String,
    default: ''
  },
  packageWeight: {
    lbs: { type: Number, default: 0 },
    oz: { type: Number, default: 0 }
  },
  packageDimensions: {
    length: { type: Number, default: 0 },
    width: { type: Number, default: 0 },
    height: { type: Number, default: 0 }
  },
  isDefault: {
    type: Boolean,
    default: false
  },
  // AI Pricing Strategy
  priceEndingType: {
    type: String,
    enum: ['99', '50', '00', 'custom'],
    default: '99'
  },
  customEnding: {
    type: Number,
    default: 0
  },
  marketSource: {
    type: String,
    enum: ['sold_comps', 'active_listings'],
    default: 'sold_comps'
  },
  marketPosition: {
    type: String,
    enum: ['mid', 'top', 'bottom'],
    default: 'mid'
  },
  pricingMarketplace: {
    type: String,
    enum: ['ebay', 'poshmark', 'mercari', 'etsy'],
    default: 'ebay'
  },
  offersEnabled: {
    type: Boolean,
    default: false
  },
  offerType: {
    type: String,
    enum: ['percentage', 'fixed'],
    default: 'percentage'
  },
  offerValue: {
    type: Number,
    default: 15
  },
  freeShippingEnabled: {
    type: Boolean,
    default: false
  },
  estimatedShippingCost: {
    type: Number,
    default: 8
  },
  // Which Mercari prepaid carrier rate (from the real Mercari rate table) estimatedShippingCost
  // was computed from, when pricingMarketplace is 'mercari'. Blank for other marketplaces.
  mercariShippingCarrier: {
    type: String,
    default: ''
  },
  promotionEnabled: {
    type: Boolean,
    default: false
  },
  promotionRate: {
    type: Number,
    default: 5
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model('Rule', ruleSchema);

