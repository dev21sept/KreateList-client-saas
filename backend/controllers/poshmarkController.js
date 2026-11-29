const Listing = require('../models/Listing');
const User = require('../models/User');
const Product = require('../models/Product');
const { scrapePoshmarkCloset, resolvePoshmarkUsernameFromListing } = require('../services/externalImportService');
const { publishToPoshmark } = require('../services/backendPublishService');
const { loginToPoshmark, verify2FA } = require('../services/poshmarkLoginService');
const { acquireUserSyncLock, releaseUserSyncLock, runBackgroundInventorySyncCycle } = require('../services/backgroundSyncService');
const { cleanupPlatformDisconnect } = require('../services/platformDisconnectService');
const { runFullAccountAnalysis } = require('../services/adaptiveAnalysisOrchestrator');

/**
 * A seller's stored poshmarkAccount.username can be stale - some connect flows
 * saved the raw login email/identifier instead of the real closet handle, so
 * closet-level calls (which need the real handle, unlike single-listing lookups)
 * silently return nothing. Self-heal it using one of the seller's own already-
 * known listing IDs, whose detail response reports the real creator_username.
 */
async function resolveRealPoshmarkUsername(userId, poshAccount) {
  if (!poshAccount?.username || !poshAccount.username.includes('@') || !poshAccount.sessionCookie) {
    return poshAccount?.username || null;
  }
  const sampleListing = await Listing.findOne({ user: userId, poshmarkListingId: { $exists: true, $ne: '' } }).select('poshmarkListingId').lean();
  if (!sampleListing) return poshAccount.username;

  const realUsername = await resolvePoshmarkUsernameFromListing(sampleListing.poshmarkListingId, poshAccount);
  if (realUsername && realUsername !== poshAccount.username) {
    console.log(`[Poshmark Controller] Self-healed username from stale "${poshAccount.username}" to real handle "${realUsername}"`);
    poshAccount.username = realUsername;
  }
  return poshAccount.username;
}

// @desc    Connect Poshmark credentials manually or via extension (cookies / token)
// @route   POST /api/poshmark/connect
// @access  Private
exports.poshmarkConnect = async (req, res) => {
  try {
    const { username, sessionCookie, csrfToken, disconnect } = req.body;

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (disconnect) {
      user.poshmarkAccount = {
        connected: false,
        username: '',
        sessionCookie: '',
        csrfToken: '',
        connectedAt: null
      };
      await cleanupPlatformDisconnect(req.user.id, 'poshmark');
      await user.save();
      return res.status(200).json({
        success: true,
        message: 'Poshmark account disconnected successfully.',
        data: user.poshmarkAccount
      });
    }

    if (!username || !sessionCookie || !csrfToken) {
      return res.status(400).json({ success: false, message: 'username, sessionCookie, and csrfToken are required.' });
    }

    user.poshmarkAccount = {
      connected: true,
      username: username.trim(),
      sessionCookie: sessionCookie.trim(),
      csrfToken: csrfToken.trim(),
      connectedAt: new Date()
    };

    await user.save();

    // Pull this seller's Poshmark listings into Master immediately rather than waiting
    // for the next scheduled cycle - fire-and-forget, the connect response doesn't wait on it.
    runBackgroundInventorySyncCycle([user._id]).catch(e =>
      console.error('[Poshmark Controller] Post-connect sync failed:', e.message)
    );
    runFullAccountAnalysis(user._id).catch(e =>
      console.error('[Poshmark Controller] Post-connect Adaptive AI analysis failed:', e.message)
    );

    res.status(200).json({
      success: true,
      message: 'Poshmark account connected successfully!',
      data: user.poshmarkAccount
    });
  } catch (err) {
    console.error(`[Poshmark Controller] Connect error:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Connect Poshmark credentials via direct password login
// @route   POST /api/poshmark/connect-password
// @access  Private
exports.poshmarkConnectPassword = async (req, res) => {
  try {
    const { username, password, domain } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required.'
      });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const loginResult = await loginToPoshmark(username, password, domain || 'poshmark.com', req.user.id);
    
    if (loginResult['2faRequired']) {
      return res.status(200).json({
        success: true,
        '2faRequired': true,
        sessionId: loginResult.sessionId,
        message: loginResult.message
      });
    }

    if (!loginResult.success) {
      return res.status(400).json({
        success: false,
        message: loginResult.message || 'Direct login failed.'
      });
    }

    user.poshmarkAccount = {
      connected: true,
      username: loginResult.username,
      sessionCookie: loginResult.sessionCookie,
      csrfToken: loginResult.csrfToken,
      connectedAt: new Date()
    };
    
    await user.save();

    runBackgroundInventorySyncCycle([user._id]).catch(e =>
      console.error('[Poshmark Controller] Post-connect sync failed:', e.message)
    );
    runFullAccountAnalysis(user._id).catch(e =>
      console.error('[Poshmark Controller] Post-connect Adaptive AI analysis failed:', e.message)
    );

    res.status(200).json({
      success: true,
      message: 'Poshmark account connected successfully via Cloud Login!',
      data: user.poshmarkAccount
    });
  } catch (err) {
    console.error(`[Poshmark Controller] Connect password error:`, err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Verify Poshmark 2FA code
// @route   POST /api/poshmark/verify-2fa
// @access  Private
exports.poshmarkVerify2FA = async (req, res) => {
  try {
    const { sessionId, code } = req.body;

    if (!sessionId || !code) {
      return res.status(400).json({
        success: false,
        message: 'Session ID and verification code are required.'
      });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const verifyResult = await verify2FA(sessionId, code);

    user.poshmarkAccount = {
      connected: true,
      username: verifyResult.username,
      sessionCookie: verifyResult.sessionCookie,
      csrfToken: verifyResult.csrfToken,
      connectedAt: new Date()
    };

    await user.save();

    runBackgroundInventorySyncCycle([user._id]).catch(e =>
      console.error('[Poshmark Controller] Post-connect sync failed:', e.message)
    );
    runFullAccountAnalysis(user._id).catch(e =>
      console.error('[Poshmark Controller] Post-connect Adaptive AI analysis failed:', e.message)
    );

    res.status(200).json({
      success: true,
      message: 'Poshmark account connected successfully via 2FA!',
      data: user.poshmarkAccount
    });
  } catch (err) {
    console.error(`[Poshmark Controller] Verify 2FA error:`, err.message);
    res.status(400).json({ success: false, message: err.message });
  }
};

// @desc    Import external inventory from Poshmark closet
// @route   POST /api/poshmark/import
// @access  Private
exports.poshmarkImportCloset = async (req, res) => {
  // Shares the same per-user lock as the background cron and the manual "Sync Now" button: two of
  // them scraping/writing this user's Poshmark products at once race the same documents.
  if (!acquireUserSyncLock(req.user.id)) {
    return res.status(409).json({
      success: false,
      message: 'A Poshmark sync is already running for your account. Please wait for it to finish.'
    });
  }
  try {
    const { username } = req.body;

    if (!username) {
      return res.status(400).json({
        success: false,
        message: 'Please provide Poshmark username'
      });
    }

    const cleanUsername = username.trim();
    console.log(`[Poshmark Controller] Starting closet import for: ${cleanUsername}, UserID: ${req.user.id}`);

    const user = await User.findById(req.user.id);
    const poshAccount = user?.poshmarkAccount || {};
    const resolvedUsername = await resolveRealPoshmarkUsername(req.user.id, poshAccount) || cleanUsername;
    const scrapedListings = await scrapePoshmarkCloset(resolvedUsername, poshAccount);

    if (user && user.poshmarkAccount && poshAccount.username && user.poshmarkAccount.username !== poshAccount.username) {
      user.poshmarkAccount.username = poshAccount.username;
      user.markModified('poshmarkAccount');
      await user.save();
      console.log(`[Poshmark Controller] Saved resolved username (${poshAccount.username}) to DB`);
    }

    let importCount = 0;
    let duplicateCount = 0;
    const importedItems = [];

    const scrapedPoshmarkIds = new Set(scrapedListings.map(s => s.poshmarkListingId).filter(Boolean));
    const scrapedSkus = new Set(scrapedListings.map(s => s.sku).filter(Boolean));

    for (const item of scrapedListings) {
      // Check for duplicate in DB for this user in Product collection
      let existingProduct = null;
      if (item.poshmarkListingId || item.poshmarkUrl) {
        const duplicateQuery = { 
          user: req.user.id, 
          source: 'poshmark',
          $or: [
            item.poshmarkListingId ? { poshmarkListingId: item.poshmarkListingId } : null,
            item.poshmarkUrl ? { poshmarkUrl: item.poshmarkUrl } : null
          ].filter(Boolean)
        };
        existingProduct = await Product.findOne(duplicateQuery);
      }

      const resolvedStatus = item.status === 'active' ? 'live' : 'inactive';

      if (existingProduct) {
        // If it exists, merge the Poshmark details and update status
        existingProduct.poshmarkListingId = item.poshmarkListingId;
        existingProduct.poshmarkUrl = item.poshmarkUrl;
        if (existingProduct.status !== resolvedStatus) {
          existingProduct.status = resolvedStatus;
        }
        if (item.brand && !existingProduct.brand) existingProduct.brand = item.brand;
        if (item.size && !existingProduct.size) existingProduct.size = item.size;
        if (item.images && item.images.length > 0) {
          existingProduct.images = item.images;
        }
        if (item.thumbnail) {
          existingProduct.thumbnail = item.thumbnail;
        }
        existingProduct.poshmarkState = item.poshmarkState || existingProduct.poshmarkState;
        existingProduct.updated_at = Date.now();
        await existingProduct.save();
        duplicateCount++;
        continue;
      }

      // Prepare Product payload
      const productPayload = {
        user: req.user.id,
        title: item.title,
        description: item.description,
        selling_price: parseFloat(item.price) || 0,
        sku: item.sku,
        brand: item.brand || '',
        size: item.size || '',
        images: item.images,
        thumbnail: item.thumbnail || (item.images && item.images[0]) || '',
        source: 'poshmark',
        status: resolvedStatus,
        poshmarkState: item.poshmarkState || null,
        poshmarkListingId: item.poshmarkListingId,
        poshmarkUrl: item.poshmarkUrl,
        updated_at: Date.now()
      };

      const newProduct = await Product.create(productPayload);
      importedItems.push(newProduct);
      importCount++;
    }

    // Reconcile: a record whose Poshmark post is not in the closet anymore is removed from Poshmark.
    // Safety: scrapePoshmarkCloset falls back to an unauthenticated public-page scrape when the
    // authenticated REST call times out/fails, and that fallback can return a tiny fraction of the
    // real closet (sometimes 0). Reconciling against a partial read marks genuinely-active items
    // "removed", which this count check (mirrors backgroundSyncService.js's own guard) prevents.
    let removedCount = 0;
    const previouslyActiveCount = await Product.countDocuments({ user: req.user.id, source: 'poshmark', poshmarkState: { $ne: 'removed' } });
    const scrapeLooksIncomplete = previouslyActiveCount >= 10 && scrapedPoshmarkIds.size < previouslyActiveCount * 0.5;
    if (scrapeLooksIncomplete) {
      console.warn(`[Poshmark Controller] Closet scrape for ${cleanUsername} looks incomplete (${scrapedPoshmarkIds.size} items vs ${previouslyActiveCount} previously known active) - skipping removal reconcile this run.`);
    } else if (scrapedListings.length > 0) {
      const allDbProducts = await Product.find({ user: req.user.id, source: 'poshmark' });
      for (const dbP of allDbProducts) {
        const matched = (dbP.poshmarkListingId && scrapedPoshmarkIds.has(dbP.poshmarkListingId)) ||
                        (dbP.sku && scrapedSkus.has(dbP.sku));
        if (!matched && dbP.poshmarkState !== 'removed') {
          dbP.poshmarkState = 'removed';
          dbP.status = 'inactive';
          dbP.updated_at = Date.now();
          await dbP.save();
          removedCount++;
        }
      }
    }

    // Counts of the real Poshmark states in this closet (for the success message)
    const stateCounts = scrapedListings.reduce((acc, s) => {
      const k = s.poshmarkState || 'unknown';
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});

    res.status(200).json({
      success: true,
      message: `Poshmark closet import completed for ${cleanUsername}`,
      data: {
        totalFound: scrapedListings.length,
        importedCount: importCount,
        skippedDuplicates: duplicateCount,
        removedCount,
        stateCounts,
        listings: importedItems
      }
    });

  } catch (err) {
    console.error(`[Poshmark Controller] Error importing closet:`, err.message);
    res.status(500).json({
      success: false,
      message: `Failed to import Poshmark closet: ${err.message}`
    });
  } finally {
    releaseUserSyncLock(req.user.id);
  }
};

// @desc    Publish draft listing directly to Poshmark using Direct APIs
// @route   POST /api/poshmark/publish/:id
// @access  Private
exports.poshmarkPublish = async (req, res) => {
  try {
    const listingId = req.params.id;

    let listing = await Listing.findById(listingId);
    if (!listing) {
      const Product = require('../models/Product');
      const prod = await Product.findById(listingId);
      if (prod && prod.user.toString() === req.user.id) {
        const matchOr = [{ _id: prod._id }];
        if (prod.ebayListingId) matchOr.push({ ebayListingId: prod.ebayListingId });
        if (prod.poshmarkListingId) matchOr.push({ poshmarkListingId: prod.poshmarkListingId });
        if (prod.mercariListingId) matchOr.push({ mercariListingId: prod.mercariListingId });
        if (prod.etsyListingId) matchOr.push({ etsyListingId: prod.etsyListingId });
        if (prod.depopListingId) matchOr.push({ depopListingId: prod.depopListingId });
        listing = await Listing.findOne({ user: req.user.id, $or: matchOr });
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
            price: prod.selling_price || 0,
            images: prod.images || [],
            status: 'draft'
          });
          listing.poshmarkListingId = prod.poshmarkListingId;
          listing.poshmarkUrl = prod.poshmarkUrl;
          listing.poshmarkStatus = prod.status === 'active' ? 'published' : 'delisted';
          await listing.save();
        }
      }
    }

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    if (listing.user.toString() !== req.user.id) {
      return res.status(401).json({ success: false, message: 'Not authorized to publish this listing' });
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (!user.poshmarkAccount?.connected || !user.poshmarkAccount?.sessionCookie) {
      return res.status(400).json({
        success: false,
        message: 'Your Poshmark account is not connected on the server. Please connect your Poshmark account first.'
      });
    }

    const existingListingId = listing.poshmarkListingId;
    let publishResult;
    let reactivated = false;

    // If listing already exists on Poshmark and is delisted/inactive, try fast direct reactivation first
    if (existingListingId) {
      try {
        console.log(`[Poshmark Controller] Attempting fast direct reactivation for existing Poshmark ID: ${existingListingId}...`);
        const { reactivatePoshmarkListing } = require('../services/backendPublishService');
        const reactivateRes = await reactivatePoshmarkListing(existingListingId, user.poshmarkAccount);
        if (reactivateRes && reactivateRes.success) {
          publishResult = reactivateRes;
          reactivated = true;
          console.log(`[Poshmark Controller] Successfully reactivated Poshmark listing via direct API!`);
        }
      } catch (reactivateErr) {
        console.warn(`[Poshmark Controller] Direct reactivation fallback to full draft publish:`, reactivateErr.message);
      }
    }

    if (!reactivated) {
      console.log(`[Poshmark Controller] Direct publishing listing: ${listingId} to Poshmark`);
      publishResult = await publishToPoshmark(listing, user.poshmarkAccount);
    }

    // Save updated credentials if session cookie was established/updated
    if (user.isModified('poshmarkAccount')) {
      await user.save();
      console.log(`[Poshmark Controller] Updated poshmarkAccount in database with dynamically established session cookie`);
    }

    // Save publish outcome in listing document
    listing.status = 'published';
    listing.poshmarkStatus = 'published';
    listing.errorMessage = null;
    listing.poshmarkListingId = publishResult.id;
    listing.poshmarkUrl = publishResult.url;

    // Automatically update matched Product model cache to keep Channel Inventory synced!
    try {
      const Product = require('../models/Product');
      // Clean up any old duplicate dead/delisted product cache records for this item
      await Product.deleteMany({
        user: listing.user,
        source: 'poshmark',
        $or: [
          listing.sku ? { sku: listing.sku } : null,
          listing.title ? { title: listing.title } : null
        ].filter(Boolean),
        poshmarkListingId: { $ne: publishResult.id }
      });

      // Update or create the single active product record
      await Product.findOneAndUpdate(
        { user: listing.user, source: 'poshmark', $or: [{ sku: listing.sku }, { title: listing.title }, { poshmarkListingId: publishResult.id }] },
        {
          user: listing.user,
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
      console.log(`[Poshmark Controller] Updated and deduplicated synced Product for: ${listing.title}`);
    } catch (cacheErr) {
      console.warn(`[Poshmark Controller] Failed to update matched Product cache:`, cacheErr.message);
    }

    console.log(`[Poshmark Controller] Direct publishing successful! URL: ${publishResult.url}`);

    res.status(200).json({
      success: true,
      message: existingListingId ? 'Listing successfully updated on Poshmark!' : 'Listing successfully published to Poshmark!',
      data: listing
    });
  } catch (err) {
    console.error(`[Poshmark Controller] Direct publishing error:`, err.message);
    
    // Save error on listing
    try {
      const listing = await Listing.findById(req.params.id);
      if (listing) {
        listing.errorMessage = err.message;
        listing.status = 'failed';
        await listing.save();
      }
    } catch (dbErr) {
      console.error('[Poshmark Controller] Failed to update error status on listing:', dbErr.message);
    }

    res.status(500).json({
      success: false,
      message: `Publish failed: ${err.message}`
    });
  }
};

// @desc    Get live channel inventory (scraped on the fly)
// @route   GET /api/poshmark/live
// @access  Private
exports.poshmarkGetLive = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    if (!user.poshmarkAccount?.connected || !user.poshmarkAccount?.username) {
      return res.status(400).json({ success: false, message: 'Poshmark account is not connected.' });
    }
    
    // 1. First return existing synced products from database if available (unless forceRefresh is requested)
    const forceRefresh = req.query.forceRefresh === 'true' || req.query.refresh === 'true';
    // Records no longer in the Poshmark closet ("removed") are not shown.
    const dbProducts = await Product.find({ user: req.user.id, source: 'poshmark', poshmarkState: { $ne: 'removed' } }).sort({ updated_at: -1, createdAt: -1 });
    if (dbProducts.length > 0 && !forceRefresh) {
      const mappedListings = dbProducts.map(p => ({
        _id: p._id,
        title: p.title,
        description: p.description,
        price: p.selling_price || 0,
        sku: p.sku || '',
        brand: p.brand || '',
        size: p.size || '',
        category: p.category || '',
        images: p.images || [],
        thumbnail: p.thumbnail || (p.images && p.images[0]) || '',
        platform: 'poshmark',
        poshmarkListingId: p.poshmarkListingId,
        poshmarkUrl: p.poshmarkUrl,
        quantity: p.quantity || 1,
        // Real Poshmark state: active | hidden | sold | not_for_sale (null for records synced before this change)
        poshmarkState: p.poshmarkState || null,
        status: (p.status === 'live' || p.status === 'active') ? 'active' : 'inactive',
        updated_at: p.updated_at || p.updatedAt,
        created_at: p.created_at || p.createdAt
      }));

      return res.status(200).json({
        success: true,
        data: mappedListings
      });
    }

    // This scrape-and-write path shares the same Product documents as poshmarkImportCloset and the
    // background sync worker; without the same lock, a page-load live-fetch racing a manual "Sync Now"
    // (or the cron) hits the same find-then-create sequence on the same poshmarkListingId and throws an
    // E11000 duplicate key error. If another sync already holds the lock, just serve whatever's in the
    // DB already rather than fail - this endpoint is often called passively, not as an explicit action.
    if (!acquireUserSyncLock(req.user.id)) {
      return res.status(200).json({
        success: true,
        data: dbProducts.map(p => ({
          _id: p._id,
          title: p.title,
          description: p.description,
          price: p.selling_price || 0,
          sku: p.sku || '',
          brand: p.brand || '',
          size: p.size || '',
          category: p.category || '',
          images: p.images || [],
          thumbnail: p.thumbnail || (p.images && p.images[0]) || '',
          platform: 'poshmark',
          poshmarkListingId: p.poshmarkListingId,
          poshmarkUrl: p.poshmarkUrl,
          quantity: p.quantity || 1,
          poshmarkState: p.poshmarkState || null,
          status: (p.status === 'live' || p.status === 'active') ? 'active' : 'inactive',
          updated_at: p.updated_at || p.updatedAt,
          created_at: p.created_at || p.createdAt
        })),
        syncInProgress: true
      });
    }

    try {
    const poshAccount = user.poshmarkAccount || {};
    const username = await resolveRealPoshmarkUsername(req.user.id, poshAccount) || poshAccount.username;
    console.log(`[Poshmark Controller] Fetching live inventory for Poshmark (${username})`);

    const liveListings = await scrapePoshmarkCloset(username, poshAccount);

    if (poshAccount.username && user.poshmarkAccount.username !== poshAccount.username) {
      user.poshmarkAccount.username = poshAccount.username;
      user.markModified('poshmarkAccount');
      await user.save();
      console.log(`[Poshmark Controller] Saved resolved username (${poshAccount.username}) to DB in getLive`);
    }

    const scrapedPoshmarkIds = new Set(liveListings.map(s => s.poshmarkListingId).filter(Boolean));
    const scrapedSkus = new Set(liveListings.map(s => s.sku).filter(Boolean));

    const savedProducts = [];
    for (const item of liveListings) {
      let existingProduct = null;
      if (item.poshmarkListingId || item.poshmarkUrl) {
        const duplicateQuery = { 
          user: req.user.id, 
          source: 'poshmark',
          $or: [
            item.poshmarkListingId ? { poshmarkListingId: item.poshmarkListingId } : null,
            item.poshmarkUrl ? { poshmarkUrl: item.poshmarkUrl } : null
          ].filter(Boolean)
        };
        existingProduct = await Product.findOne(duplicateQuery);
      }

      if (existingProduct) {
        // Update details to match the latest live state
        existingProduct.title = item.title;
        existingProduct.description = item.description;
        existingProduct.selling_price = parseFloat(item.price) || 0;
        existingProduct.brand = item.brand || '';
        existingProduct.size = item.size || '';
        existingProduct.images = item.images;
        existingProduct.status = item.status === 'active' ? 'live' : 'inactive';
        existingProduct.updated_at = Date.now();
        await existingProduct.save();
        savedProducts.push(existingProduct);
      } else {
        const productPayload = {
          user: req.user.id,
          title: item.title,
          description: item.description,
          selling_price: parseFloat(item.price) || 0,
          sku: item.sku,
          brand: item.brand || '',
          size: item.size || '',
          images: item.images,
          source: 'poshmark',
          status: item.status === 'active' ? 'live' : 'inactive',
          poshmarkListingId: item.poshmarkListingId,
          poshmarkUrl: item.poshmarkUrl,
          updated_at: Date.now()
        };
        const newProduct = await Product.create(productPayload);
        savedProducts.push(newProduct);
      }
    }

    // Reconcile missing products
    if (liveListings.length > 0) {
      const allDbProducts = await Product.find({ user: req.user.id, source: 'poshmark' });
      for (const dbP of allDbProducts) {
        const matched = (dbP.poshmarkListingId && scrapedPoshmarkIds.has(dbP.poshmarkListingId)) ||
                        (dbP.sku && scrapedSkus.has(dbP.sku));
        if (!matched && (dbP.status === 'live' || dbP.status === 'active')) {
          dbP.status = 'inactive';
          dbP.updated_at = Date.now();
          await dbP.save();
        }
      }
    }
    
    res.status(200).json({
      success: true,
      data: savedProducts
    });
    } finally {
      releaseUserSyncLock(req.user.id);
    }
  } catch (err) {
    console.error(`[Poshmark Controller] Error getting live inventory:`, err.message);
    res.status(200).json({ success: false, message: err.message, data: [] });
  }
};
