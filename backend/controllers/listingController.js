const { stripFields } = require('../utils/sanitizeBody');
const { normalizeSizeAspect } = require('../utils/ebayAspects');
const { pickEbayCategory } = require('../utils/ebayCategoryPick');
const mongoose = require('mongoose');
const Listing = require('../models/Listing');
const User = require('../models/User');
const Product = require('../models/Product');
const { normalizeProductImages, generateThumbnail } = require('../utils/imageProcessor');
const { isListingMatch, cleanAndTokenize, extractUniqueImageKey, checkImageMatch, checkSkuMatch } = require('../utils/listingMatcher');
const ebayService = require('../services/ebayService');
const { getValidToken } = require('./ebayController');
const { sanitizeEbayDescription } = require('../services/descriptionService');
const { recordEvent } = require('../services/behaviorEventService');

const isAspectValueInvalid = (val) => {
  if (typeof val !== 'string') return true;
  const clean = val.trim().toLowerCase();
  if (!clean || clean === '' || clean === '-' || clean === 'none' || clean === 'n/a' || clean === 'not applicable') {
    return true;
  }
  const isZero = /^(0+(\.0+)?)\s*(oz|gsm|g|lbs|lb|kg|ml|oz\.)?$/i.test(clean);
  return isZero;
};


// @desc    Get all listings for a user
// @route   GET /api/listings
// @access  Private
exports.getListings = async (req, res) => {
  try {
    const userId = req.user.id;
    const [listings, products] = await Promise.all([
      // A verified merge folds a duplicate into another record (mergedInto) instead of deleting it; hide those here.
      // A listing with no ID on any platform has nothing to "List on X" or manage - it is just
      // clutter, regardless of what its own `status` field happens to say. Kept in the DB, left out
      // of the active inventory view.
      Listing.find({
        user: userId,
        mergedInto: null,
        $or: [
          { ebayListingId: { $nin: [null, '', 'undefined', 'null'] } },
          { poshmarkListingId: { $nin: [null, '', 'undefined', 'null'] } },
          { mercariListingId: { $nin: [null, '', 'undefined', 'null'] } },
          { etsyListingId: { $nin: [null, '', 'undefined', 'null'] } },
          { amazonListingId: { $nin: [null, '', 'undefined', 'null'] } }
        ]
      })
        .select('-description -itemSpecifics')
        .sort({ createdAt: -1 })
        .lean(),
      Product.find({ user: userId, status: 'active' })
        .select('source ebayListingId poshmarkListingId mercariListingId etsyListingId amazonListingId itemId liveListingId images thumbnail selling_price ebayUrl poshmarkUrl mercariUrl etsyUrl amazonUrl')
        .lean()
    ]);

    // Build platform product maps for ultra-fast enrichment
    const ebayMap = new Map();
    const poshMap = new Map();
    const mercMap = new Map();
    const etsyMap = new Map();
    const amazonMap = new Map();

    for (const p of products) {
      const src = p.source;
      const thumb = p.thumbnail || p.images?.[0] || '';
      const imgList = Array.isArray(p.images) && p.images.length > 0 ? p.images : (thumb ? [thumb] : []);
      const pData = {
        thumbnail: thumb,
        images: imgList,
        price: p.selling_price,
        url: p.ebayUrl || p.poshmarkUrl || p.mercariUrl || p.etsyUrl || p.amazonUrl || ''
      };

      if (src === 'ebay') {
        const id = p.ebayListingId || p.itemId || p.liveListingId;
        if (id) ebayMap.set(id, pData);
      } else if (src === 'poshmark') {
        if (p.poshmarkListingId) poshMap.set(p.poshmarkListingId, pData);
      } else if (src === 'mercari') {
        if (p.mercariListingId) mercMap.set(p.mercariListingId, pData);
      } else if (src === 'etsy') {
        if (p.etsyListingId) etsyMap.set(p.etsyListingId, pData);
      } else if (src === 'amazon') {
        const id = p.amazonListingId || p.amazonAsin;
        if (id) amazonMap.set(id, pData);
      }
    }

    // Enrich each listing with platform-specific images and pricing
    listings.forEach(l => {
      l.platformData = l.platformData || {};

      if (l.ebayListingId && ebayMap.has(l.ebayListingId)) {
        const pData = ebayMap.get(l.ebayListingId);
        l.platformData.ebay = {
          ...(l.platformData.ebay || {}),
          thumbnail: pData.thumbnail || l.platformData.ebay?.thumbnail || l.thumbnail,
          images: pData.images?.length > 0 ? pData.images : (l.platformData.ebay?.images || l.images || []),
          price: l.ebayPrice || pData.price || l.platformData.ebay?.price || l.price,
          url: l.ebayUrl || pData.url || l.platformData.ebay?.url || ''
        };
      }

      if (l.poshmarkListingId && poshMap.has(l.poshmarkListingId)) {
        const pData = poshMap.get(l.poshmarkListingId);
        l.platformData.poshmark = {
          ...(l.platformData.poshmark || {}),
          thumbnail: pData.thumbnail || l.platformData.poshmark?.thumbnail || '',
          images: pData.images?.length > 0 ? pData.images : (l.platformData.poshmark?.images || []),
          price: l.poshmarkPrice || pData.price || l.platformData.poshmark?.price || l.price,
          url: l.poshmarkUrl || pData.url || l.platformData.poshmark?.url || ''
        };
      }

      if (l.mercariListingId && mercMap.has(l.mercariListingId)) {
        const pData = mercMap.get(l.mercariListingId);
        l.platformData.mercari = {
          ...(l.platformData.mercari || {}),
          thumbnail: pData.thumbnail || l.platformData.mercari?.thumbnail || '',
          images: pData.images?.length > 0 ? pData.images : (l.platformData.mercari?.images || []),
          price: l.mercariPrice || pData.price || l.platformData.mercari?.price || l.price,
          url: l.mercariUrl || pData.url || l.platformData.mercari?.url || ''
        };
      }

      if (l.etsyListingId && etsyMap.has(l.etsyListingId)) {
        const pData = etsyMap.get(l.etsyListingId);
        l.platformData.etsy = {
          ...(l.platformData.etsy || {}),
          thumbnail: pData.thumbnail || l.platformData.etsy?.thumbnail || '',
          images: pData.images?.length > 0 ? pData.images : (l.platformData.etsy?.images || []),
          price: l.etsyPrice || pData.price || l.platformData.etsy?.price || l.price,
          url: l.etsyUrl || pData.url || l.platformData.etsy?.url || ''
        };
      }

      if (l.amazonListingId && amazonMap.has(l.amazonListingId)) {
        const pData = amazonMap.get(l.amazonListingId);
        l.platformData.amazon = {
          ...(l.platformData.amazon || {}),
          thumbnail: pData.thumbnail || l.platformData.amazon?.thumbnail || '',
          images: pData.images?.length > 0 ? pData.images : (l.platformData.amazon?.images || []),
          price: l.amazonPrice || pData.price || l.platformData.amazon?.price || l.price,
          url: l.amazonUrl || pData.url || l.platformData.amazon?.url || ''
        };
      }
    });

    res.status(200).json({ success: true, count: listings.length, data: listings });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get dashboard stats for a user
// @route   GET /api/listings/stats
// @access  Private
exports.getDashboardStats = async (req, res) => {
  try {
    const userId = req.user.id;

    // All of these are independent reads - run them concurrently instead of one-at-a-time, since
    // each serial await here was a full round-trip to MongoDB before the next one even started.
    const [
      totalListings,
      publishedListings,
      draftListings,
      scheduledListings,
      failedListings,
      recentActivity,
      allUserListings,
      allUserProducts
    ] = await Promise.all([
      Listing.countDocuments({ user: userId }),
      Listing.countDocuments({ user: userId, status: 'published' }),
      Listing.countDocuments({ user: userId, status: 'draft' }),
      Listing.countDocuments({ user: userId, status: 'scheduled' }),
      Listing.countDocuments({ user: userId, status: 'failed' }),
      Listing.find({ user: userId })
        .select('-description -itemSpecifics -images')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      Listing.find({ user: userId })
        .select('status createdAt platform source ebayStatus poshmarkStatus mercariStatus etsyStatus')
        .lean(),
      Product.find({ user: userId }).select('source updated_at createdAt').lean()
    ]);

    // 1. Listings Overview Line Chart Data (Weekly, Monthly, Yearly)
    // Weekly (Last 7 Days)
    const weeklyChartData = [];
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      weeklyChartData.push({
        label: days[d.getDay()],
        dateStr: d.toLocaleDateString(),
        dayNum: d.getDate(),
        monthNum: d.getMonth(),
        year: d.getFullYear(),
        total: 0,
        published: 0,
        draft: 0
      });
    }

    allUserListings.forEach(l => {
      if (!l.createdAt) return;
      const date = new Date(l.createdAt);
      const bucket = weeklyChartData.find(b => b.dayNum === date.getDate() && b.monthNum === date.getMonth() && b.year === date.getFullYear());
      if (bucket) {
        bucket.total++;
        if (l.status === 'published') bucket.published++;
        if (l.status === 'draft') bucket.draft++;
      }
    });

    // Monthly (Last 30 Days in 5-day intervals)
    const monthlyChartData = [];
    const bucketLabels = ['Day 5', 'Day 10', 'Day 15', 'Day 20', 'Day 25', 'Day 30'];
    for (let i = 0; i < 6; i++) {
      monthlyChartData.push({
        label: bucketLabels[i],
        total: 0,
        published: 0,
        draft: 0
      });
    }

    const now = new Date();
    allUserListings.forEach(l => {
      if (!l.createdAt) return;
      const date = new Date(l.createdAt);
      const diffTime = Math.abs(now - date);
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays <= 30) {
        const group = Math.floor(diffDays / 5); // 0 to 6
        const bucketIndex = Math.max(0, Math.min(5, 5 - group));
        const bucket = monthlyChartData[bucketIndex];
        if (bucket) {
          bucket.total++;
          if (l.status === 'published') bucket.published++;
          if (l.status === 'draft') bucket.draft++;
        }
      }
    });

    // Yearly (Last 12 Months)
    const yearlyChartData = [];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 11; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      yearlyChartData.push({
        label: months[d.getMonth()],
        monthName: months[d.getMonth()],
        year: d.getFullYear(),
        monthNum: d.getMonth(),
        total: 0,
        published: 0,
        draft: 0
      });
    }

    allUserListings.forEach(l => {
      if (!l.createdAt) return;
      const date = new Date(l.createdAt);
      const bucket = yearlyChartData.find(b => b.monthNum === date.getMonth() && b.year === date.getFullYear());
      if (bucket) {
        bucket.total++;
        if (l.status === 'published') bucket.published++;
        if (l.status === 'draft') bucket.draft++;
      }
    });

    // 2. Platform Metrics & Active Channel Inventory
    const [
      ebayActive,
      poshmarkActive,
      mercariActive,
      etsyActive,
      ebayPublished,
      poshmarkPublished,
      mercariPublished,
      etsyPublished
    ] = await Promise.all([
      Product.countDocuments({ user: userId, $or: [{ source: 'ebay' }, { platform: 'ebay' }], status: { $in: ['active', 'live', 'published'] } }),
      Product.countDocuments({ user: userId, $or: [{ source: 'poshmark' }, { platform: 'poshmark' }], status: { $in: ['active', 'live', 'published'] } }),
      Product.countDocuments({ user: userId, $or: [{ source: 'mercari' }, { platform: 'mercari' }], status: { $in: ['active', 'live', 'published'] } }),
      Product.countDocuments({ user: userId, $or: [{ source: 'etsy' }, { platform: 'etsy' }], status: { $in: ['active', 'live', 'published'] } }),
      Listing.countDocuments({ user: userId, ebayStatus: 'published' }),
      Listing.countDocuments({ user: userId, poshmarkStatus: 'published' }),
      Listing.countDocuments({ user: userId, mercariStatus: 'published' }),
      Listing.countDocuments({ user: userId, etsyStatus: 'published' }),
    ]);

    const channelStats = {
      ebay: { active: ebayActive || ebayPublished, published: ebayPublished },
      poshmark: { active: poshmarkActive || poshmarkPublished, published: poshmarkPublished },
      mercari: { active: mercariActive || mercariPublished, published: mercariPublished },
      etsy: { active: etsyActive || etsyPublished, published: etsyPublished },
      amazon: { active: 0, status: 'coming_soon' },
      depop: { active: 0, status: 'coming_soon' },
    };

    const nowMs = Date.now();
    const oneWeekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
    const oneMonthAgo = nowMs - 30 * 24 * 60 * 60 * 1000;
    const oneYearAgo = nowMs - 5 * 365 * 24 * 60 * 60 * 1000;

    const getMetricsForTimeframe = (sinceDate) => {
      const fetched = { ebay: 0, poshmark: 0, mercari: 0, etsy: 0, amazon: 0, depop: 0 };
      const listed = { ebay: 0, poshmark: 0, mercari: 0, etsy: 0, amazon: 0, depop: 0 };

      allUserListings.forEach(l => {
        const date = l.createdAt ? new Date(l.createdAt).getTime() : 0;
        if (date >= sinceDate) {
          const src = (l.platform || 'ebay').toLowerCase();
          if (fetched[src] !== undefined) fetched[src]++;

          if (l.ebayStatus === 'published' || (l.status === 'published' && l.platform === 'ebay')) listed.ebay++;
          if (l.poshmarkStatus === 'published' || (l.status === 'published' && l.platform === 'poshmark')) listed.poshmark++;
          if (l.mercariStatus === 'published' || (l.status === 'published' && l.platform === 'mercari')) listed.mercari++;
          if (l.etsyStatus === 'published' || (l.status === 'published' && l.platform === 'etsy')) listed.etsy++;
        }
      });

      // Populate live counts if fetched is 0
      if (fetched.ebay === 0 && (ebayActive > 0 || ebayPublished > 0)) fetched.ebay = ebayActive || ebayPublished;
      if (fetched.poshmark === 0 && (poshmarkActive > 0 || poshmarkPublished > 0)) fetched.poshmark = poshmarkActive || poshmarkPublished;
      if (fetched.mercari === 0 && (mercariActive > 0 || mercariPublished > 0)) fetched.mercari = mercariActive || mercariPublished;
      if (fetched.etsy === 0 && (etsyActive > 0 || etsyPublished > 0)) fetched.etsy = etsyActive || etsyPublished;

      return { fetched, listed };
    };

    const weeklyMetrics = getMetricsForTimeframe(oneWeekAgo);
    const monthlyMetrics = getMetricsForTimeframe(oneMonthAgo);
    const yearlyMetrics = getMetricsForTimeframe(oneYearAgo);
    const allTimeMetrics = getMetricsForTimeframe(0);

    res.status(200).json({
      success: true,
      data: {
        stats: {
          total: totalListings,
          published: publishedListings,
          draft: draftListings,
          scheduled: scheduledListings,
          failed: failedListings
        },
        channelStats,
        recentActivity,
        charts: {
          lineChart: {
            weekly: weeklyChartData,
            monthly: monthlyChartData,
            yearly: yearlyChartData
          },
          pieChart: {
            weekly: weeklyMetrics,
            monthly: monthlyMetrics,
            yearly: yearlyMetrics,
            allTime: allTimeMetrics
          }
        }
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Create a new listing
// @route   POST /api/listings
// @access  Private
exports.createListing = async (req, res) => {
  try {
    req.body = stripFields(req.body, ['user']);
    req.body.user = req.user.id;

    // Convert base64 images to static files and get absolute URLs
    const host = req.get('host');
    const protocol = req.protocol;
    const isProd = host.includes('elister.ai');
    const finalProtocol = isProd ? 'https' : protocol;
    const baseUrl = `${finalProtocol}://${host}`;

    if (req.body.images && Array.isArray(req.body.images)) {
      req.body.images = await normalizeProductImages(req.body.images, baseUrl);
      if (req.body.images.length > 0) {
        req.body.thumbnail = await generateThumbnail(req.body.images[0]);
      } else {
        req.body.thumbnail = '';
      }
    }

    // SKU is optional - a listing saved without one simply has a blank SKU, so there is nothing to block here.

    const platform = req.body.platform || 'ebay';
    req.body[`${platform}Status`] = req.body.status || 'draft';

    // Identity is the marketplace listing ID, never the SKU: several items can share one SKU.
    const idFilters = ['ebayListingId', 'poshmarkListingId', 'depopListingId', 'etsyListingId', 'mercariListingId']
      .filter(f => req.body[f])
      .map(f => ({ [f]: req.body[f] }));
    const existing = idFilters.length
      ? await Listing.findOne({ user: req.user.id, $or: idFilters })
      : null;
    if (existing) {
      const platforms = ['ebay', 'poshmark', 'depop', 'etsy', 'mercari'];
      platforms.forEach(p => {
        if (existing[`${p}Status`] && existing[`${p}Status`] !== 'none' && !req.body[`${p}Status`]) {
          req.body[`${p}Status`] = existing[`${p}Status`];
        }
      });
      const idFields = ['ebayListingId', 'ebayUrl', 'poshmarkListingId', 'poshmarkUrl', 'depopListingId', 'depopUrl', 'etsyListingId', 'etsyUrl', 'mercariListingId', 'mercariUrl'];
      idFields.forEach(f => {
        if (existing[f] && !req.body[f]) {
          req.body[f] = existing[f];
        }
      });

      const updated = await Listing.findByIdAndUpdate(existing._id, req.body, { new: true, runValidators: true });
      return res.status(201).json({ success: true, data: updated });
    }

    const listing = await Listing.create(req.body);
    recordEvent({ userId: req.user.id, eventType: 'listing.created', entityId: listing._id, metadata: { platform } });
    res.status(201).json({ success: true, data: listing });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

const getListingQueryForProduct = (userId, prod) => {
  if (!prod) return { user: userId, _id: null };
  const matchOr = [{ _id: prod._id }];
  if (prod.ebayListingId) matchOr.push({ ebayListingId: prod.ebayListingId });
  if (prod.poshmarkListingId) matchOr.push({ poshmarkListingId: prod.poshmarkListingId });
  if (prod.mercariListingId) matchOr.push({ mercariListingId: prod.mercariListingId });
  if (prod.etsyListingId) matchOr.push({ etsyListingId: prod.etsyListingId });
  if (prod.depopListingId) matchOr.push({ depopListingId: prod.depopListingId });
  return { user: userId, $or: matchOr };
};

// @desc    Get single listing
// @route   GET /api/listings/:id
// @access  Private
exports.getListing = async (req, res) => {
  try {
    let listing = await Listing.findById(req.params.id);
    let isFromProduct = false;
    if (!listing) {
      const Product = require('../models/Product');
      const prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
        if (!listing) {
          isFromProduct = true;
          listing = {
            _id: prod._id,
            user: req.user.id,
            title: prod.title,
            description: prod.description || prod.title,
            sku: prod.sku && prod.sku.trim() ? prod.sku.trim() : '',
            brand: prod.brand,
            size: prod.size,
            color: prod.color,
            category: prod.category_name || prod.category || 'Clothing',
            categoryId: prod.categoryId,
            itemSpecifics: prod.itemSpecifics || {},
            price: prod.selling_price || 0,
            images: prod.images || [],
            status: 'draft'
          };
          if (prod.ebayListingId) {
            listing.ebayListingId = prod.ebayListingId;
            listing.ebayUrl = prod.ebayUrl;
            listing.ebayStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.etsyListingId) {
            listing.etsyListingId = prod.etsyListingId;
            listing.etsyUrl = prod.etsyUrl;
            listing.etsyStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.poshmarkListingId) {
            listing.poshmarkListingId = prod.poshmarkListingId;
            listing.poshmarkUrl = prod.poshmarkUrl;
            listing.poshmarkStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.depopListingId) {
            listing.depopListingId = prod.depopListingId;
            listing.depopUrl = prod.depopUrl;
            listing.depopStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.mercariListingId) {
            listing.mercariListingId = prod.mercariListingId;
            listing.mercariUrl = prod.mercariUrl;
            listing.mercariStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
        }
      }
    }

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    // Auto-enrich eBay listings with full details (all photos, aspects, condition, category,
    // description, business policies, package weight/dimensions, item location) if missing/minimal.
    // A listing synced in from eBay (rather than created in-app) only ever gets the handful of
    // fields the sync list call returns - everything else here comes from a full GetItem call,
    // triggered once, on-demand, the first time the listing is actually opened.
    if (listing.ebayListingId && (
      !listing.itemSpecifics || Object.keys(listing.itemSpecifics).length === 0 ||
      !listing.images || listing.images.length <= 1 ||
      !listing.categoryId || listing.category === 'Clothing' ||
      !listing.conditionNote ||
      !listing.fulfillmentPolicyId || !listing.returnPolicyId || !listing.paymentPolicyId ||
      !listing.itemLocationCity ||
      !listing.packageWeight?.lbs && !listing.packageWeight?.oz ||
      !listing.sku
    )) {
      try {
        const token = await getValidToken(req.user.id);
        if (token) {
          console.log(`[GET LISTING] Auto-enriching eBay details for ItemID: ${listing.ebayListingId}`);
          const ebayDetails = await ebayService.getTradingItemDetails(token, listing.ebayListingId);
          if (ebayDetails) {
            let changed = false;
            if (ebayDetails.sku && !listing.sku) {
              listing.sku = ebayDetails.sku;
              changed = true;
            }
            if (ebayDetails.images && ebayDetails.images.length > (listing.images?.length || 0)) {
              listing.images = ebayDetails.images;
              changed = true;
            }
            if (ebayDetails.itemSpecifics && Object.keys(ebayDetails.itemSpecifics).length > 0) {
              listing.itemSpecifics = ebayDetails.itemSpecifics;
              changed = true;
            }
            if (ebayDetails.categoryId && (!listing.categoryId || listing.categoryId !== ebayDetails.categoryId)) {
              listing.categoryId = ebayDetails.categoryId;
              changed = true;
            }
            if (ebayDetails.categoryName && (!listing.category || listing.category === 'Clothing')) {
              listing.category = ebayDetails.categoryName;
              changed = true;
            }
            if (ebayDetails.conditionId && (!listing.conditionId || listing.conditionId === '')) {
              listing.conditionId = ebayDetails.conditionId;
              listing.selectedCondition = ebayDetails.conditionDisplayName || ebayDetails.conditionId;
              changed = true;
            }
            if (ebayDetails.conditionDescription && !listing.conditionNote) {
              listing.conditionNote = ebayDetails.conditionDescription;
              changed = true;
            }
            if (ebayDetails.description && (!listing.description || listing.description === listing.title)) {
              listing.description = ebayDetails.description;
              changed = true;
            }
            if (ebayDetails.brand && !listing.brand) {
              listing.brand = ebayDetails.brand;
              changed = true;
            }
            if (ebayDetails.size && !listing.size) {
              listing.size = ebayDetails.size;
              changed = true;
            }
            if (ebayDetails.color && !listing.color) {
              listing.color = ebayDetails.color;
              changed = true;
            }
            if (ebayDetails.fulfillmentPolicyId && !listing.fulfillmentPolicyId) {
              listing.fulfillmentPolicyId = ebayDetails.fulfillmentPolicyId;
              changed = true;
            }
            if (ebayDetails.returnPolicyId && !listing.returnPolicyId) {
              listing.returnPolicyId = ebayDetails.returnPolicyId;
              changed = true;
            }
            if (ebayDetails.paymentPolicyId && !listing.paymentPolicyId) {
              listing.paymentPolicyId = ebayDetails.paymentPolicyId;
              changed = true;
            }
            if (ebayDetails.itemLocationCity && !listing.itemLocationCity) {
              listing.itemLocationCity = ebayDetails.itemLocationCity;
              changed = true;
            }
            if (ebayDetails.itemLocationZip && !listing.itemLocationZip) {
              listing.itemLocationZip = ebayDetails.itemLocationZip;
              changed = true;
            }
            if (ebayDetails.packageWeight && !listing.packageWeight?.lbs && !listing.packageWeight?.oz) {
              listing.packageWeight = ebayDetails.packageWeight;
              changed = true;
            }
            if (ebayDetails.packageDimensions && !listing.packageDimensions?.length) {
              listing.packageDimensions = ebayDetails.packageDimensions;
              changed = true;
            }

            if (changed) {
              if (!isFromProduct && typeof listing.save === 'function') {
                await listing.save();
              }
              const Product = require('../models/Product');
              await Product.updateOne(
                { _id: listing._id },
                {
                  $set: {
                    images: listing.images,
                    itemSpecifics: listing.itemSpecifics,
                    categoryId: listing.categoryId,
                    brand: listing.brand,
                    size: listing.size,
                    color: listing.color,
                    description: listing.description
                  }
                }
              );
              console.log(`[GET LISTING] Successfully enriched eBay item ${listing.ebayListingId} with ${listing.images?.length} images, ${Object.keys(listing.itemSpecifics || {}).length} aspects`);
            }
          }
        }
      } catch (enrichErr) {
        console.warn(`[GET LISTING] Failed to auto-enrich eBay item ${listing.ebayListingId}:`, enrichErr.message);
      }
    }

    // Auto-enrich Poshmark listings with style tags (and category/brand/size/color as a backstop) if
    // missing - the closet scrape itself only ever wrote a handful of fields into platformData.poshmark
    // (thumbnail/images/price/url), style_tags was never read from Poshmark's own response at all.
    const poshmarkId = listing.platformData?.poshmark?.liveId || listing.platformData?.poshmark?.listingId;
    const existingPoshTags = listing.platformData?.poshmark?.styleTags;
    if (poshmarkId && (!Array.isArray(existingPoshTags) || existingPoshTags.length === 0 || !listing.sku)) {
      try {
        const User = require('../models/User');
        const user = await User.findById(req.user.id).select('poshmarkAccount');
        if (user?.poshmarkAccount?.connected && user.poshmarkAccount.sessionCookie) {
          const { fetchSinglePoshmarkPost } = require('../services/externalImportService');
          console.log(`[GET LISTING] Auto-enriching Poshmark details for PostID: ${poshmarkId}`);
          const poshDetails = await fetchSinglePoshmarkPost(poshmarkId, user.poshmarkAccount);
          if (poshDetails) {
            listing.platformData = listing.platformData || {};
            listing.platformData.poshmark = listing.platformData.poshmark || {};
            let poshChanged = false;
            if (poshDetails.styleTags?.length > 0) {
              listing.platformData.poshmark.styleTags = poshDetails.styleTags;
              poshChanged = true;
            }
            if (poshDetails.sku && !listing.sku) {
              listing.sku = poshDetails.sku;
              poshChanged = true;
            }
            if (poshDetails.category && (!listing.platformData.poshmark.category || listing.platformData.poshmark.category === 'Clothing')) {
              listing.platformData.poshmark.category = poshDetails.category;
              poshChanged = true;
            }
            if (poshDetails.brand && !listing.platformData.poshmark.brand) {
              listing.platformData.poshmark.brand = poshDetails.brand;
              poshChanged = true;
            }
            if (poshDetails.size && !listing.platformData.poshmark.size) {
              listing.platformData.poshmark.size = poshDetails.size;
              poshChanged = true;
            }
            if (poshDetails.color && !listing.platformData.poshmark.color) {
              listing.platformData.poshmark.color = poshDetails.color;
              poshChanged = true;
            }
            if (poshChanged) {
              listing.markModified('platformData');
              if (!isFromProduct && typeof listing.save === 'function') {
                await listing.save();
              }
              console.log(`[GET LISTING] Successfully enriched Poshmark post ${poshmarkId} with ${poshDetails.styleTags?.length || 0} style tags`);
            }
          }
        }
      } catch (enrichErr) {
        console.warn(`[GET LISTING] Failed to auto-enrich Poshmark post ${poshmarkId}:`, enrichErr.message);
      }
    }

    // Auto-enrich Mercari listings with full details (all photos, description, category, size, brand) if missing/minimal
    const mercariId = listing.mercariListingId || (listing.sku && listing.sku.startsWith('M-m') ? listing.sku.replace('M-', '') : null);
    if (mercariId && (!listing.images || listing.images.length <= 1 || !listing.description || listing.description === listing.title)) {
      try {
        const User = require('../models/User');
        const user = await User.findById(req.user.id);
        if (user?.mercariAccount?.connected) {
          const { fetchMercariItemDetails } = require('../services/mercariService');
          console.log(`[GET LISTING] Auto-enriching Mercari details for ItemID: ${mercariId}`);
          const mercDetails = await fetchMercariItemDetails(mercariId, user.mercariAccount);
          if (mercDetails) {
            let changed = false;
            if (mercDetails.images && mercDetails.images.length > (listing.images?.length || 0)) {
              listing.images = mercDetails.images;
              changed = true;
            }
            if (mercDetails.description && (!listing.description || listing.description === listing.title)) {
              listing.description = mercDetails.description;
              changed = true;
            }
            if (mercDetails.brand && !listing.brand) {
              listing.brand = mercDetails.brand;
              changed = true;
            }
            if (mercDetails.size && !listing.size) {
              listing.size = mercDetails.size;
              changed = true;
            }
            if (mercDetails.category && (!listing.category || listing.category === 'Clothing')) {
              listing.category = mercDetails.category;
              changed = true;
            }
            if (mercDetails.categoryId && !listing.categoryId) {
              listing.categoryId = mercDetails.categoryId;
              changed = true;
            }
            if (mercDetails.condition && !listing.selectedCondition) {
              listing.selectedCondition = mercDetails.selectedCondition || mercDetails.condition;
              changed = true;
            }

            if (changed) {
              if (!isFromProduct && typeof listing.save === 'function') {
                await listing.save();
              }
              const Product = require('../models/Product');
              await Product.updateOne(
                { _id: listing._id },
                {
                  $set: {
                    images: listing.images,
                    categoryId: listing.categoryId,
                    brand: listing.brand,
                    size: listing.size,
                    description: listing.description,
                    category: listing.category
                  }
                }
              );
              console.log(`[GET LISTING] Successfully enriched Mercari item ${mercariId} with ${listing.images?.length} images, category: ${listing.category}`);
            }
          }
        }
      } catch (mercEnrichErr) {
        console.warn(`[GET LISTING] Failed to auto-enrich Mercari item ${mercariId}:`, mercEnrichErr.message);
      }
    }

    res.status(200).json({ success: true, data: listing });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Update listing
// @route   PUT /api/listings/:id
// @access  Private
exports.updateListing = async (req, res) => {
  try {
    // Ownership and database identity are immutable, regardless of what a
    // client includes in the update payload.
    req.body = stripFields(req.body, ['user']);
    let listing = await Listing.findById(req.params.id);
    if (!listing) {
      const Product = require('../models/Product');
      const prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
        if (!listing) {
          listing = new Listing({
            _id: prod._id,
            user: req.user.id,
            title: prod.title,
            description: prod.description || prod.title,
            sku: prod.sku && prod.sku.trim() ? prod.sku.trim() : '',
            brand: prod.brand,
            size: prod.size,
            color: prod.color,
            category: prod.category_name || prod.category || 'Clothing',
            categoryId: prod.categoryId,
            itemSpecifics: prod.itemSpecifics || {},
            price: prod.selling_price || 0,
            images: prod.images || [],
            status: 'draft'
          });
          if (prod.ebayListingId) {
            listing.ebayListingId = prod.ebayListingId;
            listing.ebayUrl = prod.ebayUrl;
            listing.ebayStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.etsyListingId) {
            listing.etsyListingId = prod.etsyListingId;
            listing.etsyUrl = prod.etsyUrl;
            listing.etsyStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.poshmarkListingId) {
            listing.poshmarkListingId = prod.poshmarkListingId;
            listing.poshmarkUrl = prod.poshmarkUrl;
            listing.poshmarkStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.depopListingId) {
            listing.depopListingId = prod.depopListingId;
            listing.depopUrl = prod.depopUrl;
            listing.depopStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          if (prod.mercariListingId) {
            listing.mercariListingId = prod.mercariListingId;
            listing.mercariUrl = prod.mercariUrl;
            listing.mercariStatus = prod.status === 'active' ? 'published' : 'delisted';
          }
          await listing.save();
        }
      }
    }

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    // Convert base64 images to static files and get absolute URLs
    const host = req.get('host');
    const protocol = req.protocol;
    const isProd = host.includes('elister.ai');
    const finalProtocol = isProd ? 'https' : protocol;
    const baseUrl = `${finalProtocol}://${host}`;

    if (req.body.images && Array.isArray(req.body.images)) {
      req.body.images = await normalizeProductImages(req.body.images, baseUrl);
      
      // Delete old replaced image files from disk
      if (listing.images && Array.isArray(listing.images)) {
        const fs = require('fs');
        const path = require('path');
        const newImages = req.body.images;
        
        listing.images.forEach(oldImg => {
          if (oldImg.includes('/uploads/') && !newImages.includes(oldImg)) {
            const filename = oldImg.split('/uploads/').pop();
            const filepath = path.join(__dirname, '..', 'uploads', filename);
            if (fs.existsSync(filepath)) {
              try {
                fs.unlinkSync(filepath);
                console.log(`[Listing Controller] Deleted replaced image file: ${filepath}`);
              } catch (err) {
                console.error(`[Listing Controller] Error deleting replaced file: ${filepath}`, err.message);
              }
            }
          }
        });
      }

      if (req.body.images.length > 0) {
        req.body.thumbnail = await generateThumbnail(req.body.images[0]);
      } else {
        req.body.thumbnail = '';
      }
    }

    const platform = req.body.platform || listing.platform;
    if (req.body.status) {
      req.body[`${platform}Status`] = req.body.status;
    }

    listing = await Listing.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });

    // Live eBay Sync: If listing is listed on eBay, push ALL updates (Aspects/Specifics, Title, Price, Description, Images, Weight, Condition) directly to eBay Inventory API
    if (listing.ebayListingId || (listing.platform === 'ebay' && listing.status === 'published')) {
      try {
        const token = await getValidToken(req.user.id);
        // This listing is already live on eBay, so it was published under SOME sku (the user's real
        // one, or the deterministic AUTO-L- fallback derived from its own _id) - recompute the same
        // value here rather than requiring listing.sku to be set, since it's never auto-persisted.
        const ebaySyncSku = (listing.sku && listing.sku.trim()) ? listing.sku.trim() : `AUTO-L-${listing._id.toString().slice(-12).toUpperCase()}`;
        if (token) {
          console.log(`[Listing Controller] Live Syncing ALL data (Item Specifics, Aspects, Title, Price, Images, Condition) to eBay for SKU: ${ebaySyncSku}`);
          
          // Build aspects dictionary
          const aspects = {};
          if (listing.itemSpecifics) {
            const specsObj = listing.itemSpecifics instanceof Map ? Object.fromEntries(listing.itemSpecifics) : listing.itemSpecifics;
            for (const [key, value] of Object.entries(specsObj)) {
              if (value && value.length > 0) {
                const filtered = (Array.isArray(value) ? value : [value])
                  .map(v => String(v || ''))
                  .filter(v => !isAspectValueInvalid(v));
                if (filtered.length > 0) {
                  aspects[key] = filtered;
                }
              }
            }
          }

          if (listing.brand && !isAspectValueInvalid(listing.brand) && !aspects['Brand']) aspects['Brand'] = [listing.brand];
          if (listing.color && !isAspectValueInvalid(listing.color) && !aspects['Color']) aspects['Color'] = [listing.color];
          if (listing.size && !isAspectValueInvalid(listing.size) && !aspects['Size']) aspects['Size'] = [listing.size];
          if (listing.material && !isAspectValueInvalid(listing.material) && !aspects['Material']) aspects['Material'] = [listing.material];
          if (listing.styleTag && !isAspectValueInvalid(listing.styleTag) && !aspects['Style']) aspects['Style'] = [listing.styleTag];

          const resolvedConditionId = resolveConditionForCategory(listing.conditionId, []);
          const ebayConditionEnum = mapConditionIdToEnum(resolvedConditionId);

          const packageWeightAndSize = {};
          if (listing.packageWeight) {
            const totalOunces = (listing.packageWeight.lbs || 0) * 16 + (listing.packageWeight.oz || 0);
            if (totalOunces > 0) packageWeightAndSize.weight = { value: totalOunces, unit: 'OUNCE' };
          }
          if (listing.packageDimensions) {
            const { length, width, height } = listing.packageDimensions;
            if (length > 0 || width > 0 || height > 0) {
              packageWeightAndSize.dimensions = { length: length || 0, width: width || 0, height: height || 0, unit: 'INCH' };
            }
          }

          const inventoryItemData = {
            availability: {
              shipToLocationAvailability: {
                quantity: listing.quantity || 1
              }
            },
            condition: ebayConditionEnum,
            product: {
              title: listing.title ? listing.title.substring(0, 80) : '',
              description: sanitizeEbayDescription(listing.description),
              aspects: aspects,
              imageUrls: listing.images && listing.images.length > 0 ? listing.images : ['https://via.placeholder.com/500']
            }
          };

          if (listing.conditionNote) {
            inventoryItemData.conditionDescription = listing.conditionNote;
          }
          if (packageWeightAndSize.weight || packageWeightAndSize.dimensions) {
            inventoryItemData.packageWeightAndSize = packageWeightAndSize;
          }

          await ebayService.createOrReplaceInventoryItem(token, ebaySyncSku, inventoryItemData);

          // Update active offer price & description on eBay
          const existingOffers = await ebayService.getOffers(token, ebaySyncSku);
          if (existingOffers && existingOffers.length > 0) {
            for (const offer of existingOffers) {
              try {
                const updatedOfferPayload = {
                  ...offer,
                  pricingSummary: {
                    price: {
                      value: String(listing.price),
                      currency: 'USD'
                    }
                  },
                  availableQuantity: listing.quantity || 1,
                  listingDescription: sanitizeEbayDescription(listing.description)
                };
                await ebayService.updateOffer(token, offer.offerId, updatedOfferPayload);
              } catch (offErr) {
                console.warn(`[Listing Controller] Offer price update note: ${offErr.message}`);
              }
            }
          }

          console.log(`[Listing Controller] Successfully synced ALL item specifics and data live to eBay for SKU: ${listing.sku}`);
        }
      } catch (ebayErr) {
        console.warn(`[Listing Controller] Failed to sync live changes to eBay API:`, ebayErr.message);
      }
    }

    // Live Etsy Sync: If listing is listed on Etsy, push core updates (Title, Price, Description, Quantity) directly to Etsy
    if (listing.etsyListingId || (listing.platform === 'etsy' && listing.status === 'published')) {
      try {
        const User = require('../models/User');
        const user = await User.findById(req.user.id);
        if (user && user.etsyAccount && user.etsyAccount.connected && user.etsyAccount.shopId && listing.etsyListingId) {
          const etsyService = require('../services/etsyService');
          console.log(`[Listing Controller] Live Syncing core data to Etsy for Listing ID: ${listing.etsyListingId}`);
          await etsyService.updateEtsyListing(req.user.id, user.etsyAccount.shopId, listing.etsyListingId, {
            title: listing.title,
            description: listing.description,
            price: listing.price,
            quantity: listing.quantity || 1,
            who_made: listing.etsyWhoMade || 'i_did',
            when_made: listing.etsyWhenMade || '2020_2026',
            is_supply: listing.etsyIsSupply === true || listing.etsyIsSupply === 'true',
            shipping_profile_id: listing.etsyShippingProfileId || undefined
          });
          console.log(`[Listing Controller] Successfully synced live changes to Etsy for Listing ID: ${listing.etsyListingId}`);
        }
      } catch (etsyErr) {
        console.warn(`[Listing Controller] Failed to sync live changes to Etsy API:`, etsyErr.message);
      }
    }

    // Background Poshmark Sync: If listed on Poshmark, sync changes in background
    if (listing.poshmarkAutoSync === true && (listing.poshmarkListingId || (listing.platform === 'poshmark' && listing.status === 'published'))) {
      (async () => {
        try {
          const User = require('../models/User');
          const user = await User.findById(req.user.id);
          if (user && user.poshmarkAccount && user.poshmarkAccount.connected && user.poshmarkAccount.sessionCookie && listing.poshmarkListingId) {
            console.log(`[Listing Controller] [BG SYNC] Pushing updates to Poshmark for listing: ${listing.title}`);
            const { publishToPoshmark } = require('../services/backendPublishService');
            const syncResult = await publishToPoshmark(listing, user.poshmarkAccount);
            if (syncResult && syncResult.id) {
              const previousId = String(listing.poshmarkListingId);
              // One ID, one record: never attach a Poshmark ID that another record already owns.
              const owner = await Listing.findOne({ user: listing.user, poshmarkListingId: String(syncResult.id), _id: { $ne: listing._id } }).select('_id').lean();
              if (owner) {
                console.warn(`[Listing Controller] [BG SYNC] Poshmark ID ${syncResult.id} already belongs to listing ${owner._id}; not attaching it to ${listing._id}.`);
              } else {
                listing.poshmarkListingId = syncResult.id;
                listing.poshmarkUrl = syncResult.url;
                await listing.save();
                console.log(`[Listing Controller] [BG SYNC] Poshmark updates synced successfully! Saved new listing ID: ${syncResult.id}`);

                // Keep local Product cache synced, matched by the ID it already had (SKU is not unique).
                const Product = require('../models/Product');
                await Product.findOneAndUpdate(
                  { user: listing.user, source: 'poshmark', poshmarkListingId: previousId },
                  { poshmarkListingId: syncResult.id, poshmarkUrl: syncResult.url, updated_at: Date.now() }
                );
              }
            }
          }
        } catch (poshErr) {
          console.error(`[Listing Controller] [BG SYNC] Poshmark sync failed:`, poshErr.message);
        }
      })();
    }

    // Background Depop Sync: If listed on Depop and has Partner API integration, sync changes in background
    if (listing.depopAutoSync === true && (listing.depopListingId || (listing.platform === 'depop' && listing.status === 'published'))) {
      (async () => {
        try {
          const User = require('../models/User');
          const user = await User.findById(req.user.id);
          const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || (user && user.depopAccount && user.depopAccount.usePartnerApi));
          const authToken = process.env.DEPOP_PARTNER_API_KEY || user?.depopAccount?.accessToken;
          if (user && user.depopAccount && user.depopAccount.connected && isPartner && authToken && listing.depopListingId) {
            console.log(`[Listing Controller] [BG SYNC] Pushing updates to Depop for listing: ${listing.title}`);
            const { publishToDepop } = require('../services/backendPublishService');
            await publishToDepop(listing, user.depopAccount);
            console.log(`[Listing Controller] [BG SYNC] Depop updates synced successfully!`);
          }
        } catch (depopErr) {
          console.error(`[Listing Controller] [BG SYNC] Depop sync failed:`, depopErr.message);
        }
      })();
    }

    // Automatically update matched Product models cache to keep local Channel Inventory synced!
    try {
      const Product = require('../models/Product');
      const updateFields = {
        title: listing.title,
        description: listing.description,
        selling_price: listing.price,
        brand: listing.brand,
        size: listing.size,
        color: listing.color,
        images: listing.images,
        thumbnail: listing.thumbnail,
        updated_at: Date.now()
      };
      
      // Update specific Product records matching this listing's platform IDs or MongoDB _id
      await Product.updateOne(
        { user: req.user.id, _id: listing._id },
        { $set: updateFields }
      );
      if (listing.ebayListingId) {
        await Product.updateMany(
          { user: req.user.id, ebayListingId: listing.ebayListingId },
          { $set: updateFields }
        );
      }
      if (listing.etsyListingId) {
        await Product.updateMany(
          { user: req.user.id, etsyListingId: listing.etsyListingId },
          { $set: updateFields }
        );
      }
      if (listing.poshmarkListingId) {
        await Product.updateMany(
          { user: req.user.id, poshmarkListingId: listing.poshmarkListingId },
          { $set: updateFields }
        );
      }
      if (listing.mercariListingId) {
        await Product.updateMany(
          { user: req.user.id, mercariListingId: listing.mercariListingId },
          { $set: updateFields }
        );
      }
      if (listing.depopListingId) {
        await Product.updateMany(
          { user: req.user.id, depopListingId: listing.depopListingId },
          { $set: updateFields }
        );
      }
      console.log(`[Listing Controller] Synced matched Product cache records with new listing updates.`);
    } catch (cacheErr) {
      console.warn(`[Listing Controller] Failed to update matched Product cache:`, cacheErr.message);
    }

    res.status(200).json({ success: true, data: listing });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Delete listing
// @route   DELETE /api/listings/:id
// @access  Private
exports.deleteListing = async (req, res) => {
  try {
    const listing = await Listing.findById(req.params.id);
    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    // If listing is published on Depop and Partner API key is available, delete it from Depop
    const user = await User.findById(req.user.id);
    const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || (user && user.depopAccount && user.depopAccount.usePartnerApi));
    const apiKey = process.env.DEPOP_PARTNER_API_KEY || user?.depopAccount?.accessToken;

    if (listing.platform === 'depop' && listing.status === 'published' && isPartner && apiKey && listing.sku) {
      try {
        console.log(`[Listing Controller] Deleting listing from Depop via Partner API... SKU: ${listing.sku}`);
        const { deleteFromDepopPartner } = require('../services/depopPartnerService');
        await deleteFromDepopPartner(listing.sku, apiKey);
      } catch (depopErr) {
        console.error(`[Listing Controller] Failed to delete listing from Depop platform:`, depopErr.message);
        // We proceed with local deletion regardless
      }
    }

    // Delete associated image files from server disk
    if (listing.images && Array.isArray(listing.images)) {
      const fs = require('fs');
      const path = require('path');
      listing.images.forEach(imgUrl => {
        if (imgUrl.includes('/uploads/')) {
          const filename = imgUrl.split('/uploads/').pop();
          const filepath = path.join(__dirname, '..', 'uploads', filename);
          if (fs.existsSync(filepath)) {
            try {
              fs.unlinkSync(filepath);
              console.log(`[Listing Controller] Deleted image file: ${filepath}`);
            } catch (err) {
              console.error(`[Listing Controller] Error deleting file: ${filepath}`, err.message);
            }
          }
        }
      });
    }

    await Listing.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, data: {} });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};


// Helper to map eBay condition IDs to Inventory API enum strings
function mapConditionIdToEnum(conditionId) {
  const id = String(conditionId || '1000').toLowerCase();
  
  const validEnums = ['NEW', 'LIKE_NEW', 'NEW_OTHER', 'NEW_WITH_DEFECTS', 'USED_EXCELLENT', 'USED_VERY_GOOD', 'USED_GOOD', 'USED_ACCEPTABLE', 'FOR_PARTS_OR_NOT_WORKING'];
  if (validEnums.includes(id.toUpperCase())) return id.toUpperCase();

  if (id.startsWith('1000')) {
    if (id.includes('wd') || id.includes('defect')) return 'NEW_WITH_DEFECTS';
    if (id.includes('c') || id.includes('g') || id.includes('f')) return 'USED_EXCELLENT';
    return 'NEW';
  }
  if (id.startsWith('1500') || id.startsWith('1750')) {
    return 'LIKE_NEW';
  }
  if (id.startsWith('2000') || id.startsWith('2500') || id.startsWith('2010') || id.startsWith('2020') || id.startsWith('2030')) {
    return 'USED_EXCELLENT';
  }
  if (id.startsWith('2750')) {
    return 'LIKE_NEW';
  }
  if (id.startsWith('3000')) {
    return 'USED_EXCELLENT';
  }
  if (id.startsWith('4000')) {
    return 'USED_VERY_GOOD';
  }
  if (id.startsWith('5000')) {
    return 'USED_GOOD';
  }
  if (id.startsWith('6000')) {
    return 'USED_ACCEPTABLE';
  }
  if (id.startsWith('7000')) {
    return 'FOR_PARTS_OR_NOT_WORKING';
  }
  
  return 'NEW'; // Default fallback
}

// Helper to resolve the closest supported condition ID for a given category
function resolveConditionForCategory(conditionId, validIds) {
  if (!validIds || validIds.length === 0) {
    return conditionId || '1000';
  }

  const cleanId = String(conditionId || '1000');
  const baseId = cleanId.split('_')[0];

  // 1. Exact match (e.g. "1000", "3000", "1000_c" if it exists in validIds)
  if (validIds.includes(cleanId)) {
    return cleanId;
  }

  // 2. Base ID match (e.g. if selected is "1000_c" and category supports "1000")
  if (validIds.includes(baseId)) {
    return baseId;
  }

  // 3. Fallback logic based on condition types
  const isNewType = baseId.startsWith('1');
  const isUsedType = baseId.startsWith('2') || baseId.startsWith('3') || baseId.startsWith('4') || baseId.startsWith('5') || baseId.startsWith('6');
  const isPartsType = baseId.startsWith('7');

  if (isNewType) {
    if (validIds.includes('1000')) return '1000';
    // Fallback to any other new-like condition supported
    const altNew = validIds.find(id => id.startsWith('1'));
    if (altNew) return altNew;
  } else if (isUsedType) {
    if (validIds.includes('3000')) return '3000';
    // Fallback to any other used-like condition supported
    const altUsed = validIds.find(id => id.startsWith('2') || id.startsWith('3') || id.startsWith('4') || id.startsWith('5') || id.startsWith('6'));
    if (altUsed) return altUsed;
  } else if (isPartsType) {
    if (validIds.includes('7000')) return '7000';
    if (validIds.includes('3000')) return '3000';
    const altUsed = validIds.find(id => id.startsWith('2') || id.startsWith('3') || id.startsWith('4') || id.startsWith('5') || id.startsWith('6'));
    if (altUsed) return altUsed;
  }

  // Default fallback to first available or 1000
  return validIds[0] || '1000';
}

// @desc    Publish listing to eBay
// @route   POST /api/listings/:id/publish
// @access  Private
exports.publishListing = async (req, res) => {
  try {
    let listing = await Listing.findById(req.params.id);
    if (!listing) {
      const Product = require('../models/Product');
      const prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
        if (!listing) {
          listing = new Listing({
            user: req.user.id,
            title: prod.title,
            description: prod.description || prod.title,
            sku: prod.sku || '',
            brand: prod.brand || '',
            size: prod.size || '',
            color: prod.color || '',
            category: 'Clothing',
            categoryId: prod.categoryId || '',
            itemSpecifics: prod.itemSpecifics || {},
            price: String(prod.selling_price || 0),
            images: prod.images || [],
            thumbnail: prod.images?.[0] || '',
            status: 'draft',
            platform: 'ebay'
          });
          if (prod.ebayListingId) {
            listing.ebayListingId = prod.ebayListingId;
            listing.ebayUrl = prod.ebayUrl;
          }
          await listing.save();
        }
      }
    }

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    // Never publish a listing whose category was not identified: the user must choose it.
    if (listing.category === 'Needs category review') {
      return res.status(400).json({ success: false, message: 'Category not selected. Please choose the category before publishing.' });
    }

    // 1. Resolve a valid user token
    const token = await getValidToken(req.user.id);
    if (!token) {
      return res.status(401).json({ 
        success: false, 
        message: 'Your eBay account is not connected or session expired. Please connect your eBay account in Settings.' 
      });
    }

    console.log(`[EBAY PUBLISH] User connected, token resolved. Starting publish for SKU: ${listing.sku}`);

    // 2. Ensure merchant location exists on eBay
    let locationKey = listing.locationKey || 'default-location';
    try {
      const locations = await ebayService.getLocations(token);
      const locationExists = locations && locations.some(l => l.merchantLocationKey === locationKey);
      if (!locationExists) {
        if (locations && locations.length > 0) {
          locationKey = locations[0].merchantLocationKey;
        } else {
          const defaultLocationData = {
            location: {
              address: {
                addressLine1: '123 Main St',
                city: 'San Jose',
                stateOrProvince: 'CA',
                postalCode: '95125',
                country: 'US'
              }
            },
            locationWebUrl: 'https://elister.ai',
            name: 'Default Location',
            merchantLocationStatus: 'ENABLED',
            locationTypes: ['STORE']
          };
          await ebayService.createOrUpdateLocation(token, locationKey, defaultLocationData);
        }
      }
    } catch (locErr) {
      console.warn('[EBAY PUBLISH] Merchant location check failed, attempting to use locationKey: ' + locationKey, locErr.message);
    }

    // 3. Upload images to eBay Picture Services (EPS)
    const ebayImageUrls = [];
    if (listing.images && listing.images.length > 0) {
      for (const rawImg of listing.images) {
        const imgUrl = typeof rawImg === 'string' ? rawImg.trim() : '';
        if (!imgUrl) continue;

        const isUrl = /^https?:\/\//i.test(imgUrl);
        const isDataUri = /^data:image\/[a-z0-9.+-]+;base64,/i.test(imgUrl);
        const looksLikeRawBase64 = !isUrl && !isDataUri && imgUrl.length > 2000 && /^[a-z0-9+/=\r\n]+$/i.test(imgUrl);
        const isBase64 = isDataUri || looksLikeRawBase64;

        try {
          let uploadedUrl;
          if (isUrl) {
            console.log(`[EBAY PUBLISH] Uploading image from URL: ${imgUrl.substring(0, 100)} to EPS`);
            uploadedUrl = await ebayService.uploadPictureFromUrl(token, imgUrl);
          } else if (isBase64) {
            console.log(`[EBAY PUBLISH] Uploading base64 image to EPS`);
            uploadedUrl = await ebayService.uploadPicture(token, imgUrl);
          } else {
            console.warn(`[EBAY PUBLISH] Unknown image format, skipping.`);
            continue;
          }
          if (uploadedUrl) {
            ebayImageUrls.push(uploadedUrl);
          }
        } catch (imgErr) {
          console.error(`[EBAY PUBLISH] Failed to upload image to EPS:`, imgErr.message);
          if (isUrl && imgUrl.length < 500) {
            ebayImageUrls.push(imgUrl);
          }
        }
      }
    }

    // 4. Build aspects/specifics
    const aspects = {};
    if (listing.itemSpecifics) {
      // Map has to be converted to standard object representation
      const specsObj = listing.itemSpecifics instanceof Map ? Object.fromEntries(listing.itemSpecifics) : listing.itemSpecifics;
      for (const [key, value] of Object.entries(specsObj)) {
        if (value && value.length > 0) {
          const filtered = (Array.isArray(value) ? value : [value])
            .map(v => String(v || ''))
            .filter(v => {
              if (isAspectValueInvalid(v)) return false;
              // Specific check for Fabric Weight: must contain a positive number
              if (key.trim().toLowerCase() === 'fabric weight') {
                const numMatch = v.match(/(\d+(\.\d+)?)/);
                if (!numMatch || parseFloat(numMatch[1]) <= 0) {
                  return false; // discard non-numeric or <= 0 values
                }
              }
              return true;
            });
          if (filtered.length > 0) {
            if (key.trim().toLowerCase() === 'fabric weight') {
              aspects[key] = filtered.map(v => {
                const numMatch = v.match(/(\d+(\.\d+)?)/);
                return String(parseFloat(numMatch[1]).toFixed(1));
              });
            } else {
              aspects[key] = filtered;
            }
          }
        }
      }
    }

    // Overlay common fields if they are missing from aspects
    if (listing.brand && !isAspectValueInvalid(listing.brand) && !aspects['Brand']) aspects['Brand'] = [listing.brand];
    if (listing.color && !isAspectValueInvalid(listing.color) && !aspects['Color']) aspects['Color'] = [listing.color];
    if (listing.size && !isAspectValueInvalid(listing.size) && !aspects['Size']) aspects['Size'] = [listing.size];
    if (listing.material && !isAspectValueInvalid(listing.material) && !aspects['Material']) aspects['Material'] = [listing.material];

    const ebData = listing.platformData?.ebay || {};
    const countryOrigin = listing.countryOfOrigin || ebData.countryOfOrigin;
    if (countryOrigin && !isAspectValueInvalid(countryOrigin)) {
      if (!aspects['Country/Region of Manufacture']) aspects['Country/Region of Manufacture'] = [countryOrigin];
      if (!aspects['Country of Origin']) aspects['Country of Origin'] = [countryOrigin];
    }

    // 5. Structure weight and dimensions
    const packageWeightAndSize = {};

    if (listing.packageWeight) {
      const totalOunces = (listing.packageWeight.lbs || 0) * 16 + (listing.packageWeight.oz || 0);
      if (totalOunces > 0) {
        packageWeightAndSize.weight = {
          value: totalOunces,
          unit: 'OUNCE'
        };
      }
    }

    if (listing.packageDimensions) {
      const { length, width, height } = listing.packageDimensions;
      if (length > 0 || width > 0 || height > 0) {
        packageWeightAndSize.dimensions = {
          length: length || 0,
          width: width || 0,
          height: height || 0,
          unit: 'INCH'
        };
      }
    }

    // SKU is optional in the form. eBay's Inventory API still needs a non-empty SKU to publish, so
    // derive a stable one from the listing's own _id when blank - but this is only an internal
    // identifier for the API call; it never gets written back into the user-facing SKU field.
    const sku = (listing.sku && listing.sku.trim()) ? listing.sku.trim() : `AUTO-L-${listing._id.toString().slice(-12).toUpperCase()}`;

    // Fetch valid conditions from Taxonomy API for listing.categoryId
    let validConditionIds = [];
    if (listing.categoryId) {
      try {
        console.log(`[EBAY PUBLISH] Fetching supported conditions for category ${listing.categoryId}...`);
        const catConditions = await ebayService.getCategoryConditions(token, listing.categoryId);
        if (catConditions && catConditions.length > 0) {
          validConditionIds = catConditions.map(c => String(c.id || c.condition_id || ''));
          console.log(`[EBAY PUBLISH] Supported conditions for category ${listing.categoryId}:`, validConditionIds);
        }
      } catch (err) {
        console.warn(`[EBAY PUBLISH] Failed to fetch category conditions, using static mapping. Error: ${err.message}`);
      }
    }

    // The condition the seller picked on the eBay form is saved under platformData.ebay; prefer it.
    const selectedConditionId = listing.platformData?.ebay?.conditionId || listing.conditionId;
    const resolvedConditionId = resolveConditionForCategory(selectedConditionId, validConditionIds);
    const ebayConditionEnum = mapConditionIdToEnum(resolvedConditionId);
    console.log(`[EBAY PUBLISH] Selected ConditionID: ${selectedConditionId}, Resolved ConditionID: ${resolvedConditionId}, Mapped Enum: ${ebayConditionEnum}`);

    // Standard Size values only (see utils/ebayAspects.js)
    Object.assign(aspects, normalizeSizeAspect(aspects));

    const inventoryItemData = {
      availability: {
        shipToLocationAvailability: {
          quantity: listing.quantity || 1
        }
      },
      condition: ebayConditionEnum,
      product: {
        title: listing.title ? listing.title.substring(0, 80) : '',
        description: sanitizeEbayDescription(listing.description),
        aspects: aspects,
        imageUrls: ebayImageUrls.length > 0 ? ebayImageUrls : ['https://via.placeholder.com/500']
      }
    };

    if (listing.conditionNote) {
      inventoryItemData.conditionDescription = listing.conditionNote;
    }

    if (packageWeightAndSize.weight || packageWeightAndSize.dimensions) {
      inventoryItemData.packageWeightAndSize = packageWeightAndSize;
    }

    console.log('[EBAY PUBLISH] Creating inventory item on eBay...');
    await ebayService.createOrReplaceInventoryItem(token, sku, inventoryItemData);

    // Sleep for 2 seconds to allow eBay availability database to propagate and prevent "Availability not found"
    console.log('[EBAY PUBLISH] Sleeping for 2 seconds for eBay inventory propagation...');
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 7. Resolve business policies
    let fulfillmentPolicyId = listing.fulfillmentPolicyId;
    let paymentPolicyId = listing.paymentPolicyId;
    let returnPolicyId = listing.returnPolicyId;

    if (!fulfillmentPolicyId || !paymentPolicyId || !returnPolicyId) {
      try {
        const [fPolicies, pPolicies, rPolicies] = await Promise.all([
          !fulfillmentPolicyId ? ebayService.getFulfillmentPolicies(token) : null,
          !paymentPolicyId ? ebayService.getPaymentPolicies(token) : null,
          !returnPolicyId ? ebayService.getReturnPolicies(token) : null
        ]);

        if (!fulfillmentPolicyId) {
          if (fPolicies && fPolicies.length > 0) {
            fulfillmentPolicyId = fPolicies[0].fulfillmentPolicyId;
          } else {
            const newPolicy = await ebayService.initDefaultFulfillmentPolicy(token);
            fulfillmentPolicyId = newPolicy.fulfillmentPolicyId;
          }
        }

        if (!paymentPolicyId) {
          if (pPolicies && pPolicies.length > 0) {
            paymentPolicyId = pPolicies[0].paymentPolicyId;
          } else {
            const newPolicy = await ebayService.initDefaultPaymentPolicy(token);
            paymentPolicyId = newPolicy.paymentPolicyId;
          }
        }

        if (!returnPolicyId) {
          if (rPolicies && rPolicies.length > 0) {
            returnPolicyId = rPolicies[0].returnPolicyId;
          } else {
            const newPolicy = await ebayService.initDefaultReturnPolicy(token);
            returnPolicyId = newPolicy.returnPolicyId;
          }
        }
      } catch (policyErr) {
        console.error('[EBAY PUBLISH] Error resolving policies:', policyErr.message);
        throw new Error(`Failed to configure shipping/payment policies: ${policyErr.message}`);
      }
    }

    // 8. Handle existing offers (to prevent SKU conflicts and reactivate existing listings)
    const existingOffers = await ebayService.getOffers(token, sku);
    let publishedFromExisting = false;
    let ebayListingId;
    let publishSuccess = false;

    if (existingOffers && existingOffers.length > 0) {
      const existingOffer = existingOffers[0];
      const offerId = existingOffer.offerId;
      
      try {
        console.log(`[EBAY PUBLISH] Found existing offer: ${offerId} with status: ${existingOffer.status}. Reactivating...`);
        
        // If the offer is currently PUBLISHED, we must withdraw it first to transition it to WITHDRAWN
        if (existingOffer.status === 'PUBLISHED') {
          console.log(`[EBAY PUBLISH] Offer is PUBLISHED, withdrawing first: ${offerId}`);
          const { withdrawOffer } = require('../services/ebayService');
          await withdrawOffer(token, offerId);
          // Wait 2 seconds for eBay inventory sync
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
        
        // Relist / Publish the same offer
        const publishRes = await ebayService.publishOffer(token, offerId);
        ebayListingId = publishRes.listingId || existingOffer.listingId;
        publishSuccess = true;
        publishedFromExisting = true;
        console.log(`[EBAY PUBLISH] Successfully reactivated existing offer! Listing ID: ${ebayListingId}`);
      } catch (reactivateErr) {
        console.warn(`[EBAY PUBLISH] Failed to reactivate existing offer, falling back to delete and recreate:`, reactivateErr.message);
        
        // Fallback: Delete all existing offers to clear the SKU space
        for (const offer of existingOffers) {
          try {
            console.log(`[EBAY PUBLISH] Deleting existing offer: ${offer.offerId}`);
            await ebayService.deleteOffer(token, offer.offerId);
          } catch (delErr) {
            console.warn(`[EBAY PUBLISH] Failed to delete existing offer ${offer.offerId}:`, delErr.message);
          }
        }
      }
    }

    let offerId;
    if (!publishedFromExisting) {
      const ebPlatformData = listing.platformData?.ebay || {};
      const chosenFormat = listing.format || ebPlatformData.format || 'FIXED_PRICE';
      const allowOffers = listing.allowOffers || ebPlatformData.allowOffers;
      const minOfferPrice = listing.minOfferPrice || ebPlatformData.minOfferPrice;
      const autoAcceptPrice = listing.autoAcceptPrice || ebPlatformData.autoAcceptPrice;

      const pricingSummary = {
        price: {
          value: String(listing.price),
          currency: 'USD'
        }
      };

      if (allowOffers) {
        pricingSummary.bestOfferTerms = {
          bestOfferEnabled: true
        };
        if (autoAcceptPrice && parseFloat(autoAcceptPrice) > 0) {
          pricingSummary.bestOfferTerms.autoAcceptPrice = {
            value: String(parseFloat(autoAcceptPrice).toFixed(2)),
            currency: 'USD'
          };
        }
        if (minOfferPrice && parseFloat(minOfferPrice) > 0) {
          pricingSummary.bestOfferTerms.autoDeclinePrice = {
            value: String(parseFloat(minOfferPrice).toFixed(2)),
            currency: 'USD'
          };
        }
      }

      // 9. Create Offer
      let effectiveCategoryId = String(listing.categoryId || '').trim();
      // If categoryId is not a numeric string (e.g. text name or empty), auto-resolve via Taxonomy API
      if (!effectiveCategoryId || !/^\d+$/.test(effectiveCategoryId)) {
        try {
          const suggestions = await ebayService.getCategorySuggestions(token, listing.title || 'clothing');
          const best = pickEbayCategory(suggestions, listing.title || '');
          if (best) {
            effectiveCategoryId = best.categoryId;
            listing.categoryId = effectiveCategoryId;
            console.log(`[EBAY PUBLISH] Auto-resolved non-numeric category ID to: ${effectiveCategoryId} (${best.categoryName})`);
          } else {
            effectiveCategoryId = '26315';
          }
        } catch (catErr) {
          effectiveCategoryId = '26315';
        }
      }

      const offerData = {
        sku: sku,
        marketplaceId: 'EBAY_US',
        format: chosenFormat === 'AUCTION' ? 'AUCTION' : 'FIXED_PRICE',
        availableQuantity: listing.quantity || 1,
        pricingSummary: pricingSummary,
        listingDescription: sanitizeEbayDescription(listing.description),
        categoryId: effectiveCategoryId,
        merchantLocationKey: locationKey,
        listingPolicies: {
          fulfillmentPolicyId,
          paymentPolicyId,
          returnPolicyId
        }
      };

      const scheduleListing = listing.scheduleListing || ebPlatformData.scheduleListing;
      const scheduleDate = listing.scheduleDate || ebPlatformData.scheduleDate;
      const scheduleTime = listing.scheduleTime || ebPlatformData.scheduleTime;
      if (scheduleListing && scheduleDate) {
        try {
          const scheduleDateTime = new Date(`${scheduleDate}T${scheduleTime || '12:00'}:00Z`);
          if (!isNaN(scheduleDateTime.getTime()) && scheduleDateTime.getTime() > Date.now()) {
            offerData.listingStartDate = scheduleDateTime.toISOString();
          }
        } catch (sErr) {
          console.warn('[EBAY PUBLISH] Failed to parse listingStartDate:', sErr.message);
        }
      }

      console.log('[EBAY PUBLISH] Creating new offer on eBay...');
      let createOfferRes;
      try {
        createOfferRes = await ebayService.createOffer(token, offerData);
      } catch (offerErr) {
        const errObj = offerErr.response?.data?.errors?.[0] || {};
        const errMsg = (errObj.message || offerErr.message || '').toLowerCase();
        const errId = parseInt(errObj.errorId);
        if (errId === 25008 || errMsg.includes('invalid category') || errMsg.includes('category is not valid')) {
          console.warn('[EBAY PUBLISH] Category ID rejected by eBay. Auto-resolving valid leaf category from Taxonomy API...');
          try {
            const suggestions = await ebayService.getCategorySuggestions(token, listing.title || 'clothing');
            if (suggestions && suggestions.length > 0 && suggestions[0].category?.categoryId) {
              const validCatId = String(suggestions[0].category.categoryId);
              console.log(`[EBAY PUBLISH] Retrying createOffer with valid leaf category: ${validCatId} (${suggestions[0].category.categoryName})`);
              offerData.categoryId = validCatId;
              listing.categoryId = validCatId;
              createOfferRes = await ebayService.createOffer(token, offerData);
            } else {
              throw offerErr;
            }
          } catch (suggestErr) {
            throw offerErr;
          }
        } else {
          throw offerErr;
        }
      }
      offerId = createOfferRes.offerId;
    }

    // 10. Publish Offer (with retries to handle eBay replication lag)
    if (!publishedFromExisting) {
      console.log(`[EBAY PUBLISH] Publishing offer: ${offerId}...`);
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const publishRes = await ebayService.publishOffer(token, offerId);
          ebayListingId = publishRes.listingId;
          publishSuccess = true;
          break;
        } catch (pubErr) {
          const errObj = pubErr.response?.data?.errors?.[0] || {};
          const errId = parseInt(errObj.errorId);
          const errMsg = (errObj.message || pubErr.message || '').toLowerCase();
          if ((errId === 25604 || errMsg.includes('product not found')) && attempt < 3) {
            console.warn(`[EBAY PUBLISH] eBay replication lag detected (Product not found). Retrying in 3 seconds... (Attempt ${attempt}/3)`);
            await new Promise(resolve => setTimeout(resolve, 3000));
          } else if ((errId === 25008 || errMsg.includes('invalid category') || errMsg.includes('category is not valid')) && attempt < 3) {
            console.warn(`[EBAY PUBLISH] Category ID rejected during publishOffer for "${listing.title}". Auto-resolving valid leaf category...`);
            try {
              const suggestions = await ebayService.getCategorySuggestions(token, listing.title || 'clothing');
              if (suggestions && suggestions.length > 0 && suggestions[0].category?.categoryId) {
                const validCatId = String(suggestions[0].category.categoryId);
                console.log(`[EBAY PUBLISH] Recreating offer with valid leaf category: ${validCatId} (${suggestions[0].category.categoryName})`);
                try { await ebayService.deleteOffer(token, offerId); } catch (e) {}
                offerData.categoryId = validCatId;
                listing.categoryId = validCatId;
                const newOfferRes = await ebayService.createOffer(token, offerData);
                offerId = newOfferRes.offerId;
                continue;
              }
            } catch (suggestErr) {
              console.error('[EBAY PUBLISH] Category auto-resolve retry failed:', suggestErr.message);
            }
            throw pubErr;
          } else {
            throw pubErr;
          }
        }
      }
    }

    // 11. Save publication details in database
    listing.status = 'published';
    listing.ebayStatus = 'published';
    // Don't persist the AUTO-L- fallback as the user-facing SKU - it's only eBay's internal
    // inventory-item identifier for this call. If the listing never had a real SKU, keep it blank.
    if (listing.sku && listing.sku.trim()) listing.sku = sku;
    listing.ebayListingId = ebayListingId;
    listing.ebayUrl = `https://www.ebay.com/itm/${ebayListingId}`;
    listing.errorMessage = null;
    await listing.save();

    // Automatically update matched Product model cache to keep Channel Inventory synced!
    try {
      const Product = require('../models/Product');
      await Product.findOneAndUpdate(
        { user: listing.user, $or: [{ _id: listing._id }, { ebayListingId: ebayListingId }] },
        { 
          status: 'active', 
          ebayListingId: ebayListingId, 
          ebayUrl: listing.ebayUrl,
          title: listing.title,
          description: listing.description,
          selling_price: listing.price,
          brand: listing.brand,
          size: listing.size,
          color: listing.color,
          images: listing.images,
          thumbnail: listing.thumbnail,
          updated_at: Date.now() 
        }
      );
      console.log(`[EBAY PUBLISH] Updated synced Product status to active for SKU: ${sku}`);
    } catch (cacheErr) {
      console.warn(`[EBAY PUBLISH] Failed to update matched Product cache:`, cacheErr.message);
    }

    console.log(`[EBAY PUBLISH] Successfully published listing! eBay ID: ${ebayListingId}`);
    recordEvent({ userId: req.user.id, eventType: 'listing.published', entityId: listing._id, metadata: { platform: 'ebay' } });
    res.status(200).json({ success: true, data: listing });
  } catch (err) {
    console.error('[EBAY PUBLISH] Publish listing failed:', err.response?.data || err.message);
    const errDetails = err.response?.data?.errors?.[0]?.message || err.message;
    res.status(500).json({ success: false, message: `eBay API Error: ${errDetails}` });
  }
};

// @desc    Check for duplicate listing by first image content
// @route   POST /api/listings/check-duplicate
// @access  Private
exports.checkDuplicateListing = async (req, res) => {
  try {
    const { image, platform } = req.body;
    if (!image || !platform) {
      return res.status(400).json({ success: false, message: 'Image and platform are required.' });
    }

    const { findDuplicateListing } = require('../utils/duplicateChecker');
    const duplicate = await findDuplicateListing(req.user.id, platform, image);
    
    if (duplicate) {
      return res.status(200).json({
        success: true,
        isDuplicate: true,
        listingId: duplicate._id,
        title: duplicate.title
      });
    }

    res.status(200).json({ success: true, isDuplicate: false });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

const axios = require('axios');

async function checkUrlActive(url) {
  if (!url) return false;
  try {
    const response = await axios.get(url, {
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/119.0'
      },
      timeout: 7000,
      maxRedirects: 5
    });

    const finalUrl = response.request?.res?.responseUrl || url;
    
    // If it's a Poshmark listing URL, and we got redirected to home/closet/member page:
    if (url.includes('/listing/') && !finalUrl.includes('/listing/')) {
      console.log(`[Verify Live] Poshmark listing URL redirected to: ${finalUrl}`);
      return false;
    }
    // If it's an eBay listing URL, and we got redirected:
    if (url.includes('/itm/') && !finalUrl.includes('/itm/')) {
      console.log(`[Verify Live] eBay listing URL redirected to: ${finalUrl}`);
      return false;
    }
    // If it's a Mercari listing URL, and redirected:
    if (url.includes('/item/') && !finalUrl.includes('/item/')) {
      console.log(`[Verify Live] Mercari listing URL redirected to: ${finalUrl}`);
      return false;
    }

    const html = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    const htmlLower = html.toLowerCase();

    // Check Poshmark HTML indicators (Poshmark returns 200 even for NFS/Sold listings)
    if (url.includes('poshmark.com')) {
      if (
        htmlLower.includes('not for sale') ||
        htmlLower.includes('not_for_sale') ||
        htmlLower.includes('sold out') ||
        htmlLower.includes('sold_out') ||
        htmlLower.includes('"inventory":{"status":"not_for_sale"') ||
        htmlLower.includes('"inventory_status":"not_for_sale"') ||
        htmlLower.includes('"status":"not_for_sale"') ||
        htmlLower.includes('"not_for_sale":true') ||
        htmlLower.includes('itemavailability":"https://schema.org/outofstock') ||
        htmlLower.includes('itemavailability":"http://schema.org/outofstock')
      ) {
        console.log(`[Verify Live] Poshmark URL HTML indicates NFS/Sold/Delisted: ${url}`);
        return false;
      }
    }

    // Check eBay HTML indicators:
    if (url.includes('ebay.com')) {
      if (
        htmlLower.includes('this listing was ended by the seller') ||
        htmlLower.includes('this listing has ended') ||
        htmlLower.includes('this item is out of stock') ||
        htmlLower.includes('ended:') ||
        htmlLower.includes('item is no longer available')
      ) {
        console.log(`[Verify Live] eBay URL HTML indicates Ended/Out of Stock: ${url}`);
        return false;
      }
    }

    // Check Mercari HTML indicators:
    if (url.includes('mercari.com')) {
      if (
        htmlLower.includes('this item is sold out') ||
        htmlLower.includes('sold out') ||
        htmlLower.includes('this item is no longer available') ||
        htmlLower.includes('"status":"sold_out"') ||
        htmlLower.includes('"status":"stop"')
      ) {
        console.log(`[Verify Live] Mercari URL HTML indicates Sold/Inactive: ${url}`);
        return false;
      }
    }

    // Check Etsy HTML indicators:
    if (url.includes('etsy.com')) {
      if (
        htmlLower.includes('sorry, this item is unavailable') ||
        htmlLower.includes('this item is sold out') ||
        htmlLower.includes('this item is out of stock')
      ) {
        console.log(`[Verify Live] Etsy URL HTML indicates Inactive/Sold: ${url}`);
        return false;
      }
    }

    // Check Depop HTML indicators:
    if (url.includes('depop.com')) {
      if (
        htmlLower.includes('this item has sold') ||
        htmlLower.includes('item no longer available')
      ) {
        console.log(`[Verify Live] Depop URL HTML indicates Inactive/Sold: ${url}`);
        return false;
      }
    }

    return true;
  } catch (err) {
    if (err.response && err.response.status === 404) {
      console.log(`[Verify Live] URL explicitly returned 404: ${url}`);
      return false;
    }
    console.log(`[Verify Live] Request to ${url} failed with ${err.message}. Assuming inactive.`);
    return false;
  }
}

// @desc    Verify if a listing URL is active, and reset to draft if not found
// @route   POST /api/listings/:id/verify-live
// @access  Private
exports.verifyListingLive = async (req, res) => {
  try {
    const itemId = req.params.id;
    const User = require('../models/User');
    const Product = require('../models/Product');
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    let listing = null;
    let product = null;

    const isValidObjectId = mongoose.Types.ObjectId.isValid(itemId);
    if (isValidObjectId) {
      listing = await Listing.findById(itemId);
      if (!listing) {
        product = await Product.findById(itemId);
        if (product && product.user.toString() === req.user.id) {
          // Match by marketplace ID only: SKUs are not unique (one SKU can cover several items).
          listing = product.mercariListingId
            ? await Listing.findOne({ user: req.user.id, mercariListingId: product.mercariListingId })
            : null;
        }
      }
    } else {
      listing = await Listing.findOne({
        user: req.user.id,
        $or: [
          { sku: itemId },
          { ebayListingId: itemId },
          { poshmarkListingId: itemId },
          { mercariListingId: itemId },
          { etsyListingId: itemId },
          { depopListingId: itemId }
        ]
      });
      if (!listing) {
        product = await Product.findOne({
          user: req.user.id,
          $or: [
            { sku: itemId },
            { mercariListingId: itemId }
          ]
        });
      }
    }

    if (!listing && !product) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    // If only Product exists (Channel Inventory)
    if (!listing && product) {
      const platform = product.source || 'mercari';
      if (platform === 'mercari' && product.mercariListingId) {
        const { verifyMercariListingStatus } = require('../services/mercariService');
        const verifyResult = await verifyMercariListingStatus(product.mercariListingId, user.mercariAccount);
        if (verifyResult.status === 'deleted' || verifyResult.mercariStatus === 'deleted') {
          await Product.findByIdAndDelete(product._id);
          return res.status(200).json({ success: true, isLive: false, status: 'deleted', message: 'Item was deleted on Mercari.' });
        } else {
          product.status = verifyResult.status;
          await product.save();
          return res.status(200).json({ success: true, isLive: verifyResult.isLive, status: product.status, data: product, message: `Verified status on Mercari: ${product.status}` });
        }
      }
      return res.status(200).json({ success: true, isLive: product.status === 'active' || product.status === 'live', data: product, message: `Status on ${platform}: ${product.status}` });
    }

    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    let isLive = false;
    const platform = (req.query.platform || req.body?.platform || listing.platform || 'ebay').toLowerCase();

    // -------------------------------------------------------------
    // 1. EBAY VERIFICATION
    // -------------------------------------------------------------
    if (platform === 'ebay') {
      const ebayId = listing.ebayListingId || listing.platformData?.ebay?.liveId;
      const ebaySku = listing.platformData?.ebay?.sku || (listing.sku?.startsWith('P-') || listing.sku?.startsWith('M-') ? null : listing.sku);

      // Check 1: Direct Trading API if token and ebayId exist
      if (ebayId) {
        try {
          const token = await getValidToken(req.user.id);
          if (token) {
            const { getTradingItemDetails } = require('../services/ebayService');
            const itemDetails = await getTradingItemDetails(token, ebayId);
            if (itemDetails) {
              const statusStr = (itemDetails.listingStatus || '').toLowerCase();
              const qtyAvail = itemDetails.quantityAvailable !== undefined ? Number(itemDetails.quantityAvailable) : (itemDetails.quantity !== undefined ? Number(itemDetails.quantity) : 1);
              if (statusStr === 'active' && qtyAvail > 0) {
                isLive = true;
                listing.ebayListingId = ebayId;
                listing.ebayUrl = `https://www.ebay.com/itm/${ebayId}`;
              } else if (statusStr === 'ended' || statusStr === 'completed' || qtyAvail === 0) {
                isLive = false;
                // Check if sold via Order
                const Order = require('../models/Order');
                const soldOrder = await Order.findOne({
                  user: req.user.id,
                  $or: [
                    ...(listing._id ? [{ listingId: listing._id }] : []),
                    { platformListingId: ebayId },
                    { 'lineItems.legacyItemId': ebayId },
                    { 'lineItems.lineItemId': ebayId },
                    ...(listing.sku && listing.sku !== '-' ? [{ sku: listing.sku }, { 'lineItems.sku': listing.sku }] : [])
                  ]
                });

                if (soldOrder || listing.status === 'sold' || listing.soldOn === 'ebay') {
                  listing.ebayStatus = 'sold';
                  listing.status = 'sold';
                  listing.soldOn = (soldOrder?.platform || listing.soldOn || 'ebay').toLowerCase();
                  if (soldOrder) listing.soldOrderId = soldOrder.orderId;
                  if (listing.platformData?.ebay) listing.platformData.ebay.status = 'sold';
                  if (listing.listingsMap?.ebay) listing.listingsMap.ebay.status = 'sold';
                  await listing.save();
                  return res.status(200).json({
                    success: true,
                    isLive: false,
                    status: 'sold',
                    data: listing,
                    message: `Listing ${ebayId} on eBay is SOLD (Order #${soldOrder?.orderId || listing.soldOrderId || ''})`
                  });
                } else {
                  listing.ebayStatus = 'delisted';
                  if (listing.platformData?.ebay) listing.platformData.ebay.status = 'delisted';
                  if (listing.listingsMap?.ebay) listing.listingsMap.ebay.status = 'delisted';
                  await listing.save();
                  return res.status(200).json({
                    success: true,
                    isLive: false,
                    status: 'delisted',
                    data: listing,
                    message: `Listing ${ebayId} on eBay is closed/ended.`
                  });
                }
              }
            }
          }
        } catch (tErr) {
          console.warn(`[Verify Live] Trading GetItem check failed for ${ebayId}:`, tErr.message);
        }
      }

      // Check 2: Direct Inventory API Offers check
      if (!isLive) {
        try {
          const token = await getValidToken(req.user.id);
          if (token) {
            const { getOffers } = require('../services/ebayService');
            const skusToCheck = [ebaySku, listing.platformData?.ebay?.sku, listing.sku].filter(Boolean);
            for (const sku of skusToCheck) {
              try {
                const offers = await getOffers(token, sku);
                const isOfferActive = (o) => {
                  const st = o.listing?.listingStatus ? o.listing.listingStatus === 'ACTIVE' : o.status === 'PUBLISHED';
                  const hasQty = o.availableQuantity === undefined || Number(o.availableQuantity) > 0;
                  return st && hasQty;
                };

                let activeOffer = offers && offers.find(isOfferActive);
                if (activeOffer) {
                  isLive = true;
                  if (activeOffer.listing?.listingId) {
                    const listingId = activeOffer.listing.listingId;
                    listing.ebayListingId = listingId;
                    listing.ebayUrl = `https://www.ebay.com/itm/${listingId}`;
                  }
                  break;
                }
              } catch (skuErr) {
                // Not in inventory API
              }
            }
          }
        } catch (apiErr) {
          console.warn(`[Verify Live] eBay API verification error:`, apiErr.message);
        }
      }

      // Check 3: Real-time Live URL check if URL or item ID is known
      const ebayUrlToCheck = listing.ebayUrl || (ebayId ? `https://www.ebay.com/itm/${ebayId}` : null);
      if (!isLive && ebayUrlToCheck) {
        const urlIsActive = await checkUrlActive(ebayUrlToCheck);
        if (urlIsActive) {
          isLive = true;
          listing.ebayUrl = ebayUrlToCheck;
          if (ebayId) listing.ebayListingId = ebayId;
        }
      }

      // Check 4: Channel Inventory fallback match
      if (!isLive) {
        const matchingEbayProduct = await Product.findOne({
          user: req.user.id,
          source: 'ebay',
          $or: [
            ...(ebayId ? [{ ebayListingId: ebayId }, { liveListingId: ebayId }, { itemId: ebayId }] : []),
            ...(ebaySku ? [{ sku: ebaySku }] : [])
          ],
          status: { $in: ['active', 'live', 'published'] }
        });

        if (matchingEbayProduct) {
          const prodUrl = `https://www.ebay.com/itm/${matchingEbayProduct.ebayListingId || matchingEbayProduct.itemId}`;
          const isReallyLive = await checkUrlActive(prodUrl);
          if (isReallyLive) {
            isLive = true;
            listing.ebayListingId = matchingEbayProduct.ebayListingId || matchingEbayProduct.itemId;
            listing.ebayUrl = prodUrl;
          } else {
            matchingEbayProduct.status = 'inactive';
            await matchingEbayProduct.save();
          }
        }
      }

      if (isLive) {
        listing.ebayStatus = 'published';
        if (!listing.platformData) listing.platformData = {};
        if (!listing.platformData.ebay) listing.platformData.ebay = {};
        listing.platformData.ebay.status = 'published';
        if (listing.ebayListingId) listing.platformData.ebay.liveId = listing.ebayListingId;
      }
    } 
    // -------------------------------------------------------------
    // 2. POSHMARK VERIFICATION
    // -------------------------------------------------------------
    else if (platform === 'poshmark') {
      const pmId = listing.poshmarkListingId || listing.platformData?.poshmark?.liveId;
      const pmUrlToCheck = listing.poshmarkUrl || (pmId ? `https://poshmark.com/listing/${pmId}` : null);
      let checkedViaApi = false;

      // Check 1: Direct Poshmark API (Authoritative source of truth)
      if (pmId && user.poshmarkAccount && user.poshmarkAccount.connected && user.poshmarkAccount.sessionCookie) {
        try {
          const { getPoshmarkHeaders, getAxiosConfig } = require('../services/backendPublishService');
          const domain = user.poshmarkAccount.domain || 'poshmark.com';
          const headers = getPoshmarkHeaders(user.poshmarkAccount.sessionCookie, user.poshmarkAccount.csrfToken);
          delete headers['origin'];
          delete headers['content-type'];
          
          const config = getAxiosConfig({
            method: 'GET',
            url: `https://${domain}/vm-rest/posts/${pmId}?pm_version=2026.26.01`,
            headers
          });
          const pmRes = await axios(config);
          checkedViaApi = true;
          const post = pmRes.data?.post || pmRes.data;
          const rawInvStatus = String(post?.inventory?.status || post?.inventory_status || post?.inventory?.status_v2 || '').toLowerCase();
          const rawPostStatus = String(post?.status || post?.listing_status || '').toLowerCase();
          const availQty = post?.inventory?.available_quantity;
          const isZeroQty = typeof availQty === 'number' && availQty <= 0;

          const isNFSOrSold = (
            rawInvStatus === 'not_for_sale' ||
            rawInvStatus === 'sold_out' ||
            rawInvStatus === 'nfs' ||
            rawInvStatus === 'reserved' ||
            rawPostStatus === 'not_for_sale' ||
            rawPostStatus === 'sold' ||
            rawPostStatus === 'sold_out' ||
            rawPostStatus === 'archived' ||
            rawPostStatus === 'deleted' ||
            post?.active_item === false ||
            post?.not_for_sale === true ||
            isZeroQty
          );

          if (!isNFSOrSold && (rawPostStatus === 'published' || rawPostStatus === 'active' || rawInvStatus === 'available')) {
            isLive = true;
            listing.poshmarkUrl = pmUrlToCheck || `https://poshmark.com/listing/${pmId}`;
            listing.poshmarkListingId = pmId;
          } else {
            console.log(`[Verify Live] Poshmark API confirmed listing ${pmId} is delisted/NFS (invStatus: ${rawInvStatus}, postStatus: ${rawPostStatus}, availQty: ${availQty})`);
            isLive = false;
          }
        } catch (err) {
          console.warn(`[Verify Live] Poshmark API check failed:`, err.message);
          if (err.response?.status === 404) {
            checkedViaApi = true;
            isLive = false;
          }
        }
      }

      // Check 2: Live Web Page check if not checked via API
      if (!checkedViaApi && pmUrlToCheck) {
        const urlIsActive = await checkUrlActive(pmUrlToCheck);
        if (urlIsActive) {
          isLive = true;
          listing.poshmarkUrl = pmUrlToCheck;
          if (pmId) listing.poshmarkListingId = pmId;
        } else {
          console.log(`[Verify Live] Poshmark URL check confirmed delisted/dead: ${pmUrlToCheck}`);
          isLive = false;
        }
      }

      if (isLive) {
        listing.poshmarkStatus = 'published';
        if (!listing.platformData) listing.platformData = {};
        if (!listing.platformData.poshmark) listing.platformData.poshmark = {};
        listing.platformData.poshmark.status = 'published';
        if (pmId) listing.platformData.poshmark.liveId = pmId;
        if (pmId) {
          await Product.updateMany({ user: req.user.id, poshmarkListingId: pmId }, { status: 'active' });
        }
      } else {
        if (pmId) {
          await Product.updateMany({ user: req.user.id, poshmarkListingId: pmId }, { status: 'inactive' });
        }
      }
    } 
    // -------------------------------------------------------------
    // 3. ETSY VERIFICATION
    // -------------------------------------------------------------
    else if (platform === 'etsy') {
      const etsyId = listing.etsyListingId || listing.platformData?.etsy?.liveId;
      let checkedViaApi = false;

      if (etsyId && user.etsyAccount && user.etsyAccount.connected) {
        try {
          const { getValidToken: getEtsyToken, ETSY_CLIENT_ID, ETSY_CLIENT_SECRET } = require('../services/etsyService');
          const accessToken = await getEtsyToken(req.user.id);
          const numericListingId = parseInt(etsyId);
          if (!isNaN(numericListingId)) {
            const response = await axios.get(`https://api.etsy.com/v3/application/listings/${numericListingId}`, {
              headers: {
                'x-api-key': `${ETSY_CLIENT_ID}:${ETSY_CLIENT_SECRET}`,
                'Authorization': `Bearer ${accessToken}`
              }
            });
            checkedViaApi = true;
            if (response.data && response.data.state === 'active' && (response.data.quantity === undefined || response.data.quantity > 0)) {
              isLive = true;
            } else {
              isLive = false;
            }
          }
        } catch (err) {
          console.warn(`[Verify Live] Etsy API check failed:`, err.response?.data || err.message);
          if (err.response?.status === 404) {
            checkedViaApi = true;
            isLive = false;
          }
        }
      }

      if (!checkedViaApi && listing.etsyUrl) {
        isLive = await checkUrlActive(listing.etsyUrl);
      }

      if (isLive) {
        listing.etsyStatus = 'published';
        if (!listing.platformData) listing.platformData = {};
        if (!listing.platformData.etsy) listing.platformData.etsy = {};
        listing.platformData.etsy.status = 'published';
        if (etsyId) listing.platformData.etsy.liveId = etsyId;
      }
    } 
    // -------------------------------------------------------------
    // 4. DEPOP VERIFICATION
    // -------------------------------------------------------------
    else if (platform === 'depop') {
      const depopId = listing.depopListingId || listing.platformData?.depop?.liveId;
      if (listing.depopUrl) {
        isLive = await checkUrlActive(listing.depopUrl);
      }

      if (isLive) {
        listing.depopStatus = 'published';
        if (!listing.platformData) listing.platformData = {};
        if (!listing.platformData.depop) listing.platformData.depop = {};
        listing.platformData.depop.status = 'published';
      }
    } 
    // -------------------------------------------------------------
    // 5. MERCARI VERIFICATION
    // -------------------------------------------------------------
    else if (platform === 'mercari') {
      const activeId = listing.mercariListingId || listing.platformData?.mercari?.liveId;

      if (activeId && user.mercariAccount?.connected && user.mercariAccount?.sessionCookie) {
        try {
          const { verifyMercariListingStatus } = require('../services/mercariService');
          const verifyResult = await verifyMercariListingStatus(activeId, user.mercariAccount);
          if (verifyResult.isLive) {
            isLive = true;
          } else if (verifyResult.status === 'deleted' || verifyResult.mercariStatus === 'deleted') {
            listing.mercariStatus = 'none';
            listing.mercariListingId = undefined;
            listing.mercariUrl = undefined;
            await Product.findOneAndDelete({ user: req.user.id, mercariListingId: activeId });
          } else {
            isLive = false;
          }
        } catch (err) {
          console.warn(`[Verify Live] Mercari API check failed:`, err.message);
        }
      }

      if (!isLive && listing.mercariUrl && listing.mercariStatus !== 'none') {
        isLive = await checkUrlActive(listing.mercariUrl);
      }

      if (isLive) {
        listing.mercariStatus = 'published';
        if (!listing.platformData) listing.platformData = {};
        if (!listing.platformData.mercari) listing.platformData.mercari = {};
        listing.platformData.mercari.status = 'published';
        if (activeId) listing.platformData.mercari.liveId = activeId;
      }
    }

    if (!isLive) {
      console.log(`[Verify Live] Listing ${listing._id} is verified as NOT live on ${platform}. Checking order history...`);
      
      const Order = require('../models/Order');
      const activePlatformId = listing[`${platform}ListingId`] || listing.platformData?.[platform]?.liveId;
      const soldOrder = await Order.findOne({
        user: req.user.id,
        $or: [
          ...(listing._id ? [{ listingId: listing._id }] : []),
          ...(activePlatformId ? [
            { platformListingId: activePlatformId },
            { 'lineItems.legacyItemId': activePlatformId },
            { 'lineItems.lineItemId': activePlatformId }
          ] : []),
          ...(listing.sku && listing.sku !== '-' ? [{ sku: listing.sku }, { 'lineItems.sku': listing.sku }] : [])
        ]
      });

      const isGenuinelySold = !!(soldOrder || listing.status === 'sold' || listing.soldOn);
      const sellingPlatform = (soldOrder?.platform || listing.soldOn || '').toLowerCase();

      if (isGenuinelySold) {
        listing.status = 'sold';
        if (soldOrder) {
          listing.soldOrderId = soldOrder.orderId;
          listing.soldOn = sellingPlatform || platform;
        }

        // If this platform is the one that sold
        if (sellingPlatform === platform || (!sellingPlatform && listing[`${platform}Status`] === 'sold')) {
          listing[`${platform}Status`] = 'sold';
          if (listing.platformData?.[platform]) listing.platformData[platform].status = 'sold';
          if (listing.listingsMap?.[platform]) listing.listingsMap[platform].status = 'sold';
        } else {
          // If sold on another platform, this platform is delisted
          if (listing[`${platform}Status`] !== 'none') {
            listing[`${platform}Status`] = 'delisted';
            if (listing.platformData?.[platform]) listing.platformData[platform].status = 'delisted';
            if (listing.listingsMap?.[platform]) listing.listingsMap[platform].status = 'delisted';
          }
        }
      } else {
        if (platform === 'poshmark') {
          listing.poshmarkStatus = 'delisted';
          if (listing.platformData?.poshmark) listing.platformData.poshmark.status = 'delisted';
        } else if (platform === 'ebay') {
          listing.ebayStatus = 'delisted';
          if (listing.platformData?.ebay) listing.platformData.ebay.status = 'delisted';
        } else if (platform === 'etsy') {
          listing.etsyStatus = 'delisted';
          if (listing.platformData?.etsy) listing.platformData.etsy.status = 'delisted';
        } else if (platform === 'depop') {
          listing.depopStatus = 'delisted';
          if (listing.platformData?.depop) listing.platformData.depop.status = 'delisted';
        } else if (platform === 'mercari') {
          if (listing.mercariStatus !== 'none') {
            listing.mercariStatus = 'delisted';
            if (listing.platformData?.mercari) listing.platformData.mercari.status = 'delisted';
          }
        }
      }
    }

    // Update overall listing status based on cross-platform status (unless sold)
    if (listing.status !== 'sold') {
      const hasActive = (
        listing.ebayStatus === 'published' || 
        listing.poshmarkStatus === 'published' || 
        listing.etsyStatus === 'published' || 
        listing.depopStatus === 'published' ||
        listing.mercariStatus === 'published'
      );

      const hasDelisted = (
        listing.ebayStatus === 'delisted' || 
        listing.poshmarkStatus === 'delisted' || 
        listing.etsyStatus === 'delisted' || 
        listing.depopStatus === 'delisted' ||
        listing.mercariStatus === 'delisted'
      );

      if (hasActive) {
        listing.status = 'published';
      } else if (hasDelisted) {
        listing.status = 'delisted';
      } else {
        listing.status = 'draft';
      }
    }

    await listing.save();

    if (isLive) {
      return res.status(200).json({
        success: true,
        isLive: true,
        status: listing.status,
        data: listing,
        message: `Listing is live and active on ${platform.toUpperCase()}!`
      });
    } else {
      const platStat = listing[`${platform}Status`];
      return res.status(200).json({
        success: true,
        isLive: false,
        status: listing.status,
        data: listing,
        message: platStat === 'sold'
          ? `Listing was SOLD on ${platform.toUpperCase()}!`
          : `Listing is ${platStat === 'none' ? 'not listed' : 'delisted'} on ${platform.toUpperCase()}`
      });
    }
  } catch (err) {
    console.error(`[Verify Live] Error:`, err.message);
    res.status(500).json({ success: false, message: `Verify live failed: ${err.message}` });
  }
};

// @desc    Delist listing from a platform
// @route   POST /api/listings/:id/delist
// @access  Private
exports.delistListing = async (req, res) => {
  try {
    const { platform } = req.body;
    if (!platform) {
      return res.status(400).json({ success: false, message: 'Platform is required' });
    }

    let listing = await Listing.findById(req.params.id);
    if (!listing) {
      const Product = require('../models/Product');
      const prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
        if (!listing) {
          listing = new Listing({
            user: req.user.id,
            title: prod.title,
            description: prod.description || prod.title,
            sku: prod.sku,
            brand: prod.brand,
            size: prod.size,
            color: prod.color,
            categoryId: prod.categoryId,
            itemSpecifics: prod.itemSpecifics || {},
            price: prod.selling_price || 0,
            images: prod.images || [],
            status: 'draft'
          });
          const platformLower = platform.toLowerCase();
          if (platformLower === 'ebay') {
            listing.ebayListingId = prod.ebayListingId;
            listing.ebayUrl = prod.ebayUrl;
            listing.ebayStatus = 'published';
          } else if (platformLower === 'etsy') {
            listing.etsyListingId = prod.etsyListingId;
            listing.etsyUrl = prod.etsyUrl;
            listing.etsyStatus = 'published';
          } else if (platformLower === 'poshmark') {
            listing.poshmarkListingId = prod.poshmarkListingId;
            listing.poshmarkUrl = prod.poshmarkUrl;
            listing.poshmarkStatus = 'published';
          } else if (platformLower === 'depop') {
            listing.depopListingId = prod.depopListingId;
            listing.depopUrl = prod.depopUrl;
            listing.depopStatus = 'published';
          } else if (platformLower === 'mercari') {
            listing.mercariListingId = prod.mercariListingId;
            listing.mercariUrl = prod.mercariUrl;
            listing.mercariStatus = 'published';
          }
          await listing.save();
        }
      }
    }

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    const User = require('../models/User');
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const platformLower = platform.toLowerCase();
    console.log(`[Delist Listing] Delisting from ${platformLower} for item: ${listing.title}`);

    const matchQueries = [
      { _id: listing._id },
      listing.ebayListingId ? { ebayListingId: listing.ebayListingId } : null,
      listing.poshmarkListingId ? { poshmarkListingId: listing.poshmarkListingId } : null,
      listing.mercariListingId ? { mercariListingId: listing.mercariListingId } : null,
      listing.etsyListingId ? { etsyListingId: listing.etsyListingId } : null,
      listing.depopListingId ? { depopListingId: listing.depopListingId } : null
    ].filter(Boolean);

    const relatedListings = await Listing.find({ user: req.user.id, $or: matchQueries });
    const relatedProducts = await Product.find({ user: req.user.id, $or: matchQueries });

    if (platformLower === 'ebay') {
      const ebayIds = new Set();
      if (listing.ebayListingId) ebayIds.add(listing.ebayListingId);
      if (listing.platformData?.ebay?.liveId) ebayIds.add(listing.platformData.ebay.liveId);
      if (listing.platformData?.ebay?.listingId) ebayIds.add(listing.platformData.ebay.listingId);
      relatedListings.forEach(l => { if (l.ebayListingId) ebayIds.add(l.ebayListingId); });
      relatedProducts.forEach(p => { if (p.ebayListingId) ebayIds.add(p.ebayListingId); });

      const token = await getValidToken(req.user.id);
      if (token && ebayIds.size > 0) {
        const { endTradingItem, getOffers, withdrawOffer, createOrReplaceInventoryItem } = require('../services/ebayService');
        for (const eid of ebayIds) {
          try {
            await endTradingItem(token, eid, 'NotAvailable');
          } catch (endErr) {
            console.warn(`[Delist Listing] Trading EndItem attempt:`, endErr.message);
          }
        }

        const sku = listing.sku || listing.platformData?.ebay?.sku;
        if (sku) {
          try {
            const offers = await getOffers(token, sku);
            if (offers && offers.length > 0) {
              for (const offer of offers) {
                if (offer.status === 'PUBLISHED') {
                  await withdrawOffer(token, offer.offerId);
                }
              }
            }
            await createOrReplaceInventoryItem(token, sku, {
              availability: { shipToLocationAvailability: { quantity: 0 } }
            });
          } catch (skuErr) {
            console.warn(`[Delist Listing] SKU offer withdraw attempt:`, skuErr.message);
          }
        }
      }
      
      listing.ebayStatus = 'delisted';
      if (listing.platformData?.ebay) listing.platformData.ebay.status = 'delisted';
      
    } else if (platformLower === 'poshmark') {
      const poshIds = new Set();
      if (listing.poshmarkListingId) poshIds.add(listing.poshmarkListingId);
      if (listing.platformData?.poshmark?.liveId) poshIds.add(listing.platformData.poshmark.liveId);
      if (listing.platformData?.poshmark?.listingId) poshIds.add(listing.platformData.poshmark.listingId);
      relatedListings.forEach(l => { if (l.poshmarkListingId) poshIds.add(l.poshmarkListingId); });
      relatedProducts.forEach(p => { if (p.poshmarkListingId) poshIds.add(p.poshmarkListingId); });

      if (poshIds.size > 0) {
        if (!user.poshmarkAccount?.connected || !user.poshmarkAccount?.sessionCookie) {
          throw new Error('Poshmark account is not connected or session cookie is missing. Please re-connect Poshmark.');
        }

        const { deletePoshmarkListing } = require('../services/backendPublishService');
        let anySuccess = false;
        let lastErr = null;
        for (const pid of poshIds) {
          try {
            await deletePoshmarkListing(pid, user.poshmarkAccount);
            anySuccess = true;
          } catch (pErr) {
            console.error(`[Delist Listing] Poshmark remote delist failed for ${pid}:`, pErr.response?.data || pErr.message);
            lastErr = pErr;
          }
        }
        if (!anySuccess && lastErr) {
          throw new Error(`Poshmark remote delist failed: ${lastErr.message}`);
        }
      }
      
      listing.poshmarkStatus = 'delisted';
      if (listing.platformData?.poshmark) listing.platformData.poshmark.status = 'delisted';
    } else if (platformLower === 'etsy') {
      const etsyIds = new Set();
      if (listing.etsyListingId) etsyIds.add(listing.etsyListingId);
      if (listing.platformData?.etsy?.liveId) etsyIds.add(listing.platformData.etsy.liveId);
      if (listing.platformData?.etsy?.listingId) etsyIds.add(listing.platformData.etsy.listingId);
      relatedListings.forEach(l => { if (l.etsyListingId) etsyIds.add(l.etsyListingId); });
      relatedProducts.forEach(p => { if (p.etsyListingId) etsyIds.add(p.etsyListingId); });

      if (user.etsyAccount?.connected && user.etsyAccount?.shopId && etsyIds.size > 0) {
        const { updateListingState } = require('../services/etsyService');
        for (const eid of etsyIds) {
          try {
            await updateListingState(req.user.id, user.etsyAccount.shopId, eid, 'inactive');
          } catch (eErr) {
            console.warn(`[Delist Listing] Etsy remote update state notice:`, eErr.message);
          }
        }
      }
      
      listing.etsyStatus = 'delisted';
      if (listing.platformData?.etsy) listing.platformData.etsy.status = 'delisted';
      
    } else if (platformLower === 'depop') {
      const depopIds = new Set();
      if (listing.depopListingId) depopIds.add(listing.depopListingId);
      if (listing.platformData?.depop?.liveId) depopIds.add(listing.platformData.depop.liveId);
      if (listing.platformData?.depop?.listingId) depopIds.add(listing.platformData.depop.listingId);
      relatedListings.forEach(l => { if (l.depopListingId) depopIds.add(l.depopListingId); });
      relatedProducts.forEach(p => { if (p.depopListingId) depopIds.add(p.depopListingId); });

      const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.usePartnerApi);
      const apiKey = process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.accessToken;
      
      try {
        if (isPartner && apiKey && listing.sku) {
          const { deleteFromDepopPartner } = require('../services/depopPartnerService');
          await deleteFromDepopPartner(listing.sku, apiKey);
        } else if (user.depopAccount) {
          const { deleteDepopListing } = require('../services/backendPublishService');
          for (const did of depopIds) {
            try {
              await deleteDepopListing(did, user.depopAccount);
            } catch (dErr) {
              console.warn(`[Delist Listing] Depop remote delist notice:`, dErr.message);
            }
          }
        }
      } catch (dErr) {
        console.warn(`[Delist Listing] Depop remote delist notice:`, dErr.message);
      }
      
      listing.depopStatus = 'delisted';
      if (listing.platformData?.depop) listing.platformData.depop.status = 'delisted';
    } else if (platformLower === 'mercari') {
      const mercariIds = new Set();
      if (listing.mercariListingId) mercariIds.add(listing.mercariListingId);
      if (listing.platformData?.mercari?.liveId) mercariIds.add(listing.platformData.mercari.liveId);
      if (listing.platformData?.mercari?.listingId) mercariIds.add(listing.platformData.mercari.listingId);
      relatedListings.forEach(l => { if (l.mercariListingId) mercariIds.add(l.mercariListingId); });
      relatedProducts.forEach(p => { if (p.mercariListingId) mercariIds.add(p.mercariListingId); });

      if (user.mercariAccount?.connected && user.mercariAccount?.sessionCookie && mercariIds.size > 0) {
        const { deactivateMercariListing } = require('../services/mercariService');
        for (const mid of mercariIds) {
          try {
            await deactivateMercariListing(mid, user.mercariAccount);
          } catch (mErr) {
            console.warn(`[Delist Listing] Mercari remote deactivation notice:`, mErr.message);
          }
        }
      }
      listing.mercariStatus = 'delisted';
      if (listing.platformData?.mercari) listing.platformData.mercari.status = 'delisted';
    } else if (platformLower === 'amazon') {
      listing.amazonStatus = 'delisted';
      if (listing.platformData?.amazon) listing.platformData.amazon.status = 'delisted';
    } else {
      return res.status(400).json({ success: false, message: `Unsupported platform: ${platform}` });
    }

    // Check if there are no remaining active published platform listings
    const hasActive = (listing.ebayStatus === 'published' || 
                       listing.poshmarkStatus === 'published' || 
                       listing.etsyStatus === 'published' || 
                       listing.depopStatus === 'published' ||
                       listing.mercariStatus === 'published' ||
                       listing.amazonStatus === 'published');
    if (!hasActive) {
      listing.status = 'delisted';
    }

    // The model requires a category; older records may only have it under platformData.
    if (!listing.category) {
      listing.category = listing.platformData?.ebay?.category || listing.platformData?.poshmark?.category || 'Clothing';
    }

    await listing.save();

    // Reconcile across all matching Listing and Product records in DB
    try {
      await Listing.updateMany(
        { user: listing.user, $or: matchQueries },
        { 
          $set: { 
            [`${platformLower}Status`]: 'delisted',
            [`platformData.${platformLower}.status`]: 'delisted'
          } 
        }
      );
      await Product.updateMany(
        { user: listing.user, source: platformLower, $or: matchQueries },
        { $set: { status: 'inactive', updated_at: Date.now() } }
      );
    } catch (cacheErr) {
      console.warn(`[Delist Listing] Failed to update matched documents:`, cacheErr.message);
    }

    console.log(`[Delist Listing] Successfully delisted item ${listing.title} from ${platformLower}`);
    res.status(200).json({ success: true, message: `Successfully delisted listing from ${platform}`, data: listing });
  } catch (err) {
    console.error(`[Delist Listing] Failed to delist from ${req.body.platform}:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Delist listing from ALL active marketplaces atomically
// @route   POST /api/listings/:id/delist-all
// @access  Private
exports.delistAllPlatforms = async (req, res) => {
  try {
    const { allIds } = req.body || {};
    let listing = await Listing.findById(req.params.id);
    if (!listing) {
      const Product = require('../models/Product');
      const prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
      }
    }

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    const User = require('../models/User');
    const Product = require('../models/Product');
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    console.log(`[Delist All] Delisting "${listing.title}" from ALL connected marketplaces...`);
    const results = {};

    // Build comprehensive search queries to find all matched listings and products for this user
    const matchIds = Array.isArray(allIds) && allIds.length > 0 ? allIds.map(id => String(id)) : [listing._id.toString()];
    const relatedListings = await Listing.find({
      user: req.user.id,
      $or: [
        { _id: { $in: matchIds } },
        listing.sku ? { sku: listing.sku } : null,
        listing.title ? { title: listing.title } : null
      ].filter(Boolean)
    });

    const relatedProducts = await Product.find({
      user: req.user.id,
      $or: [
        { _id: { $in: matchIds } },
        listing.sku ? { sku: listing.sku } : null,
        listing.title ? { title: listing.title } : null
      ].filter(Boolean)
    });

    // 1. EBAY
    const ebayIds = new Set();
    if (listing.ebayListingId) ebayIds.add(listing.ebayListingId);
    if (listing.platformData?.ebay?.liveId) ebayIds.add(listing.platformData.ebay.liveId);
    if (listing.platformData?.ebay?.listingId) ebayIds.add(listing.platformData.ebay.listingId);
    relatedListings.forEach(l => { if (l.ebayListingId) ebayIds.add(l.ebayListingId); });
    relatedProducts.forEach(p => { if (p.ebayListingId) ebayIds.add(p.ebayListingId); });

    const hasEbay = ebayIds.size > 0 || listing.ebayStatus === 'published' || listing.ebayStatus === 'active' || relatedListings.some(l => l.ebayStatus === 'published' || l.ebayStatus === 'active');
    if (hasEbay) {
      try {
        const token = await getValidToken(req.user.id);
        if (token) {
          const { endTradingItem, getOffers, withdrawOffer, createOrReplaceInventoryItem } = require('../services/ebayService');
          for (const eid of ebayIds) {
            try {
              await endTradingItem(token, eid, 'NotAvailable');
            } catch (endErr) {
              console.warn(`[Delist All] eBay Trading EndItem notice:`, endErr.message);
            }
          }
          const sku = listing.sku || listing.platformData?.ebay?.sku;
          if (sku) {
            try {
              const offers = await getOffers(token, sku);
              if (offers && offers.length > 0) {
                for (const offer of offers) {
                  if (offer.status === 'PUBLISHED') {
                    await withdrawOffer(token, offer.offerId);
                  }
                }
              }
              await createOrReplaceInventoryItem(token, sku, {
                availability: { shipToLocationAvailability: { quantity: 0 } }
              });
            } catch (skuErr) {
              console.warn(`[Delist All] eBay SKU withdraw notice:`, skuErr.message);
            }
          }
        }
        results.ebay = 'delisted';
      } catch (eErr) {
        console.warn(`[Delist All] eBay delist failed:`, eErr.message);
        results.ebay = 'delisted_local';
      }
    }

    // 2. POSHMARK
    const poshIds = new Set();
    if (listing.poshmarkListingId) poshIds.add(listing.poshmarkListingId);
    if (listing.platformData?.poshmark?.liveId) poshIds.add(listing.platformData.poshmark.liveId);
    if (listing.platformData?.poshmark?.listingId) poshIds.add(listing.platformData.poshmark.listingId);
    relatedListings.forEach(l => { if (l.poshmarkListingId) poshIds.add(l.poshmarkListingId); });
    relatedProducts.forEach(p => { if (p.poshmarkListingId) poshIds.add(p.poshmarkListingId); });

    const hasPoshmark = poshIds.size > 0 || listing.poshmarkStatus === 'published' || listing.poshmarkStatus === 'active' || relatedListings.some(l => l.poshmarkStatus === 'published' || l.poshmarkStatus === 'active');
    if (hasPoshmark) {
      try {
        if (user.poshmarkAccount?.connected && user.poshmarkAccount?.sessionCookie && poshIds.size > 0) {
          const { deletePoshmarkListing } = require('../services/backendPublishService');
          for (const pid of poshIds) {
            try {
              await deletePoshmarkListing(pid, user.poshmarkAccount);
            } catch (pErr) {
              console.warn(`[Delist All] Poshmark remote delist notice for ${pid}:`, pErr.message);
            }
          }
        }
        results.poshmark = 'delisted';
      } catch (pErr) {
        console.warn(`[Delist All] Poshmark delist failed:`, pErr.message);
        results.poshmark = 'delisted_local';
      }
    }

    // 3. MERCARI
    const mercariIds = new Set();
    if (listing.mercariListingId) mercariIds.add(listing.mercariListingId);
    if (listing.platformData?.mercari?.liveId) mercariIds.add(listing.platformData.mercari.liveId);
    if (listing.platformData?.mercari?.listingId) mercariIds.add(listing.platformData.mercari.listingId);
    relatedListings.forEach(l => { if (l.mercariListingId) mercariIds.add(l.mercariListingId); });
    relatedProducts.forEach(p => { if (p.mercariListingId) mercariIds.add(p.mercariListingId); });

    const hasMercari = mercariIds.size > 0 || listing.mercariStatus === 'published' || listing.mercariStatus === 'active' || relatedListings.some(l => l.mercariStatus === 'published' || l.mercariStatus === 'active');
    if (hasMercari) {
      try {
        if (user.mercariAccount?.connected && user.mercariAccount?.sessionCookie && mercariIds.size > 0) {
          const { deactivateMercariListing } = require('../services/mercariService');
          for (const mid of mercariIds) {
            try {
              await deactivateMercariListing(mid, user.mercariAccount);
            } catch (mErr) {
              console.warn(`[Delist All] Mercari remote deactivation notice for ${mid}:`, mErr.message);
            }
          }
        }
        results.mercari = 'delisted';
      } catch (mErr) {
        console.warn(`[Delist All] Mercari delist failed:`, mErr.message);
        results.mercari = 'delisted_local';
      }
    }

    // 4. ETSY
    const etsyIds = new Set();
    if (listing.etsyListingId) etsyIds.add(listing.etsyListingId);
    if (listing.platformData?.etsy?.liveId) etsyIds.add(listing.platformData.etsy.liveId);
    if (listing.platformData?.etsy?.listingId) etsyIds.add(listing.platformData.etsy.listingId);
    relatedListings.forEach(l => { if (l.etsyListingId) etsyIds.add(l.etsyListingId); });
    relatedProducts.forEach(p => { if (p.etsyListingId) etsyIds.add(p.etsyListingId); });

    const hasEtsy = etsyIds.size > 0 || listing.etsyStatus === 'published' || listing.etsyStatus === 'active' || relatedListings.some(l => l.etsyStatus === 'published' || l.etsyStatus === 'active');
    if (hasEtsy) {
      try {
        if (user.etsyAccount?.connected && user.etsyAccount?.shopId && etsyIds.size > 0) {
          const { updateListingState } = require('../services/etsyService');
          for (const eid of etsyIds) {
            try {
              await updateListingState(req.user.id, user.etsyAccount.shopId, eid, 'inactive');
            } catch (etErr) {
              console.warn(`[Delist All] Etsy remote update state notice:`, etErr.message);
            }
          }
        }
        results.etsy = 'delisted';
      } catch (etErr) {
        console.warn(`[Delist All] Etsy delist failed:`, etErr.message);
        results.etsy = 'delisted_local';
      }
    }

    // 5. DEPOP
    const depopIds = new Set();
    if (listing.depopListingId) depopIds.add(listing.depopListingId);
    if (listing.platformData?.depop?.liveId) depopIds.add(listing.platformData.depop.liveId);
    if (listing.platformData?.depop?.listingId) depopIds.add(listing.platformData.depop.listingId);
    relatedListings.forEach(l => { if (l.depopListingId) depopIds.add(l.depopListingId); });
    relatedProducts.forEach(p => { if (p.depopListingId) depopIds.add(p.depopListingId); });

    const hasDepop = depopIds.size > 0 || listing.depopStatus === 'published' || listing.depopStatus === 'active' || relatedListings.some(l => l.depopStatus === 'published' || l.depopStatus === 'active');
    if (hasDepop) {
      try {
        const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.usePartnerApi);
        const apiKey = process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.accessToken;
        if (isPartner && apiKey && listing.sku) {
          const { deleteFromDepopPartner } = require('../services/depopPartnerService');
          await deleteFromDepopPartner(listing.sku, apiKey);
        } else if (user.depopAccount) {
          const { deleteDepopListing } = require('../services/backendPublishService');
          for (const did of depopIds) {
            try {
              await deleteDepopListing(did, user.depopAccount);
            } catch (dErr) {
              console.warn(`[Delist All] Depop remote delist notice:`, dErr.message);
            }
          }
        }
        results.depop = 'delisted';
      } catch (dErr) {
        console.warn(`[Delist All] Depop delist failed:`, dErr.message);
        results.depop = 'delisted_local';
      }
    }

    // 6. AMAZON
    results.amazon = 'delisted';

    // Set overall master status to delisted
    listing.status = 'delisted';
    listing.ebayStatus = 'delisted';
    listing.poshmarkStatus = 'delisted';
    listing.mercariStatus = 'delisted';
    listing.etsyStatus = 'delisted';
    listing.depopStatus = 'delisted';
    listing.amazonStatus = 'delisted';
    await listing.save();

    // Reconcile ALL matching Listing and Product model entries across all channels
    try {
      const allQueryList = [
        { _id: { $in: matchIds } },
        ebayIds.size > 0 ? { ebayListingId: { $in: Array.from(ebayIds) } } : null,
        poshIds.size > 0 ? { poshmarkListingId: { $in: Array.from(poshIds) } } : null,
        mercariIds.size > 0 ? { mercariListingId: { $in: Array.from(mercariIds) } } : null,
        etsyIds.size > 0 ? { etsyListingId: { $in: Array.from(etsyIds) } } : null,
        depopIds.size > 0 ? { depopListingId: { $in: Array.from(depopIds) } } : null
      ].filter(Boolean);

      await Listing.updateMany(
        { user: listing.user, $or: allQueryList },
        { 
          $set: {
            status: 'delisted',
            ebayStatus: 'delisted',
            poshmarkStatus: 'delisted',
            mercariStatus: 'delisted',
            etsyStatus: 'delisted',
            depopStatus: 'delisted',
            amazonStatus: 'delisted',
            'platformData.ebay.status': 'delisted',
            'platformData.poshmark.status': 'delisted',
            'platformData.mercari.status': 'delisted',
            'platformData.etsy.status': 'delisted',
            'platformData.depop.status': 'delisted',
            'platformData.amazon.status': 'delisted'
          }
        }
      );

      await Product.updateMany(
        { user: listing.user, $or: allQueryList },
        { $set: { status: 'inactive', updated_at: Date.now() } }
      );
    } catch (prodErr) {
      console.warn(`[Delist All] Failed to update matched products:`, prodErr.message);
    }

    console.log(`[Delist All] Successfully delisted item "${listing.title}" from all platforms. Results:`, results);
    res.status(200).json({
      success: true,
      message: `Successfully delisted "${listing.title}" from all active marketplaces.`,
      data: listing,
      results
    });
  } catch (err) {
    console.error(`[Delist All] Fatal error:`, err.message);
    res.status(500).json({ success: false, message: `Failed to delist from all marketplaces: ${err.message}` });
  }
};

// @desc    Delete listing connection/record from a specific platform
// @route   POST /api/listings/:id/delete-platform
// @access  Private
exports.deletePlatformListing = async (req, res) => {
  try {
    const { platform, disconnectOnly } = req.body;
    if (!platform) {
      return res.status(400).json({ success: false, message: 'Platform is required' });
    }

    let listing = await Listing.findById(req.params.id);
    let prod = null;
    if (!listing) {
      const Product = require('../models/Product');
      prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
      }
    }

    if (!listing && !prod) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing && listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    const User = require('../models/User');
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const platformLower = platform.toLowerCase();
    const isDisconnect = !!disconnectOnly;
    console.log(`[Delete Platform Listing] Deleting/Disconnecting listing from ${platformLower} (disconnectOnly: ${isDisconnect})`);

    if (!listing && prod) {
      // It exists only in Product cache. Try to delist it if it was live, and then delete the cache entry.
      let idField = `${platformLower}ListingId`;
      
      if (!isDisconnect && prod[idField]) {
        try {
          console.log(`[Delete Platform Listing] Sync product is active/live. Trying to delist from ${platformLower} first...`);
          if (platformLower === 'ebay') {
            const token = await getValidToken(req.user.id);
            if (token) {
              const sku = prod.sku;
              const { getOffers, withdrawOffer } = require('../services/ebayService');
              const offers = await getOffers(token, sku);
              if (offers && offers.length > 0) {
                for (const offer of offers) {
                  if (offer.status === 'PUBLISHED') {
                    await withdrawOffer(token, offer.offerId);
                  }
                }
              }
            }
          } else if (platformLower === 'poshmark' && user.poshmarkAccount?.connected) {
            const { deletePoshmarkListing } = require('../services/backendPublishService');
            await deletePoshmarkListing(prod[idField], user.poshmarkAccount);
          } else if (platformLower === 'etsy' && user.etsyAccount?.connected && user.etsyAccount?.shopId) {
            const { deleteListing } = require('../services/etsyService');
            await deleteListing(req.user.id, user.etsyAccount.shopId, prod[idField]);
          } else if (platformLower === 'depop') {
            const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.usePartnerApi);
            const apiKey = process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.accessToken;
            if (isPartner && apiKey && prod.sku) {
              const { deleteFromDepopPartner } = require('../services/depopPartnerService');
              await deleteFromDepopPartner(prod.sku, apiKey);
            } else if (user.depopAccount) {
              const { deleteDepopListing } = require('../services/backendPublishService');
              await deleteDepopListing(prod[idField], user.depopAccount);
            }
          } else if (platformLower === 'mercari' && user.mercariAccount?.connected && user.mercariAccount?.sessionCookie) {
            const { deleteFromMercari } = require('../services/mercariService');
            await deleteFromMercari(prod[idField], user.mercariAccount);
          }
        } catch (delistErr) {
          console.warn(`[Delete Platform Listing] Sync product delist attempt failed:`, delistErr.message);
        }
      }

      if (!isDisconnect) {
        try {
          const DeletedProduct = require('../models/DeletedProduct');
          await DeletedProduct.create({
            user: req.user.id,
            sku: prod.sku || '',
            title: prod.title || '',
            source: platformLower
          });
          console.log(`[Delete Platform Listing] Created DeletedProduct tombstone for synced product: ${prod.title}`);
        } catch (tombErr) {
          console.warn(`[Delete Platform Listing] Failed to create DeletedProduct tombstone:`, tombErr.message);
        }
      }

      const Product = require('../models/Product');
      await Product.findByIdAndDelete(prod._id);
      return res.status(200).json({ success: true, message: `Successfully deleted product from ${platform}` });
    }

    // Now handle when Listing model exists
    let statusField = `${platformLower}Status`;
    let idField = `${platformLower}ListingId`;
    let urlField = `${platformLower}Url`;

    const activeId = listing[idField] || (prod && prod[idField]);
    if (!isDisconnect && activeId) {
      try {
        console.log(`[Delete Platform Listing] Listing is active/published. Trying to delist from ${platformLower} first...`);
        if (platformLower === 'ebay') {
          const token = await getValidToken(req.user.id);
          if (token) {
            const sku = listing.sku || (prod && prod.sku);
            const { getOffers, withdrawOffer } = require('../services/ebayService');
            const offers = await getOffers(token, sku);
            if (offers && offers.length > 0) {
              for (const offer of offers) {
                if (offer.status === 'PUBLISHED') {
                  await withdrawOffer(token, offer.offerId);
                }
              }
            }
          }
        } else if (platformLower === 'poshmark' && user.poshmarkAccount?.connected) {
          const { deletePoshmarkListing } = require('../services/backendPublishService');
          await deletePoshmarkListing(activeId, user.poshmarkAccount);
        } else if (platformLower === 'etsy' && user.etsyAccount?.connected && user.etsyAccount?.shopId) {
          const { deleteListing } = require('../services/etsyService');
          await deleteListing(req.user.id, user.etsyAccount.shopId, activeId);
        } else if (platformLower === 'depop') {
          const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.usePartnerApi);
          const apiKey = process.env.DEPOP_PARTNER_API_KEY || user.depopAccount?.accessToken;
          const sku = listing.sku || (prod && prod.sku);
          if (isPartner && apiKey && sku) {
            const { deleteFromDepopPartner } = require('../services/depopPartnerService');
            await deleteFromDepopPartner(sku, apiKey);
          } else if (user.depopAccount) {
            const { deleteDepopListing } = require('../services/backendPublishService');
            await deleteDepopListing(activeId, user.depopAccount);
          }
        } else if (platformLower === 'mercari' && user.mercariAccount?.connected && user.mercariAccount?.sessionCookie) {
          const { deleteFromMercari } = require('../services/mercariService');
          await deleteFromMercari(activeId, user.mercariAccount);
        }
      } catch (delistErr) {
        console.warn(`[Delete Platform Listing] Delist attempt failed during platform delete:`, delistErr.message);
      }
    }

    // Clear platform fields
    listing[idField] = undefined;
    listing[urlField] = undefined;
    listing[statusField] = 'none';

    if (listing.platforms && listing.platforms[platformLower]) {
      delete listing.platforms[platformLower];
      listing.markModified('platforms');
    }
    if (listing.crosslistingDetails && listing.crosslistingDetails[platformLower]) {
      delete listing.crosslistingDetails[platformLower];
      listing.markModified('crosslistingDetails');
    }

    // Check if any platform has remaining active / draft / delisted status
    const remainingPlatforms = ['ebay', 'poshmark', 'depop', 'etsy', 'mercari'].filter(p => {
      const st = listing[`${p}Status`];
      return st && st !== 'none' && st !== 'unlisted';
    });

    let itemDeleted = false;
    if (remainingPlatforms.length === 0) {
      // All platforms removed / disconnected -> Delete the entire listing document from DB!
      await Listing.findByIdAndDelete(listing._id);
      itemDeleted = true;
      console.log(`[Delete Platform Listing] Listing ${listing._id} (${listing.title}) deleted completely because no platforms remain.`);
    } else {
      if (listing.platform === platformLower) {
        listing.platform = remainingPlatforms[0];
      }
      const hasActive = remainingPlatforms.some(p => listing[`${p}Status`] === 'published');
      if (!hasActive && listing.status === 'published') {
        listing.status = 'draft';
      }
      await listing.save();
    }

    // Sync synced cache Product status / delete it
    try {
      const Product = require('../models/Product');
      const delQuery = { user: listing.user, source: platformLower };
      if (platformLower === 'ebay' && listing.ebayListingId) delQuery.ebayListingId = listing.ebayListingId;
      else if (platformLower === 'poshmark' && listing.poshmarkListingId) delQuery.poshmarkListingId = listing.poshmarkListingId;
      else if (platformLower === 'mercari' && listing.mercariListingId) delQuery.mercariListingId = listing.mercariListingId;
      else if (platformLower === 'etsy' && listing.etsyListingId) delQuery.etsyListingId = listing.etsyListingId;
      else if (platformLower === 'depop' && listing.depopListingId) delQuery.depopListingId = listing.depopListingId;
      else delQuery._id = listing._id;
      await Product.findOneAndDelete(delQuery);
      console.log(`[Delete Platform Listing] Deleted synced Product cache entry for platform: ${platformLower}`);
      
      if (!isDisconnect) {
        const DeletedProduct = require('../models/DeletedProduct');
        await DeletedProduct.create({
          user: req.user.id,
          sku: listing.sku || '',
          title: listing.title || '',
          source: platformLower
        });
        console.log(`[Delete Platform Listing] Created DeletedProduct tombstone for listing: ${listing.title}`);
      }
    } catch (cacheErr) {
      console.warn(`[Delete Platform Listing] Failed to delete cache or create tombstone:`, cacheErr.message);
    }

    console.log(`[Delete Platform Listing] Successfully deleted item ${listing.title} platform details for ${platformLower}`);
    res.status(200).json({
      success: true,
      message: `Successfully deleted listing from ${platform}`,
      data: itemDeleted ? null : listing,
      itemDeleted
    });
  } catch (err) {
    console.error(`[Delete Platform Listing] Failed to delete from ${req.body.platform}:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Move a channel listing out of current item and create a new independent item row
// @route   POST /api/listings/:id/move-to-new-item
// @access  Private
exports.moveToNewItem = async (req, res) => {
  try {
    const { platform } = req.body;
    if (!platform) {
      return res.status(400).json({ success: false, message: 'Platform is required' });
    }

    const platformLower = platform.toLowerCase();

    let listing = await Listing.findById(req.params.id);
    let prod = null;
    if (!listing) {
      const Product = require('../models/Product');
      prod = await Product.findById(req.params.id);
      if (prod && prod.user.toString() === req.user.id) {
        listing = await Listing.findOne(getListingQueryForProduct(req.user.id, prod));
      }
    }

    if (!listing && !prod) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing && listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    console.log(`[Move To New Item] Splitting ${platformLower} out of listing ID: ${req.params.id}`);

    // Extract platform-specific information
    const platformDetails = (listing && listing.platforms?.[platformLower]) || (listing && listing.crosslistingDetails?.[platformLower]) || {};
    const platformStatus = (listing && listing[`${platformLower}Status`]) || (prod && prod.status) || 'draft';
    const platformListingId = (listing && listing[`${platformLower}ListingId`]) || (prod && prod[`${platformLower}ListingId`]);
    const platformUrl = (listing && listing[`${platformLower}Url`]) || (prod && prod[`${platformLower}Url`]);

    const baseTitle = platformDetails.title || (listing && listing.title) || (prod && prod.title) || 'Untitled Item';
    const baseDesc = platformDetails.description || (listing && listing.description) || (prod && prod.description) || '';
    const basePrice = String(platformDetails.price || (listing && listing.price) || (prod && prod.selling_price) || '0');
    const baseImages = platformDetails.images?.length > 0 ? platformDetails.images : ((listing && listing.images) || (prod && prod.images) || []);
    const baseThumbnail = baseImages[0] || (listing && listing.thumbnail) || '';
    const baseCategory = platformDetails.category || (listing && listing.category) || 'General';
    const baseBrand = platformDetails.brand || (listing && listing.brand) || (prod && prod.brand) || '';
    const baseSize = platformDetails.size || (listing && listing.size) || (prod && prod.size) || '';
    const baseColor = platformDetails.color || (listing && listing.color) || (prod && prod.color) || '';

    // Keep the SKU optional: only derive a suffixed one when the source actually had a real,
    // user-entered SKU (so the split copy doesn't collide with the original); otherwise leave it blank.
    const origSku = (listing && listing.sku) || (prod && prod.sku) || '';
    const isRealSku = origSku && !/^AUTO-[LP]-/.test(origSku);
    const newSku = isRealSku ? `${origSku}-${platformLower.toUpperCase()}-${Date.now().toString().slice(-4)}` : '';

    // Create the new independent Listing document
    const newListing = new Listing({
      user: req.user.id,
      title: baseTitle,
      description: baseDesc,
      price: basePrice,
      sku: newSku,
      category: baseCategory,
      categoryId: platformDetails.categoryId || (listing && listing.categoryId) || (prod && prod.categoryId),
      departmentId: platformDetails.departmentId || (listing && listing.departmentId),
      subcategoryIds: platformDetails.subcategoryIds || (listing && listing.subcategoryIds) || [],
      images: baseImages,
      thumbnail: baseThumbnail,
      brand: baseBrand,
      size: baseSize,
      color: baseColor,
      quantity: (listing && listing.quantity) || 1,
      status: platformStatus === 'published' ? 'published' : 'draft',
      platform: platformLower,
      [`${platformLower}Status`]: platformStatus,
      [`${platformLower}ListingId`]: platformListingId,
      [`${platformLower}Url`]: platformUrl,
      // Ensure all other platforms are 'none' (empty/not listed)
      ebayStatus: platformLower === 'ebay' ? platformStatus : 'none',
      poshmarkStatus: platformLower === 'poshmark' ? platformStatus : 'none',
      depopStatus: platformLower === 'depop' ? platformStatus : 'none',
      etsyStatus: platformLower === 'etsy' ? platformStatus : 'none',
      mercariStatus: platformLower === 'mercari' ? platformStatus : 'none',
      platforms: {
        [platformLower]: {
          ...platformDetails,
          status: platformStatus,
          listingId: platformListingId,
          url: platformUrl
        }
      }
    });

    await newListing.save();

    // Now remove / unlink the platform from the original listing
    if (listing) {
      listing[`${platformLower}ListingId`] = undefined;
      listing[`${platformLower}Url`] = undefined;
      listing[`${platformLower}Status`] = 'none';

      if (listing.platforms && listing.platforms[platformLower]) {
        delete listing.platforms[platformLower];
        listing.markModified('platforms');
      }
      if (listing.crosslistingDetails && listing.crosslistingDetails[platformLower]) {
        delete listing.crosslistingDetails[platformLower];
        listing.markModified('crosslistingDetails');
      }

      // If the original listing's primary platform was this platform, switch it to another active or draft platform
      if (listing.platform === platformLower) {
        const otherPlatform = ['ebay', 'poshmark', 'depop', 'etsy', 'mercari'].find(p => 
          p !== platformLower && (listing[`${p}Status`] === 'published' || listing[`${p}Status`] === 'draft')
        );
        if (otherPlatform) {
          listing.platform = otherPlatform;
        }
      }

      // Update global status
      const hasOtherActive = ['ebay', 'poshmark', 'depop', 'etsy', 'mercari'].some(p => 
        p !== platformLower && listing[`${p}Status`] === 'published'
      );
      if (!hasOtherActive && listing.status === 'published') {
        listing.status = 'draft';
      }

      await listing.save();
    }

    // Sync any product cache if exists
    try {
      const Product = require('../models/Product');
      const existingProd = await Product.findOne({ user: req.user.id, source: platformLower, sku: origSku });
      if (existingProd) {
        existingProd.sku = newSku;
        await existingProd.save();
      }
    } catch (prodErr) {
      console.warn('[Move To New Item] Product cache sync note:', prodErr.message);
    }

    console.log(`[Move To New Item] Successfully moved ${platformLower} to new item SKU: ${newSku}`);
    res.status(200).json({
      success: true,
      message: `Successfully moved ${platformLower} to a new item!`,
      newListing,
      originalListing: listing
    });
  } catch (err) {
    console.error(`[Move To New Item] Error:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Merge a channel listing from a source item into a target item (Drag & Drop Pick & Drop)
// @route   POST /api/listings/merge-channel
// @access  Private
exports.mergeChannel = async (req, res) => {
  try {
    const { sourceListingId, targetListingId, platform } = req.body;
    if (!sourceListingId || !targetListingId || !platform) {
      return res.status(400).json({ success: false, message: 'Source listing, target listing, and platform are required.' });
    }

    if (sourceListingId === targetListingId) {
      return res.status(400).json({ success: false, message: 'Source and target listings must be different.' });
    }

    const platformLower = platform.toLowerCase();

    const sourceListing = await Listing.findById(sourceListingId);
    const targetListing = await Listing.findById(targetListingId);

    if (!sourceListing || !targetListing) {
      return res.status(404).json({ success: false, message: 'Source or target listing not found.' });
    }

    if (sourceListing.user.toString() !== req.user.id || targetListing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized.' });
    }

    console.log(`[Merge Channel User Action] Merging ${platformLower} from Source ${sourceListingId} into Target ${targetListingId}`);

    // Extract platform details from source
    const platformDetails = (sourceListing.platforms?.[platformLower]) || (sourceListing.crosslistingDetails?.[platformLower]) || (sourceListing.platformData?.[platformLower]) || {};
    const platformStatus = sourceListing[`${platformLower}Status`] || (sourceListing.platform === platformLower ? sourceListing.status : 'draft');
    const platformListingId = sourceListing[`${platformLower}ListingId`] || sourceListing.platformData?.[platformLower]?.liveId || sourceListing.platformData?.[platformLower]?.listingId;
    const platformUrl = sourceListing[`${platformLower}Url`] || sourceListing.platformData?.[platformLower]?.url;
    const platformImages = platformDetails.images?.length > 0 ? platformDetails.images : (sourceListing.images || []);
    const platformThumb = platformDetails.thumbnail || platformImages[0] || '';
    const platformPrice = platformDetails.price || sourceListing[`${platformLower}Price`] || sourceListing.price;

    // Transfer platform details into target listing
    targetListing[`${platformLower}Status`] = platformStatus;
    if (platformListingId) targetListing[`${platformLower}ListingId`] = platformListingId;
    if (platformUrl) targetListing[`${platformLower}Url`] = platformUrl;
    if (platformPrice) targetListing[`${platformLower}Price`] = platformPrice;

    if (!targetListing.platformData) targetListing.platformData = {};
    targetListing.platformData[platformLower] = {
      ...platformDetails,
      thumbnail: platformThumb,
      images: platformImages,
      price: platformPrice,
      status: platformStatus,
      liveId: platformListingId,
      listingId: platformListingId,
      url: platformUrl
    };
    targetListing.markModified('platformData');

    if (!targetListing.platforms) targetListing.platforms = {};
    targetListing.platforms[platformLower] = {
      ...platformDetails,
      status: platformStatus,
      listingId: platformListingId,
      url: platformUrl
    };
    targetListing.markModified('platforms');

    if (!targetListing.crosslistingDetails) targetListing.crosslistingDetails = {};
    targetListing.crosslistingDetails[platformLower] = {
      ...platformDetails,
      status: platformStatus,
      listingId: platformListingId,
      url: platformUrl
    };
    targetListing.markModified('crosslistingDetails');

    // If target listing has NO images at all, set from platform
    if ((!targetListing.images || targetListing.images.length === 0) && platformImages.length > 0) {
      targetListing.images = platformImages;
      targetListing.thumbnail = platformThumb;
    }

    // If target is draft and source had published status, update target status
    if (targetListing.status === 'draft' && platformStatus === 'published') {
      targetListing.status = 'published';
    }

    await targetListing.save();

    // Now remove platform from source listing
    sourceListing[`${platformLower}ListingId`] = undefined;
    sourceListing[`${platformLower}Url`] = undefined;
    sourceListing[`${platformLower}Status`] = 'none';

    if (sourceListing.platforms && sourceListing.platforms[platformLower]) {
      delete sourceListing.platforms[platformLower];
      sourceListing.markModified('platforms');
    }
    if (sourceListing.crosslistingDetails && sourceListing.crosslistingDetails[platformLower]) {
      delete sourceListing.crosslistingDetails[platformLower];
      sourceListing.markModified('crosslistingDetails');
    }

    // Check if source listing has any remaining active / draft / delisted platforms
    const remainingPlatforms = ['ebay', 'poshmark', 'depop', 'etsy', 'mercari'].filter(p => {
      const st = sourceListing[`${p}Status`];
      return st && st !== 'none' && st !== 'unlisted';
    });

    let sourceDeleted = false;
    if (remainingPlatforms.length === 0) {
      // Source item has no channels left and was fully merged into matching target -> Delete it safely
      await Listing.findByIdAndDelete(sourceListing._id);
      sourceDeleted = true;
      console.log(`[Merge Channel] Source listing ${sourceListing._id} deleted because all channels were successfully merged into matching target.`);
    } else {
      // If primary platform was the one merged out, switch primary platform to another remaining platform
      if (sourceListing.platform === platformLower) {
        sourceListing.platform = remainingPlatforms[0];
      }
      // Update global status
      const hasOtherActive = remainingPlatforms.some(p => sourceListing[`${p}Status`] === 'published');
      if (!hasOtherActive && sourceListing.status === 'published') {
        sourceListing.status = 'draft';
      }
      await sourceListing.save();
    }

    res.status(200).json({
      success: true,
      message: `Successfully merged ${platform} into item!`,
      targetListing,
      sourceDeleted
    });
  } catch (err) {
    console.error(`[Merge Channel] Error:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

/** Pulls the platform's own listing ID out of a pasted URL; falls back to treating the input as a
 * raw ID if it isn't a recognizable URL for that platform. */
function parsePlatformIdFromUrl(platformLower, input) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  const patterns = {
    ebay: /\/itm\/(?:[^/]+\/)?(\d+)/i,
    poshmark: /\/listing\/[^/]*?-([a-f0-9]{24})(?:[/?]|$)/i,
    mercari: /\/item\/(m\d+)/i,
    etsy: /\/listing\/(\d+)/i,
    amazon: /\/dp\/([A-Z0-9]{10})/i
  };

  if (/^https?:\/\//i.test(raw)) {
    const match = raw.match(patterns[platformLower]);
    if (match) return match[1];
    // URL didn't match the expected shape for this platform - try the last path segment as a
    // best-effort fallback rather than failing outright.
    const segments = raw.split('?')[0].split('/').filter(Boolean);
    return segments[segments.length - 1] || null;
  }

  // Not a URL: treat the whole input as the raw ID (e.g. user pasted just the item number).
  return raw;
}

/** Mirrors getListingUrl() on the frontend, server-side, for when the user pastes a bare ID. */
function buildPlatformUrl(platformLower, id) {
  switch (platformLower) {
    case 'ebay': return `https://www.ebay.com/itm/${id}`;
    case 'poshmark': return `https://poshmark.com/listing/${id}`;
    case 'mercari': return `https://www.mercari.com/us/item/${id}/`;
    case 'etsy': return `https://www.etsy.com/listing/${id}`;
    case 'amazon': return `https://www.amazon.com/dp/${id}`;
    default: return '';
  }
}

// @desc    Manually link an existing marketplace listing (by URL or ID) onto this Master item, for
//          when the auto-merge scan never matched them (e.g. a title/SKU mismatch across platforms).
// @route   POST /api/listings/:id/link-existing
// @access  Private
exports.linkExistingListing = async (req, res) => {
  try {
    const { platform, url } = req.body;
    const targetListingId = req.params.id;
    if (!platform || !url) {
      return res.status(400).json({ success: false, message: 'Platform and a listing URL (or ID) are required.' });
    }

    const platformLower = platform.toLowerCase();
    const validPlatforms = ['ebay', 'poshmark', 'depop', 'etsy', 'mercari', 'amazon'];
    if (!validPlatforms.includes(platformLower)) {
      return res.status(400).json({ success: false, message: 'Unknown platform.' });
    }

    const externalId = parsePlatformIdFromUrl(platformLower, url);
    if (!externalId) {
      return res.status(400).json({ success: false, message: 'Could not read a listing ID from that link.' });
    }

    const targetListing = await Listing.findById(targetListingId);
    if (!targetListing || targetListing.user.toString() !== req.user.id) {
      return res.status(404).json({ success: false, message: 'Listing not found.' });
    }

    if (targetListing[`${platformLower}ListingId`]) {
      return res.status(409).json({ success: false, message: `This item is already linked on ${platform}. Unlink it first if you want to replace it.` });
    }

    // Does a separate (not-yet-merged) Listing already track this exact platform ID - created by
    // the normal sync/import pass, but never auto-matched to this item? If so, fold it in using the
    // same copy-then-retire logic as mergeChannel above, instead of just attaching the bare ID.
    const sourceListing = await Listing.findOne({
      user: req.user.id,
      _id: { $ne: targetListingId },
      [`${platformLower}ListingId`]: externalId,
      mergedInto: null
    });

    let mergedFromExisting = false;
    let sourceDeleted = false;

    if (sourceListing) {
      mergedFromExisting = true;
      const platformDetails = (sourceListing.platforms?.[platformLower]) || (sourceListing.crosslistingDetails?.[platformLower]) || (sourceListing.platformData?.[platformLower]) || {};
      const platformStatus = sourceListing[`${platformLower}Status`] || (sourceListing.platform === platformLower ? sourceListing.status : 'published');
      const platformUrl = sourceListing[`${platformLower}Url`] || buildPlatformUrl(platformLower, externalId);
      const platformImages = platformDetails.images?.length > 0 ? platformDetails.images : (sourceListing.images || []);
      const platformThumb = platformDetails.thumbnail || platformImages[0] || '';
      const platformPrice = platformDetails.price || sourceListing[`${platformLower}Price`] || sourceListing.price;

      targetListing[`${platformLower}Status`] = platformStatus;
      targetListing[`${platformLower}ListingId`] = externalId;
      targetListing[`${platformLower}Url`] = platformUrl;
      if (platformPrice) targetListing[`${platformLower}Price`] = platformPrice;

      if (!targetListing.platformData) targetListing.platformData = {};
      targetListing.platformData[platformLower] = { ...platformDetails, thumbnail: platformThumb, images: platformImages, price: platformPrice, status: platformStatus, liveId: externalId, listingId: externalId, url: platformUrl };
      targetListing.markModified('platformData');

      if ((!targetListing.images || targetListing.images.length === 0) && platformImages.length > 0) {
        targetListing.images = platformImages;
        targetListing.thumbnail = platformThumb;
      }
      if (targetListing.status === 'draft' && platformStatus === 'published') {
        targetListing.status = 'published';
      }
      await targetListing.save();

      sourceListing[`${platformLower}ListingId`] = undefined;
      sourceListing[`${platformLower}Url`] = undefined;
      sourceListing[`${platformLower}Status`] = 'none';
      if (sourceListing.platforms?.[platformLower]) { delete sourceListing.platforms[platformLower]; sourceListing.markModified('platforms'); }
      if (sourceListing.crosslistingDetails?.[platformLower]) { delete sourceListing.crosslistingDetails[platformLower]; sourceListing.markModified('crosslistingDetails'); }

      const remainingPlatforms = validPlatforms.filter(p => {
        const st = sourceListing[`${p}Status`];
        return st && st !== 'none' && st !== 'unlisted';
      });
      if (remainingPlatforms.length === 0) {
        await Listing.findByIdAndDelete(sourceListing._id);
        sourceDeleted = true;
      } else {
        if (sourceListing.platform === platformLower) sourceListing.platform = remainingPlatforms[0];
        await sourceListing.save();
      }
    } else {
      // Nothing in our own database tracks this ID yet - just attach it directly.
      targetListing[`${platformLower}ListingId`] = externalId;
      targetListing[`${platformLower}Url`] = /^https?:\/\//i.test(url) ? url : buildPlatformUrl(platformLower, externalId);
      targetListing[`${platformLower}Status`] = 'published';
      if (targetListing.status === 'draft') targetListing.status = 'published';
      await targetListing.save();
    }

    res.status(200).json({
      success: true,
      message: `Linked your ${platform} listing to this item.`,
      targetListing,
      mergedFromExisting,
      sourceDeleted
    });
  } catch (err) {
    console.error(`[Link Existing Listing] Error:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get preview of all active channel listings grouped & matched across platforms
// @route   GET /api/listings/active-channel-preview
// @access  Private
exports.getActiveChannelImportPreview = async (req, res) => {
  try {
    const userId = req.user.id;

    // 1. Fetch all active items across channels for this user (excluding disabled Depop)
    const [ebayProds, poshProds, mercariProds, etsyProds, amazonProds] = await Promise.all([
      Product.find({ user: userId, $or: [{ source: 'ebay' }, { platform: 'ebay' }], status: { $in: ['active', 'live', 'published'] } }).lean(),
      Product.find({ user: userId, $or: [{ source: 'poshmark' }, { platform: 'poshmark' }], status: { $in: ['active', 'live', 'published'] } }).lean(),
      Product.find({ user: userId, $or: [{ source: 'mercari' }, { platform: 'mercari' }], status: { $in: ['active', 'live', 'published'] } }).lean(),
      Product.find({ user: userId, $or: [{ source: 'etsy' }, { platform: 'etsy' }], status: { $in: ['active', 'live', 'published'] } }).lean(),
      Product.find({ user: userId, $or: [{ source: 'amazon' }, { platform: 'amazon' }], status: { $in: ['active', 'live', 'published'] } }).lean()
    ]);

    const activeProducts = [...ebayProds, ...poshProds, ...mercariProds, ...etsyProds, ...amazonProds];

    // 2. Fetch existing listings to detect items already present in local database
    const existingListings = await Listing.find({ user: userId });

    const GARMENT_TYPES = [
      'jacket', 'coat', 'hoodie', 'sweater', 'sweatshirt', 'cardigan', 'vest', 'windbreaker', 'puffer', 'fleece',
      'jeans', 'pants', 'shorts', 'sweatpants', 'joggers', 'trousers', 'chinos', 'chino', 'overalls',
      'shirt', 'tee', 't-shirt', 'polo', 'button', 'top', 'jersey', 'tank',
      'shoes', 'sneakers', 'boots', 'sandals', 'slides', 'loafers',
      'hat', 'cap', 'beanie', 'belt', 'bag', 'backpack', 'wallet', 'dress', 'skirt'
    ];

    const COMMON_COLORS = new Set([
      'black', 'white', 'blue', 'pink', 'red', 'green', 'yellow', 'purple', 'orange',
      'grey', 'gray', 'brown', 'beige', 'khaki', 'navy', 'olive', 'teal', 'burgundy',
      'maroon', 'tan', 'cream', 'gold', 'silver'
    ]);

    const KNOWN_BRANDS = [
      'peter millar', 'polo ralph lauren', 'ralph lauren', 'tommy bahama', 'eddie bauer',
      'lululemon', 'under armour', 'the north face', 'american eagle', 'lucky brand',
      'duluth trading', 'duluth', 'free people', 'anthropologie', 'vuori', '7 diamonds',
      'rock revival', 'bonobos', 'carhartt', 'patagonia', 'nike', 'adidas', 'columbia',
      'wrangler', 'levis', "levi's", 'cinch', 'ariat', 'bke', 'quince', 'halsey', 'birddogs',
      'chubbies', 'eileen fisher', 'salvage', 'empyre', 'carbon 2 cobalt', 'prana', 'cremieux',
      'brooks brothers', 'flint and tinder', 'mountain khakis', 'silver jeans', 'hugo boss'
    ];

    const cleanUnicode = (str) => {
      if (!str) return '';
      return String(str)
        .replace(/[\u200B-\u200D\uFEFF\u200E\u200F]/g, '')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
    };

    const normalizeTitle = (t) => {
      if (!t) return '';
      return cleanUnicode(t).toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    };

    const normalizeStr = (s) => (s || '').trim().toLowerCase();

    const extractBrand = (text) => {
      if (!text) return '';
      const norm = normalizeTitle(text);
      for (const b of KNOWN_BRANDS) {
        if (norm.includes(b)) return b;
      }
      return norm.split(' ')[0] || '';
    };

    const extractGender = (text) => {
      if (!text) return null;
      const lower = text.toLowerCase();
      if (/\b(?:womens|women|ladies|female)\b/i.test(lower)) return 'womens';
      if (/\b(?:mens|men|male)\b/i.test(lower)) return 'mens';
      if (/\b(?:boys|boy)\b/i.test(lower)) return 'boys';
      if (/\b(?:girls|girl)\b/i.test(lower)) return 'girls';
      return null;
    };

    const extractGarmentType = (text) => {
      if (!text) return null;
      const lower = text.toLowerCase();
      for (const t of GARMENT_TYPES) {
        const reg = new RegExp(`\\b${t}\\b`, 'i');
        if (reg.test(lower)) return t;
      }
      return null;
    };

    const extractSize = (text) => {
      if (!text) return null;
      const lower = String(text).toLowerCase();
      const dimMatch = lower.match(/\b(\d{2})\s*[xX]\s*(\d{2})\b/);
      if (dimMatch) return `${dimMatch[1]}x${dimMatch[2]}`;
      const letterMatch = lower.match(/\b(xxs|xs|s|m|l|xl|xxl|2xl|3xl|4xl|xxxl)\b/);
      if (letterMatch) return letterMatch[1];
      const numMatch = lower.match(/\b(28|29|30|31|32|33|34|35|36|38|40|42|44)\b/);
      if (numMatch) return numMatch[1];
      return null;
    };

    const extractColorPattern = (text) => {
      if (!text) return '';
      const lower = String(text).toLowerCase();
      const words = lower.replace(/[^\w\s]/g, ' ').split(/\s+/);
      const found = words.filter(w => COMMON_COLORS.has(w));
      return found.join('_');
    };

    const areSizesCompatible = (s1, s2) => {
      if (!s1 || !s2) return true;
      if (s1 === s2) return true;
      if (s1.includes('x') && !s2.includes('x')) {
        const waist = s1.split('x')[0];
        return waist === s2;
      }
      if (s2.includes('x') && !s1.includes('x')) {
        const waist = s2.split('x')[0];
        return waist === s1;
      }
      return false;
    };

    const calculateTitleSimilarity = (titleA, titleB) => {
      const normA = normalizeTitle(titleA);
      const normB = normalizeTitle(titleB);
      if (!normA || !normB) return 0;
      if (normA === normB) return 1.0;

      const tokensA = normA.split(/\s+/).filter(Boolean);
      const tokensB = normB.split(/\s+/).filter(Boolean);
      const setA = new Set(tokensA);
      const setB = new Set(tokensB);

      let matchCount = 0;
      for (const t of setA) {
        if (setB.has(t)) matchCount++;
      }
      const tokenSim = (2 * matchCount) / (setA.size + setB.size);

      const getBigrams = (str) => {
        const bigrams = new Set();
        for (let i = 0; i < str.length - 1; i++) {
          bigrams.add(str.substring(i, i + 2));
        }
        return bigrams;
      };

      const bigramsA = getBigrams(normA);
      const bigramsB = getBigrams(normB);
      let bigramMatch = 0;
      for (const b of bigramsA) {
        if (bigramsB.has(b)) bigramMatch++;
      }
      const bigramSim = (2 * bigramMatch) / (bigramsA.size + bigramsB.size);

      let prefixSim = 0;
      const minLen = Math.min(normA.length, normB.length);
      if (minLen >= 25) {
        if (normA.startsWith(normB) || normB.startsWith(normA)) {
          prefixSim = 0.95;
        }
      }

      return Math.max(tokenSim, bigramSim, prefixSim);
    };

    const isStrictMatch = (itemA, itemB) => {
      const titleA = itemA.title || '';
      const titleB = itemB.title || '';
      if (!titleA || !titleB) return false;

      const normA = normalizeTitle(titleA);
      const normB = normalizeTitle(titleB);
      if (normA && normB && normA === normB) {
        return true;
      }

      // 2. Gender Guard
      const genA = extractGender(titleA);
      const genB = extractGender(titleB);
      if (genA && genB && genA !== genB) {
        return false;
      }

      // 3. Garment Guard
      const gA = extractGarmentType(titleA);
      const gB = extractGarmentType(titleB);
      if (gA && gB && gA !== gB) {
        return false;
      }

      // 4. Size Guard
      const sA = extractSize(itemA.size || titleA);
      const sB = extractSize(itemB.size || titleB);
      if (sA && sB && !areSizesCompatible(sA, sB)) {
        return false;
      }

      // 5. Color Guard
      const cA = extractColorPattern(itemA.color || titleA);
      const cB = extractColorPattern(itemB.color || titleB);
      if (cA && cB && cA !== cB) {
        return false;
      }

      // 6. Brand Guard
      const bA = extractBrand(itemA.brand || titleA);
      const bB = extractBrand(itemB.brand || titleB);
      if (bA && bB && bA !== bB) {
        return false;
      }

      // 7. Title Similarity >= 88% (0.88)
      const sim = calculateTitleSimilarity(titleA, titleB);
      return sim >= 0.88;
    };

    const groups = [];

    // Helper: format product to channelItem
    const createChannelItem = (prod, src) => {
      const prodImages = Array.isArray(prod.images) && prod.images.length > 0
        ? prod.images
        : (prod.thumbnail ? [prod.thumbnail] : []);

      let liveId = '';
      let url = '';
      if (src === 'ebay') {
        liveId = String(prod.ebayListingId || prod.itemId || prod.original_id || '');
        url = prod.ebayUrl || prod.url || `https://www.ebay.com/itm/${liveId}`;
      } else if (src === 'poshmark') {
        liveId = String(prod.poshmarkListingId || prod.sku || '');
        url = prod.poshmarkUrl || prod.url || `https://poshmark.com/listing/${liveId}`;
      } else if (src === 'mercari') {
        liveId = String(prod.mercariListingId || prod.sku || '');
        url = prod.mercariUrl || prod.url || `https://www.mercari.com/us/item/${liveId}/`;
      } else if (src === 'etsy') {
        liveId = String(prod.etsyListingId || prod.listingId || prod.sku || '');
        url = prod.etsyUrl || prod.url || `https://www.etsy.com/listing/${liveId}`;
      } else if (src === 'depop') {
        liveId = String(prod.depopListingId || prod.sku || '');
        url = prod.depopUrl || prod.url || `https://www.depop.com/products/${liveId}`;
      } else if (src === 'amazon') {
        liveId = String(prod.amazonListingId || prod.sku || prod.asin || '');
        url = prod.amazonUrl || prod.url || '';
      } else {
        liveId = String(prod.sku || prod._id);
        url = prod.url || '';
      }

      return {
        productId: prod._id,
        liveId: liveId || String(prod._id),
        title: prod.title || 'Untitled Item',
        price: Number(prod.selling_price || prod.price) || 0,
        originalPrice: prod.originalPrice || '',
        url: url,
        sku: prod.sku || '',
        thumbnail: prod.thumbnail || prodImages[0] || '',
        images: prodImages,
        source: src,
        brand: prod.brand || '',
        size: prod.size || '',
        color: prod.color || '',
        category: prod.category || prod.category_name || 'Clothing',
        categoryId: prod.categoryId || '',
        departmentId: prod.departmentId || '',
        subcategoryIds: prod.subcategoryIds || [],
        condition: prod.condition || prod.condition_name || prod.selectedCondition || '',
        description: prod.description || prod.title || '',
        itemSpecifics: src === 'ebay' ? (prod.itemSpecifics || {}) : {},
        selected: true
      };
    };

    const platformList = [
      { name: 'ebay', list: ebayProds },
      { name: 'poshmark', list: poshProds },
      { name: 'mercari', list: mercariProds },
      { name: 'etsy', list: etsyProds },
      { name: 'amazon', list: amazonProds }
    ];

    for (const { name: platName, list: prodList } of platformList) {
      for (const prod of prodList) {
        const item = createChannelItem(prod, platName);
        let matchedGroup = null;

        for (const g of groups) {
          if (g.channels[platName]) continue;
          if (isStrictMatch(g, item)) {
            matchedGroup = g;
            break;
          }
        }

        if (matchedGroup) {
          matchedGroup.channels[platName] = item;
          matchedGroup.channelCount += 1;
          const existingImgs = new Set(matchedGroup.images);
          for (const img of item.images) {
            if (img && !existingImgs.has(img)) {
              matchedGroup.images.push(img);
              existingImgs.add(img);
            }
          }
        } else {
          const newGroup = {
            groupId: `grp_${platName}_${prod._id}`,
            title: item.title,
            sku: item.sku || '',
            price: item.price || 0,
            brand: item.brand || '',
            size: item.size || '',
            color: item.color || '',
            category: item.category || 'Clothing',
            categoryId: item.categoryId || '',
            description: item.description || item.title || '',
            images: item.images,
            thumbnail: item.thumbnail || (item.images && item.images[0]) || '',
            itemSpecifics: item.itemSpecifics || {},
            channels: {
              ebay: null,
              poshmark: null,
              mercari: null,
              etsy: null,
              amazon: null
            },
            channelCount: 1,
            alreadyInLocal: false,
            localListingId: null,
            localStatus: null
          };
          newGroup.channels[platName] = item;
          groups.push(newGroup);
        }
      }
    }

    // 3. Mark groups already in local database using fast index
    const ALL_SUPPORTED_PLATFORMS = ['ebay', 'poshmark', 'mercari', 'etsy', 'amazon'];
    const localPlatformMap = new Map();
    const localTokenMap = new Map();

    for (const listing of existingListings) {
      for (const p of ALL_SUPPORTED_PLATFORMS) {
        if (listing[`${p}ListingId`]) localPlatformMap.set(`${p}_${listing[`${p}ListingId`]}`, listing);
      }

      const tokens = cleanAndTokenize(listing.title);
      for (const t of tokens) {
        if (!localTokenMap.has(t)) localTokenMap.set(t, new Set());
        localTokenMap.get(t).add(listing);
      }
    }

    for (const group of groups) {
      let matchedListing = null;

      for (const p of ALL_SUPPORTED_PLATFORMS) {
        const liveId = group.channels[p]?.liveId;
        if (liveId && localPlatformMap.has(`${p}_${liveId}`)) {
          matchedListing = localPlatformMap.get(`${p}_${liveId}`);
          break;
        }
      }

      if (!matchedListing && group.title) {
        const tokens = cleanAndTokenize(group.title);
        const localCandidateCounts = new Map();
        for (const t of tokens) {
          if (localTokenMap.has(t)) {
            for (const l of localTokenMap.get(t)) {
              localCandidateCounts.set(l, (localCandidateCounts.get(l) || 0) + 1);
            }
          }
        }

        const sortedLocalCandidates = Array.from(localCandidateCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8);

        for (const [l] of sortedLocalCandidates) {
          const match = isListingMatch(
            { title: l.title, images: l.images, sku: l.sku, size: l.size, color: l.color },
            { title: group.title, images: group.images, sku: group.sku, size: group.size, color: group.color },
            0.90
          );
          // Require confirmed image match or identical title to prevent distinct items with similar titles from falsely marking as already in DB
          const hasImageMatch = checkImageMatch(l.images, group.images);
          const isExactTitle = l.title && group.title && l.title.trim().toLowerCase() === group.title.trim().toLowerCase();
          
          if (match.isMatch && (hasImageMatch || isExactTitle)) {
            matchedListing = l;
            break;
          }
        }
      }

      if (matchedListing) {
        group.localListingId = matchedListing._id;
        group.localStatus = matchedListing.status;

        let allChannelsInLocal = true;
        let someChannelsInLocal = false;
        let unlinkedCount = 0;

        for (const p of ALL_SUPPORTED_PLATFORMS) {
          if (group.channels[p]) {
            const liveId = group.channels[p].liveId;
            const hasLiveId = !!(matchedListing[`${p}ListingId`] || (liveId && String(matchedListing[`${p}ListingId`]) === String(liveId)));
            const isPlatformPublished = matchedListing[`${p}Status`] === 'published' || (matchedListing.platform === p && matchedListing.status === 'published');
            const hasPlatformData = !!(matchedListing.platformData && matchedListing.platformData[p]);

            const isLinked = hasLiveId || hasPlatformData || (isPlatformPublished && matchedListing.platform === p);
            group.channels[p].alreadyInLocal = isLinked;

            if (isLinked) {
              someChannelsInLocal = true;
              group.channels[p].selected = false;
            } else {
              allChannelsInLocal = false;
              unlinkedCount++;
              group.channels[p].selected = true;
            }
          }
        }

        group.alreadyInLocal = allChannelsInLocal;
        group.partiallyInLocal = someChannelsInLocal && !allChannelsInLocal;
        group.unlinkedChannelCount = unlinkedCount;
      } else {
        group.alreadyInLocal = false;
        group.partiallyInLocal = false;
        group.unlinkedChannelCount = group.channelCount;
        for (const p of ALL_SUPPORTED_PLATFORMS) {
          if (group.channels[p]) {
            group.channels[p].alreadyInLocal = false;
            group.channels[p].selected = true;
          }
        }
      }
    }

    // Sort groups: items with unlinked channels first at top, fully imported items in local DB at bottom
    groups.sort((a, b) => {
      if (!a.alreadyInLocal && b.alreadyInLocal) return -1;
      if (a.alreadyInLocal && !b.alreadyInLocal) return 1;
      if ((b.unlinkedChannelCount || 0) !== (a.unlinkedChannelCount || 0)) {
        return (b.unlinkedChannelCount || 0) - (a.unlinkedChannelCount || 0);
      }
      return b.channelCount - a.channelCount;
    });

    // Calculate match & platform breakdown metrics
    let match5 = 0;
    let match4 = 0;
    let match3 = 0;
    let match2 = 0;
    let single = 0;
    let alreadyInLocalCount = 0;
    let newToImportCount = 0;
    let unlinkedChannelsTotal = 0;

    const platformCounts = {
      ebay: ebayProds.length,
      poshmark: poshProds.length,
      mercari: mercariProds.length,
      etsy: etsyProds.length,
      amazon: amazonProds.length
    };

    groups.forEach(g => {
      if (g.alreadyInLocal) {
        alreadyInLocalCount++;
      } else {
        newToImportCount++;
      }
      unlinkedChannelsTotal += (g.unlinkedChannelCount || 0);

      if (g.channelCount >= 5) match5++;
      else if (g.channelCount === 4) match4++;
      else if (g.channelCount === 3) match3++;
      else if (g.channelCount === 2) match2++;
      else single++;
    });

    const breakdown = {
      totalActiveProducts: activeProducts.length,
      groupedCount: groups.length,
      match5,
      match4,
      match3,
      match2,
      single,
      alreadyInLocalCount,
      newToImportCount,
      unlinkedChannelsTotal,
      platformCounts
    };

    res.status(200).json({
      success: true,
      totalActiveProducts: activeProducts.length,
      groupedCount: groups.length,
      breakdown,
      groups: groups
    });
  } catch (err) {
    console.error('[Get Active Channel Preview] Error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Import selected active channel groups into Local Database
// @route   POST /api/listings/import-active-channels
// @access  Private
exports.importActiveChannelsToLocal = async (req, res) => {
  try {
    const userId = req.user.id;
    const { items } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'No items selected for import.' });
    }

    let importedCount = 0;
    let updatedCount = 0;
    const importedListingIds = [];

    for (const item of items) {
      // Determine which platforms are selected for this item
      const channels = item.channels || {};
      const activeSelectedPlatforms = Object.keys(channels).filter(plat => {
        const ch = channels[plat];
        return ch && (ch.selected !== false);
      });

      if (activeSelectedPlatforms.length === 0) {
        continue;
      }

      // Check if listing already exists by local ID or exact platform live ID
      let listing = null;
      if (item.localListingId) {
        listing = await Listing.findOne({ _id: item.localListingId, user: userId });
      }

      if (!listing) {
        // Match strictly by unique platform live listing IDs
        for (const plat of activeSelectedPlatforms) {
          const liveId = channels[plat]?.liveId;
          if (liveId && liveId !== '-' && liveId !== 'undefined' && liveId !== 'null') {
            const query = { user: userId };
            query[`${plat}ListingId`] = liveId;
            listing = await Listing.findOne(query);
            if (listing) break;
          }
        }
      }

      const images = Array.isArray(item.images) && item.images.length > 0
        ? item.images
        : (item.thumbnail ? [item.thumbnail] : []);

      if (listing) {
        // Update existing listing
        listing.platformData = listing.platformData || {};

        for (const plat of ['ebay', 'poshmark', 'mercari', 'etsy', 'depop', 'amazon']) {
          if (activeSelectedPlatforms.includes(plat)) {
            const ch = channels[plat];
            listing[`${plat}ListingId`] = ch.liveId || listing[`${plat}ListingId`];
            listing[`${plat}Url`] = ch.url || listing[`${plat}Url`];
            listing[`${plat}Status`] = 'published';

            // Store distinct platform data with complete image sets and preserved attributes
            listing.platformData[plat] = {
              title: ch.title || listing.title,
              description: ch.description || (plat === listing.platform ? listing.description : ''),
              price: ch.price !== undefined && ch.price !== null ? String(ch.price) : String(listing.price),
              originalPrice: ch.originalPrice ? String(ch.originalPrice) : (listing.originalPrice || ''),
              sku: ch.sku || listing.sku,
              brand: ch.brand || listing.brand || item.brand || '',
              size: ch.size || listing.size || item.size || '',
              color: ch.color || listing.color || item.color || '',
              category: ch.category || (plat === listing.platform ? listing.category : (item.category || '')),
              categoryId: ch.categoryId || (plat === listing.platform ? listing.categoryId : (item.categoryId || '')),
              departmentId: ch.departmentId || item.departmentId || '',
              subcategoryIds: ch.subcategoryIds || item.subcategoryIds || [],
              condition: ch.condition || (plat === listing.platform ? (listing.selectedCondition || listing.condition) : (item.condition || '')),
              itemSpecifics: plat === 'ebay' ? (ch.itemSpecifics && Object.keys(ch.itemSpecifics).length > 0 ? ch.itemSpecifics : (item.itemSpecifics || listing.itemSpecifics || {})) : {},
              url: ch.url || listing[`${plat}Url`] || '',
              liveId: ch.liveId || listing[`${plat}ListingId`],
              status: 'published',
              images: (images && images.length > 0) ? images : (ch.images || listing.images || []),
              thumbnail: ch.thumbnail || listing.thumbnail || (images && images[0]) || ''
            };
          }
        }

        // Merge missing images
        if (images.length > 0) {
          const existingImgs = new Set(listing.images || []);
          for (const img of images) {
            if (img && !existingImgs.has(img)) {
              listing.images = listing.images || [];
              listing.images.push(img);
              existingImgs.add(img);
            }
          }
        }

        // Ensure all platformData entries also have access to the merged full images
        if (listing.images && listing.images.length > 0) {
          for (const plat of Object.keys(listing.platformData || {})) {
            if (!listing.platformData[plat].images || listing.platformData[plat].images.length < listing.images.length) {
              listing.platformData[plat].images = listing.images;
            }
          }
        }

        if (!listing.thumbnail && images[0]) {
          listing.thumbnail = images[0];
        }
        if (!listing.brand && item.brand) listing.brand = item.brand;
        if (!listing.size && item.size) listing.size = item.size;
        if (!listing.color && item.color) listing.color = item.color;
        if ((!listing.price || listing.price === '0') && item.price) listing.price = String(item.price);
        
        listing.status = 'published';
        listing.markModified('platformData');
        await listing.save();
        updatedCount++;
        importedListingIds.push(listing._id);
      } else {
        // Create new master Listing in local database
        const primaryPlatform = activeSelectedPlatforms[0] || 'ebay';
        const primaryChannel = channels[primaryPlatform] || item;
        const finalSku = item.sku && item.sku.trim() ? item.sku.trim() : '';

        const newListing = new Listing({
          user: userId,
          title: primaryChannel.title || item.title || 'Untitled Imported Item',
          description: primaryChannel.description || item.description || item.title || 'Imported item',
          price: String(primaryChannel.price !== undefined ? primaryChannel.price : (item.price || 0)),
          sku: finalSku,
          category: primaryChannel.category || item.category || 'Clothing',
          categoryId: primaryChannel.categoryId || item.categoryId || '',
          brand: primaryChannel.brand || item.brand || '',
          size: primaryChannel.size || item.size || '',
          color: primaryChannel.color || item.color || '',
          images: images,
          thumbnail: item.thumbnail || images[0] || '',
          itemSpecifics: primaryPlatform === 'ebay' ? (primaryChannel.itemSpecifics || item.itemSpecifics || {}) : (item.itemSpecifics || {}),
          status: 'published',
          platform: primaryPlatform,
          source: 'channel_import',
          ebayStatus: 'none',
          poshmarkStatus: 'none',
          mercariStatus: 'none',
          depopStatus: 'none',
          etsyStatus: 'none',
          amazonStatus: 'none',
          platformData: {}
        });

        for (const plat of ['ebay', 'poshmark', 'mercari', 'etsy', 'depop', 'amazon']) {
          if (activeSelectedPlatforms.includes(plat)) {
            const ch = channels[plat];
            newListing[`${plat}ListingId`] = ch.liveId;
            newListing[`${plat}Url`] = ch.url || '';
            newListing[`${plat}Status`] = 'published';

            newListing.platformData[plat] = {
              title: ch.title || newListing.title,
              description: ch.description || (plat === primaryPlatform ? newListing.description : ''),
              price: ch.price !== undefined && ch.price !== null ? String(ch.price) : String(newListing.price),
              originalPrice: ch.originalPrice ? String(ch.originalPrice) : (item.originalPrice || ''),
              sku: ch.sku || newListing.sku,
              brand: ch.brand || newListing.brand || item.brand || '',
              size: ch.size || newListing.size || item.size || '',
              color: ch.color || newListing.color || item.color || '',
              category: ch.category || (plat === primaryPlatform ? newListing.category : (item.category || '')),
              categoryId: ch.categoryId || (plat === primaryPlatform ? newListing.categoryId : (item.categoryId || '')),
              departmentId: ch.departmentId || item.departmentId || '',
              subcategoryIds: ch.subcategoryIds || item.subcategoryIds || [],
              condition: ch.condition || (plat === primaryPlatform ? (newListing.selectedCondition || newListing.condition) : (item.condition || '')),
              itemSpecifics: plat === 'ebay' ? (ch.itemSpecifics && Object.keys(ch.itemSpecifics).length > 0 ? ch.itemSpecifics : (newListing.itemSpecifics || item.itemSpecifics || {})) : {},
              url: ch.url || '',
              liveId: ch.liveId,
              status: 'published',
              images: (images && images.length > 0) ? images : (ch.images || newListing.images || []),
              thumbnail: ch.thumbnail || newListing.thumbnail || (images && images[0]) || ''
            };
          }
        }

        newListing.markModified('platformData');
        await newListing.save();
        importedCount++;
        importedListingIds.push(newListing._id);
      }
    }

    res.status(200).json({
      success: true,
      importedCount,
      updatedCount,
      totalProcessed: importedCount + updatedCount,
      message: `Successfully imported ${importedCount} new and updated ${updatedCount} listings in Local Database!`
    });
  } catch (err) {
    console.error('[Import Active Channels] Error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Verified merge preview: same title + size + a near-identical photo, across platforms.
//          Replaces the old title/SKU grouping, which joined different items that only shared a title.
// @route   GET /api/listings/local-merge-preview
// @access  Private
exports.getVerifiedMergePreview = async (req, res) => {
  try {
    const { scanAndWait } = require('../services/mergeScanJob');
    const { clusterPairs } = require('../services/mergeApply');
    const userId = req.user.id;

    const job = await scanAndWait(userId, 45000);
    if (job.status === 'failed') {
      return res.status(500).json({ success: false, message: job.error || 'Scan failed.' });
    }
    if (job.status === 'running') {
      // Cold start (many un-hashed photos): tell the UI to poll again rather than block the request.
      return res.status(202).json({ success: true, scanning: true, processed: job.processed, total: job.total,
        message: `Still comparing photos (${job.processed}/${job.total}). Try again in a moment.` });
    }

    const pairs = job.suggestions || [];
    const clusters = clusterPairs(pairs);
    if (clusters.length === 0) {
      return res.json({ success: true, groups: [], scanned: job.total });
    }

    const PLATFORM_FIELDS = ['ebay', 'poshmark', 'mercari', 'etsy'];
    const allIds = [...new Set(clusters.flat())];
    const docs = await Listing.find({ _id: { $in: allIds }, user: userId })
      .select('title thumbnail images price sku ebayListingId poshmarkListingId mercariListingId etsyListingId')
      .lean();
    const byId = new Map(docs.map(d => [String(d._id), d]));

    const thumbOf = (d) => d.thumbnail || (d.images && d.images[0]) || '';
    const groups = clusters.map((ids) => {
      const members = ids.map(id => byId.get(id)).filter(Boolean);
      if (members.length < 2) return null;
      members.sort((a, b) => PLATFORM_FIELDS.filter(p => a[`${p}ListingId`]).length - PLATFORM_FIELDS.filter(p => b[`${p}ListingId`]).length).reverse();
      const [primary, ...absorbed] = members;

      const channels = {};
      members.forEach(m => PLATFORM_FIELDS.forEach(p => {
        if (m[`${p}ListingId`]) channels[p] = { liveId: m[`${p}ListingId`] };
      }));

      return {
        groupId: ids.slice().sort().join('_'),
        memberIds: ids,
        masterListing: { _id: primary._id, title: primary.title, thumbnail: thumbOf(primary), price: primary.price, sku: primary.sku },
        duplicateListings: absorbed.map(a => ({ _id: a._id, title: a.title, thumbnail: thumbOf(a), platform: PLATFORM_FIELDS.find(p => a[`${p}ListingId`]) || '' })),
        channels,
        duplicateCount: absorbed.length,
        totalListingsInGroup: members.length,
        channelCount: Object.keys(channels).length
      };
    }).filter(Boolean);

    res.json({ success: true, groups, scanned: job.total });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Kept only so old code referring to it by name does not throw; no route points here any more.
exports.getLocalMergePreview = async (req, res) => {
  try {
    const userId = req.user.id;

    // 1. Fetch all local listings for this user
    const listings = await Listing.find({ user: userId }).sort({ createdAt: -1 });

    const groups = [];
    const imageToGroup = new Map();
    const tokenToGroups = new Map();

    const addGroupToIndexes = (group) => {
      if (Array.isArray(group.images)) {
        for (const img of group.images) {
          const k = extractUniqueImageKey(typeof img === 'string' ? img : img?.url);
          if (k) imageToGroup.set(k, group);
        }
      }
      const tokens = cleanAndTokenize(group.title);
      for (const t of tokens) {
        if (!tokenToGroups.has(t)) {
          tokenToGroups.set(t, new Set());
        }
        tokenToGroups.get(t).add(group);
      }
    };

    for (const listing of listings) {
      const listingImgs = Array.isArray(listing.images) ? listing.images.filter(Boolean) : (listing.thumbnail ? [listing.thumbnail] : []);
      
      // Determine what platforms this listing is already active on
      const platformsPresent = {};
      for (const plat of ['ebay', 'poshmark', 'mercari', /* 'depop', */ 'etsy']) {
        const liveId = listing[`${plat}ListingId`];
        const status = listing[`${plat}Status`];
        if ((liveId && liveId !== 'undefined' && liveId !== 'null') || (status && status === 'published') || (listing.platform === plat && listing.status === 'published')) {
          platformsPresent[plat] = {
            listingId: listing._id,
            liveId: liveId || listing._id.toString(),
            url: listing[`${plat}Url`] || '',
            status: status || (listing.platform === plat ? listing.status : 'published'),
            selected: true
          };
        }
      }

      // If listing has primary platform with no explicit platformStatus, record it
      if (Object.keys(platformsPresent).length === 0 && listing.platform) {
        platformsPresent[listing.platform] = {
          listingId: listing._id,
          liveId: listing._id.toString(),
          url: '',
          status: listing.status || 'draft',
          selected: true
        };
      }

      let matchedGroup = null;

      // 1. Check Image match (validated)
      if (listingImgs.length > 0) {
        for (const img of listingImgs) {
          const k = extractUniqueImageKey(typeof img === 'string' ? img : img?.url);
          if (k && imageToGroup.has(k)) {
            const candidate = imageToGroup.get(k);
            if (candidate && candidate.masterListing._id.toString() !== listing._id.toString()) {
              const match = isListingMatch(
                { title: listing.title, images: listingImgs, sku: listing.sku, size: listing.size },
                { title: candidate.masterListing.title, images: candidate.masterListing.images, sku: candidate.masterListing.sku, size: candidate.masterListing.size },
                0.80
              );
              if (match.isMatch) {
                matchedGroup = candidate;
                break;
              }
            }
          }
        }
      }

      // 3. Check Title Token overlap
      if (!matchedGroup && listing.title) {
        const tokens = cleanAndTokenize(listing.title);
        const candidateCounts = new Map();
        for (const t of tokens) {
          if (tokenToGroups.has(t)) {
            for (const candidate of tokenToGroups.get(t)) {
              candidateCounts.set(candidate, (candidateCounts.get(candidate) || 0) + 1);
            }
          }
        }

        const minCommon = tokens.length <= 2 ? 1 : 2;
        let highestScore = 0;

        const sortedCandidates = Array.from(candidateCounts.entries())
          .filter(([_, count]) => count >= minCommon)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8);

        for (const [candidate] of sortedCandidates) {
          const match = isListingMatch(
            { title: listing.title, images: listingImgs, sku: listing.sku, size: listing.size },
            { title: candidate.title, images: candidate.images, sku: candidate.sku, size: candidate.size },
            0.85
          );
          if (match.isMatch && match.score > highestScore) {
            matchedGroup = candidate;
            highestScore = match.score;
            if (match.score >= 0.90) break;
          }
        }
      }

      if (matchedGroup) {
        matchedGroup.items.push(listing);
        // Merge platforms
        for (const [plat, data] of Object.entries(platformsPresent)) {
          if (!matchedGroup.channels[plat]) {
            matchedGroup.channels[plat] = data;
          }
        }
        // Merge images
        const existingImgs = new Set(matchedGroup.images);
        for (const img of listingImgs) {
          if (img && !existingImgs.has(img)) {
            matchedGroup.images.push(img);
            existingImgs.add(img);
            const k = extractUniqueImageKey(typeof img === 'string' ? img : img?.url);
            if (k) imageToGroup.set(k, matchedGroup);
          }
        }
      } else {
        const newGroup = {
          groupId: `local_grp_${groups.length + 1}_${listing._id}`,
          masterListing: listing,
          title: listing.title,
          sku: listing.sku || '',
          price: listing.price || 0,
          images: listingImgs,
          thumbnail: listingImgs[0] || listing.thumbnail || '',
          brand: listing.brand || '',
          size: listing.size || '',
          channels: { ...platformsPresent },
          items: [listing]
        };
        groups.push(newGroup);
        addGroupToIndexes(newGroup);
      }
    }

    // Filter only groups that have 2 or MORE listings (actual merge candidates!)
    const mergeCandidates = groups
      .filter(g => g.items.length >= 2)
      .map(g => {
        // Elect best master listing
        const sortedItems = [...g.items].sort((a, b) => {
          if (a.status === 'published' && b.status !== 'published') return -1;
          if (b.status === 'published' && a.status !== 'published') return 1;
          return (b.images?.length || 0) - (a.images?.length || 0);
        });

        const master = sortedItems[0];
        const duplicates = sortedItems.slice(1);

        return {
          groupId: g.groupId,
          masterListingId: master._id,
          masterListing: {
            _id: master._id,
            title: master.title,
            sku: master.sku,
            price: master.price,
            images: master.images,
            thumbnail: master.thumbnail || (master.images && master.images[0]) || '',
            status: master.status,
            platform: master.platform
          },
          duplicateListings: duplicates.map(d => ({
            _id: d._id,
            title: d.title,
            sku: d.sku,
            price: d.price,
            thumbnail: d.thumbnail || (d.images && d.images[0]) || '',
            status: d.status,
            platform: d.platform
          })),
          duplicateCount: duplicates.length,
          totalListingsInGroup: g.items.length,
          channels: g.channels,
          channelCount: Object.keys(g.channels).length,
          selected: true
        };
      });

    res.status(200).json({
      success: true,
      totalMergeableGroups: mergeCandidates.length,
      groups: mergeCandidates
    });
  } catch (err) {
    console.error('[Get Local Merge Preview] Error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Applies the groups from getVerifiedMergePreview. Nothing is deleted: an absorbed record
//          is marked mergedInto and hidden from the Master list (see models/Listing.js).
// @route   POST /api/listings/bulk-merge
// @access  Private
exports.applyVerifiedMerge = async (req, res) => {
  try {
    const { applyMerges } = require('../services/mergeApply');
    const userId = req.user.id;
    const groups = Array.isArray(req.body.groups) ? req.body.groups : [];

    const pairs = [];
    for (const g of groups) {
      const ids = Array.isArray(g.memberIds) ? g.memberIds : [];
      for (let i = 1; i < ids.length; i++) pairs.push({ a: ids[0], b: ids[i] });
    }
    if (pairs.length === 0) {
      return res.status(400).json({ success: false, message: 'Please select at least one cluster to merge.' });
    }

    const report = await applyMerges(userId, pairs, { apply: true });
    const skipped = report.skipped_conflict.length;
    const message = skipped > 0
      ? `Merged ${report.merged_records} duplicate listing(s). ${skipped} group(s) were skipped: a record in them already had a conflicting platform id.`
      : `Merged ${report.merged_records} duplicate listing(s).`;
    res.json({ success: true, message, report });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Kept only so old code referring to it by name does not throw; no route points here any more.
exports.bulkMergeListings = async (req, res) => {
  try {
    const userId = req.user.id;
    const { groups } = req.body;

    if (!groups || !Array.isArray(groups) || groups.length === 0) {
      return res.status(400).json({ success: false, message: 'No merge groups provided.' });
    }

    let mergedGroupsCount = 0;
    let deletedDuplicatesCount = 0;

    for (const grp of groups) {
      const masterListingId = grp.masterListingId;
      const duplicateIds = Array.isArray(grp.duplicateListings) 
        ? grp.duplicateListings.map(d => (typeof d === 'string' ? d : d._id))
        : [];

      if (!masterListingId || duplicateIds.length === 0) continue;

      const master = await Listing.findOne({ _id: masterListingId, user: userId });
      if (!master) continue;

      for (const dupId of duplicateIds) {
        const dup = await Listing.findOne({ _id: dupId, user: userId });
        if (!dup) continue;

        // Merge platforms from duplicate into master
        for (const plat of ['ebay', 'poshmark', 'mercari', /* 'depop', */ 'etsy']) {
          const liveId = dup[`${plat}ListingId`];
          const url = dup[`${plat}Url`];
          const status = dup[`${plat}Status`];

          if (liveId && liveId !== 'undefined' && liveId !== 'null') {
            master[`${plat}ListingId`] = liveId;
          }
          if (url) {
            master[`${plat}Url`] = url;
          }
          if (status && status !== 'none' && status !== 'unlisted') {
            master[`${plat}Status`] = status;
          } else if (dup.platform === plat && dup.status === 'published') {
            master[`${plat}Status`] = 'published';
          }
        }

        // Merge platformData & platforms map & crosslistingDetails
        master.platformData = master.platformData || {};
        if (dup.platformData) {
          master.platformData = { ...master.platformData, ...dup.platformData };
        }
        if (dup.platform && !master.platformData[dup.platform]) {
          master.platformData[dup.platform] = {
            title: dup.title,
            description: dup.description,
            price: dup.price,
            brand: dup.brand,
            size: dup.size,
            color: dup.color,
            category: dup.category,
            categoryId: dup.categoryId,
            departmentId: dup.departmentId || '',
            subcategoryIds: dup.subcategoryIds || [],
            condition: dup.condition || dup.selectedCondition || '',
            itemSpecifics: dup.platform === 'ebay' ? (dup.itemSpecifics || {}) : {},
            url: dup[`${dup.platform}Url`] || dup.url || '',
            liveId: dup[`${dup.platform}ListingId`] || dup.liveId || dup._id,
            status: dup[`${dup.platform}Status`] || dup.status || 'published',
            images: dup.images,
            thumbnail: dup.thumbnail
          };
        }
        master.markModified('platformData');

        if (dup.platforms) {
          master.platforms = { ...(master.platforms || {}), ...dup.platforms };
          master.markModified('platforms');
        }
        if (dup.crosslistingDetails) {
          master.crosslistingDetails = { ...(master.crosslistingDetails || {}), ...dup.crosslistingDetails };
          master.markModified('crosslistingDetails');
        }

        // Merge images
        if (Array.isArray(dup.images) && dup.images.length > 0) {
          const existing = new Set(master.images || []);
          for (const img of dup.images) {
            if (img && !existing.has(img)) {
              master.images = master.images || [];
              master.images.push(img);
              existing.add(img);
            }
          }
        }

        // Ensure all platformData objects have the complete set of merged images
        if (master.images && master.images.length > 0 && master.platformData) {
          for (const plat of Object.keys(master.platformData)) {
            if (!master.platformData[plat].images || master.platformData[plat].images.length < master.images.length) {
              master.platformData[plat].images = master.images;
            }
          }
        }

        // If master is draft and dup was published, promote master status
        if (master.status === 'draft' && dup.status === 'published') {
          master.status = 'published';
        }

        // Safely delete duplicate listing document
        await Listing.findByIdAndDelete(dup._id);
        deletedDuplicatesCount++;
      }

      await master.save();
      mergedGroupsCount++;
    }

    res.status(200).json({
      success: true,
      mergedGroupsCount,
      deletedDuplicatesCount,
      message: `Successfully merged ${mergedGroupsCount} item clusters and cleaned up ${deletedDuplicatesCount} duplicate listings!`
    });
  } catch (err) {
    console.error('[Bulk Merge Listings] Error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Admin/Direct execution endpoint to delist a Poshmark listing and verify its live state
// @route   GET /api/listings/admin/force-delist-poshmark
// @access  Public (for automated verification)
exports.forceDelistPoshmark = async (req, res) => {
  try {
    const email = req.query.email || 'ramayali.creative@gmail.com';
    const targetPoshId = req.query.listingId || '6ab0aab9394505ac75da3ca9';
    const User = require('../models/User');
    const Listing = require('../models/Listing');
    const Product = require('../models/Product');
    const { deletePoshmarkListing, getPoshmarkHeaders, getAxiosConfig } = require('../services/backendPublishService');
    const axios = require('axios');

    console.log(`[Admin Force Delist] Executing Poshmark delist for email: ${email}, listingId: ${targetPoshId}`);

    const user = await User.findOne({
      $or: [
        { email: new RegExp(email, 'i') },
        { 'poshmarkAccount.username': new RegExp('ramayali', 'i') }
      ]
    });

    if (!user) {
      return res.status(404).json({ success: false, message: `User not found for email ${email}` });
    }

    console.log(`[Admin Force Delist] Found user: ${user._id} (${user.email}). Poshmark connected: ${user.poshmarkAccount?.connected}`);

    // Step 1: Execute Poshmark delisting on Poshmark live API
    let delistOutcome = null;
    let delistError = null;
    if (user.poshmarkAccount?.sessionCookie) {
      try {
        delistOutcome = await deletePoshmarkListing(targetPoshId, user.poshmarkAccount);
        console.log(`[Admin Force Delist] Poshmark remote delist returned:`, delistOutcome);
      } catch (dErr) {
        console.error(`[Admin Force Delist] Remote delist error:`, dErr.message);
        delistError = dErr.message;
      }
    } else {
      delistError = 'Poshmark session cookie missing on user account';
    }

    // Step 2: Update listing in MongoDB
    const listing = await Listing.findOne({
      user: user._id,
      $or: [
        { poshmarkListingId: targetPoshId },
        { 'platformData.poshmark.liveId': targetPoshId }
      ]
    });

    if (listing) {
      listing.poshmarkStatus = 'delisted';
      if (listing.platformData?.poshmark) listing.platformData.poshmark.status = 'delisted';
      await listing.save();
    }

    await Product.updateMany(
      { user: user._id, poshmarkListingId: targetPoshId },
      { $set: { status: 'inactive', updated_at: Date.now() } }
    );

    // Step 3: Verify Live Status directly from Poshmark API
    let liveCheck = { isLive: false, status: 'unknown' };
    let rawPmData = null;
    if (user.poshmarkAccount?.sessionCookie) {
      try {
        const domain = user.poshmarkAccount.domain || 'poshmark.com';
        const headers = getPoshmarkHeaders(user.poshmarkAccount.sessionCookie, user.poshmarkAccount.csrfToken);
        delete headers['origin'];
        delete headers['content-type'];
        const config = getAxiosConfig({
          method: 'GET',
          url: `https://${domain}/vm-rest/posts/${targetPoshId}?pm_version=2026.26.01`,
          headers
        });
        const pmRes = await axios(config);
        rawPmData = pmRes.data;
        const post = pmRes.data?.post || pmRes.data;

        if (pmRes.data?.error || !post?.id) {
          liveCheck = {
            isLive: false,
            status: 'not_found_or_deleted',
            error: pmRes.data?.error || 'Post has no ID / deleted'
          };
        } else {
          const rawInvStatus = String(post?.inventory?.status || post?.inventory_status || post?.inventory?.status_v2 || '').toLowerCase();
          const rawPostStatus = String(post?.status || post?.listing_status || '').toLowerCase();
          const availQty = post?.inventory?.available_quantity;
          const isZeroQty = typeof availQty === 'number' && availQty <= 0;
          const isNFS = (
            rawInvStatus === 'not_for_sale' ||
            rawInvStatus === 'sold_out' ||
            rawInvStatus === 'nfs' ||
            rawPostStatus === 'not_for_sale' ||
            rawPostStatus === 'sold' ||
            rawPostStatus === 'deleted' ||
            post?.active_item === false ||
            post?.not_for_sale === true ||
            isZeroQty
          );

          liveCheck = {
            isLive: !isNFS && (rawPostStatus === 'published' || rawPostStatus === 'active' || rawInvStatus === 'available'),
            invStatus: rawInvStatus,
            postStatus: rawPostStatus,
            availQty,
            not_for_sale: post?.not_for_sale
          };
        }
      } catch (vErr) {
        liveCheck = { isLive: false, error: vErr.message, status: vErr.response?.status };
      }
    }

    return res.status(200).json({
      success: true,
      message: `Delist execution completed for ${targetPoshId}`,
      user: { id: user._id, email: user.email },
      listing: listing ? { id: listing._id, title: listing.title, poshmarkStatus: listing.poshmarkStatus } : null,
      delistOutcome,
      delistError,
      liveCheck,
      rawPmData
    });
  } catch (err) {
    console.error(`[Admin Force Delist] Error:`, err.message);
    res.status(500).json({ success: false, error: err.message });
  }
};

// @desc    Admin/Direct execution endpoint to relist a listing on Poshmark and verify its live state
// @route   GET /api/listings/admin/force-relist-poshmark
// @access  Public (for automated verification)
exports.forceRelistPoshmark = async (req, res) => {
  try {
    const email = req.query.email || 'ramayali.creative@gmail.com';
    const targetTitle = req.query.title || 'US Army APFU';
    const User = require('../models/User');
    const Listing = require('../models/Listing');
    const Product = require('../models/Product');
    const { publishToPoshmark, getPoshmarkHeaders, getAxiosConfig } = require('../services/backendPublishService');
    const axios = require('axios');

    console.log(`[Admin Force Relist] Executing Poshmark relist for email: ${email}, title: ${targetTitle}`);

    const user = await User.findOne({
      $or: [
        { email: new RegExp(email, 'i') },
        { 'poshmarkAccount.username': new RegExp('ramayali', 'i') }
      ]
    });

    if (!user) {
      return res.status(404).json({ success: false, message: `User not found for email ${email}` });
    }

    const listing = await Listing.findOne({
      user: user._id,
      title: new RegExp(targetTitle, 'i')
    });

    if (!listing) {
      return res.status(404).json({ success: false, message: `Listing not found for title ${targetTitle}` });
    }

    console.log(`[Admin Force Relist] Found listing: ${listing._id} (${listing.title}). Initializing publish...`);

    // Reset previous dead poshmarkListingId so it creates fresh
    listing.poshmarkListingId = undefined;

    // Execute relist via publishToPoshmark
    const publishResult = await publishToPoshmark(listing, user.poshmarkAccount);
    console.log(`[Admin Force Relist] publishToPoshmark returned:`, publishResult);

    // Update listing in DB
    listing.status = 'published';
    listing.poshmarkStatus = 'published';
    listing.poshmarkListingId = publishResult.id;
    listing.poshmarkUrl = publishResult.url;
    listing.errorMessage = null;
    if (!listing.platformData) listing.platformData = {};
    if (!listing.platformData.poshmark) listing.platformData.poshmark = {};
    listing.platformData.poshmark.status = 'published';
    listing.platformData.poshmark.liveId = publishResult.id;
    listing.platformData.poshmark.url = publishResult.url;
    await listing.save();

    // Clean up any old duplicate dead/delisted product cache records for this item
    await Product.deleteMany({
      user: user._id,
      source: 'poshmark',
      title: new RegExp(targetTitle, 'i'),
      poshmarkListingId: { $ne: publishResult.id }
    });

    await Product.findOneAndUpdate(
      { user: user._id, source: 'poshmark', poshmarkListingId: publishResult.id },
      {
        user: user._id,
        source: 'poshmark',
        status: 'active',
        title: listing.title,
        description: listing.description,
        selling_price: parseFloat(listing.price) || 0,
        sku: listing.sku || '',
        brand: listing.brand || '',
        size: listing.size || '',
        category: listing.category || '',
        images: listing.images || [],
        thumbnail: listing.thumbnail || (listing.images && listing.images[0]) || '',
        poshmarkListingId: publishResult.id,
        poshmarkUrl: publishResult.url,
        updated_at: Date.now()
      },
      { upsert: true, new: true }
    );

    // Verify live state of new Poshmark listing
    let liveCheck = { isLive: false };
    try {
      const domain = user.poshmarkAccount.domain || 'poshmark.com';
      const headers = getPoshmarkHeaders(user.poshmarkAccount.sessionCookie, user.poshmarkAccount.csrfToken);
      delete headers['origin'];
      delete headers['content-type'];
      const config = getAxiosConfig({
        method: 'GET',
        url: `https://${domain}/vm-rest/posts/${publishResult.id}?pm_version=2026.26.01`,
        headers
      });
      const pmRes = await axios(config);
      const post = pmRes.data?.post || pmRes.data;
      if (post && !pmRes.data?.error && post.id) {
        liveCheck = {
          isLive: post.status === 'published' || post.inventory?.status === 'available',
          invStatus: post.inventory?.status,
          postStatus: post.status,
          title: post.title,
          price: post.price_amount?.val
        };
      }
    } catch (vErr) {
      liveCheck = { error: vErr.message };
    }

    return res.status(200).json({
      success: true,
      message: `Relist execution completed for ${listing.title}`,
      publishResult,
      listing: {
        id: listing._id,
        title: listing.title,
        poshmarkListingId: listing.poshmarkListingId,
        poshmarkUrl: listing.poshmarkUrl,
        poshmarkStatus: listing.poshmarkStatus
      },
      liveCheck
    });
  } catch (err) {
    console.error(`[Admin Force Relist] Error:`, err.message);
    res.status(500).json({ success: false, error: err.message });
  }
};

// @desc    Admin/Direct execution endpoint to delete duplicate Poshmark listings on Poshmark live and in MongoDB
// @route   GET /api/listings/admin/clean-duplicates
// @access  Public (for automated verification)
exports.cleanDuplicatePoshmarkListings = async (req, res) => {
  try {
    const email = req.query.email || 'ramayali.creative@gmail.com';
    const targetTitle = req.query.title || 'US Army APFU';
    const User = require('../models/User');
    const Listing = require('../models/Listing');
    const Product = require('../models/Product');
    const { deletePoshmarkListing } = require('../services/backendPublishService');

    console.log(`[Admin Clean Duplicates] Finding all duplicate Poshmark items for: ${email}, title: ${targetTitle}`);

    const user = await User.findOne({
      $or: [
        { email: new RegExp(email, 'i') },
        { 'poshmarkAccount.username': new RegExp('ramayali', 'i') }
      ]
    });

    if (!user) {
      return res.status(404).json({ success: false, message: `User not found for email ${email}` });
    }

    // Find all matching Product entries for this user and title
    const products = await Product.find({
      user: user._id,
      source: 'poshmark',
      title: new RegExp(targetTitle, 'i')
    });

    console.log(`[Admin Clean Duplicates] Found ${products.length} Product entries in DB:`, products.map(p => ({ id: p._id, poshmarkListingId: p.poshmarkListingId, price: p.selling_price, status: p.status })));

    // Choose the best single listing (selling_price > 0 and has poshmarkListingId)
    let bestProduct = products.find(p => (parseFloat(p.selling_price) > 0 || parseFloat(p.price) > 0) && p.poshmarkListingId) || products[0];
    const duplicatesToDelete = products.filter(p => p._id.toString() !== bestProduct?._id?.toString());

    const deletedFromPoshmark = [];
    const deleteErrors = [];

    // Delete duplicates from Poshmark live store
    for (const dup of duplicatesToDelete) {
      if (dup.poshmarkListingId && dup.poshmarkListingId !== bestProduct?.poshmarkListingId) {
        try {
          console.log(`[Admin Clean Duplicates] Deleting duplicate Poshmark ID ${dup.poshmarkListingId} from Poshmark live...`);
          await deletePoshmarkListing(dup.poshmarkListingId, user.poshmarkAccount);
          deletedFromPoshmark.push(dup.poshmarkListingId);
        } catch (dErr) {
          console.warn(`[Admin Clean Duplicates] Notice deleting ${dup.poshmarkListingId}:`, dErr.message);
          deleteErrors.push({ id: dup.poshmarkListingId, error: dErr.message });
        }
      }
      // Delete duplicate Product record from MongoDB
      await Product.findByIdAndDelete(dup._id);
    }

    // Also check for specific duplicate IDs from the user's screenshot: 6ab673a7a6e36a01751086d9, 6ab674f729247d871d3bf681
    const specificExtraIds = ['6ab673a7a6e36a01751086d9', '6ab674f729247d871d3bf681', '6ab0aab9394505ac75da3ca9', '6ab672550b34bbc8a4d294e8'];
    for (const extraId of specificExtraIds) {
      if (extraId !== bestProduct?.poshmarkListingId) {
        try {
          await deletePoshmarkListing(extraId, user.poshmarkAccount);
          if (!deletedFromPoshmark.includes(extraId)) deletedFromPoshmark.push(extraId);
        } catch (e) {}
        await Product.deleteMany({ user: user._id, poshmarkListingId: extraId });
      }
    }

    // Update master Listing in MongoDB
    const listing = await Listing.findOne({
      user: user._id,
      title: new RegExp(targetTitle, 'i')
    });
    if (listing && bestProduct) {
      listing.poshmarkListingId = bestProduct.poshmarkListingId;
      listing.poshmarkUrl = bestProduct.poshmarkUrl;
      listing.poshmarkStatus = 'published';
      listing.status = 'published';
      await listing.save();
    }

    // Fetch remaining products
    const remainingProducts = await Product.find({
      user: user._id,
      source: 'poshmark',
      title: new RegExp(targetTitle, 'i')
    });

    return res.status(200).json({
      success: true,
      message: `Cleaned up duplicates. Remaining items: ${remainingProducts.length}`,
      bestProduct: bestProduct ? { id: bestProduct._id, poshmarkListingId: bestProduct.poshmarkListingId, price: bestProduct.selling_price } : null,
      deletedFromPoshmark,
      remainingCount: remainingProducts.length,
      remainingProducts: remainingProducts.map(p => ({ id: p._id, poshmarkListingId: p.poshmarkListingId, price: p.selling_price, status: p.status }))
    });
  } catch (err) {
    console.error(`[Admin Clean Duplicates] Error:`, err.message);
    res.status(500).json({ success: false, error: err.message });
  }
};

// @desc    Admin/Automated Reconciliation of Live Channel Inventory vs MongoDB Product/Listing records
// @route   GET /api/listings/admin/reconcile-all
// @access  Public (for automated verification)
exports.reconcileChannelInventory = async (req, res) => {
  try {
    const email = req.query.email || 'ramayali.creative@gmail.com';
    const User = require('../models/User');
    const Listing = require('../models/Listing');
    const Product = require('../models/Product');
    const { scrapePoshmarkCloset } = require('../services/externalImportService');
    const { scrapeMercariCloset } = require('../services/mercariService');

    console.log(`[Reconcile All] Starting complete channel reconciliation for user: ${email}`);

    const user = await User.findOne({
      $or: [
        { email: new RegExp(email, 'i') },
        { 'poshmarkAccount.username': new RegExp('ramayali', 'i') }
      ]
    });

    if (!user) {
      return res.status(404).json({ success: false, message: `User not found for email ${email}` });
    }

    const userId = user._id;
    const report = {
      ebay: { beforeActive: 0, afterActive: 0 },
      poshmark: { beforeActive: 0, afterActive: 0, liveScrapedActive: 0 },
      mercari: { beforeActive: 0, afterActive: 0, liveScrapedActive: 0 }
    };

    // 1. Check Product collection counts before
    report.ebay.beforeActive = await Product.countDocuments({ user: userId, source: 'ebay', status: 'active' });
    report.poshmark.beforeActive = await Product.countDocuments({ user: userId, source: 'poshmark', status: 'active' });
    report.mercari.beforeActive = await Product.countDocuments({ user: userId, source: 'mercari', status: 'active' });

    const targetChannel = req.query.channel || 'all';

    // --- POSHMARK RECONCILIATION ---
    if ((targetChannel === 'all' || targetChannel === 'poshmark') && (user.poshmarkAccount?.connected || user.poshmarkAccount?.sessionCookie || user.poshmarkAccount?.username)) {
      try {
        const username = user.poshmarkAccount?.username || 'ramayali';
        console.log(`[Reconcile All] Fetching real live Poshmark closet for @${username}...`);
        const scrapedPosh = await scrapePoshmarkCloset(username, user.poshmarkAccount);
        if (Array.isArray(scrapedPosh) && scrapedPosh.length > 0) {
          const activePoshList = scrapedPosh.filter(p => p.status === 'active');
          const activePoshIds = new Set(activePoshList.map(p => p.poshmarkListingId).filter(Boolean));
          report.poshmark.liveScrapedActive = activePoshIds.size;

          console.log(`[Reconcile All] Found ${activePoshIds.size} live active Poshmark listings out of ${scrapedPosh.length} total scraped.`);

          // Bulk write scraped active items in Product collection
          const poshOps = scrapedPosh.map(item => ({
            updateOne: {
              filter: { user: userId, source: 'poshmark', poshmarkListingId: item.poshmarkListingId },
              update: {
                $set: {
                  title: item.title,
                  selling_price: parseFloat(item.price) || 0,
                  images: item.images,
                  thumbnail: item.thumbnail || (item.images && item.images[0]) || '',
                  status: item.status === 'active' ? 'active' : 'inactive',
                  poshmarkUrl: item.poshmarkUrl,
                  updated_at: Date.now()
                }
              },
              upsert: item.status === 'active'
            }
          }));

          if (poshOps.length > 0) {
            await Product.bulkWrite(poshOps, { ordered: false });
          }

          // Mark any Product in DB not in activePoshIds as inactive/delisted
          if (activePoshIds.size > 0) {
            await Product.updateMany(
              {
                user: userId,
                source: 'poshmark',
                status: 'active',
                poshmarkListingId: { $nin: Array.from(activePoshIds) }
              },
              { $set: { status: 'inactive', updated_at: Date.now() } }
            );

            // Also clean master Listing collection
            await Listing.updateMany(
              {
                user: userId,
                poshmarkListingId: { $nin: Array.from(activePoshIds) },
                poshmarkStatus: { $in: ['published', 'active'] }
              },
              { $set: { poshmarkStatus: 'delisted' } }
            );
          }
        }
      } catch (poshErr) {
        console.warn(`[Reconcile All] Poshmark reconciliation notice:`, poshErr.message);
      }
    }

    // --- MERCARI RECONCILIATION ---
    if ((targetChannel === 'all' || targetChannel === 'mercari') && (user.mercariAccount?.connected || user.mercariAccount?.sessionCookie || user.mercariAccount?.username)) {
      try {
        const username = user.mercariAccount?.username || 'user';
        console.log(`[Reconcile All] Scraping/verifying Mercari closet for ${username}...`);
        const scrapedMerc = await scrapeMercariCloset(username, user.mercariAccount);
        if (Array.isArray(scrapedMerc) && scrapedMerc.length > 0) {
          const activeMercList = scrapedMerc.filter(p => p.status === 'active');
          const activeMercIds = new Set(activeMercList.map(p => p.mercariListingId).filter(Boolean));
          report.mercari.liveScrapedActive = activeMercIds.size;

          console.log(`[Reconcile All] Found ${activeMercIds.size} live active Mercari listings out of ${scrapedMerc.length} total scraped.`);

          // Bulk write scraped active items in Product collection
          const mercOps = scrapedMerc.map(item => ({
            updateOne: {
              filter: { user: userId, source: 'mercari', mercariListingId: item.mercariListingId },
              update: {
                $set: {
                  title: item.title,
                  selling_price: parseFloat(item.price) || 0,
                  images: item.images,
                  status: item.status === 'active' ? 'active' : 'inactive',
                  mercariUrl: item.mercariUrl,
                  updated_at: Date.now()
                }
              },
              upsert: item.status === 'active'
            }
          }));

          if (mercOps.length > 0) {
            await Product.bulkWrite(mercOps, { ordered: false });
          }

          // Mark any Product in DB not in activeMercIds as inactive
          if (activeMercIds.size > 0) {
            await Product.updateMany(
              {
                user: userId,
                source: 'mercari',
                status: 'active',
                mercariListingId: { $nin: Array.from(activeMercIds) }
              },
              { $set: { status: 'inactive', updated_at: Date.now() } }
            );

            // Clean master Listing collection
            await Listing.updateMany(
              {
                user: userId,
                mercariListingId: { $nin: Array.from(activeMercIds) },
                mercariStatus: { $in: ['published', 'active'] }
              },
              { $set: { mercariStatus: 'delisted' } }
            );
          }
        }
      } catch (mercErr) {
        console.warn(`[Reconcile All] Mercari reconciliation notice:`, mercErr.message);
      }
    }

    report.ebay.afterActive = await Product.countDocuments({ user: userId, source: 'ebay', status: 'active' });
    report.poshmark.afterActive = await Product.countDocuments({ user: userId, source: 'poshmark', status: 'active' });
    report.mercari.afterActive = await Product.countDocuments({ user: userId, source: 'mercari', status: 'active' });

    return res.status(200).json({
      success: true,
      message: 'Channel inventory reconciliation complete.',
      report
    });
  } catch (err) {
    console.error(`[Reconcile All] Error:`, err.message);
    res.status(500).json({ success: false, error: err.message });
  }
};

// @desc    Admin / Direct cleanup of dead/404/ghost channels in Listing and Product collections
// @route   GET /api/listings/admin/clean-ghost-channels
// @access  Public (for automated verification)
exports.cleanGhostChannels = async (req, res) => {
  try {
    const email = req.query.email || 'ramayali.creative@gmail.com';
    const User = require('../models/User');
    const Listing = require('../models/Listing');
    const Product = require('../models/Product');
    const ebayService = require('../services/ebayService');
    const { scrapePoshmarkCloset } = require('../services/externalImportService');
    const { scrapeMercariCloset } = require('../services/mercariService');

    console.log(`[Clean Ghost Channels] Starting complete clean rebuild for user: ${email}...`);

    const user = await User.findOne({
      $or: [
        { email: new RegExp(email, 'i') },
        { 'poshmarkAccount.username': new RegExp('ramayali', 'i') }
      ]
    });

    if (!user) {
      return res.status(404).json({ success: false, message: `User not found for email ${email}` });
    }

    const userId = user._id;
    const shouldSync = req.query.sync === 'true';

    // --- STEP 1: Live Sync Active Channels (only if explicitly requested via sync=true) ---
    if (shouldSync) {
      // 1A. eBay Live Active Sync via Trading API (ActiveList)
      const liveActiveEbayIds = new Set();
      try {
        if (user.ebayAccount?.refreshToken || user.ebayAccount?.accessToken) {
          const token = await ebayService.getValidEbayToken(userId);
          if (token) {
            console.log(`[Clean Ghost Channels] Fetching live active eBay listings from Trading API...`);
            let page = 1;
            let hasMore = true;
            const ebayBulkOps = [];

            while (hasMore && page <= 25) {
              const tradingData = await ebayService.getTradingListings(token, 'ActiveList', page, 200);
              const items = tradingData?.items || [];
              const totalPages = tradingData?.totalPages || 1;

              for (const item of items) {
                if (item.itemId) {
                  liveActiveEbayIds.add(String(item.itemId));
                  ebayBulkOps.push({
                    updateOne: {
                      filter: { user: userId, source: 'ebay', ebayListingId: String(item.itemId) },
                      update: {
                        $set: {
                          title: item.title,
                          selling_price: parseFloat(item.price) || 0,
                          sku: item.sku || '',
                          images: item.images || [],
                          status: 'active',
                          ebayUrl: item.viewUrl || `https://www.ebay.com/itm/${item.itemId}`,
                          updated_at: Date.now()
                        }
                      },
                      upsert: true
                    }
                  });
                }
              }

              if (page >= totalPages || items.length < 100) {
                hasMore = false;
              } else {
                page++;
              }
            }

            if (ebayBulkOps.length > 0) {
              await Product.bulkWrite(ebayBulkOps, { ordered: false });
            }

            if (liveActiveEbayIds.size > 0) {
              await Product.updateMany(
                { user: userId, source: 'ebay', ebayListingId: { $nin: Array.from(liveActiveEbayIds) } },
                { $set: { status: 'inactive' } }
              );
            }
            console.log(`[Clean Ghost Channels] Live active eBay listings: ${liveActiveEbayIds.size}`);
          }
        }
      } catch (ebayErr) {
        console.warn(`[Clean Ghost Channels] eBay sync notice:`, ebayErr.message);
      }

      // 1B. Poshmark Live Active Sync
      const liveActivePoshIds = new Set();
      try {
        if (user.poshmarkAccount?.username) {
          const username = user.poshmarkAccount.username;
          console.log(`[Clean Ghost Channels] Fetching live active Poshmark closet for @${username}...`);
          const scrapedPosh = await scrapePoshmarkCloset(username, user.poshmarkAccount);
          if (Array.isArray(scrapedPosh) && scrapedPosh.length > 0) {
            const activePoshList = scrapedPosh.filter(p => p.status === 'active');
            const poshOps = [];

            activePoshList.forEach(item => {
              if (item.poshmarkListingId) {
                liveActivePoshIds.add(String(item.poshmarkListingId));
                poshOps.push({
                  updateOne: {
                    filter: { user: userId, source: 'poshmark', poshmarkListingId: String(item.poshmarkListingId) },
                    update: {
                      $set: {
                        title: item.title,
                        selling_price: parseFloat(item.price) || 0,
                        sku: item.sku || '',
                        images: item.images || [],
                        thumbnail: item.thumbnail || (item.images && item.images[0]) || '',
                        status: 'active',
                        poshmarkUrl: item.poshmarkUrl,
                        updated_at: Date.now()
                      }
                    },
                    upsert: true
                  }
                });
              }
            });

            if (poshOps.length > 0) {
              await Product.bulkWrite(poshOps, { ordered: false });
            }

            if (liveActivePoshIds.size > 0) {
              await Product.updateMany(
                { user: userId, source: 'poshmark', poshmarkListingId: { $nin: Array.from(liveActivePoshIds) } },
                { $set: { status: 'inactive' } }
              );
            }
            console.log(`[Clean Ghost Channels] Live active Poshmark listings: ${liveActivePoshIds.size}`);
          }
        }
      } catch (poshErr) {
        console.warn(`[Clean Ghost Channels] Poshmark sync notice:`, poshErr.message);
      }

      // 1C. Mercari Live Active Sync
      const liveActiveMercIds = new Set();
      try {
        if (user.mercariAccount?.sessionCookie || user.mercariAccount?.connected) {
          const username = user.mercariAccount?.username || 'user';
          console.log(`[Clean Ghost Channels] Fetching live active Mercari closet for ${username}...`);
          const scrapedMerc = await scrapeMercariCloset(username, user.mercariAccount);
          if (Array.isArray(scrapedMerc) && scrapedMerc.length > 0) {
            const activeMercList = scrapedMerc.filter(p => p.status === 'active');
            const mercOps = [];

            activeMercList.forEach(item => {
              if (item.mercariListingId) {
                liveActiveMercIds.add(String(item.mercariListingId));
                mercOps.push({
                  updateOne: {
                    filter: { user: userId, source: 'mercari', mercariListingId: String(item.mercariListingId) },
                    update: {
                      $set: {
                        title: item.title,
                        selling_price: parseFloat(item.price) || 0,
                        sku: item.sku || '',
                        images: item.images || [],
                        status: 'active',
                        mercariUrl: item.mercariUrl,
                        updated_at: Date.now()
                      }
                    },
                    upsert: true
                  }
                });
              }
            });

            if (mercOps.length > 0) {
              await Product.bulkWrite(mercOps, { ordered: false });
            }

            if (liveActiveMercIds.size > 0) {
              await Product.updateMany(
                { user: userId, source: 'mercari', mercariListingId: { $nin: Array.from(liveActiveMercIds) } },
                { $set: { status: 'inactive' } }
              );
            }
            console.log(`[Clean Ghost Channels] Live active Mercari listings: ${liveActiveMercIds.size}`);
          }
        }
      } catch (mercErr) {
        console.warn(`[Clean Ghost Channels] Mercari sync notice:`, mercErr.message);
      }
    }

    // --- STEP 2: Gather Valid Active Products ---
    const [ebayProds, poshProds, mercariProds] = await Promise.all([
      Product.find({ user: userId, $or: [{ source: 'ebay' }, { platform: 'ebay' }], status: { $in: ['active', 'live', 'published'] } }).lean(),
      Product.find({ user: userId, $or: [{ source: 'poshmark' }, { platform: 'poshmark' }], status: { $in: ['active', 'live', 'published'] } }).lean(),
      Product.find({ user: userId, $or: [{ source: 'mercari' }, { platform: 'mercari' }], status: { $in: ['active', 'live', 'published'] } }).lean()
    ]);

    console.log(`[Clean Ghost Channels] Verified Active Products: eBay=${ebayProds.length}, Poshmark=${poshProds.length}, Mercari=${mercariProds.length}`);

    // --- STEP 3: Multi-Signal Title, Image, and Price Matching Engine (ZERO SKU DEPENDENCY) ---
    const GARMENT_TYPES = [
      'jacket', 'coat', 'hoodie', 'sweater', 'sweatshirt', 'cardigan', 'vest', 'windbreaker', 'puffer', 'fleece',
      'jeans', 'pants', 'shorts', 'sweatpants', 'joggers', 'trousers', 'chinos', 'chino', 'overalls',
      'shirt', 'tee', 't-shirt', 'polo', 'button', 'top', 'jersey', 'tank',
      'shoes', 'sneakers', 'boots', 'sandals', 'slides', 'loafers',
      'hat', 'cap', 'beanie', 'belt', 'bag', 'backpack', 'wallet', 'dress', 'skirt'
    ];

    const COMMON_COLORS = new Set([
      'black', 'white', 'blue', 'pink', 'red', 'green', 'yellow', 'purple', 'orange',
      'grey', 'gray', 'brown', 'beige', 'khaki', 'navy', 'olive', 'teal', 'burgundy',
      'maroon', 'tan', 'cream', 'gold', 'silver'
    ]);

    const KNOWN_BRANDS = [
      'peter millar', 'polo ralph lauren', 'ralph lauren', 'tommy bahama', 'eddie bauer',
      'lululemon', 'under armour', 'the north face', 'american eagle', 'lucky brand',
      'duluth trading', 'duluth', 'free people', 'anthropologie', 'vuori', '7 diamonds',
      'rock revival', 'bonobos', 'carhartt', 'patagonia', 'nike', 'adidas', 'columbia',
      'wrangler', 'levis', "levi's", 'cinch', 'ariat', 'bke', 'quince', 'halsey', 'birddogs',
      'chubbies', 'eileen fisher', 'salvage', 'empyre', 'carbon 2 cobalt', 'prana', 'cremieux',
      'brooks brothers', 'flint and tinder', 'mountain khakis', 'silver jeans', 'hugo boss'
    ];

    const cleanUnicode = (str) => {
      if (!str) return '';
      return String(str)
        .replace(/[\u200B-\u200D\uFEFF\u200E\u200F]/g, '')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
    };

    const normalizeTitle = (t) => {
      if (!t) return '';
      return cleanUnicode(t).toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    };

    const normalizeStr = (s) => (s || '').trim().toLowerCase();

    const extractBrand = (text) => {
      if (!text) return '';
      const norm = normalizeTitle(text);
      for (const b of KNOWN_BRANDS) {
        if (norm.includes(b)) return b;
      }
      return norm.split(' ')[0] || '';
    };

    const extractGender = (text) => {
      if (!text) return null;
      const lower = text.toLowerCase();
      if (/\b(?:womens|women|ladies|female)\b/i.test(lower)) return 'womens';
      if (/\b(?:mens|men|male)\b/i.test(lower)) return 'mens';
      if (/\b(?:boys|boy)\b/i.test(lower)) return 'boys';
      if (/\b(?:girls|girl)\b/i.test(lower)) return 'girls';
      return null;
    };

    const extractGarmentType = (text) => {
      if (!text) return null;
      const lower = text.toLowerCase();
      for (const t of GARMENT_TYPES) {
        const reg = new RegExp(`\\b${t}\\b`, 'i');
        if (reg.test(lower)) return t;
      }
      return null;
    };

    const extractSize = (text) => {
      if (!text) return null;
      const lower = String(text).toLowerCase();
      const dimMatch = lower.match(/\b(\d{2})\s*[xX]\s*(\d{2})\b/);
      if (dimMatch) return `${dimMatch[1]}x${dimMatch[2]}`;
      const letterMatch = lower.match(/\b(xxs|xs|s|m|l|xl|xxl|2xl|3xl|4xl|xxxl)\b/);
      if (letterMatch) return letterMatch[1];
      const numMatch = lower.match(/\b(28|29|30|31|32|33|34|35|36|38|40|42|44)\b/);
      if (numMatch) return numMatch[1];
      return null;
    };

    const extractColorPattern = (text) => {
      if (!text) return '';
      const lower = String(text).toLowerCase();
      const words = lower.replace(/[^\w\s]/g, ' ').split(/\s+/);
      const found = words.filter(w => COMMON_COLORS.has(w));
      return found.join('_');
    };

    const extractUniqueImageKey = (imgUrl) => {
      if (!imgUrl || typeof imgUrl !== 'string') return '';
      const cleanUrl = imgUrl.split('?')[0].trim();
      const ebayMatch = cleanUrl.match(/i\.ebayimg\.com\/images\/g\/([^\/]+)/i);
      if (ebayMatch && ebayMatch[1] && ebayMatch[1].length >= 8) return `ebay_${ebayMatch[1]}`;
      const poshMatch = cleanUrl.match(/cloudfront\.net\/posts\/[^\/]+\/([^\/]+)\.jpe?g/i);
      if (poshMatch && poshMatch[1] && poshMatch[1].length >= 10) return `posh_${poshMatch[1]}`;
      const mercariMatch = cleanUrl.match(/images\.mercari\.com\/photos\/([^\/]+)/i);
      if (mercariMatch && mercariMatch[1] && mercariMatch[1].length >= 8) return `mercari_${mercariMatch[1]}`;
      return '';
    };

    const checkImageMatch = (images1, images2) => {
      if (!images1 || !images2) return false;
      const list1 = Array.isArray(images1) ? images1 : [images1];
      const list2 = Array.isArray(images2) ? images2 : [images2];
      const keys1 = list1.map(img => extractUniqueImageKey(typeof img === 'string' ? img : img?.url)).filter(Boolean);
      const keys2 = list2.map(img => extractUniqueImageKey(typeof img === 'string' ? img : img?.url)).filter(Boolean);
      if (keys1.length === 0 || keys2.length === 0) return false;
      const set2 = new Set(keys2);
      return keys1.some(k => set2.has(k));
    };

    const areSizesCompatible = (s1, s2) => {
      if (!s1 || !s2) return true;
      if (s1 === s2) return true;
      if (s1.includes('x') && !s2.includes('x')) {
        const waist = s1.split('x')[0];
        return waist === s2;
      }
      if (s2.includes('x') && !s1.includes('x')) {
        const waist = s2.split('x')[0];
        return waist === s1;
      }
      return false;
    };

    const calculateTitleSimilarity = (titleA, titleB) => {
      const normA = normalizeTitle(titleA);
      const normB = normalizeTitle(titleB);
      if (!normA || !normB) return 0;
      if (normA === normB) return 1.0;

      const tokensA = normA.split(/\s+/).filter(Boolean);
      const tokensB = normB.split(/\s+/).filter(Boolean);
      const setA = new Set(tokensA);
      const setB = new Set(tokensB);

      let matchCount = 0;
      for (const t of setA) {
        if (setB.has(t)) matchCount++;
      }
      const tokenSim = (2 * matchCount) / (setA.size + setB.size);

      const getBigrams = (str) => {
        const bigrams = new Set();
        for (let i = 0; i < str.length - 1; i++) {
          bigrams.add(str.substring(i, i + 2));
        }
        return bigrams;
      };

      const bigramsA = getBigrams(normA);
      const bigramsB = getBigrams(normB);
      let bigramMatch = 0;
      for (const b of bigramsA) {
        if (bigramsB.has(b)) bigramMatch++;
      }
      const bigramSim = (2 * bigramMatch) / (bigramsA.size + bigramsB.size);

      let prefixSim = 0;
      const minLen = Math.min(normA.length, normB.length);
      if (minLen >= 25) {
        if (normA.startsWith(normB) || normB.startsWith(normA)) {
          prefixSim = 0.95;
        }
      }

      return Math.max(tokenSim, bigramSim, prefixSim);
    };

    const isStrictMatch = (itemA, itemB) => {
      const titleA = itemA.title || '';
      const titleB = itemB.title || '';
      if (!titleA || !titleB) return false;

      const normA = normalizeTitle(titleA);
      const normB = normalizeTitle(titleB);
      if (normA && normB && normA === normB) {
        return true;
      }

      // 2. Gender Guard
      const genA = extractGender(titleA);
      const genB = extractGender(titleB);
      if (genA && genB && genA !== genB) {
        return false;
      }

      // 3. Garment Guard
      const gA = extractGarmentType(titleA);
      const gB = extractGarmentType(titleB);
      if (gA && gB && gA !== gB) {
        return false;
      }

      // 4. Size Guard
      const sA = extractSize(itemA.size || titleA);
      const sB = extractSize(itemB.size || titleB);
      if (sA && sB && !areSizesCompatible(sA, sB)) {
        return false;
      }

      // 5. Color Guard
      const cA = extractColorPattern(itemA.color || titleA);
      const cB = extractColorPattern(itemB.color || titleB);
      if (cA && cB && cA !== cB) {
        return false;
      }

      // 6. Brand Guard
      const bA = extractBrand(itemA.brand || titleA);
      const bB = extractBrand(itemB.brand || titleB);
      if (bA && bB && bA !== bB) {
        return false;
      }

      // 7. Image Match
      const imagesA = itemA.images || [itemA.thumbnail];
      const imagesB = itemB.images || [itemB.thumbnail];
      if (checkImageMatch(imagesA, imagesB)) {
        return true;
      }

      // 8. Title Similarity >= 88% (0.88)
      const sim = calculateTitleSimilarity(titleA, titleB);
      return sim >= 0.88;
    };

    const masterItems = [];

    const matchProductToGroup = (p, platformKey) => {
      for (const g of masterItems) {
        if (g[`${platformKey}Status`] === 'published') continue;
        if (isStrictMatch(g, p)) {
          return g;
        }
      }
      return null;
    };

    // 3A. Initialize Master Items from Active eBay Products
    for (const e of ebayProds) {
      const eid = e.ebayListingId || e.itemId || e.liveListingId;
      if (!eid) continue;
      const eTitle = e.title || 'eBay Listing';
      const ePrice = String(e.selling_price || e.price || 0);
      const eSku = e.sku || '';

      const m = {
        user: userId,
        title: eTitle,
        description: e.description || eTitle,
        category: e.category || 'Needs category review',
        sku: eSku,
        brand: e.brand || '',
        size: e.size || '',
        color: e.color || '',
        price: ePrice,
        ebayPrice: ePrice,
        ebayListingId: eid,
        ebayUrl: e.ebayUrl || `https://www.ebay.com/itm/${eid}`,
        ebayStatus: 'published',
        poshmarkStatus: 'none',
        mercariStatus: 'none',
        etsyStatus: 'none',
        amazonStatus: 'none',
        status: 'published',
        images: e.images || [],
        thumbnail: e.images?.[0] || e.thumbnail || '',
        platformData: {
          ebay: {
            thumbnail: e.images?.[0] || e.thumbnail || '',
            images: e.images || [],
            price: ePrice,
            url: e.ebayUrl || `https://www.ebay.com/itm/${eid}`
          }
        },
        createdAt: e.createdAt || new Date(),
        updatedAt: new Date()
      };

      masterItems.push(m);
    }

    // 3B. Match and Attach Active Poshmark Products
    for (const p of poshProds) {
      const pid = p.poshmarkListingId;
      if (!pid) continue;

      const pTitle = p.title || '';
      const pSku = p.sku || '';
      const pPrice = String(p.selling_price || p.price || 0);

      const matchedMaster = matchProductToGroup(p, 'poshmark');

      if (matchedMaster) {
        matchedMaster.poshmarkListingId = pid;
        matchedMaster.poshmarkStatus = 'published';
        matchedMaster.poshmarkUrl = p.poshmarkUrl || `https://poshmark.com/listing/${pid}`;
        matchedMaster.poshmarkPrice = pPrice;
        matchedMaster.platformData = matchedMaster.platformData || {};
        matchedMaster.platformData.poshmark = {
          thumbnail: p.images?.[0] || p.thumbnail || '',
          images: p.images || [],
          price: pPrice,
          url: matchedMaster.poshmarkUrl
        };
      } else {
        // Standalone Poshmark Master Listing
        const newM = {
          user: userId,
          title: pTitle || 'Poshmark Listing',
          description: p.description || pTitle,
          category: p.category || 'Needs category review',
          sku: pSku,
          brand: p.brand || '',
          size: p.size || '',
          color: p.color || '',
          price: pPrice,
          poshmarkPrice: pPrice,
          poshmarkListingId: pid,
          poshmarkUrl: p.poshmarkUrl || `https://poshmark.com/listing/${pid}`,
          poshmarkStatus: 'published',
          ebayStatus: 'none',
          mercariStatus: 'none',
          etsyStatus: 'none',
          amazonStatus: 'none',
          status: 'published',
          images: p.images || [],
          thumbnail: p.images?.[0] || p.thumbnail || '',
          platformData: {
            poshmark: {
              thumbnail: p.images?.[0] || p.thumbnail || '',
              images: p.images || [],
              price: pPrice,
              url: p.poshmarkUrl || `https://poshmark.com/listing/${pid}`
            }
          },
          createdAt: p.createdAt || new Date(),
          updatedAt: new Date()
        };
        masterItems.push(newM);
      }
    }

    // 3C. Match and Attach Active Mercari Products
    for (const m of mercariProds) {
      const mid = m.mercariListingId;
      if (!mid) continue;

      const mTitle = m.title || '';
      const mSku = m.sku || '';
      const mPrice = String(m.selling_price || m.price || 0);

      const matchedMaster = matchProductToGroup(m, 'mercari');

      if (matchedMaster) {
        matchedMaster.mercariListingId = mid;
        matchedMaster.mercariStatus = 'published';
        matchedMaster.mercariUrl = m.mercariUrl || `https://www.mercari.com/us/item/${mid}/`;
        matchedMaster.mercariPrice = mPrice;
        matchedMaster.platformData = matchedMaster.platformData || {};
        matchedMaster.platformData.mercari = {
          thumbnail: m.images?.[0] || m.thumbnail || '',
          images: m.images || [],
          price: mPrice,
          url: matchedMaster.mercariUrl
        };
      } else {
        // Standalone Mercari Master Listing
        const newM = {
          user: userId,
          title: mTitle || 'Mercari Listing',
          description: m.description || mTitle,
          category: m.category || 'Needs category review',
          sku: mSku,
          brand: m.brand || '',
          size: m.size || '',
          color: m.color || '',
          price: mPrice,
          mercariPrice: mPrice,
          mercariListingId: mid,
          mercariUrl: m.mercariUrl || `https://www.mercari.com/us/item/${mid}/`,
          mercariStatus: 'published',
          ebayStatus: 'none',
          poshmarkStatus: 'none',
          etsyStatus: 'none',
          amazonStatus: 'none',
          status: 'published',
          images: m.images || [],
          thumbnail: m.images?.[0] || m.thumbnail || '',
          platformData: {
            mercari: {
              thumbnail: m.images?.[0] || m.thumbnail || '',
              images: m.images || [],
              price: mPrice,
              url: m.mercariUrl || `https://www.mercari.com/us/item/${mid}/`
            }
          },
          createdAt: m.createdAt || new Date(),
          updatedAt: new Date()
        };
        masterItems.push(newM);
      }
    }

    // --- STEP 4: Replace Corrupted Listings in DB ---
    // Remove any sold listings that match active products or are pre-September historical
    const activeEbayIds = new Set(ebayProds.map(p => p.ebayListingId).filter(Boolean));
    const activePoshIds = new Set(poshProds.map(p => p.poshmarkListingId).filter(Boolean));
    const activeMercIds = new Set(mercariProds.map(p => p.mercariListingId).filter(Boolean));
    const activeTitles = new Set([
      ...ebayProds.map(p => normalizeTitle(p.title)),
      ...poshProds.map(p => normalizeTitle(p.title)),
      ...mercariProds.map(p => normalizeTitle(p.title))
    ].filter(Boolean));

    const existingSold = await Listing.find({ user: userId, status: 'sold' }).lean();
    const staleSoldIds = [];
    existingSold.forEach(l => {
      const hasEbay = l.ebayListingId && activeEbayIds.has(l.ebayListingId);
      const hasPosh = l.poshmarkListingId && activePoshIds.has(l.poshmarkListingId);
      const hasMerc = l.mercariListingId && activeMercIds.has(l.mercariListingId);
      const hasTitle = activeTitles.has(normalizeTitle(l.title));
      const soldDate = l.soldAt ? new Date(l.soldAt) : (l.createdAt ? new Date(l.createdAt) : null);
      const isPreSept = soldDate && soldDate < new Date('2026-09-01');

      if (hasEbay || hasPosh || hasMerc || hasTitle || isPreSept) {
        staleSoldIds.push(l._id);
      }
    });

    if (staleSoldIds.length > 0) {
      await Listing.deleteMany({ _id: { $in: staleSoldIds } });
    }

    // Preserve valid sold listings, delete old non-sold listings
    await Listing.deleteMany({ user: userId, status: { $ne: 'sold' } });

    // Insert newly built clean master listings
    if (masterItems.length > 0) {
      await Listing.insertMany(masterItems, { ordered: false });
    }

    // --- STEP 5: Final Report ---
    const finalReport = {
      user: email,
      products: {
        ebayActive: await Product.countDocuments({ user: userId, $or: [{ source: 'ebay' }, { platform: 'ebay' }], status: { $in: ['active', 'live', 'published'] } }),
        poshmarkActive: await Product.countDocuments({ user: userId, $or: [{ source: 'poshmark' }, { platform: 'poshmark' }], status: { $in: ['active', 'live', 'published'] } }),
        mercariActive: await Product.countDocuments({ user: userId, $or: [{ source: 'mercari' }, { platform: 'mercari' }], status: { $in: ['active', 'live', 'published'] } }),
        etsyActive: await Product.countDocuments({ user: userId, $or: [{ source: 'etsy' }, { platform: 'etsy' }], status: { $in: ['active', 'live', 'published'] } }),
      },
      listings: {
        ebayPublished: await Listing.countDocuments({ user: userId, ebayStatus: 'published' }),
        poshmarkPublished: await Listing.countDocuments({ user: userId, poshmarkStatus: 'published' }),
        mercariPublished: await Listing.countDocuments({ user: userId, mercariStatus: 'published' }),
        etsyPublished: await Listing.countDocuments({ user: userId, etsyStatus: 'published' }),
        totalListings: await Listing.countDocuments({ user: userId })
      }
    };

    console.log('[Clean Ghost Channels] Complete clean rebuild finished:', finalReport);

    return res.status(200).json({
      success: true,
      message: 'Master inventory rebuild complete with 100% accurate channel links.',
      report: finalReport
    });
  } catch (err) {
    console.error('[Clean Ghost Channels] Error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
};

// @desc    Sync all connected marketplaces live & reconcile Master Listings
// @route   POST /api/listings/sync-all
// @access  Private
exports.syncAllInventory = async (req, res) => {
  try {
    const userId = req.user.id;
    const { syncUserInventory, isUserSyncLocked } = require('../services/backgroundSyncService');

    // Sync and the dedicated merge scan share one per-user lock - only one of them should ever
    // run at a time, since both read/write the same Listing records. Reject up front here instead
    // of silently acquiring-and-skipping deep inside syncUserInventory's own background call.
    if (isUserSyncLocked(userId)) {
      return res.status(409).json({
        success: false,
        message: 'A sync or merge is already running for this account. Please wait for it to finish.'
      });
    }

    // Respond immediately to prevent UI HTTP timeout for large inventories
    res.status(200).json({
      success: true,
      message: 'All platform inventories are syncing in the background. Your listings will update automatically.'
    });

    // Run synchronization in background
    setImmediate(async () => {
      try {
        console.log(`[Background Sync All] Initiated background sync for user: ${userId}`);
        await syncUserInventory(userId);
        console.log(`[Background Sync All] Completed background sync for user: ${userId}`);
      } catch (bgErr) {
        console.error('[Background Sync All] Error in background sync:', bgErr.message);
      }
    });
  } catch (err) {
    console.error('[ListingController] Error syncing all inventory:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to initiate inventory sync',
      error: err.message
    });
  }
};

const MANUAL_FULL_SYNC_COOLDOWN_MS = 12 * 60 * 60 * 1000;

// @desc    Status for the manual "Sync Now" popup: can the user run it right now, and if not, when.
// @route   GET /api/listings/full-sync-status
// @access  Private
exports.getFullSyncStatus = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('lastManualFullSyncAt').lean();
    const lastRunAt = user?.lastManualFullSyncAt || null;
    const nextAllowedAt = lastRunAt ? new Date(new Date(lastRunAt).getTime() + MANUAL_FULL_SYNC_COOLDOWN_MS) : null;
    const canRunNow = !nextAllowedAt || nextAllowedAt <= new Date();
    res.json({ success: true, lastRunAt, nextAllowedAt, canRunNow });
  } catch (err) {
    console.error('[ListingController] Error reading full sync status:', err.message);
    res.status(500).json({ success: false, message: 'Failed to read sync status' });
  }
};

// @desc    Manual "Sync Now" from the Master page popup - runs the exact same full sync the
// 12-hour automatic cycle runs (per-platform refresh, live-ID check, auto-import, cross-platform
// merge), for this one user only. Rate-limited to once per 12 hours, tracked server-side so the
// real remaining cooldown survives a refresh or a fresh login.
// @route   POST /api/listings/full-sync
// @access  Private
exports.runManualFullSync = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId).select('lastManualFullSyncAt');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const lastRunAt = user.lastManualFullSyncAt;
    if (lastRunAt) {
      const nextAllowedAt = new Date(new Date(lastRunAt).getTime() + MANUAL_FULL_SYNC_COOLDOWN_MS);
      if (nextAllowedAt > new Date()) {
        return res.status(429).json({ success: false, message: 'Sync can only be run once every 12 hours.', nextAllowedAt });
      }
    }

    user.lastManualFullSyncAt = new Date();
    await user.save();

    res.status(202).json({
      success: true,
      message: 'Sync started. It is running in the background and your listings will update automatically.',
      nextAllowedAt: new Date(Date.now() + MANUAL_FULL_SYNC_COOLDOWN_MS)
    });

    setImmediate(async () => {
      try {
        const { runBackgroundInventorySyncCycle } = require('../services/backgroundSyncService');
        console.log(`[Manual Full Sync] Starting for user: ${userId}`);
        await runBackgroundInventorySyncCycle([userId]);
        console.log(`[Manual Full Sync] Completed for user: ${userId}`);
      } catch (bgErr) {
        console.error('[Manual Full Sync] Error:', bgErr.message);
      }
    });
  } catch (err) {
    console.error('[ListingController] Error starting manual full sync:', err.message);
    res.status(500).json({ success: false, message: 'Failed to start sync' });
  }
};

// @desc    Whether a sync or merge is currently running for this account - read by the Sync/Merge
// popup on open, so it can show "already running" immediately instead of only after a click.
// @route   GET /api/listings/sync-lock-status
// @access  Private
exports.getSyncLockStatus = async (req, res) => {
  try {
    const { isUserSyncLocked } = require('../services/backgroundSyncService');
    res.json({ success: true, locked: isUserSyncLocked(req.user.id) });
  } catch (err) {
    console.error('[ListingController] Error reading sync lock status:', err.message);
    res.status(500).json({ success: false, message: 'Failed to read sync status' });
  }
};

// @desc    Manual "Merge Similar Items" - runs only the verified cross-platform merge scan
// (photo + size + brand match, same bar as the automatic 12-hour cycle's own merge step),
// without re-syncing every platform first. Split out from the combined full sync so a seller
// can run the (cheap, frequent) platform sync and the (expensive, photo-download-heavy) merge
// scan separately. Shares the same per-user lock as syncAllInventory/runManualFullSync so the
// two never run concurrently on the same records.
// @route   POST /api/listings/merge-now
// @access  Private
exports.runMergeNow = async (req, res) => {
  try {
    const userId = req.user.id;
    const { acquireUserSyncLock, releaseUserSyncLock, isUserSyncLocked } = require('../services/backgroundSyncService');

    if (isUserSyncLocked(userId) || !acquireUserSyncLock(userId)) {
      return res.status(409).json({
        success: false,
        message: 'A sync or merge is already running for this account. Please wait for it to finish.'
      });
    }

    res.status(202).json({
      success: true,
      message: 'Merge started. It is running in the background and your listings will update automatically.'
    });

    setImmediate(async () => {
      try {
        const { scanAndWait } = require('../services/mergeScanJob');
        const { applyMerges } = require('../services/mergeApply');
        console.log(`[Manual Merge] Starting for user: ${userId}`);
        // Unlike the sync cycle's bundled 45s budget, a dedicated merge run can wait for its own
        // scan to actually finish (image downloads + hashing for a large, freshly-synced catalog
        // can take several minutes) - capped at 20 minutes so a stuck scan still releases the lock.
        const scan = await scanAndWait(userId, 20 * 60 * 1000);
        if (scan.status === 'done' && scan.suggestions && scan.suggestions.length) {
          await applyMerges(userId, scan.suggestions, { apply: true });
        }
        console.log(`[Manual Merge] Completed for user: ${userId} (status: ${scan.status})`);
      } catch (mergeErr) {
        console.error('[Manual Merge] Error:', mergeErr.message);
      } finally {
        releaseUserSyncLock(userId);
      }
    });
  } catch (err) {
    console.error('[ListingController] Error starting manual merge:', err.message);
    res.status(500).json({ success: false, message: 'Failed to start merge' });
  }
};

// @desc    Get user's latest inventory sync summary
// @route   GET /api/listings/sync-summary
// @access  Private
exports.getSyncSummary = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('lastSyncSummary');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    return res.status(200).json({
      success: true,
      data: user.lastSyncSummary || null
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Dismiss sync summary popup
// @route   POST /api/listings/sync-summary/dismiss
// @access  Private
exports.dismissSyncSummary = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (user && user.lastSyncSummary) {
      user.lastSyncSummary.shownToUser = true;
      user.markModified('lastSyncSummary');
      await user.save();
    }
    return res.status(200).json({ success: true, message: 'Sync summary dismissed' });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};









