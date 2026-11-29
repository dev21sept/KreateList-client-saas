const crypto = require('crypto');
const mongoose = require('mongoose');
const { recordEvent } = require('../services/behaviorEventService');
const { getLearningProfile, setExplicitPreference } = require('../services/sellerProfileService');
const {
  generatePriceReviewRecommendations,
  generateListingQualityRecommendations,
  listRecommendations,
  recordFeedback
} = require('../services/recommendationService');
const { runFullAccountAnalysis } = require('../services/adaptiveAnalysisOrchestrator');
const { approveRule, rejectRule, disableRule, editRule } = require('../services/ruleDiscoveryService');
const Listing = require('../models/Listing');
const SellerGroupProfile = require('../models/SellerGroupProfile');
const SellerDiscoveredRule = require('../models/SellerDiscoveredRule');
const { PRODUCT_TAXONOMY, UNCLASSIFIED } = require('../constants/productTaxonomy');

exports.ingestEvent = async (req, res) => {
  try {
    const { eventType, entityType, entityId, source, metadata, idempotencyKey } = req.body;
    if (!eventType) {
      return res.status(400).json({ success: false, message: 'eventType is required' });
    }

    const event = await recordEvent({
      userId: req.user.id,
      eventType,
      entityType,
      entityId: entityId || null,
      source,
      metadata,
      idempotencyKey: idempotencyKey || crypto.randomUUID()
    });

    res.status(202).json({ success: true, eventId: event ? event._id : null });
  } catch (err) {
    console.error('[aiAdaptiveController] ingestEvent error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to record event' });
  }
};

exports.getLearningProfile = async (req, res) => {
  try {
    const preferences = await getLearningProfile(req.user.id);
    res.json({ success: true, preferences });
  } catch (err) {
    console.error('[aiAdaptiveController] getLearningProfile error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load learning profile' });
  }
};

exports.updatePreferences = async (req, res) => {
  try {
    const { key, value } = req.body;
    if (!key) {
      return res.status(400).json({ success: false, message: 'key is required' });
    }
    const preference = await setExplicitPreference(req.user.id, key, value);
    res.json({ success: true, preference });
  } catch (err) {
    console.error('[aiAdaptiveController] updatePreferences error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to update preference' });
  }
};

exports.getRecommendations = async (req, res) => {
  try {
    const { status } = req.query;
    const recommendations = await listRecommendations(req.user.id, { status });
    res.json({ success: true, recommendations });
  } catch (err) {
    console.error('[aiAdaptiveController] getRecommendations error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load recommendations' });
  }
};

exports.submitRecommendationFeedback = async (req, res) => {
  try {
    const { action, editedPayload } = req.body;
    const recommendation = await recordFeedback(req.user.id, req.params.id, { action, editedPayload });
    if (!recommendation) {
      return res.status(404).json({ success: false, message: 'Recommendation not found' });
    }
    res.json({ success: true, recommendation });
  } catch (err) {
    console.error('[aiAdaptiveController] submitRecommendationFeedback error:', err.message);
    res.status(400).json({ success: false, message: err.message || 'Failed to record feedback' });
  }
};

// Generates fresh recommendations on demand (also run daily by adaptiveProfileCron).
exports.refreshRecommendations = async (req, res) => {
  try {
    const [priceReviews, qualityIssues] = await Promise.all([
      generatePriceReviewRecommendations(req.user.id),
      generateListingQualityRecommendations(req.user.id)
    ]);
    res.json({ success: true, created: priceReviews.length + qualityIssues.length });
  } catch (err) {
    console.error('[aiAdaptiveController] refreshRecommendations error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to refresh recommendations' });
  }
};

// Manually triggers the full classify -> group-profile -> rule-discovery pipeline (also runs
// automatically right after every platform connect, and once daily for all active users).
exports.analyze = async (req, res) => {
  try {
    const result = await runFullAccountAnalysis(req.user.id);
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[aiAdaptiveController] analyze error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to run account analysis' });
  }
};

exports.getAnalysisStatus = async (req, res) => {
  try {
    const userId = req.user.id;
    const [total, classified, groupCount, pendingRules] = await Promise.all([
      Listing.countDocuments({ user: userId, mergedInto: null }),
      Listing.countDocuments({ user: userId, mergedInto: null, productGroup: { $exists: true, $nin: [null, ''] } }),
      SellerGroupProfile.countDocuments({ user: userId }),
      SellerDiscoveredRule.countDocuments({ user: userId, status: 'pending_approval' })
    ]);
    res.json({
      success: true,
      totalListings: total,
      classifiedListings: classified,
      unclassifiedListings: total - classified,
      productGroupsFound: groupCount,
      rulesPendingApproval: pendingRules
    });
  } catch (err) {
    console.error('[aiAdaptiveController] getAnalysisStatus error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load analysis status' });
  }
};

exports.getProductGroups = async (req, res) => {
  try {
    const counts = await Listing.aggregate([
      { $match: { user: new mongoose.Types.ObjectId(req.user.id), mergedInto: null } },
      { $group: { _id: { $ifNull: ['$productGroup', UNCLASSIFIED.group] }, count: { $sum: 1 } } }
    ]);
    const countByGroup = Object.fromEntries(counts.map(c => [c._id, c.count]));

    const groups = PRODUCT_TAXONOMY.map(g => ({
      department: g.department,
      group: g.group,
      subgroups: g.subgroups,
      listingCount: countByGroup[g.group] || 0
    }));
    groups.push({ department: UNCLASSIFIED.department, group: UNCLASSIFIED.group, subgroups: [], listingCount: countByGroup[UNCLASSIFIED.group] || 0 });

    res.json({ success: true, groups });
  } catch (err) {
    console.error('[aiAdaptiveController] getProductGroups error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load product groups' });
  }
};

exports.getGroupProfile = async (req, res) => {
  try {
    const profiles = await SellerGroupProfile.find({ user: req.user.id, productGroup: req.params.productGroup }).lean();
    res.json({ success: true, profiles });
  } catch (err) {
    console.error('[aiAdaptiveController] getGroupProfile error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load group profile' });
  }
};

exports.getDiscoveredRules = async (req, res) => {
  try {
    const { status, productGroup, ruleType } = req.query;
    const query = { user: req.user.id };
    if (status) query.status = status;
    if (productGroup) query.productGroup = productGroup;
    if (ruleType) query.ruleType = ruleType;
    const rules = await SellerDiscoveredRule.find(query).sort({ productGroup: 1, ruleType: 1 }).lean();
    res.json({ success: true, rules });
  } catch (err) {
    console.error('[aiAdaptiveController] getDiscoveredRules error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load discovered rules' });
  }
};

exports.getRuleDetail = async (req, res) => {
  try {
    const rule = await SellerDiscoveredRule.findOne({ _id: req.params.ruleId, user: req.user.id }).lean();
    if (!rule) return res.status(404).json({ success: false, message: 'Rule not found' });
    res.json({ success: true, rule });
  } catch (err) {
    console.error('[aiAdaptiveController] getRuleDetail error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load rule' });
  }
};

exports.patchRule = async (req, res) => {
  try {
    const rule = await editRule(req.user.id, req.params.ruleId, req.body);
    res.json({ success: true, rule });
  } catch (err) {
    const status = err.code === 'NOT_FOUND' ? 404 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
};

exports.approveRule = async (req, res) => {
  try {
    const rule = await approveRule(req.user.id, req.params.ruleId);
    res.json({ success: true, rule });
  } catch (err) {
    const status = err.code === 'NOT_FOUND' ? 404 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
};

exports.rejectRule = async (req, res) => {
  try {
    const rule = await rejectRule(req.user.id, req.params.ruleId);
    res.json({ success: true, rule });
  } catch (err) {
    const status = err.code === 'NOT_FOUND' ? 404 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
};

exports.disableRule = async (req, res) => {
  try {
    const rule = await disableRule(req.user.id, req.params.ruleId);
    res.json({ success: true, rule });
  } catch (err) {
    const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'INVALID_STATE' ? 409 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
};
