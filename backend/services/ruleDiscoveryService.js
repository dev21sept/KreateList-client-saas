const SellerGroupProfile = require('../models/SellerGroupProfile');
const SellerDiscoveredRule = require('../models/SellerDiscoveredRule');

// Spec section 9.3 - below this, a pattern stays an observation inside the group profile and is
// never promoted to a seller-facing "rule" candidate at all.
const RULE_CONFIDENCE_FLOOR = 0.6;

function upsertCandidate(userId, profile, { ruleType, name, conditions, action, matchedCount, sampleCount, confidence }) {
  if (confidence < RULE_CONFIDENCE_FLOOR || sampleCount < 1) return null;
  return SellerDiscoveredRule.findOneAndUpdate(
    { user: userId, marketplace: profile.marketplace, productGroup: profile.productGroup, productSubgroup: profile.productSubgroup || '', ruleType },
    {
      $setOnInsert: { status: 'pending_approval', priority: 50, version: 1, createdAt: new Date() },
      $set: {
        name,
        conditions,
        action,
        evidence: { matchedCount, sampleCount, matchRate: sampleCount ? matchedCount / sampleCount : 0, dateRangeEnd: new Date() },
        confidence,
        updatedAt: new Date()
      }
    },
    { upsert: true }
  );
}

/**
 * Converts one group's observed patterns into candidate rules. Only ever reads from the already-
 * computed SellerGroupProfile - no new statistics are derived here, just the evidence -> rule
 * conversion, so profile and rule evidence can never drift from each other.
 */
function candidatesForProfile(profile) {
  const candidates = [];

  const tp = profile.titlePattern;
  if (tp && tp.fieldOrder?.length >= 2 && tp.sampleCount >= 5) {
    candidates.push({
      ruleType: 'title',
      name: `Title field order: ${tp.fieldOrder.join(' + ')}`,
      conditions: { fields_available: tp.fieldOrder },
      action: { operation: 'order_title_fields', field_order: tp.fieldOrder },
      matchedCount: tp.matchCount,
      sampleCount: tp.sampleCount,
      confidence: tp.sampleCount ? tp.matchCount / tp.sampleCount : 0
    });
  }

  const pr = profile.pricing;
  if (pr && pr.topEnding && pr.sampleCount >= 5) {
    candidates.push({
      ruleType: 'pricing',
      name: `Price-ending preference (${pr.topEnding})`,
      conditions: {},
      action: { operation: 'price_ending_preference', ending: pr.topEnding },
      matchedCount: pr.topEndingCount,
      sampleCount: pr.sampleCount,
      confidence: pr.sampleCount ? pr.topEndingCount / pr.sampleCount : 0
    });
  }

  const sh = profile.shipping;
  if (sh && sh.freeRatio != null && sh.sampleCount >= 5) {
    const prefersFree = sh.freeRatio >= 0.5;
    const matched = prefersFree ? Math.round(sh.freeRatio * sh.sampleCount) : Math.round((1 - sh.freeRatio) * sh.sampleCount);
    candidates.push({
      ruleType: 'shipping',
      name: prefersFree ? 'Prefers free shipping' : 'Prefers paid shipping',
      conditions: {},
      action: { operation: 'shipping_cost_preference', free: prefersFree },
      matchedCount: matched,
      sampleCount: sh.sampleCount,
      confidence: Math.max(sh.freeRatio, 1 - sh.freeRatio)
    });
  }

  const pk = profile.package;
  if (pk && pk.medianWeightOz != null && pk.weightSampleCount >= 5) {
    candidates.push({
      ruleType: 'package',
      name: `Suggested package weight (~${pk.medianWeightOz} oz)`,
      conditions: {},
      action: { operation: 'suggested_package_weight', weight_oz: pk.medianWeightOz },
      matchedCount: pk.weightSampleCount,
      sampleCount: profile.evidenceCount,
      // Confidence here is data coverage (how much of the group actually has weight recorded), not
      // a match rate - the spec's own safeguard against treating a thin sample as a solid profile.
      confidence: profile.evidenceCount ? pk.weightSampleCount / profile.evidenceCount : 0
    });
  }

  const lt = profile.listingTime;
  if (lt && lt.commonWeekdays?.length > 0 && lt.sampleCount >= 5) {
    const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    candidates.push({
      ruleType: 'listing_time',
      name: `Common listing days: ${lt.commonWeekdays.map(d => WEEKDAYS[d]).join(', ')}`,
      conditions: {},
      action: { operation: 'preferred_listing_window', weekdays: lt.commonWeekdays, hours: lt.commonHours },
      matchedCount: Math.round(lt.concentrationRatio * lt.sampleCount),
      sampleCount: lt.sampleCount,
      confidence: lt.concentrationRatio || 0
    });
  }

  return candidates;
}

async function discoverRules(userId) {
  const profiles = await SellerGroupProfile.find({ user: userId }).lean();
  let created = 0;
  for (const profile of profiles) {
    for (const candidate of candidatesForProfile(profile)) {
      const result = await upsertCandidate(userId, profile, candidate);
      if (result) created++;
    }
  }
  return { profilesScanned: profiles.length, candidatesWritten: created };
}

async function approveRule(userId, ruleId) {
  const rule = await SellerDiscoveredRule.findOneAndUpdate(
    { _id: ruleId, user: userId },
    { $set: { status: 'approved', updatedAt: new Date() } },
    { new: true }
  );
  if (!rule) throw Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' });
  return rule;
}

async function rejectRule(userId, ruleId) {
  const rule = await SellerDiscoveredRule.findOneAndUpdate(
    { _id: ruleId, user: userId },
    { $set: { status: 'rejected', updatedAt: new Date() } },
    { new: true }
  );
  if (!rule) throw Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' });
  return rule;
}

async function disableRule(userId, ruleId) {
  const rule = await SellerDiscoveredRule.findOneAndUpdate(
    { _id: ruleId, user: userId, status: 'approved' },
    { $set: { status: 'disabled', updatedAt: new Date() } },
    { new: true }
  );
  if (!rule) throw Object.assign(new Error('Only an approved rule can be disabled.'), { code: 'INVALID_STATE' });
  return rule;
}

async function editRule(userId, ruleId, changes) {
  const rule = await SellerDiscoveredRule.findOne({ _id: ruleId, user: userId });
  if (!rule) throw Object.assign(new Error('Rule not found'), { code: 'NOT_FOUND' });
  if (changes.name) rule.name = changes.name;
  if (changes.action) rule.action = changes.action;
  rule.status = 'edited';
  rule.version += 1;
  rule.updatedAt = new Date();
  await rule.save();
  return rule;
}

module.exports = { discoverRules, approveRule, rejectRule, disableRule, editRule, RULE_CONFIDENCE_FLOOR };
