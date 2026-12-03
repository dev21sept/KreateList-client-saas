/**
 * Cross-platform merge suggestions. Works out which records (eBay, Poshmark, Mercari, ...) are the same physical item.
 *
 * Four rules, in order:
 *   1. Stored link: a record that already holds IDs for more than one platform is linked. Nothing to suggest.
 *   2. Details: same brand, same size, and title words that overlap strongly, with a price in a sensible range.
 *   3. Photo: the first photo's visual hash (dHash) is close. Photos keep their content across platforms even
 *      though each platform serves them from a different URL, so URL matching cannot be used.
 *   4. Exact title: when a title is the ONLY one of its kind anywhere in this scan on both sides
 *      (titleUniquePair) and it matches the other side's title exactly (after normalizing quote
 *      style/whitespace), that alone is enough to merge - no brand/size/color/photo confirmation
 *      needed. A seller rarely types the identical full title for two different physical items by
 *      coincidence; the titleUniquePair guard is what keeps this from blindly picking among several
 *      same-titled candidates. A conflicting style/model number (see modelNumbersCompatible) still
 *      blocks even an exact title match - two real product codes disagreeing is stronger evidence of
 *      a typo'd copy-paste than of a genuine single item.
 *
 * Suggestions only. Nothing is merged or written here.
 */

const STOP = new Set(['the', 'and', 'with', 'for', 'a', 'an', 'in', 'of', 'to', 'size', 'sz', 'mens', 'men', 'womens', 'women', 'nwt', 'new', 'used', 'no', 'tags', 'read']);
const INVISIBLE = /[​-‏‪-‮⁠-⁤﻿]/g;
// Straight (') and the "smart quote" curly apostrophe (U+2019) a phone keyboard or pasted text
// commonly substitutes - "Men's" and "Men’s" both need to read as a possessive, not two different
// strings where only one is recognized.
const APOS = `['’]`;

/** Size words and measurements: 3xl, xl, 2xl, 35x34, 32, 6.5y, etc. */
function isSizeToken(t) {
  return /^\d+(x\d+)?(xs|xl|xxl|s|m|l)?y?$/.test(t) || /^(xxs|xs|xl|xxl|xxxl|s|m|l)$/.test(t) || /^\d+x+[sml]$/.test(t);
}

/**
 * Whether a normalized string is plausibly a size at all, as opposed to free text a seller typed
 * into the size field instead ("Can't read tag, check measurements", "Unknown"). Real size values
 * are short: a few digits, a decimal, one or two trailing letters.
 */
function looksLikeSize(s) {
  return s.length > 0 && s.length <= 8 && /^[0-9.]{0,3}[a-z0-9]{0,5}$/.test(s);
}

/**
 * Normalizes a size field: "M", " m ", "35x34" -> lowercase, trimmed. Empty, or text that is not
 * plausibly a size at all ("Can't read tag, check measurements"), -> ''.
 */
function normalizeSize(s) {
  const t = String(s || '').trim().toLowerCase().replace(/\s+/g, '');
  return looksLikeSize(t) ? t : '';
}

// Spelled-out sizes ("Small", "X Large", "XX-Small") alongside the usual abbreviations. Longer
// phrases are listed before the shorter words they contain (e.g. "x small" before "small") so a
// title that says "XX Small" is not read as a plain Small - see sizeFromTitle's note on match order.
// The numeric alternative allows one optional trailing letter (8.5B, 9.5M, 10D: shoe-width codes)
// so the whole thing is captured together - without it, the \b requirement at the end of this
// group forces the engine to drop the decimal to find a boundary before the letter instead.
const SIZE_WORD = '(\\d{1,3}(?:\\.\\d)?[a-z]?|\\d{1,2}xl|xx[\\s-]?small|x[\\s-]?small|small|xx[\\s-]?large|x[\\s-]?large|large|medium|xxs|xs|sm|md|lg|s|m|l|xl|xxl|xxxl)';

const SPELLED_SIZE = {
  'xxsmall': 'xxs', 'xx small': 'xxs', 'xx-small': 'xxs',
  'xsmall': 'xs', 'x small': 'xs', 'x-small': 'xs',
  small: 's', medium: 'm', large: 'l',
  'xlarge': 'xl', 'x large': 'xl', 'x-large': 'xl',
  'xxlarge': 'xxl', 'xx large': 'xxl', 'xx-large': 'xxl',
  sm: 's', md: 'm', lg: 'l',
};

/** A spelled-out size word ("Small", "X-Large") -> its abbreviation ("s", "xl"). Anything else unchanged. */
function normalizeSizeWord(w) {
  return SPELLED_SIZE[w] || w;
}

/**
 * Size written in a title: a size word right after the gender/age word (resale titles read "...
 * Mens 31 ..." or "... Womens 20 Long ..." or "... Women's X Small ..."), a waist x inseam pair
 * (35x34), an explicit "size X", or a standalone size token. Returns '' when the title has no
 * clear size.
 *
 * The gender-anchored size is checked first and the bare pair regex second, not the other way
 * round, because a title sometimes adds a parenthetical measurement after the real size -
 * "Mens 32 ... (31x29)" (tag says 32, actual measurement 31x29) - and a plain left-to-right pair
 * search would grab that parenthetical instead of the stated size "32" that the platform's own
 * size field agrees with. The gender-anchored pattern itself can never match a pair (the trailing
 * \b it needs can't be satisfied once "x" is followed by more digits), so checking it first never
 * steals a legitimate "Mens 35x32"-style match from the pair regex below it.
 */
function sizeFromTitle(title) {
  // "15 1/2" (a mixed-fraction collar size) -> "15.5", before anything else looks at the digits.
  const t = String(title || '').toLowerCase().replace(INVISIBLE, '').replace(/(\d{1,2})\s+1\/2\b/g, '$1.5');
  const GENDER_WORD = `(?:mens?|men${APOS}?s|womens?|women${APOS}?s|unisex|boys?|girls?|kids?|youth)`;
  // Tried before the bare word below: "Mens 15.5-33" is a pair (collar x sleeve), not a bare "15.5"
  // followed by an unrelated "-33" - the bare SIZE_WORD match alone would stop right after "15.5",
  // since the following "-" already satisfies its trailing \b.
  const genderAnchoredPair = t.match(new RegExp(`\\b${GENDER_WORD}\\s+(\\d{1,2}(?:\\.\\d)?)\\s*([x/-])\\s*(\\d{2})\\b`));
  if (genderAnchoredPair) return `${genderAnchoredPair[1]}${genderAnchoredPair[2] === '-' ? 'x' : genderAnchoredPair[2]}${genderAnchoredPair[3]}`;
  // A dual letter size ("Mens L/XL", "Womens S/M"): the garment fits either size, not a single one -
  // checked before the bare single-size match below, which would otherwise stop at "L" and silently
  // drop the "/XL" half, making it look like a different, narrower size than what's actually stated.
  const LETTER_SIZE = '(xxs|xs|xxl|xxxl|xl|s|m|l)';
  const genderAnchoredLetterPair = t.match(new RegExp(`\\b${GENDER_WORD}\\s+${LETTER_SIZE}\\s*/\\s*${LETTER_SIZE}\\b`));
  if (genderAnchoredLetterPair) return `${genderAnchoredLetterPair[1]}/${genderAnchoredLetterPair[2]}`;
  const genderAnchored = t.match(new RegExp(`\\b${GENDER_WORD}\\s+${SIZE_WORD}\\b`));
  if (genderAnchored) return normalizeSizeWord(genderAnchored[1]);
  // Waist x inseam ("35x32") or a dress shirt's collar/sleeve ("16.5/36" or "15.5-33") - same two-
  // number-pair shape, just a different separator and the first number sometimes a half size.
  const pair = t.match(/\b(\d{1,2}(?:\.\d)?)\s*([x/-])\s*(\d{2})\b/);
  if (pair) return `${pair[1]}${pair[2] === '-' ? 'x' : pair[2]}${pair[3]}`;
  const explicitSize = t.match(new RegExp(`\\bsize\\s+${SIZE_WORD}\\b`));
  if (explicitSize) return normalizeSizeWord(explicitSize[1]);
  // Unanchored fallback: short abbreviations only. Spelled-out words ("Medium", "Large") are not
  // included here - unlike the anchored matches above, this one scans the whole title, and those
  // words show up constantly in non-size contexts ("Medium Wash", "Large Pocket").
  const word = t
    // (?<!['’]) excludes the "s" in a possessive like "Men's"/"Men’s": a contraction, not a Small.
    // (?<!-) excludes a style/SKU code's trailing letter, e.g. the "L" in "11080111-L".
    .match(/(?<!['’])(?<!-)\b(xxs|xs|xxl|xxxl|xl|s|m|l)\b/);
  return word ? word[1].trim() : '';
}

/**
 * A "(Tag-NN)" / "(Tag-NNxNN)" note in a title: the seller's own caveat that the garment's tag (or
 * a remeasurement) disagrees with the size stated earlier in the same title - "Mens 38x30 ...
 * (Tag-40x32)". Either the stated size or this one can turn out to be the one that matches the
 * other platform's size field, so both get checked rather than only ever trusting one.
 */
function tagSizeFromTitle(title) {
  const t = String(title || '').toLowerCase().replace(INVISIBLE, '').replace(/(\d{1,2})\s+1\/2\b/g, '$1.5');
  const m = t.match(/\btag[\s-]*(\d{1,2}(?:\.\d)?)(?:\s*([x/-])\s*(\d{2}))?\b/);
  if (!m) return '';
  return m[2] ? `${m[1]}${m[2] === '-' ? 'x' : m[2]}${m[3]}` : m[1];
}

/**
 * Age/gender group word in a title, if any: 'kids' (kids, boys, girls, youth, toddler), 'mens',
 * 'womens', or 'unisex'. '' when the title does not say.
 */
function ageGroupFromTitle(title) {
  const t = String(title || '').toLowerCase().replace(INVISIBLE, '');
  if (/\bunisex\b/.test(t)) return 'unisex';
  if (/\b(?:kids?|boys?|girls?|youth|toddler)\b/.test(t)) return 'kids';
  if (new RegExp(`\\b(?:mens?|men${APOS}?s)\\b`).test(t)) return 'mens';
  if (new RegExp(`\\b(?:womens?|women${APOS}?s)\\b`).test(t)) return 'womens';
  return '';
}

/**
 * Whether two detected age/gender groups can be the same listing. A blank group (the title did not
 * say) does not block, since many titles omit it. Unisex matches anything. Kids and an adult group
 * never match, and mens never matches womens: the size letter or number can be identical across
 * these ("XL", "10") while meaning very different physical sizes.
 */
function ageGroupsCompatible(groupA, groupB) {
  if (!groupA || !groupB) return true;
  if (groupA === groupB) return true;
  if (groupA === 'unisex' || groupB === 'unisex') return true;
  return false;
}

/**
 * Standalone 3-digit style/model numbers in a title - e.g. Levi's 529, 517, 501. Distinct from a
 * waist/inseam pair ("34x30"), a parenthetical remeasurement ("(34x27)"), or a 4-digit year
 * ("1960") - this only looks at an isolated 3-digit run with nothing numeric glued to it.
 */
function modelNumbersFromTitle(title) {
  const t = String(title || '').toLowerCase().replace(INVISIBLE, '');
  const nums = new Set();
  const re = /\b(\d{3})\b/g;
  let m;
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 2), m.index);
    const after = t.slice(m.index + 3, m.index + 5);
    // Part of an "NxN" pair (waist x inseam, or a parenthetical remeasurement) either side - a
    // measurement, not a model number.
    if (/x\s*$/.test(before) || /^\s*x\d/.test(after)) continue;
    nums.add(m[1]);
  }
  return nums;
}

/**
 * Whether two titles' style/model numbers can be the same item. No model number on either side, or
 * on only one side, does not block (plenty of titles never state one). Only blocks when BOTH sides
 * name one and they disagree - e.g. "Levi's 529 Straight Leg" vs "Levi's 517 Bootcut" are different
 * jeans sharing the same brand, size and a mostly-overlapping generic description.
 */
function modelNumbersCompatible(titleA, titleB) {
  const a = modelNumbersFromTitle(titleA);
  const b = modelNumbersFromTitle(titleB);
  if (a.size === 0 || b.size === 0) return true;
  for (const n of a) if (b.has(n)) return true;
  return false;
}

/**
 * Whether two brand strings can be the same brand. Exact match (case/whitespace-insensitive)
 * always counts. One also counts as a whole-word prefix of the other, each at least 3 characters:
 * a platform's catalog often expands or shortens a brand ("Lululemon" vs "Lululemon Athletica",
 * "Ralph Lauren" vs "Polo Ralph Lauren") rather than disagreeing about it. The match is anchored to
 * word boundaries so "Levi" does not match "Levine" - a plain substring check would.
 */
function brandsCompatible(brandA, brandB) {
  const a = String(brandA || '').trim().toLowerCase();
  const b = String(brandB || '').trim().toLowerCase();
  if (!a || !b) return true;
  if (a === b) return true;
  // Punctuation/spacing-only differences: "L.L. Bean" vs "L.L.Bean", "Mizzen + Main" vs "Mizzen+Main".
  const alnumOnly = (s) => s.replace(/[^a-z0-9]/g, '');
  if (alnumOnly(a) === alnumOnly(b)) return true;
  if (a.length < 3 || b.length < 3) return false;
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  return new RegExp(`\\b${escape(shorter)}\\b`).test(longer);
}

/**
 * Whether two color strings can be the same color. Same pattern as brandsCompatible: exact match,
 * punctuation/spacing-only differences, or one is a whole-word match inside the other ("Blue" inside
 * "Navy Blue", "Blue/White" containing "Blue" as its own word) - a platform's color field is often a
 * shorter or more specific restatement of the other's, not a real disagreement.
 */
function colorsCompatible(colorA, colorB) {
  const a = String(colorA || '').trim().toLowerCase();
  const b = String(colorB || '').trim().toLowerCase();
  if (!a || !b) return true;
  if (a === b) return true;
  const alnumOnly = (s) => s.replace(/[^a-z0-9]/g, '');
  if (alnumOnly(a) === alnumOnly(b)) return true;
  if (a.length < 3 || b.length < 3) return false;
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  return new RegExp(`\\b${escape(shorter)}\\b`).test(longer);
}

/** Lowercased word set of a title, without sizes, punctuation and filler words. */
function titleTokens(title) {
  return new Set(
    String(title || '')
      .replace(INVISIBLE, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 1 && !STOP.has(t) && !isSizeToken(t))
  );
}

/** Share of the smaller title's words found in the other title (0 to 1). */
function titleOverlap(a, b) {
  const ta = titleTokens(a), tb = titleTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  return common / Math.min(ta.size, tb.size);
}

/**
 * Price is "sensible" when the two prices are within 70% of each other. Confirmed on real pairs
 * (same photo, same title) priced 42-49% apart across platforms: sellers routinely set a higher
 * "firm" price on Poshmark, where buyers haggle via offers, than on eBay for the same physical
 * item. Price is a business decision, not a physical trait like size or brand, so this stays a
 * loose sanity check against gross mismatches (a single item vs. a bundle, a data error) rather
 * than a tight one.
 */
function priceClose(a, b) {
  const pa = parseFloat(a), pb = parseFloat(b);
  if (!pa || !pb) return true; // unknown price does not block a match
  return Math.abs(pa - pb) / Math.max(pa, pb) <= 0.7;
}

/**
 * dHash, both directions: 9x9 grayscale pixels (81 values) -> 144-bit hash as a string of bits
 * (72 horizontal-gradient bits, then 72 vertical-gradient bits). A single-direction 64-bit dHash
 * does not separate "same item, different platform" photos from "different item, similar photo"
 * well enough at the distances cross-platform compression differences produce; the extra bits do.
 */
function dHashFromPixels(pixels) {
  let bits = '';
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 8; col++) {
      const left = pixels[row * 9 + col];
      const right = pixels[row * 9 + col + 1];
      bits += left < right ? '1' : '0';
    }
  }
  for (let col = 0; col < 9; col++) {
    for (let row = 0; row < 8; row++) {
      const top = pixels[row * 9 + col];
      const bottom = pixels[(row + 1) * 9 + col];
      bits += top < bottom ? '1' : '0';
    }
  }
  return bits;
}

function hammingDistance(h1, h2) {
  if (!h1 || !h2 || h1.length !== h2.length) return Infinity;
  let d = 0;
  for (let i = 0; i < h1.length; i++) if (h1[i] !== h2[i]) d++;
  return d;
}

const SIZE_PAIR = /^(\d{1,2}(?:\.\d)?)[x/](\d{2})$/;
const NUM_WITH_LETTER_SUFFIX = /^(\d{1,3}(?:\.\d)?)[a-z]$/;
// A dual letter size from a title ("l/xl") fits a platform's single stated size when that size is
// either half of the pair - the garment genuinely fits both, not a narrower specific size.
const LETTER_SIZE_PAIR = /^(xxs|xs|xxl|xxxl|xl|s|m|l)\/(xxs|xs|xxl|xxxl|xl|s|m|l)$/;

/** Strips one trailing sizing-convention letter (20W -> 20, 15J -> 15, 8.5B -> 8.5). Unchanged if there is none. */
function bareNumber(s) {
  const m = s.match(NUM_WITH_LETTER_SUFFIX);
  return m ? m[1] : s;
}

// Longest first: a base must be checked before a shorter base it starts with would wrongly match.
const BASE_LETTER_SIZES = ['xxxl', 'xxl', 'xxs', 'xs', 'xl', 's', 'm', 'l'];

/**
 * "xxl" -> "2xl", "xxxl" -> "3xl": the digit form and the repeated-X form are the same size.
 * "lg"/"sm"/"md" -> "l"/"s"/"m", and the same one-letter-longer pattern also covers a platform's
 * kids-specific suffix ("xlb" boys XL, "sb" small boys, "lg" girls large -> "xl"/"s"/"l"): a size
 * letter code plus exactly one trailing letter is read as that base size. These show up directly in
 * a platform's size field (not just in a title, where sizeFromTitle already normalizes "Lg"/"Sm").
 */
function canonicalSize(s) {
  const xForm = s.match(/^(x+)l$/);
  if (xForm) {
    const n = xForm[1].length;
    return n === 1 ? 'xl' : `${n}xl`;
  }
  for (const base of BASE_LETTER_SIZES) {
    if (s.length === base.length + 1 && s.startsWith(base)) return base;
  }
  return s;
}

/**
 * Whether two normalized sizes can be the same size. Equal strings always match, after "XXL" and
 * "2XL" (and "XXXL"/"3XL", "LG"/"L", ...) are brought to the same form. A bare waist number also
 * matches a "waist x inseam" pair on the same waist: some platforms' size field only holds the
 * waist (the inseam lives in the title), which is not a different size, just a shorter one - and
 * that waist number may itself carry a sizing-convention letter (20W, 32P, 15J, ...), which is
 * stripped on both sides before comparing: "35x32" vs "35" vs "35W" are all waist 35.
 */
function sizesCompatible(sizeA, sizeB) {
  if (!sizeA || !sizeB) return false;
  sizeA = canonicalSize(sizeA);
  sizeB = canonicalSize(sizeB);
  if (sizeA === sizeB) return true;
  const pairA = sizeA.match(SIZE_PAIR), pairB = sizeB.match(SIZE_PAIR);
  const bareA = bareNumber(sizeA), bareB = bareNumber(sizeB);
  if (pairA && !pairB && pairA[1] === bareB) return true;
  if (pairB && !pairA && pairB[1] === bareA) return true;
  if (!pairA && !pairB && bareA === bareB) return true;
  const letterPairA = sizeA.match(LETTER_SIZE_PAIR), letterPairB = sizeB.match(LETTER_SIZE_PAIR);
  if (letterPairA && !letterPairB && (letterPairA[1] === sizeB || letterPairA[2] === sizeB)) return true;
  if (letterPairB && !letterPairA && (letterPairB[1] === sizeA || letterPairB[2] === sizeA)) return true;
  return false;
}

// Measured on real cross-platform photo pairs (144-bit hash): same-item distance median ~31,
// different-item median ~59 with p10 ~28. This sits just past the same-item median, trading some
// recall for keeping photo a real signal; title + brand + size still have to agree too.
const PHOTO_DIST_THRESHOLD = 32;

// A near-exact title (not just "shares most words") plus a confirmed, matching size is strong
// enough corroboration on its own to trust a farther photo: compression/crop differences between
// platforms can push even the same photo past the normal threshold. Still not unlimited - two
// identical, templated titles from a bulk listing (e.g. several of the same generic item re-sold)
// could otherwise coincide, so this stays well short of a typical different-item distance (p10 ~28,
// median ~59 above).
const PHOTO_DIST_THRESHOLD_HIGH_CONFIDENCE = 50;
const EXACT_TITLE_OVERLAP = 0.9;

/**
 * Compares two records. Returns null if they cannot be the same item, else a score and the reasons.
 * `titleUniquePair`: true when these two are the ONLY records anywhere in this scan that share this
 * exact title - no other candidate on either platform to confuse this pairing with. Price and photo
 * distance are both disambiguators for picking the right match among several similarly-titled
 * candidates; with a confirmed matching size and nothing left to disambiguate, neither blocks a
 * title-unique pair the way it blocks an ambiguous one.
 */
function scorePair(a, b, { titleUniquePair = false } = {}) {
  // A merged master holds one ID per platform, so the two records must not share any platform.
  const platformsA = new Set((a.platforms || [a.platform]).filter(Boolean));
  const platformsB = (b.platforms || [b.platform]).filter(Boolean);
  if (platformsB.some(p => platformsA.has(p))) return null;
  // Confirmed live bug: "Levi's 529 Straight Leg" merged with "Levi's 517 Bootcut" - same brand,
  // same generic size and enough shared words to clear the title-overlap bar, but a different
  // physical product. A differing style/model number on both sides is a hard disagreement that
  // blocks even rule 4's exact-title case below - two real product codes disagreeing outweighs an
  // otherwise-identical title.
  if (!modelNumbersCompatible(a.title, b.title)) return null;

  // Rule 4: an exact title (after normalizing quote style/whitespace) that is the only one of its
  // kind on both sides is strong enough evidence on its own - skip the brand/color/size/photo
  // checks below entirely, so a bad brand/color data entry on one platform (seen live: "Read" vs
  // "Reader's Digest", "red" vs "maroon") can't block a seller's own identical title.
  if (titleUniquePair && normalizeTitleForDedup(a.title) === normalizeTitleForDedup(b.title)) {
    return { score: 100, reasons: ['exact title match (rule 4)'] };
  }

  if (a.brand && b.brand && !brandsCompatible(a.brand, b.brand)) return null;
  if (a.color && b.color && !colorsCompatible(a.color, b.color)) return null;
  // Kids sizing and adult sizing (and mens vs womens) reuse the same letters/numbers for very
  // different physical sizes ("Kids XL" is nothing like "Mens XL"), so this is checked before size.
  if (!ageGroupsCompatible(ageGroupFromTitle(a.title), ageGroupFromTitle(b.title))) return null;
  // Size: use the size field, or the size written in the title when the field is empty. A "(Tag-X)"
  // caveat elsewhere in the title is a second candidate size - either it or the stated size can be
  // the one that actually matches the other side, so a clash only blocks when every combination does.
  const sizeA = normalizeSize(a.size) || sizeFromTitle(a.title);
  const sizeB = normalizeSize(b.size) || sizeFromTitle(b.title);
  const dist = hammingDistance(a.imageHash, b.imageHash);
  if (sizeA && sizeB && !sizesCompatible(sizeA, sizeB)) {
    const tagA = tagSizeFromTitle(a.title);
    const tagB = tagSizeFromTitle(b.title);
    // Not tagA-vs-tagB: with an (near-)identical title on both sides, a tag note on one is ~always
    // read identically from the other - that would trivially "match" regardless of what the actual
    // size fields say, so only a tag actually crossed against the other side's real size counts.
    const altMatch = (tagA && sizesCompatible(tagA, sizeB)) || (tagB && sizesCompatible(sizeA, tagB));
    // A platform's own size field is a single, error-prone data point (a seller mistyping a dropdown,
    // or an unrelated value landing in it). When the title is this pair's only exact-title candidate
    // on each platform AND the photos independently confirm the same item (a tight hash distance, not
    // just "no worse than usual"), that is stronger, more direct evidence of a single real listing
    // than one disagreeing size field - the size conflict is treated as that field being wrong, not
    // as two different items. A non-unique title or a missing/weak photo still falls back to the
    // hard block: this only overrides on title + photo both independently agreeing.
    const strongPhotoMatch = titleUniquePair && Number.isFinite(dist) && dist <= PHOTO_DIST_THRESHOLD;
    if (!altMatch && !strongPhotoMatch) return null;
  }
  if (!titleUniquePair && !priceClose(a.price, b.price)) return null;

  const reasons = [];
  let score = 0;
  const overlap = titleOverlap(a.title, b.title);
  if (overlap >= 0.6) { score += 40; reasons.push(`title ${Math.round(overlap * 100)}%`); }
  const brandConfirmed = Boolean(a.brand && b.brand); // both present and (per the check above) matching
  const sizeConfirmed = Boolean(sizeA && sizeB); // both present and (per the check above) compatible
  const colorConfirmed = Boolean(a.color && b.color); // both present and (per the check above) compatible
  if (brandConfirmed) { score += 15; reasons.push('brand'); }
  if (sizeConfirmed) { score += 15; reasons.push('size'); }
  if (colorConfirmed) { score += 10; reasons.push('color'); }

  // A partial title match (60-89%) shares a lot of generic, descriptive words - "straight jeans
  // mens blue medium wash denim" reads almost the same for two different brands of jeans. Without
  // brand, size or color actually confirmed, title + photo alone is not enough to tell those apart;
  // an (near-)exact title is specific enough on its own to skip this.
  if (overlap < EXACT_TITLE_OVERLAP && !brandConfirmed && !sizeConfirmed && !colorConfirmed) return null;

  const threshold = (overlap >= EXACT_TITLE_OVERLAP && sizeConfirmed)
    ? PHOTO_DIST_THRESHOLD_HIGH_CONFIDENCE
    : PHOTO_DIST_THRESHOLD;

  // dist was already computed above, before the size check.
  // Same reasoning as the price bypass above: with no other candidate on either side and the size
  // actually confirmed, there is no ambiguity left for the photo to resolve either. A verified real
  // example (same garment, confirmed by eye) landed at distance 60 purely from one platform's photo
  // being letterboxed - cross-platform compression/framing can push even the same photo well past
  // the normal ceilings, same as it does to price.
  // This only waives a far-but-computed distance, never a missing one: Infinity means a hash failed
  // to compute on at least one side (a transient fetch error, usually), which is zero photo evidence
  // rather than a noisy-but-real comparison, and title + size alone should not paper over that.
  // Priority order requested: (1) title + photo both matching is enough on its own; (2) title matches
  // but the photo does not - fall back to whichever of brand/size/color is actually confirmed instead
  // of blocking on a bad photo; (3) title does not match at all - photo is not waived, brand/size/color
  // have to clear the score bar together with it, same as before. Any one of the three (not all three)
  // is enough for step 2, since sellers do not always fill in every field.
  const photoWaived = titleUniquePair && (sizeConfirmed || brandConfirmed || colorConfirmed) && Number.isFinite(dist);
  if (dist <= threshold) { score += 30; reasons.push(`photo distance ${dist}`); }
  else if (photoWaived) { reasons.push(`photo distance ${dist} (not required: title-unique + brand/size/color match)`); }

  // A close photo is required unless waived above. A confirmed size clash was already rejected
  // above; a size missing on one side is not held against the pair, since the other evidence
  // (title, brand, photo) still has to clear the score bar on its own.
  if (score < 50) return null;
  if (dist > threshold && !photoWaived) return null;
  return { score, reasons };
}

/**
 * Normalizes a title for the "is this pair the only candidate with this exact title" check below -
 * same visible text, just ignoring the quote-style (a straight ' vs a platform's curly ') and
 * whitespace differences that made two genuinely identical titles compare as two different strings
 * and silently block rule 3 (title matches, photo doesn't - fall back to brand/size/color) below.
 */
function normalizeTitleForDedup(title) {
  return String(title || '')
    .replace(INVISIBLE, '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Finds suggested pairs among records. Each record: { id, platform, title, brand, size, price, imageHash }.
 * Records already linked (more than one platform ID) are skipped.
 */
function suggestPairs(records) {
  // How many records share each exact (normalized) title, so a pair can tell whether it is the only
  // candidate on each side (titleUniquePair) or one of several the price check still needs to pick among.
  const titleCounts = new Map();
  for (const r of records) {
    const key = normalizeTitleForDedup(r.title);
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }

  const out = [];
  for (let i = 0; i < records.length; i++) {
    for (let j = i + 1; j < records.length; j++) {
      const a = records[i], b = records[j];
      const keyA = normalizeTitleForDedup(a.title);
      const keyB = normalizeTitleForDedup(b.title);
      const titleUniquePair = keyA === keyB && titleCounts.get(keyA) === 2;
      const s = scorePair(a, b, { titleUniquePair });
      if (s) out.push({ a: a.id, b: b.id, platforms: [a.platform, b.platform], ...s });
    }
  }
  return out.sort((x, y) => y.score - x.score);
}

module.exports = { titleTokens, titleOverlap, priceClose, dHashFromPixels, hammingDistance, scorePair, suggestPairs, sizeFromTitle, tagSizeFromTitle, sizesCompatible, ageGroupFromTitle, ageGroupsCompatible, brandsCompatible, colorsCompatible, normalizeSize, looksLikeSize, normalizeTitleForDedup, modelNumbersFromTitle, modelNumbersCompatible };
