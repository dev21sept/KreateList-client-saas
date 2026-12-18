const mongoose = require('mongoose');

const sellerDiscoveredRuleSchema = new mongoose.Schema({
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
  ruleType: {
    type: String,
    enum: ['title', 'description', 'pricing', 'condition', 'item_specific', 'shipping', 'package', 'listing_time'],
    required: true
  },
  name: {
    type: String,
    required: true
  },
  conditions: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  action: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  // Every candidate must be traceable to what actually supports it (spec section 9.2).
  evidence: {
    matchedCount: Number,
    sampleCount: Number,
    matchRate: Number,
    dateRangeStart: Date,
    dateRangeEnd: Date
  },
  confidence: {
    type: Number,
    required: true
  },
  status: {
    type: String,
    enum: ['discovered', 'pending_approval', 'approved', 'edited', 'rejected', 'disabled', 'superseded'],
    default: 'pending_approval'
  },
  priority: {
    type: Number,
    default: 50
  },
  version: {
    type: Number,
    default: 1
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

sellerDiscoveredRuleSchema.index({ user: 1, marketplace: 1, productGroup: 1, ruleType: 1, status: 1 });

module.exports = mongoose.models.SellerDiscoveredRule || mongoose.model('SellerDiscoveredRule', sellerDiscoveredRuleSchema);
