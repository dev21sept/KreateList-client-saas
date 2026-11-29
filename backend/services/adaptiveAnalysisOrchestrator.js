const { classifyUserListings } = require('./productClassificationService');
const { buildGroupProfiles } = require('./groupProfileService');
const { discoverRules } = require('./ruleDiscoveryService');

/**
 * Full Adaptive AI account analysis: classify -> build per-group profiles -> discover candidate
 * rules. Each stage only touches its own data and is independently safe to re-run (classification
 * skips already-classified listings, profile-building/rule-discovery are both upserts), so this is
 * safe to call repeatedly (on every reconnect, and once daily from the cron) without duplicating
 * anything.
 */
async function runFullAccountAnalysis(userId, { allowAiFallback = true } = {}) {
  const classification = await classifyUserListings(userId, { allowAiFallback });
  const profiles = await buildGroupProfiles(userId);
  const rules = await discoverRules(userId);
  return { classification, profiles, rules };
}

module.exports = { runFullAccountAnalysis };
