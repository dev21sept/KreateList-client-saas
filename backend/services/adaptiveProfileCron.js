const User = require('../models/User');
const AiRecommendation = require('../models/AiRecommendation');
const { recomputeProfile } = require('./sellerProfileService');
const { generatePriceReviewRecommendations, generateListingQualityRecommendations } = require('./recommendationService');
const { classifyUserListings } = require('./productClassificationService');
const { buildGroupProfiles } = require('./groupProfileService');
const { discoverRules } = require('./ruleDiscoveryService');

/**
 * Daily: recompute each active user's inferred preferences, product-group profiles and candidate
 * rules, generate fresh recommendations, then expire anything past its expiresAt.
 *
 * Classification here skips the AI fallback (allowAiFallback: false) - this cycle already runs
 * across every active user daily, and silently spending AI tokens on every ambiguous listing for
 * every user on a schedule (rather than once, right after a seller connects) isn't something to do
 * without it being visible. Listings the deterministic matcher can't place stay in
 * "Unclassified / Review" until the seller's own post-connect analysis (which does allow the AI
 * fallback) or a manual "Analyze My Account" run reaches them.
 */
async function runAdaptiveProfileCycle() {
  const users = await User.find({ 'subscription.status': 'active' }).select('_id').lean();
  let profilesUpdated = 0;
  let recommendationsCreated = 0;
  let groupProfilesBuilt = 0;
  let rulesDiscovered = 0;

  for (const { _id: userId } of users) {
    try {
      await recomputeProfile(userId);
      profilesUpdated++;

      await classifyUserListings(userId, { allowAiFallback: false });
      const { profilesBuilt } = await buildGroupProfiles(userId);
      groupProfilesBuilt += profilesBuilt;
      const { candidatesWritten } = await discoverRules(userId);
      rulesDiscovered += candidatesWritten;

      const [priceReviews, qualityIssues] = await Promise.all([
        generatePriceReviewRecommendations(userId),
        generateListingQualityRecommendations(userId)
      ]);
      recommendationsCreated += priceReviews.length + qualityIssues.length;
    } catch (err) {
      console.error(`[AdaptiveAI] cycle failed for user ${userId}:`, err.message);
    }
  }

  const { modifiedCount: expired } = await AiRecommendation.updateMany(
    { status: 'proposed', expiresAt: { $lte: new Date() } },
    { $set: { status: 'expired' } }
  );

  return { profilesUpdated, recommendationsCreated, groupProfilesBuilt, rulesDiscovered, expired };
}

module.exports = { runAdaptiveProfileCycle };
