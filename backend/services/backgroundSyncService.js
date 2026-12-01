const cron = require('node-cron');
const User = require('../models/User');
const Order = require('../models/Order');
const Listing = require('../models/Listing');
const Product = require('../models/Product');
const { syncOrders: syncEbayOrders, syncInventory: syncEbayInventory } = require('../controllers/ebayController');
const { syncMercariOrders, scrapeMercariCloset } = require('./mercariService');
const { syncPoshmarkOrders } = require('./poshmarkOrderService');
const { syncEtsyInventory } = require('../controllers/etsyController');
const { scrapePoshmarkCloset } = require('./externalImportService');
const { findBestMatchingListing, isStrictMatch } = require('../utils/listingMatcher');

let isOrdersSyncRunning = false;
let isInventorySyncRunning = false;
let lastOrdersSyncTime = null;
let ordersCronTask = null;
let inventoryCronTask = null;

// Shared per-user sync lock: the 12-hour background cron, the manual "Sync Now" button and each
// platform's own "Sync X" button (e.g. poshmarkImportCloset) all scrape and write the same
// Product/Listing records for a user. Without one shared lock across all three entry points, two
// of them running at once race on the same documents - interleaved writes from two concurrent
// closet scrapes can leave a record with a title from one pass and a status from another, and
// doubles the real work (and Poshmark/eBay request volume) for no benefit.
const userSyncInFlight = new Set();
function acquireUserSyncLock(userId) {
  const key = String(userId);
  if (userSyncInFlight.has(key)) return false;
  userSyncInFlight.add(key);
  return true;
}
function releaseUserSyncLock(userId) {
  userSyncInFlight.delete(String(userId));
}
// Read-only check so an endpoint can reject with a clear "already running" message up front,
// instead of silently acquiring-and-skipping deep inside a background setImmediate callback.
function isUserSyncLocked(userId) {
  return userSyncInFlight.has(String(userId));
}

/**
 * Grace period before a platform id missing from one fresh scrape is treated as a confirmed
 * delisting (relisting guide: "a missing listing in one sync must not immediately be treated as a
 * confirmed delisting" - a relisted item or a one-off scrape gap looks identical to a real delist on
 * a single read). An id missing 2 scrapes in a row is cleared; any id seen live resets its streak.
 * The old id/url is kept in `platformHistory` rather than just being overwritten and lost.
 */
async function reconcilePlatformMissStreak(userId, platform, activeIds) {
  const idField = `${platform}ListingId`;
  const statusField = `${platform}Status`;
  const urlField = `${platform}Url`;
  const activeArr = Array.from(activeIds);

  if (activeArr.length > 0) {
    await Listing.updateMany(
      { user: userId, [idField]: { $in: activeArr } },
      { $set: { [`statusMissStreak.${platform}`]: 0 } }
    );
  }

  const missingDocs = await Listing.find({
    user: userId,
    [idField]: { $nin: activeArr },
    [statusField]: { $in: ['published', 'active', 'delisted'] }
  }).select(`${idField} ${urlField} statusMissStreak`).lean();
  if (missingDocs.length === 0) return;

  const bumpOps = [];
  const clearOps = [];
  for (const d of missingDocs) {
    const streak = (d.statusMissStreak && d.statusMissStreak[platform]) || 0;
    if (streak + 1 >= 2) {
      clearOps.push({
        updateOne: {
          filter: { _id: d._id },
          update: {
            $set: { [statusField]: 'none', [idField]: null, [urlField]: null, [`statusMissStreak.${platform}`]: 0 },
            $unset: { [`listingsMap.${platform}`]: '', [`platformData.${platform}`]: '' },
            $push: {
              [`platformHistory.${platform}`]: {
                $each: [{ listingId: d[idField], url: d[urlField] || '', endedAt: new Date() }],
                $slice: -10
              }
            }
          }
        }
      });
    } else {
      bumpOps.push({ updateOne: { filter: { _id: d._id }, update: { $set: { [`statusMissStreak.${platform}`]: streak + 1 } } } });
    }
  }
  if (bumpOps.length) await Listing.bulkWrite(bumpOps, { ordered: false });
  if (clearOps.length) await Listing.bulkWrite(clearOps, { ordered: false });
}

/**
 * Reconciles all Orders for a user with Master Listings with SMART MULTI-TIER MATCHING.
 * - Ensures genuine sold orders accurately reflect as `status: 'sold'` in Master Crosslisting.
 * - Sets the selling channel as 'sold' and all other connected channels as 'delisted'.
 * - Self-heals/restores any false-positive sold listings that do not match a genuine order.
 */
async function reconcileOrdersAndMasterListings(userId) {
  try {
    const orders = await Order.find({
      user: userId,
      $or: [
        { createdDate: { $gte: new Date('2026-09-01T00:00:00.000Z') } },
        { orderDate: { $gte: new Date('2026-09-01T00:00:00.000Z') } },
        { createdAt: { $gte: new Date('2026-09-01T00:00:00.000Z') }, createdDate: { $exists: false } }
      ]
    });
    const listings = await Listing.find({ user: userId });

    // Active store products guard
    const activeProducts = await Product.find({
      user: userId,
      status: { $in: ['active', 'live', 'published'] }
    }).lean();

    const activeEbayIds = new Set(activeProducts.map(p => p.ebayListingId).filter(Boolean));
    const activePoshIds = new Set(activeProducts.map(p => p.poshmarkListingId).filter(Boolean));
    const activeMercIds = new Set(activeProducts.map(p => p.mercariListingId).filter(Boolean));
    const activeTitles = new Set(activeProducts.map(p => (p.title || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim()));

    const isListingLiveInStore = (l) => {
      if (!l) return false;
      if (l.ebayListingId && activeEbayIds.has(l.ebayListingId)) return true;
      if (l.poshmarkListingId && activePoshIds.has(l.poshmarkListingId)) return true;
      if (l.mercariListingId && activeMercIds.has(l.mercariListingId)) return true;
      const norm = (l.title || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
      return activeTitles.has(norm);
    };

    const matchedListingIds = new Set();
    let reconciledCount = 0;

    for (const order of orders) {
      const lineItem = order.lineItems?.[0];
      const ordSku = lineItem?.sku || order.sku || '';
      const ordItemId = String(lineItem?.legacyItemId || lineItem?.lineItemId || order.platformListingId || '').trim();
      const ordTitle = lineItem?.title || order.title || order.productTitle || '';
      const normPlatform = String(order.platform || 'ebay').toLowerCase();

      // Find matching listing using multi-tier matching (Listing ID -> SKU -> Exact Title -> Prefix -> Token Overlap)
      let match = findBestMatchingListing(listings, {
        listingId: ordItemId,
        sku: ordSku,
        title: ordTitle,
        platform: normPlatform
      });

      // If not found and order has multiple line items, check each line item
      if (!match && Array.isArray(order.lineItems) && order.lineItems.length > 1) {
        for (const item of order.lineItems) {
          match = findBestMatchingListing(listings, {
            listingId: item.lineItemId || item.legacyItemId,
            sku: item.sku,
            title: item.title,
            platform: normPlatform
          });
          if (match) break;
        }
      }

      // If matched listing is currently LIVE in seller store, do NOT mark as sold
      if (match && isListingLiveInStore(match)) {
        continue;
      }

      if (match) {
        matchedListingIds.add(match._id.toString());

        // Link order
        if (!order.listingId || order.listingId.toString() !== match._id.toString()) {
          order.listingId = match._id;
          await order.save();
        }

        // Mark Master Listing as Sold
        let listingChanged = false;
        if (match.status !== 'sold') {
          match.status = 'sold';
          match.quantity = 0;
          match.soldOn = normPlatform;
          match.soldPlatform = normPlatform;
          match.soldOrderId = order.orderId;
          match.soldPrice = parseFloat(order.totalAmount || match.price || 0);
          match.soldAt = order.createdDate || order.createdAt || new Date();
          match.errorMessage = `Sold on ${normPlatform.toUpperCase()} (Order #${order.orderId})`;
          listingChanged = true;
        }

        // Set Sold Platform as 'sold'
        const platField = `${normPlatform}Status`;
        if (match[platField] !== 'sold') {
          match[platField] = 'sold';
          if (match.platformData?.[normPlatform]) match.platformData[normPlatform].status = 'sold';
          if (match.listingsMap?.[normPlatform]) match.listingsMap[normPlatform].status = 'sold';
          listingChanged = true;
        }

        // Set ALL OTHER platforms as 'delisted' (never 'sold' on multiple platforms)
        const otherPlatforms = ['ebay', 'poshmark', 'mercari', 'etsy', 'depop', 'amazon'].filter(p => p !== normPlatform);
        for (const op of otherPlatforms) {
          const opStatusField = `${op}Status`;
          const opIdField = `${op}ListingId`;
          if (match[opIdField] || match[opStatusField] === 'published' || match[opStatusField] === 'active') {
            if (match[opStatusField] !== 'delisted') {
              match[opStatusField] = 'delisted';
              if (match.platformData?.[op]) match.platformData[op].status = 'delisted';
              if (match.listingsMap?.[op]) match.listingsMap[op].status = 'delisted';
              listingChanged = true;
            }
          }
        }

        if (listingChanged) {
          match.markModified('platformData');
          match.markModified('listingsMap');
          await match.save();
          reconciledCount++;
        }
      } else {
        // If order does not match any Master Crosslisting listing, un-link listingId
        if (order.listingId) {
          order.listingId = null;
          await order.save();
        }
      }
    }

    // Self-healing: If a master listing is marked 'sold' but is NOT in matchedListingIds,
    // restore it immediately to 'published' with quantity 1
    let restoredCount = 0;
    for (const l of listings) {
      if (l.status === 'sold' && !matchedListingIds.has(l._id.toString())) {
        l.status = 'published';
        l.quantity = 1;
        l.soldOn = null;
        l.soldOrderId = null;
        l.soldAt = null;
        l.soldPlatform = null;
        l.errorMessage = null;

        // Platform statuses are not changed here: the live ID check (masterStatusSync) owns them.

        l.markModified('platformData');
        l.markModified('listingsMap');
        await l.save();
        restoredCount++;
      }
    }

    if (reconciledCount > 0 || restoredCount > 0) {
      console.log(`[Order Reconciler] User: ${userId} => Reconciled ${reconciledCount} real sold items, Restored/Fixed ${restoredCount} listings.`);
    }
  } catch (err) {
    console.error('[Order Reconciler] Error reconciling orders with listings:', err.message);
  }
}

/**
 * Rechecks and synchronizes platform statuses across Master Listings.
 */
async function recheckMasterListingStatuses(userId) {
  // Only "sold" comes from here (order and product data). It never sets a platform back to "published":
  // live status comes only from the live ID check (masterStatusSync), so a stale local flag cannot make
  // an ended item look active again.
  try {
    const listings = await Listing.find({ user: userId });
    const PLATFORMS = [
      { source: 'ebay', idField: 'ebayListingId', statusField: 'ebayStatus' },
      { source: 'poshmark', idField: 'poshmarkListingId', statusField: 'poshmarkStatus' },
      { source: 'mercari', idField: 'mercariListingId', statusField: 'mercariStatus' },
      { source: 'etsy', idField: 'etsyListingId', statusField: 'etsyStatus' },
    ];

    let updatedCount = 0;
    for (const listing of listings) {
      let changed = false;
      for (const p of PLATFORMS) {
        if (!listing[p.idField]) continue;
        const prod = await Product.findOne({ user: userId, [p.idField]: listing[p.idField], source: p.source });
        if (prod && prod.status === 'sold' && listing[p.statusField] !== 'sold') {
          listing[p.statusField] = 'sold';
          if (listing.platformData?.[p.source]) listing.platformData[p.source].status = 'sold';
          changed = true;
        }
      }

      if (changed) {
        listing.markModified('platformData');
        listing.markModified('listingsMap');
        await listing.save();
        updatedCount++;
      }
    }

    // Always run order-to-listing reconciliation to ensure all sold items are synced
    await reconcileOrdersAndMasterListings(userId);

    if (updatedCount > 0) {
      console.log(`[Status Recheck] Updated ${updatedCount} master listing(s) after sold verification.`);
    }
  } catch (err) {
    console.error('[Status Recheck] Error rechecking listing statuses:', err.message);
  }
}

/**
 * Executes a full sales/orders sync cycle for all connected users (Every 10 min 24/7).
 */
async function runBackgroundSyncCycle() {
  // Watchdog: If previous cycle has been running for > 5 minutes, force release lock
  if (isOrdersSyncRunning) {
    if (lastOrdersSyncTime && Date.now() - lastOrdersSyncTime > 300000) {
      console.warn('[Background Sales Worker] Previous cycle timed out (>5 min). Force resetting lock.');
      isOrdersSyncRunning = false;
    } else {
      console.log('[Background Sales Worker] Previous sales sync cycle is still running. Skipping this tick.');
      return;
    }
  }

  isOrdersSyncRunning = true;
  lastOrdersSyncTime = Date.now();

  try {
    const users = await User.find({
      $or: [
        { 'ebayAccount.connected': true },
        { 'ebay.connected': true },
        { 'poshmarkAccount.connected': true },
        { 'mercariAccount.connected': true },
        { 'depopAccount.connected': true },
        { 'etsyAccount.connected': true }
      ]
    });

    for (const user of users) {
      try {
        const userId = user._id.toString();

        // 1. eBay Orders Sync
        const isEbayConnected = (user.ebayAccount?.connected && (user.ebayAccount?.accessToken || user.ebayAccount?.refreshToken)) || (user.ebay?.connected);
        if (isEbayConnected) {
          try {
            await syncEbayOrders({ user: { id: userId } }, null);
          } catch (ebayErr) {
            console.warn(`[Background Sales Worker] eBay sales sync notice for ${user.email}:`, ebayErr.message);
          }
        }

        // 2. Mercari Orders Sync
        if (user.mercariAccount?.connected && user.mercariAccount?.sessionCookie) {
          try {
            await syncMercariOrders(user.mercariAccount, userId);
          } catch (mercErr) {
            console.warn(`[Background Sales Worker] Mercari sales sync notice for ${user.email}:`, mercErr.message);
          }
        }

        // 3. Poshmark Orders Sync
        if (user.poshmarkAccount?.connected && user.poshmarkAccount?.sessionCookie) {
          try {
            await syncPoshmarkOrders(user.poshmarkAccount, userId);
          } catch (poshErr) {
            console.warn(`[Background Sales Worker] Poshmark sales sync notice for ${user.email}:`, poshErr.message);
          }
        }

        // 4. Reconcile Orders with Master Listings
        await reconcileOrdersAndMasterListings(userId);

      } catch (userErr) {
        console.error(`[Background Sales Worker] Error processing user ${user.email}:`, userErr.message);
      }
    }
  } catch (err) {
    console.error('[Background Sales Worker] Fatal error during sales sync cycle:', err.message);
  } finally {
    isOrdersSyncRunning = false;
  }
}

/**
 * Automatically imports and merges unlinked active channel items into Master Listings.
 * - Detects active products in Product collection from connected channels that are not yet in Listing.
 * - If an unlinked product matches an existing Listing (by SKU or Title/Attributes), merges the channel into that Listing.
 * - If no match, creates a new Master Listing in the local database.
 * - Returns { newItemsCount, mergedItemsCount, totalListings }
 */
async function autoImportAndMergeUnlinkedChannels(userId) {
  try {
    const user = await User.findById(userId);
    if (!user) return { newItemsCount: 0, mergedItemsCount: 0 };

    // 1. Fetch all active products across channels (exclude depop if disabled)
    const activeProducts = await Product.find({
      user: userId,
      source: { $in: ['ebay', 'poshmark', 'mercari', 'etsy', 'amazon'] },
      status: { $in: ['active', 'live', 'published'] }
    }).lean();

    if (!activeProducts || activeProducts.length === 0) {
      return { newItemsCount: 0, mergedItemsCount: 0 };
    }

    // 2. Fetch existing listings to check what is already linked. Deliberately not filtered by
    // status: a listing that briefly flips to 'sold' (e.g. a false-positive order match) and back
    // used to become invisible to this check for that one cycle, letting a duplicate Master Listing
    // get created for the same already-linked platform item - confirmed live from a real duplicate
    // (two Masters both holding the same poshmarkListingId). A platform ID is still claimed by its
    // document regardless of what our own status field currently says.
    const existingListings = await Listing.find({ user: userId });

    const isProductLinked = (prod, listings) => {
      const src = prod.source;
      const liveId = String(prod[`${src}ListingId`] || prod.itemId || prod.listingId || prod.sku || '');
      for (const l of listings) {
        if (src === 'ebay' && l.ebayListingId && (String(l.ebayListingId) === liveId || (prod.itemId && String(l.ebayListingId) === String(prod.itemId)))) return true;
        if (src === 'poshmark' && l.poshmarkListingId && String(l.poshmarkListingId) === liveId) return true;
        if (src === 'mercari' && l.mercariListingId && String(l.mercariListingId) === liveId) return true;
        if (src === 'etsy' && l.etsyListingId && (String(l.etsyListingId) === liveId || (prod.listingId && String(l.etsyListingId) === String(prod.listingId)))) return true;
        if (src === 'amazon' && l.amazonListingId && String(l.amazonListingId) === liveId) return true;
      }
      return false;
    };

    const unlinked = activeProducts.filter(p => !isProductLinked(p, existingListings));
    if (unlinked.length === 0) {
      return { newItemsCount: 0, mergedItemsCount: 0, totalListings: existingListings.length };
    }

    console.log(`[Auto-Import/Merge] User ${userId}: Found ${unlinked.length} unlinked active channel items to import/merge.`);

    let newItemsCount = 0;
    let mergedItemsCount = 0;

    // One live ID becomes one Master record: the same ID is never imported twice in one run.
    const claimedIds = new Set();
    // One Master's platform slot is reattached to at most once per run, so two different new ids on
    // the same platform in one pass can't both claim the same freed-up Master.
    const claimedMasterSlots = new Set();
    let ebayTokenForCategory = null;
    for (const prod of unlinked) {
      const src = prod.source;
      const realId = prod[`${src}ListingId`] || prod.itemId || prod.listingId;
      if (!realId) continue; // no platform ID: not a live listing, do not create a Master record
      if (claimedIds.has(`${src}:${String(realId)}`)) continue;
      claimedIds.add(`${src}:${String(realId)}`);

      // eBay active items come without a category, brand, size or color from the bulk listing call -
      // those only come back from a per-item GetItem fetch. Fetch it once, here, the first time this
      // item is imported, whenever any of those four is still missing, and save all four together
      // (not just category, as before - brand/size/color were being fetched and silently discarded,
      // which is exactly why the cross-platform merge matcher had nothing to fall back on for these
      // eBay items when a photo didn't match closely enough).
      if (src === 'ebay' && (!prod.categoryId || !prod.brand || !prod.size || !prod.color)) {
        try {
          if (!ebayTokenForCategory) ebayTokenForCategory = await require('./ebayService').getValidEbayToken(String(userId));
          const det = await require('./ebayService').getTradingItemDetails(ebayTokenForCategory, String(realId));
          if (det) {
            const update = {};
            if (det.categoryId) {
              prod.categoryId = String(det.categoryId);
              // eBay returns the path with ':' separators; the app uses ' > ' (see categoryResolver).
              prod.category = det.categoryName ? String(det.categoryName).split(':').map(x => x.trim()).join(' > ') : (prod.category || '');
              update.categoryId = prod.categoryId;
              update.category = prod.category;
            }
            if (det.brand && !prod.brand) { prod.brand = det.brand; update.brand = det.brand; }
            if (det.size && !prod.size) { prod.size = det.size; update.size = det.size; }
            if (det.color && !prod.color) { prod.color = det.color; update.color = det.color; }
            if (Object.keys(update).length) {
              await Product.updateOne({ _id: prod._id }, { $set: update });
            }
          }
        } catch (catErr) {
          // Left blank: the next sync retries this item.
        }
      }
      const liveId = String(prod[`${src}ListingId`] || prod.itemId || prod.listingId || prod.sku || prod._id);
      let url = prod[`${src}Url`] || prod.url || '';
      if (!url) {
        if (src === 'ebay') url = `https://www.ebay.com/itm/${liveId}`;
        else if (src === 'mercari') url = `https://www.mercari.com/us/item/${liveId}/`;
        else if (src === 'poshmark') url = `https://poshmark.com/listing/${liveId}`;
        else if (src === 'etsy') url = `https://www.etsy.com/listing/${liveId}`;
      }

      const prodImages = Array.isArray(prod.images) && prod.images.length > 0
        ? prod.images
        : (prod.thumbnail ? [prod.thumbnail] : []);

      // Relisting detection: a brand-new live id with nothing already pointing at it is either a
      // genuinely new item, or the SAME physical item relisted on this platform under a new id (the
      // old id having just ended/been cleared). Before creating a disconnected new Master, check this
      // user's own Masters whose slot for this exact platform is currently empty-or-non-live for a
      // confident attribute+photo match (isStrictMatch - the same bar already trusted elsewhere in
      // this codebase for order/sale reconciliation) and reattach there instead. An uncertain case
      // still falls through to "create new" below, same as before - never force a merge on a guess.
      const statusField = `${src}Status`;
      const candidateSlotFree = (l) => {
        const idVal = l[`${src}ListingId`];
        if (!idVal) return true;
        return l[statusField] !== 'published' && l[statusField] !== 'sold';
      };
      let matchedListing = existingListings.find(l =>
        l.mergedInto == null &&
        !claimedMasterSlots.has(String(l._id)) &&
        candidateSlotFree(l) &&
        isStrictMatch(
          { title: prod.title, brand: prod.brand, size: prod.size, color: prod.color, images: prodImages },
          { title: l.title, brand: l.brand, size: l.size, color: l.color, images: (l.images && l.images.length) ? l.images : (l.thumbnail ? [l.thumbnail] : []) }
        )
      ) || null;

      // Guard: If matchedListing already has a DIFFERENT item ID for this platform, do not overwrite it
      if (matchedListing && matchedListing[`${src}ListingId`] && String(matchedListing[`${src}ListingId`]) !== liveId) {
        matchedListing = null;
      }

      if (matchedListing) {
        claimedMasterSlots.add(String(matchedListing._id));
        const oldId = matchedListing[`${src}ListingId`];
        if (oldId && String(oldId) !== liveId) {
          // This platform's old id was ended, not yet cleared elsewhere - record it as history
          // before it's overwritten below, instead of silently losing track of it.
          const oldUrl = matchedListing[`${src}Url`] || '';
          matchedListing.platformHistory = matchedListing.platformHistory || {};
          const hist = Array.isArray(matchedListing.platformHistory[src]) ? matchedListing.platformHistory[src] : [];
          hist.push({ listingId: oldId, url: oldUrl, endedAt: new Date() });
          matchedListing.platformHistory[src] = hist.slice(-10);
          matchedListing.markModified('platformHistory');
          console.log(`[Auto-Import/Merge] Relisting detected: ${src} item "${prod.title}" reattached to existing Master ${matchedListing._id} (old ${src} id ${oldId} -> ${liveId}).`);
        }
        // Auto-merge into existing Master Listing
        matchedListing[`${src}ListingId`] = liveId;
        matchedListing[`${src}Status`] = 'published';
        matchedListing[`${src}Url`] = url;

        matchedListing.listingsMap = matchedListing.listingsMap || {};
        matchedListing.listingsMap[src] = liveId;

        matchedListing.platformData = matchedListing.platformData || {};
        matchedListing.platformData[src] = {
          title: prod.title || matchedListing.title,
          description: prod.description || matchedListing.description || '',
          price: String(prod.selling_price || prod.price || matchedListing.price),
          originalPrice: prod.originalPrice ? String(prod.originalPrice) : (matchedListing.originalPrice || ''),
          sku: prod.sku || matchedListing.sku,
          brand: prod.brand || matchedListing.brand || '',
          size: prod.size || matchedListing.size || '',
          color: prod.color || matchedListing.color || '',
          category: prod.category || prod.category_name || matchedListing.category || 'Clothing',
          condition: prod.condition || prod.condition_name || matchedListing.condition || '',
          url: url,
          liveId: liveId,
          status: 'published',
          images: prodImages.length > 0 ? prodImages : (matchedListing.images || []),
          thumbnail: prod.thumbnail || (prodImages[0]) || matchedListing.thumbnail || ''
        };

        if (prodImages.length > 0) {
          const existingImgs = new Set(matchedListing.images || []);
          for (const img of prodImages) {
            if (img && !existingImgs.has(img)) {
              matchedListing.images = matchedListing.images || [];
              matchedListing.images.push(img);
              existingImgs.add(img);
            }
          }
        }

        matchedListing.markModified('platformData');
        await matchedListing.save();
        mergedItemsCount++;
        console.log(`[Auto-Import/Merge] Merged ${src} item "${prod.title}" into listing ${matchedListing._id}`);
      } else {
        // Auto-create new Master Listing
        const finalSku = prod.sku && prod.sku.trim() ? prod.sku.trim() : '';

        const newListing = new Listing({
          user: userId,
          title: prod.title || 'Untitled Imported Item',
          description: prod.description || prod.title || 'Imported marketplace listing',
          price: String(prod.selling_price || prod.price || 0),
          sku: finalSku,
          category: prod.category || prod.category_name || 'Clothing',
          categoryId: prod.categoryId || '',
          brand: prod.brand || '',
          size: prod.size || '',
          color: prod.color || '',
          images: prodImages,
          thumbnail: prod.thumbnail || prodImages[0] || '',
          itemSpecifics: src === 'ebay' ? (prod.itemSpecifics || {}) : {},
          status: 'published',
          platform: src,
          source: 'channel_import',
          ebayStatus: 'none',
          poshmarkStatus: 'none',
          mercariStatus: 'none',
          depopStatus: 'none',
          etsyStatus: 'none',
          amazonStatus: 'none',
          listingsMap: { [src]: liveId },
          platformData: {}
        });

        newListing[`${src}ListingId`] = liveId;
        newListing[`${src}Url`] = url;
        newListing[`${src}Status`] = 'published';

        newListing.platformData[src] = {
          title: prod.title || newListing.title,
          description: prod.description || newListing.description,
          price: String(prod.selling_price || prod.price || newListing.price),
          originalPrice: prod.originalPrice ? String(prod.originalPrice) : '',
          sku: finalSku,
          brand: prod.brand || '',
          size: prod.size || '',
          color: prod.color || '',
          category: prod.category || 'Clothing',
          condition: prod.condition || prod.condition_name || '',
          url: url,
          liveId: liveId,
          status: 'published',
          images: prodImages,
          thumbnail: prod.thumbnail || prodImages[0] || ''
        };

        newListing.markModified('platformData');
        await newListing.save();
        existingListings.push(newListing); // later products in this run see it
        newItemsCount++;
        console.log(`[Auto-Import/Merge] Created new Master Listing ${newListing._id} for ${src} item "${prod.title}"`);
      }
    }

    return {
      newItemsCount,
      mergedItemsCount,
      totalListings: existingListings.length
    };
  } catch (err) {
    console.error(`[Auto-Import/Merge] Error for user ${userId}:`, err.message);
    return { newItemsCount: 0, mergedItemsCount: 0 };
  }
}

/**
 * Executes an automated 30-minute All-Platform Inventory Sync & Status Recheck.
 */
/**
 * `targetUserIds`: when given, runs this exact same cycle for only those users (used by the manual
 * "Sync Now" button so it reuses the real 12-hour cycle's logic verbatim, never a separate copy that
 * could drift from it) and does not take the global isInventorySyncRunning lock - that lock exists to
 * stop two full, all-users cycles from overlapping, which is not the concern for a single targeted
 * user; the per-user acquireUserSyncLock inside the loop below still protects that user same as always.
 */
async function runBackgroundInventorySyncCycle(targetUserIds = null) {
  const isFullCycle = !targetUserIds;
  if (isFullCycle) {
    if (isInventorySyncRunning) {
      return { skipped: 'full cycle already running' };
    }
    isInventorySyncRunning = true;
  }

  try {
    const query = {
      $or: [
        { 'ebayAccount.connected': true },
        { 'ebay.connected': true },
        { 'poshmarkAccount.connected': true },
        { 'mercariAccount.connected': true },
        { 'etsyAccount.connected': true },
        { 'amazonAccount.connected': true },
        { 'depopAccount.connected': true }
      ]
    };
    if (targetUserIds) {
      query._id = { $in: targetUserIds };
    }
    const users = await User.find(query);

    for (const user of users) {
      const userId = user._id.toString();
      if (!acquireUserSyncLock(userId)) {
        console.log(`[Background Inventory Worker] A sync is already running for ${user.email} (manual trigger or another entry point); skipping this user for this cycle.`);
        continue;
      }
      try {
        // 1. eBay Inventory Sync
        const isEbayConnected = (user.ebayAccount?.connected && (user.ebayAccount?.accessToken || user.ebayAccount?.refreshToken)) || (user.ebay?.connected);
        if (isEbayConnected) {
          try {
            await syncEbayInventory({ user: { id: userId } }, null);
          } catch (ebayErr) {
            console.warn(`[Background Inventory Worker] eBay inventory sync notice:`, ebayErr.message);
          }
        }

        // 2. Etsy Inventory Sync
        if (user.etsyAccount?.connected && user.etsyAccount?.shopId) {
          try {
            await syncEtsyInventory({ user: { id: userId } }, null);
          } catch (etsyErr) {
            console.warn(`[Background Inventory Worker] Etsy inventory sync notice:`, etsyErr.message);
          }
        }

        // 3. Poshmark Inventory Sync
        if (user.poshmarkAccount?.connected && user.poshmarkAccount?.username) {
          try {
            console.log(`[Background Inventory Worker] Syncing Poshmark closet for @${user.poshmarkAccount.username}...`);
            const scraped = await scrapePoshmarkCloset(user.poshmarkAccount.username, user.poshmarkAccount);
            if (Array.isArray(scraped) && scraped.length > 0) {
              const activePoshIds = new Set(scraped.filter(i => i.status === 'active').map(i => i.poshmarkListingId).filter(Boolean));
              
              const poshOps = scraped.map(item => ({
                updateOne: {
                  filter: { user: userId, source: 'poshmark', poshmarkListingId: item.poshmarkListingId },
                  update: {
                    $set: {
                      title: item.title,
                      description: item.description,
                      selling_price: parseFloat(item.price) || 0,
                      sku: item.sku || '',
                      images: item.images || [],
                      status: item.status === 'active' ? 'active' : 'inactive',
                      poshmarkState: item.poshmarkState,
                      poshmarkUrl: item.poshmarkUrl,
                      // The scraper has read these from Poshmark for a while; this update just never
                      // saved them, so every edit on a Poshmark-sourced item showed them blank.
                      brand: item.brand || '',
                      size: item.size || '',
                      color: item.color || '',
                      category: item.category || 'Clothing',
                      categoryId: item.categoryId || '',
                      updated_at: Date.now()
                    }
                  },
                  upsert: item.status === 'active'
                }
              }));

              if (poshOps.length > 0) {
                // See the matching comment in syncUserInventoryUnlocked's Poshmark block: a schema-cast
                // failure on one $set field silently drops that op under ordered:false, with no thrown
                // error - this warning is the only signal a recurrence would otherwise leave behind.
                try {
                  const bwResult = await Product.bulkWrite(poshOps, { ordered: false });
                  if (bwResult.matchedCount + bwResult.upsertedCount < poshOps.length * 0.9) {
                    console.warn(`[Background Inventory Worker] Poshmark bulkWrite only touched ${bwResult.matchedCount + bwResult.upsertedCount}/${poshOps.length} ops (matched=${bwResult.matchedCount}, upserted=${bwResult.upsertedCount}) - check for a schema-cast mismatch on one of the $set fields.`);
                  }
                } catch (bwErr) {
                  console.error(`[Background Inventory Worker] Poshmark bulkWrite failed:`, bwErr.message);
                }
              }

              // Listings missing from the closet are gone from Poshmark: mark them removed, not just inactive.
              const allPoshIds = new Set(scraped.map(x => x.poshmarkListingId).filter(Boolean));

              // Safety: a scrape that comes back with far fewer active items than were already known
              // live is more likely an incomplete/partial read (pagination hiccup, rate limit, a
              // transient Poshmark error) than a sudden mass-delist. Clearing poshmarkListingId on a
              // false read makes that record look "unlinked" to the next import pass, which then
              // creates a brand new duplicate Listing for the exact same item - repeating every cycle
              // and never actually fixing itself. Skipping the clearing step on a suspicious read costs
              // one cycle of staleness; running it anyway costs an accumulating pile of ghost listings.
              const previousActiveCount = await Listing.countDocuments({ user: userId, poshmarkStatus: { $in: ['published', 'active'] } });
              const scrapeLooksIncomplete = previousActiveCount >= 10 && activePoshIds.size < previousActiveCount * 0.5;
              if (scrapeLooksIncomplete) {
                console.warn(`[Background Inventory Worker] Poshmark scrape for @${user.poshmarkAccount.username} looks incomplete (${activePoshIds.size} active vs ${previousActiveCount} previously known) - skipping removal/ID-clearing this cycle.`);
              } else {
                await Product.updateMany(
                  { user: userId, source: 'poshmark', poshmarkListingId: { $nin: Array.from(allPoshIds) } },
                  // status also flips here, not only when it was literally 'active' (see below) - a
                  // product's status can read 'live' or other values, and leaving status untouched
                  // keeps it eligible for the unlinked-import pass even once it's confirmed gone from
                  // the closet entirely, recreating a fresh Listing for it every cycle forever.
                  { $set: { poshmarkState: 'removed', status: 'inactive', updated_at: Date.now() } }
                );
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

                  await reconcilePlatformMissStreak(userId, 'poshmark', activePoshIds);
                }
              }
            }
          } catch (poshErr) {
            console.warn(`[Background Inventory Worker] Poshmark inventory sync notice:`, poshErr.message);
          }
        }

        // 4. Mercari Inventory Sync
        if (user.mercariAccount?.connected && user.mercariAccount?.sessionCookie) {
          try {
            console.log(`[Background Inventory Worker] Syncing Mercari closet for ${user.email}...`);
            const scrapedMerc = await scrapeMercariCloset(user.mercariAccount?.username || 'user', user.mercariAccount);
            if (Array.isArray(scrapedMerc) && scrapedMerc.length > 0) {
              const activeMercIds = new Set(scrapedMerc.filter(i => i.status === 'active').map(i => i.mercariListingId).filter(Boolean));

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

                await reconcilePlatformMissStreak(userId, 'mercari', activeMercIds);
              }
            }
          } catch (mercErr) {
            console.warn(`[Background Inventory Worker] Mercari inventory sync notice:`, mercErr.message);
          }
        }

        // 5. Recheck Master Listing Platform Statuses & Reconcile Orders
        await recheckMasterListingStatuses(userId);

        // 5.4 Live check by listing ID, same as Sync Now, so this 12-hour cycle does not skip it
        let liveResult = null;
        try {
          const { syncMasterStatuses } = require('./masterStatusSync');
          liveResult = await syncMasterStatuses(userId, { apply: true });
        } catch (liveErr) {
          console.warn(`[Background Inventory Worker] Live ID check notice for ${user.email}:`, liveErr.message);
        }

        // 5.5 Auto-Import newly discovered channel items (title/SKU auto-merge is off; see Smart Merge)
        let newItemsCount = 0;
        try {
          const autoRes = await autoImportAndMergeUnlinkedChannels(userId);
          newItemsCount = autoRes.newItemsCount || 0;
        } catch (autoErr) {
          console.warn(`[Background Inventory Worker] Auto-import notice for ${user.email}:`, autoErr.message);
        }

        // 5.6 Verified cross-platform merge: scan (photo + size + brand, same bar as Smart Merge) and
        // apply automatically. A record is only ever folded (mergedInto), never deleted, so this is reversible.
        let mergedItemsCount = 0;
        try {
          const { scanAndWait } = require('./mergeScanJob');
          const { applyMerges } = require('./mergeApply');
          const scan = await scanAndWait(userId, 45000);
          if (scan.status === 'done' && scan.suggestions && scan.suggestions.length) {
            const mergeReport = await applyMerges(userId, scan.suggestions, { apply: true });
            mergedItemsCount = mergeReport.merged_records || 0;
          }
        } catch (mergeErr) {
          console.warn(`[Background Inventory Worker] Auto-merge notice for ${user.email}:`, mergeErr.message);
        }

        // 6. Record lastSyncSummary for User so popup triggers on frontend (on app open & live)
        try {
          const allUserListings = await Listing.find({ user: userId, status: { $ne: 'sold' } }).lean();

          const connectedPlatforms = [];
          if (user.ebayAccount?.connected || user.ebay?.connected) connectedPlatforms.push('eBay');
          if (user.poshmarkAccount?.connected) connectedPlatforms.push('Poshmark');
          if (user.mercariAccount?.connected) connectedPlatforms.push('Mercari');
          if (user.etsyAccount?.connected) connectedPlatforms.push('Etsy');

          user.lastSyncSummary = {
            syncedAt: new Date(),
            totalProcessed: allUserListings.length,
            newItemsCount: newItemsCount,
            mergedItemsCount: mergedItemsCount,
            platforms: connectedPlatforms,
            live: liveResult ? { active: liveResult.live.active, delisted: liveResult.live.delisted, sold: liveResult.live.sold, changed: liveResult.changed } : undefined,
            shownToUser: false
          };
          user.markModified('lastSyncSummary');
          await user.save();
          console.log(`[Background Inventory Worker] Recorded sync summary for ${user.email}: New=+${newItemsCount}, Merged=${mergedItemsCount} (shownToUser: false)`);
        } catch (sumErr) {
          console.warn(`[Background Inventory Worker] Failed to record sync summary for ${user.email}:`, sumErr.message);
        }

      } catch (userErr) {
        console.error(`[Background Inventory Worker] Error processing user ${user.email}:`, userErr.message);
      } finally {
        releaseUserSyncLock(userId);
      }
    }

    console.log(isFullCycle
      ? '[Background Inventory Worker] 12-hour All-Platform Inventory Import & Sync cycle completed.'
      : `[Background Inventory Worker] Manual sync completed for ${users.length} user(s).`);
  } catch (err) {
    console.error('[Background Inventory Worker] Fatal error during inventory sync cycle:', err.message);
  } finally {
    if (isFullCycle) isInventorySyncRunning = false;
  }
}

/**
 * Starts the automated periodic background sync workers (24/7 background cron).
 */
function startBackgroundSyncWorker() {
  if (ordersCronTask) {
    console.log('[Background Sync Worker] Workers already initialized.');
    return;
  }

  console.log('[Background Sync Worker] Initializing 24/7 automated background workers:');
  console.log(' - Sales & Auto-Delist Sync: Every 10 minutes');
  console.log(' - All-Platform Closet Import & Inventory Sync: Every 12 hours (00:00 & 12:00)');

  // Initial sales sync after 3 minutes (allows server to boot up smoothly without freezing event loop)
  setTimeout(() => {
    console.log('[Background Sync Worker] Running initial startup sales sync...');
    runBackgroundSyncCycle().catch(e => console.error('[Background Sync Worker] Initial sales sync error:', e.message));
  }, 180000);

  // Initial inventory sync & status recheck after 8 minutes
  setTimeout(() => {
    console.log('[Background Sync Worker] Running initial startup inventory sync & status recheck...');
    runBackgroundInventorySyncCycle().catch(e => console.error('[Background Sync Worker] Initial inventory sync error:', e.message));
  }, 480000);

  // Schedule sales & auto-delist sync every 10 minutes
  ordersCronTask = cron.schedule('*/10 * * * *', () => {
    runBackgroundSyncCycle().catch(e => console.error('[Background Sync Worker] Scheduled sales sync error:', e.message));
  });

  // Schedule all-platform closet import & inventory sync every 12 hours (00:00 and 12:00)
  inventoryCronTask = cron.schedule('0 */12 * * *', () => {
    console.log('[Background Inventory Worker] Triggering scheduled 12-hour full closet import & inventory sync cycle...');
    runBackgroundInventorySyncCycle().catch(e => console.error('[Background Sync Worker] Scheduled 12-hour inventory sync error:', e.message));
  });
}

function stopBackgroundSyncWorker() {
  if (ordersCronTask) {
    ordersCronTask.stop();
    ordersCronTask = null;
  }
  if (inventoryCronTask) {
    inventoryCronTask.stop();
    inventoryCronTask = null;
  }
  console.log('[Background Sync Worker] All workers stopped.');
}

/**
 * Synchronizes live marketplace inventory for a specific user across all connected channels.
 */
// One sync per user at a time, shared with the background cron and each platform's own "Sync X"
// button via acquireUserSyncLock/releaseUserSyncLock above - a second request (double click, cron
// overlap, a dedicated-platform sync) would otherwise race the same records.
async function syncUserInventory(userId) {
  const key = String(userId);
  if (!acquireUserSyncLock(key)) {
    console.log(`[Sync User Inventory] A sync is already running for ${key}; skipping this request.`);
    return { skipped: 'already running' };
  }
  try {
    return await syncUserInventoryUnlocked(userId);
  } finally {
    releaseUserSyncLock(key);
  }
}

async function syncUserInventoryUnlocked(userId) {
  const user = await User.findById(userId);
  if (!user) throw new Error('User not found');

  const results = {
    ebay: { status: 'skipped', count: 0 },
    etsy: { status: 'skipped', count: 0 },
    poshmark: { status: 'skipped', count: 0 },
    mercari: { status: 'skipped', count: 0 }
  };

  // 1. eBay Inventory Sync
  const isEbayConnected = (user.ebayAccount?.connected && (user.ebayAccount?.accessToken || user.ebayAccount?.refreshToken)) || (user.ebay?.connected);
  if (isEbayConnected) {
    try {
      const ebayRes = await syncEbayInventory({ user: { id: userId } }, null);
      results.ebay = { status: 'success', count: ebayRes?.count || 0 };
    } catch (ebayErr) {
      console.warn(`[Sync User Inventory] eBay inventory sync notice:`, ebayErr.message);
      results.ebay = { status: 'failed', error: ebayErr.message };
    }
  }

  // 2. Etsy Inventory Sync
  if (user.etsyAccount?.connected && user.etsyAccount?.shopId) {
    try {
      const etsyRes = await syncEtsyInventory({ user: { id: userId } }, null);
      results.etsy = { status: 'success', count: etsyRes?.count || 0 };
    } catch (etsyErr) {
      console.warn(`[Sync User Inventory] Etsy inventory sync notice:`, etsyErr.message);
      results.etsy = { status: 'failed', error: etsyErr.message };
    }
  }

  // 3. Poshmark Inventory Sync
  if (user.poshmarkAccount?.connected && user.poshmarkAccount?.username) {
    try {
      console.log(`[Sync User Inventory] Syncing Poshmark closet for @${user.poshmarkAccount.username}...`);
      const scraped = await scrapePoshmarkCloset(user.poshmarkAccount.username, user.poshmarkAccount);
      if (Array.isArray(scraped) && scraped.length > 0) {
        const activePoshIds = new Set(scraped.filter(i => i.status === 'active').map(i => i.poshmarkListingId).filter(Boolean));
        
        const poshOps = scraped.map(item => ({
          updateOne: {
            filter: { user: userId, source: 'poshmark', poshmarkListingId: item.poshmarkListingId },
            update: {
              $set: {
                title: item.title,
                description: item.description,
                selling_price: parseFloat(item.price) || 0,
                sku: item.sku || '',
                images: item.images || [],
                status: item.status === 'active' ? 'active' : 'inactive',
                poshmarkState: item.poshmarkState,
                poshmarkUrl: item.poshmarkUrl,
                brand: item.brand || '',
                size: item.size || '',
                color: item.color || '',
                category: item.category || 'Clothing',
                categoryId: item.categoryId || '',
                updated_at: Date.now()
              }
            },
            upsert: item.status === 'active'
          }
        }));

        if (poshOps.length > 0) {
          // A schema-cast failure on any single $set field (e.g. a non-string value reaching a
          // String field) silently drops that whole op from the batch under ordered:false, with
          // matchedCount/modifiedCount just coming back lower - no thrown error, no write-error entry.
          // That's exactly how a bad `color` value once left most of a closet's items unsynced while
          // looking like a normal "success" result. Logging the counts makes a recurrence visible.
          try {
            const bwResult = await Product.bulkWrite(poshOps, { ordered: false });
            if (bwResult.matchedCount + bwResult.upsertedCount < poshOps.length * 0.9) {
              console.warn(`[Sync User Inventory] Poshmark bulkWrite only touched ${bwResult.matchedCount + bwResult.upsertedCount}/${poshOps.length} ops (matched=${bwResult.matchedCount}, upserted=${bwResult.upsertedCount}) - check for a schema-cast mismatch on one of the $set fields.`);
            }
          } catch (bwErr) {
            console.error(`[Sync User Inventory] Poshmark bulkWrite failed:`, bwErr.message);
          }
        }

        // Listings missing from the closet are gone from Poshmark: mark them removed, not just inactive.
        const allPoshIds = new Set(scraped.map(x => x.poshmarkListingId).filter(Boolean));

        // Safety: see the matching guard in runBackgroundInventorySyncCycle - a scrape with far fewer
        // active items than already known live is more likely incomplete than a mass-delist, and
        // clearing poshmarkListingId on a false read spawns a duplicate "unlinked" Listing every cycle.
        const previousActiveCount = await Listing.countDocuments({ user: userId, poshmarkStatus: { $in: ['published', 'active'] } });
        const scrapeLooksIncomplete = previousActiveCount >= 10 && activePoshIds.size < previousActiveCount * 0.5;
        if (scrapeLooksIncomplete) {
          console.warn(`[Sync User Inventory] Poshmark scrape for @${user.poshmarkAccount.username} looks incomplete (${activePoshIds.size} active vs ${previousActiveCount} previously known) - skipping removal/ID-clearing this run.`);
        } else {
          await Product.updateMany(
            { user: userId, source: 'poshmark', poshmarkListingId: { $nin: Array.from(allPoshIds) } },
            { $set: { poshmarkState: 'removed', status: 'inactive', updated_at: Date.now() } }
          );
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

            await reconcilePlatformMissStreak(userId, 'poshmark', activePoshIds);
          }
        }
        results.poshmark = { status: 'success', count: scraped.length };
      }
    } catch (poshErr) {
      console.warn(`[Sync User Inventory] Poshmark inventory sync notice:`, poshErr.message);
      results.poshmark = { status: 'failed', error: poshErr.message };
    }
  }

  // 4. Mercari Inventory Sync
  if (user.mercariAccount?.connected && user.mercariAccount?.sessionCookie) {
    try {
      console.log(`[Sync User Inventory] Syncing Mercari closet for ${user.email}...`);
      const scrapedMerc = await scrapeMercariCloset(user.mercariAccount?.username || 'user', user.mercariAccount);
      if (Array.isArray(scrapedMerc) && scrapedMerc.length > 0) {
        const activeMercIds = new Set(scrapedMerc.filter(i => i.status === 'active').map(i => i.mercariListingId).filter(Boolean));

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

          await reconcilePlatformMissStreak(userId, 'mercari', activeMercIds);
        }
        results.mercari = { status: 'success', count: scrapedMerc.length };
      }
    } catch (mercErr) {
      console.warn(`[Sync User Inventory] Mercari inventory sync notice:`, mercErr.message);
      results.mercari = { status: 'failed', error: mercErr.message };
    }
  }

  // 5. Recheck Master Listing Platform Statuses & Reconcile Orders
  await recheckMasterListingStatuses(userId);
  await reconcileOrdersAndMasterListings(userId);

  // 5.4 Live check by listing ID first, so the import below works on the real status
  let liveResult = null;
  try {
    const { syncMasterStatuses } = require('./masterStatusSync');
    liveResult = await syncMasterStatuses(userId, { apply: true });
  } catch (liveErr) {
    console.warn('[Sync User Inventory] Live ID check notice:', liveErr.message);
  }

  // 5.5 Auto-Import and Auto-Merge newly discovered channel items
  let newItemsCount = 0;
  let mergedItemsCount = 0;
  try {
    const autoRes = await autoImportAndMergeUnlinkedChannels(userId);
    newItemsCount = autoRes.newItemsCount || 0;
    mergedItemsCount = autoRes.mergedItemsCount || 0;
  } catch (autoErr) {
    console.warn(`[Sync User Inventory] Auto-import notice:`, autoErr.message);
  }

  // Manual "Sync Now" runs do not touch lastSyncSummary / the "Sync Complete" popup. That popup is
  // meant to always reflect the 12-hour background cron's result and to surface once per login - a
  // manual click overwriting it with its own (often much smaller, same-minute) numbers made the popup
  // show stale-looking "+0 / 0" results instead of the real 12-hour reconciliation. Only
  // runBackgroundInventorySyncCycle below writes lastSyncSummary now.
  console.log(`[Sync Summary] Manual sync finished for User ${userId}: New=${newItemsCount}, Merged=${mergedItemsCount} (not recorded to lastSyncSummary - that reflects the 12-hour cron only)`);

  return results;
}

module.exports = {
  startBackgroundSyncWorker,
  stopBackgroundSyncWorker,
  runBackgroundSyncCycle,
  runBackgroundInventorySyncCycle,
  syncUserInventory,
  recheckMasterListingStatuses,
  reconcileOrdersAndMasterListings,
  autoImportAndMergeUnlinkedChannels,
  reconcilePlatformMissStreak,
  acquireUserSyncLock,
  releaseUserSyncLock,
  isUserSyncLocked
};

