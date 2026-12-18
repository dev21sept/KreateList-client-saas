const Listing = require('../models/Listing');
const SellerGroupProfile = require('../models/SellerGroupProfile');

// Same evidence floor used elsewhere in Adaptive AI (sellerProfileService.js) - a pattern isn't
// shown to the seller until this many listings actually support it.
const MIN_EVIDENCE_COUNT = 5;
const CONDITION_KEYWORDS = ['new', 'excellent', 'good', 'fair', 'wear', 'stain', 'fade', 'faded', 'hole', 'crack', 'tear', 'defect', 'flaw', 'pilling', 'pull'];

function median(sorted) {
  const n = sorted.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  return n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(sorted, p) {
  const n = sorted.length;
  if (n === 0) return null;
  const idx = Math.min(n - 1, Math.max(0, Math.floor(p * n)));
  return sorted[idx];
}

function buildTitlePattern(listings) {
  const fields = ['brand', 'size', 'color'];
  const populated = {};
  for (const f of fields) {
    populated[f] = listings.filter(l => l[f] && String(l[f]).trim()).length / listings.length;
  }
  const consideredFields = fields.filter(f => populated[f] >= 0.5);
  if (consideredFields.length === 0) {
    return { fieldOrder: [], matchCount: 0, sampleCount: 0, avgLength: avgTitleLength(listings) };
  }

  const positions = {};
  for (const f of consideredFields) positions[f] = [];

  const perListingFound = [];
  for (const listing of listings) {
    const title = String(listing.title || '').toLowerCase();
    const found = {};
    for (const f of consideredFields) {
      const val = String(listing[f] || '').trim().toLowerCase();
      if (!val) continue;
      const idx = title.indexOf(val);
      if (idx >= 0) {
        positions[f].push(idx);
        found[f] = idx;
      }
    }
    if (Object.keys(found).length >= 2) perListingFound.push(found);
  }

  const fieldOrder = consideredFields
    .filter(f => positions[f].length > 0)
    .map(f => ({ field: f, avgPos: positions[f].reduce((a, b) => a + b, 0) / positions[f].length }))
    .sort((a, b) => a.avgPos - b.avgPos)
    .map(x => x.field);

  let matchCount = 0;
  for (const found of perListingFound) {
    const presentInOrder = fieldOrder.filter(f => f in found);
    const actualOrder = presentInOrder.slice().sort((a, b) => found[a] - found[b]);
    if (JSON.stringify(presentInOrder) === JSON.stringify(actualOrder)) matchCount++;
  }

  return { fieldOrder, matchCount, sampleCount: perListingFound.length, avgLength: avgTitleLength(listings) };
}

function avgTitleLength(listings) {
  const lens = listings.map(l => String(l.title || '').length).filter(Boolean);
  return lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 0;
}

function buildDescriptionPattern(listings) {
  const descs = listings.map(l => String(l.description || '')).filter(Boolean);
  if (descs.length === 0) return { avgLength: 0, commonOpeningWords: [], conditionKeywords: [], sampleCount: 0 };

  const avgLength = Math.round(descs.reduce((a, d) => a + d.length, 0) / descs.length);

  const openingWordCounts = {};
  for (const d of descs) {
    const firstWord = d.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, '');
    if (firstWord) openingWordCounts[firstWord] = (openingWordCounts[firstWord] || 0) + 1;
  }
  const commonOpeningWords = Object.entries(openingWordCounts)
    .filter(([, count]) => count / descs.length >= 0.15)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([word]) => word);

  const conditionKeywords = CONDITION_KEYWORDS.filter(kw => {
    const hits = descs.filter(d => d.toLowerCase().includes(kw)).length;
    return hits / descs.length >= 0.3;
  });

  return { avgLength, commonOpeningWords, conditionKeywords, sampleCount: descs.length };
}

function buildPricingProfile(listings) {
  const prices = listings.map(l => parseFloat(l.price)).filter(p => !isNaN(p) && p > 0).sort((a, b) => a - b);
  if (prices.length === 0) return { median: null, p25: null, p75: null, commonEndings: [], sampleCount: 0 };

  const endingCounts = {};
  for (const p of prices) {
    const ending = '.' + p.toFixed(2).split('.')[1];
    endingCounts[ending] = (endingCounts[ending] || 0) + 1;
  }
  const sortedEndings = Object.entries(endingCounts).sort((a, b) => b[1] - a[1]);
  const commonEndings = sortedEndings.filter(([, count]) => count / prices.length >= 0.2).map(([ending]) => ending);
  const topEnding = sortedEndings[0] ? sortedEndings[0][0] : null;
  const topEndingCount = sortedEndings[0] ? sortedEndings[0][1] : 0;

  return {
    median: median(prices), p25: percentile(prices, 0.25), p75: percentile(prices, 0.75),
    commonEndings, topEnding, topEndingCount, sampleCount: prices.length
  };
}

function buildShippingProfile(listings) {
  const withShipping = listings.filter(l => l.shippingPrice !== undefined && l.shippingPrice !== null && l.shippingPrice !== '');
  if (withShipping.length === 0) return { freeRatio: null, sampleCount: 0 };
  const freeCount = withShipping.filter(l => parseFloat(l.shippingPrice) === 0).length;
  return { freeRatio: freeCount / withShipping.length, sampleCount: withShipping.length };
}

function buildPackageProfile(listings) {
  const weights = listings
    .filter(l => l.packageWeight && (l.packageWeight.lbs || l.packageWeight.oz))
    .map(l => (l.packageWeight.lbs || 0) * 16 + (l.packageWeight.oz || 0))
    .sort((a, b) => a - b);

  const dims = listings.filter(l => l.packageDimensions && l.packageDimensions.length && l.packageDimensions.width && l.packageDimensions.height);
  const medianDimensions = dims.length
    ? {
      length: median(dims.map(l => l.packageDimensions.length).sort((a, b) => a - b)),
      width: median(dims.map(l => l.packageDimensions.width).sort((a, b) => a - b)),
      height: median(dims.map(l => l.packageDimensions.height).sort((a, b) => a - b))
    }
    : null;

  return {
    medianWeightOz: weights.length ? median(weights) : null,
    weightSampleCount: weights.length,
    medianDimensions,
    dimensionSampleCount: dims.length
  };
}

function buildListingTimeProfile(listings) {
  const withDate = listings.filter(l => l.createdAt);
  if (withDate.length === 0) return { commonWeekdays: [], commonHours: [], sampleCount: 0 };

  const weekdayCounts = new Array(7).fill(0);
  const hourCounts = new Array(24).fill(0);
  for (const l of withDate) {
    const d = new Date(l.createdAt);
    weekdayCounts[d.getDay()]++;
    hourCounts[d.getHours()]++;
  }
  const topN = (arr, n) => arr.map((count, idx) => ({ idx, count })).sort((a, b) => b.count - a.count).slice(0, n).filter(x => x.count > 0).map(x => x.idx);
  const topWeekdays = topN(weekdayCounts, 2);
  const concentrationRatio = topWeekdays.reduce((sum, idx) => sum + weekdayCounts[idx], 0) / withDate.length;

  return { commonWeekdays: topWeekdays, commonHours: topN(hourCounts, 3), concentrationRatio, sampleCount: withDate.length };
}

/**
 * Builds/refreshes a SellerGroupProfile per (marketplace, productGroup) that has enough classified
 * listings. Subgroup-level profiles are left for a later pass (spec note: only split into a
 * subgroup when there's enough inventory for a genuinely distinct pattern).
 */
async function buildGroupProfiles(userId) {
  const listings = await Listing.find({
    user: userId,
    mergedInto: null,
    productGroup: { $exists: true, $nin: [null, '', 'Unclassified / Review'] }
  }).lean();

  const groups = new Map();
  for (const listing of listings) {
    const key = `${listing.platform}||${listing.productGroup}`;
    if (!groups.has(key)) groups.set(key, { marketplace: listing.platform, productGroup: listing.productGroup, listings: [] });
    groups.get(key).listings.push(listing);
  }

  let profilesBuilt = 0;
  for (const { marketplace, productGroup, listings: groupListings } of groups.values()) {
    if (groupListings.length < MIN_EVIDENCE_COUNT) continue;

    await SellerGroupProfile.findOneAndUpdate(
      { user: userId, marketplace, productGroup, productSubgroup: '' },
      {
        $set: {
          titlePattern: buildTitlePattern(groupListings),
          descriptionPattern: buildDescriptionPattern(groupListings),
          pricing: buildPricingProfile(groupListings),
          shipping: buildShippingProfile(groupListings),
          package: buildPackageProfile(groupListings),
          listingTime: buildListingTimeProfile(groupListings),
          evidenceCount: groupListings.length,
          updatedAt: new Date()
        }
      },
      { upsert: true }
    );
    profilesBuilt++;
  }

  return { profilesBuilt, groupsSeen: groups.size };
}

module.exports = { buildGroupProfiles, MIN_EVIDENCE_COUNT };
