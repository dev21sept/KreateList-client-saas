const OpenAI = require('openai');
const User = require('../models/User');
const Listing = require('../models/Listing');
const tokenService = require('../services/tokenService');
const { PRODUCT_TAXONOMY, UNCLASSIFIED } = require('../constants/productTaxonomy');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY || 'sk-dummy-key' });

// Below this, the deterministic match is too thin to trust on its own - callers decide whether to
// try an AI fallback or just leave the listing in "Unclassified / Review" (spec section 4.3).
const DETERMINISTIC_CONFIDENCE_FLOOR = 0.5;

function textOf(listing) {
  const specifics = listing.itemSpecifics instanceof Map
    ? Array.from(listing.itemSpecifics.values()).flat().join(' ')
    : Object.values(listing.itemSpecifics || {}).flat().join(' ');
  return `${listing.title || ''} ${listing.category || ''} ${specifics}`.toLowerCase();
}

/**
 * Deterministic keyword/category match against the configured taxonomy - never calls AI. Returns
 * null if nothing scores above the confidence floor, rather than forcing a low-confidence guess.
 */
function classifyDeterministic(listing) {
  const haystack = textOf(listing);
  let best = null;

  for (const entry of PRODUCT_TAXONOMY) {
    const typeHits = entry.typeSignals.filter(sig => haystack.includes(sig)).length;
    if (typeHits === 0) continue;
    const genderHit = entry.genderSignals.some(sig => haystack.includes(sig));
    // Type-keyword matches carry the classification; a gender-word match on top of that makes it
    // more specific (e.g. confirms "Women's" vs "Men's"), it never substitutes for a type match.
    const score = Math.min(1, (typeHits * 0.3) + (genderHit ? 0.3 : 0) + 0.2);
    if (!best || score > best.confidence) {
      best = { productDepartment: entry.department, productGroup: entry.group, productSubgroup: '', confidence: score };
    }
  }

  if (best && best.confidence >= DETERMINISTIC_CONFIDENCE_FLOOR) {
    return { ...best, method: 'deterministic' };
  }
  return null;
}

/**
 * AI fallback for listings the deterministic matcher couldn't place confidently. Gated by the same
 * monthly token quota as every other AI call in this app (aiController.js's pattern), and the
 * deduction happens only after a successful classification - never charges for a failed attempt.
 */
async function classifyWithAi(listing, userId) {
  const user = await User.findById(userId);
  if (!user) return null;

  const tokenState = await tokenService.checkMonthlyTokenRenewal(user);
  if (user.subscription?.plan !== 'enterprise' && tokenState.remaining <= 0) {
    return null;
  }

  const groupNames = PRODUCT_TAXONOMY.map(g => g.group);
  const messages = [
    {
      role: 'system',
      content: `You classify resale marketplace listings into exactly one of these product groups, or "Unclassified" if none genuinely fit: ${groupNames.join(', ')}. Respond with JSON only: {"productGroup": string, "confidence": number between 0 and 1}. Never invent a group outside this list.`
    },
    {
      role: 'user',
      content: `Title: ${listing.title}\nCategory: ${listing.category || ''}\nBrand: ${listing.brand || ''}`
    }
  ];

  let parsed;
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages
    });
    parsed = JSON.parse(response.choices[0].message.content);
  } catch (e) {
    console.error('[ProductClassification] AI call failed:', e.message);
    return null;
  }

  const match = PRODUCT_TAXONOMY.find(g => g.group === parsed.productGroup);
  if (!match) return null;

  tokenService.deductTokens(userId, {
    action: 'ai_fetch',
    feature: 'Adaptive AI Product Classification',
    itemTitle: listing.title,
    platform: listing.platform || 'universal',
    count: 1
  }).catch(e => console.error('[ProductClassification] Token deduction error:', e.message));

  return {
    productDepartment: match.department,
    productGroup: match.group,
    productSubgroup: '',
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.6)),
    method: 'ai'
  };
}

async function classifyListing(listing, { allowAiFallback = true, userId = null } = {}) {
  const deterministic = classifyDeterministic(listing);
  if (deterministic) return deterministic;

  if (allowAiFallback && userId) {
    const aiResult = await classifyWithAi(listing, userId);
    if (aiResult) return aiResult;
  }

  return { productDepartment: UNCLASSIFIED.department, productGroup: UNCLASSIFIED.group, productSubgroup: '', confidence: 0, method: 'deterministic' };
}

/**
 * Batches classification over a seller's not-yet-classified listings (mergedInto'd records are
 * skipped - they're hidden sub-records of a master, not independent inventory to classify).
 */
async function classifyUserListings(userId, { maxItems = 200, allowAiFallback = true } = {}) {
  const listings = await Listing.find({
    user: userId,
    mergedInto: null,
    productGroup: { $in: [null, undefined, ''] }
  }).limit(maxItems);

  let classified = 0;
  for (const listing of listings) {
    const result = await classifyListing(listing, { allowAiFallback, userId });
    // Pre-existing listings can predate stricter validation (e.g. a blank description) - a full
    // document .save() would needlessly fail on that unrelated field. Update only what this
    // classification pass actually touches.
    await Listing.updateOne(
      { _id: listing._id },
      {
        $set: {
          productDepartment: result.productDepartment,
          productGroup: result.productGroup,
          productSubgroup: result.productSubgroup,
          classificationConfidence: result.confidence,
          classificationMethod: result.method
        }
      },
      { runValidators: false }
    );
    classified++;
  }
  return { classified, total: listings.length };
}

module.exports = { classifyListing, classifyUserListings, classifyDeterministic };
