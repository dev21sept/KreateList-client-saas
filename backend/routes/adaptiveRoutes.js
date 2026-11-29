const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { requireActiveSubscription } = require('../middleware/subscriptionCheck');
const {
  ingestEvent,
  getLearningProfile,
  updatePreferences,
  getRecommendations,
  submitRecommendationFeedback,
  refreshRecommendations,
  analyze,
  getAnalysisStatus,
  getProductGroups,
  getGroupProfile,
  getDiscoveredRules,
  getRuleDetail,
  patchRule,
  approveRule,
  rejectRule,
  disableRule
} = require('../controllers/aiAdaptiveController');

router.post('/events', protect, ingestEvent);
router.get('/learning-profile', protect, getLearningProfile);
router.patch('/preferences', protect, updatePreferences);
router.get('/recommendations', protect, getRecommendations);
router.post('/recommendations/:id/feedback', protect, submitRecommendationFeedback);
router.post('/recommendations/refresh', protect, requireActiveSubscription, refreshRecommendations);

router.post('/analyze', protect, requireActiveSubscription, analyze);
router.get('/analysis-status', protect, getAnalysisStatus);
router.get('/product-groups', protect, getProductGroups);
router.get('/groups/:productGroup/profile', protect, getGroupProfile);
router.get('/rules/discovered', protect, getDiscoveredRules);
router.get('/rules/:ruleId', protect, getRuleDetail);
router.patch('/rules/:ruleId', protect, patchRule);
router.post('/rules/:ruleId/approve', protect, approveRule);
router.post('/rules/:ruleId/reject', protect, rejectRule);
router.post('/rules/:ruleId/disable', protect, disableRule);

module.exports = router;
