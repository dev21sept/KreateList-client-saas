const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const ebayService = require('../services/ebayService');
const User = require('../models/User');
const Product = require('../models/Product');
const DeletedProduct = require('../models/DeletedProduct');
const Order = require('../models/Order');
const { cleanupPlatformDisconnect } = require('../services/platformDisconnectService');
// Lazy-required where used, not at top level: backgroundSyncService itself requires this
// controller (for syncOrders/syncInventory), so a top-level require here would be circular.
function triggerPostConnectSync(userId) {
  require('../services/backgroundSyncService').runBackgroundInventorySyncCycle([userId])
    .catch(e => console.error('[eBay Controller] Post-connect sync failed:', e.message));
  require('../services/adaptiveAnalysisOrchestrator').runFullAccountAnalysis(userId)
    .catch(e => console.error('[eBay Controller] Post-connect Adaptive AI analysis failed:', e.message));
}

// Helper to get active user's connection details
async function getValidToken(userId) {
  try {
    const user = await User.findById(userId);
    if (!user || !user.ebayAccount || !user.ebayAccount.refreshToken) {
      console.error(`--- CRITICAL: Refresh Token missing from Database for user: ${userId} ---`);
      return null;
    }

    let accessToken = user.ebayAccount.accessToken;
    let expiresAt = user.ebayAccount.tokenExpires;

    // If expired or about to expire in 5 mins
    if (!expiresAt || Date.now() > new Date(expiresAt).getTime() - 300000) {
      console.log(`--- REFRESHING EBAY TOKEN FOR USER: ${userId} ---`);
      try {
        const newAccessToken = await ebayService.refreshUserToken(user.ebayAccount.refreshToken);
        accessToken = newAccessToken;
        user.ebayAccount.accessToken = newAccessToken;
        user.ebayAccount.tokenExpires = new Date(Date.now() + 7200 * 1000); // 2 hours

        await user.save();
        console.log('--- TOKEN REFRESHED SUCCESSFULLY ---');
      } catch (err) {
        console.error('--- TOKEN REFRESH FAILED. RE-LOGIN REQUIRED ---', err.message);
        return null;
      }
    }
    return accessToken;
  } catch (error) {
    console.error('Fatal Token Error:', error.message);
    return null;
  }
}

exports.getValidToken = getValidToken;


// Helpers for profile extraction
function extractSellerProfile(profile) {
  const businessName = profile?.businessAccount?.name || null;
  const businessEmail = profile?.businessAccount?.email || null;
  const profileName =
    businessName ||
    profile?.userId ||
    profile?.username ||
    [profile?.firstName, profile?.lastName].filter(Boolean).join(' ').trim() ||
    null;
  const profileEmail =
    businessEmail ||
    profile?.email ||
    profile?.primaryEmail ||
    profile?.emailAddress ||
    null;

  return {
    name: profileName,
    email: profileEmail
  };
}

// Handle eBay Marketplace Account Deletion Notification (Mandatory for Compliance)
exports.handleDeletionNotification = async (req, res) => {
  try {
    const challengeCode = req.query.challenge_code;
    
    // 1. Handle Challenge Verification (GET)
    if (challengeCode) {
      const verificationToken = process.env.EBAY_VERIFICATION_TOKEN;
      const baseUrl = (process.env.BACKEND_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      const endpoint = `${baseUrl}/api/ebay/deletion`;
      
      if (!verificationToken) {
        console.warn(`[EBAY DELETION] Warning: EBAY_VERIFICATION_TOKEN not set in .env`);
      }

      const hash = crypto.createHash('sha256');
      hash.update(challengeCode + (verificationToken || '') + endpoint);
      const responseHash = hash.digest('hex');

      return res.status(200).json({
        challengeResponse: responseHash
      });
    }

    // 2. Handle Actual Notification (POST)
    if (req.method === 'POST') {
      return res.status(200).send('OK');
    }

    return res.status(400).send('Invalid Request');
  } catch (error) {
    console.error(`❌ [EBAY DELETION CRASH]:`, {
      message: error.message,
      stack: error.stack,
      method: req.method,
      query: req.query
    });
    return res.status(500).json({ 
      error: "Internal Server Error", 
      details: error.message 
    });
  }
};

// @desc    Get eBay Auth URL
// @route   GET /api/ebay/auth
// @access  Private
exports.getEbayAuthUrl = async (req, res) => {
  try {
    const ruName = process.env.EBAY_RU_NAME;
    if (!ruName) return res.status(400).json({ error: 'RuName is required' });
    const state = jwt.sign(
      { userId: req.user.id, purpose: 'ebay-oauth' },
      process.env.JWT_SECRET,
      { expiresIn: '10m' }
    );
    
    const url = ebayService.getUserConsentUrl(ruName, state);
    console.log('Generated eBay Auth URL:', url);
    res.status(200).json({ success: true, url });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
exports.getAuthUrl = exports.getEbayAuthUrl;

// @desc    Callback from eBay OAuth (Supports React POST callback and Direct GET Redirects)
// @route   POST/GET /api/ebay/callback
// @access  Private/Public
exports.ebayCallback = async (req, res) => {
  const isPost = req.method === 'POST';
  const code = isPost ? req.body.code : req.query.code;
  const state = isPost ? (req.body.state || 'dashboard') : req.query.state;
  const error = req.query.error;
  const error_description = req.query.error_description;

  console.log('--- EBAY CALLBACK RECEIVED ---', { method: req.method });

  if (error) {
    console.error('eBay Auth Error:', error, error_description);
    if (isPost) {
      return res.status(400).json({ success: false, message: error_description || error });
    }
    return res.status(400).send(`eBay Login Error: ${error_description || error}. Please try again.`);
  }
  
  if (!code) {
    console.error('No code found in eBay redirect');
    if (isPost) {
      return res.status(400).json({ success: false, message: 'Authentication code missing' });
    }
    return res.status(400).send('Authentication code missing from eBay. Please try connecting again.');
  }

  const ruName = process.env.EBAY_RU_NAME;
  if (!ruName) {
    if (isPost) {
      return res.status(500).json({ success: false, message: 'EBAY_RU_NAME is missing' });
    }
    return res.status(500).send('EBAY_RU_NAME is missing from production environment settings.');
  }

  try {
    const tokens = await ebayService.getUserToken(code, ruName);
    
    // Find the correct user
    let userId = req.user?.id;
    // Direct eBay redirects carry a short-lived signed state so an attacker
    // cannot connect their marketplace account to another user.
    if (!userId && state) {
      const decodedState = jwt.verify(state, process.env.JWT_SECRET);
      if (decodedState.purpose !== 'ebay-oauth') {
        throw new Error('Invalid OAuth state.');
      }
      userId = decodedState.userId;
    }

    if (!userId) {
      throw new Error('User context not found in session or state parameters.');
    }

    const user = await User.findById(userId);
    if (!user) {
      throw new Error('Associated User not found in database.');
    }

    // Determine connected accounts limit based on plan
    const plan = user.subscription?.plan || 'free';
    const planLimits = {
      free: 0,
      basic: 1,
      pro: 5,
      enterprise: 100
    };
    const maxAccounts = planLimits[plan.toLowerCase()] || 0;

    let username = '';
    let profileName = '';
    let profileEmail = '';
    let phoneNum = '';

    // Fetch and save the seller's profile info
    try {
      console.log('Fetching eBay user profile during callback...');
      const profile = await ebayService.getUserProfile(tokens.access_token);
      if (profile) {
        const { name, email } = extractSellerProfile(profile);
        username = profile.username || profile.userId || name;
        profileName = name;
        profileEmail = email;
        phoneNum = profile.individualAccount?.primaryPhone?.phoneNumber || profile.businessAccount?.primaryPhone?.phoneNumber || '';
        
        if (!user.linkedEbayUsernames) {
          user.linkedEbayUsernames = [];
        }

        const isAlreadyLinked = user.linkedEbayUsernames.includes(username);

        if (!isAlreadyLinked) {
          if (user.linkedEbayUsernames.length >= maxAccounts) {
            const limitMsg = `Your ${plan.toUpperCase()} plan allows a maximum of ${maxAccounts} connected eBay account(s). Please upgrade to connect another account.`;
            if (isPost) {
              return res.status(403).json({ success: false, message: limitMsg });
            }
            const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').trim().replace(/\/$/, '');
            return res.redirect(`${frontendUrl}/ebay-accounts?error=${encodeURIComponent(limitMsg)}`);
          }
          user.linkedEbayUsernames.push(username);
        }

        user.ebayAccount.connected = true;
        user.ebayAccount.accessToken = tokens.access_token;
        user.ebayAccount.refreshToken = tokens.refresh_token;
        user.ebayAccount.tokenExpires = new Date(Date.now() + (tokens.expires_in * 1000));
        user.ebayAccount.username = username;
        user.ebayAccount.name = profileName;
        user.ebayAccount.email = profileEmail;
        user.ebayAccount.phone = phoneNum;
        
        console.log(`Connected to eBay account: ${profileName} (${profileEmail})`);
        await user.save();
      }
    } catch (profileErr) {
      console.error('Error fetching user profile during callback:', profileErr.message);
      throw profileErr;
    }

    triggerPostConnectSync(user._id);

    if (isPost) {
      return res.status(200).json({
        success: true,
        message: 'eBay Account Connected Successfully!',
        data: {
          connected: user.ebayAccount.connected,
          username: user.ebayAccount.username,
          name: user.ebayAccount.name,
          email: user.ebayAccount.email,
          tokenExpires: user.ebayAccount.tokenExpires
        }
      });
    }

    // Direct redirect back to frontend
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').trim().replace(/\/$/, '');
    res.redirect(`${frontendUrl}/ebay-accounts?success=true`);

  } catch (error) {
    console.error('Callback Error:', error.response?.data || error.message);
    const ebayError = error.response?.data;
    const errorMsg = ebayError?.error_description || ebayError?.error || error.message;
    
    if (isPost) {
      return res.status(500).json({ success: false, message: errorMsg });
    }
    res.status(500).send(`Authentication failed: ${errorMsg}. Please check your credentials.`);
  }
};
exports.handleCallback = exports.ebayCallback;

// @desc    Force refresh the current user's eBay access token
// @route   POST /api/ebay/refresh
// @access  Private
exports.refreshEbayToken = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user?.ebayAccount?.refreshToken) {
      return res.status(400).json({ success: false, message: 'eBay account is not connected.' });
    }

    const accessToken = await ebayService.refreshUserToken(user.ebayAccount.refreshToken);
    user.ebayAccount.accessToken = accessToken;
    user.ebayAccount.tokenExpires = new Date(Date.now() + 7200 * 1000);
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'eBay connection refreshed successfully.',
      data: { connected: true, tokenExpires: user.ebayAccount.tokenExpires }
    });
  } catch (error) {
    console.error('eBay token refresh failed:', error.message);
    return res.status(502).json({ success: false, message: 'Unable to refresh the eBay connection.' });
  }
};

// @desc    Sync Orders from eBay for Logged-In User
// @route   POST /api/ebay/sync/orders
// @access  Private
exports.syncOrders = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id?.toString();
    let token = await getValidToken(userId);
    if (!token) {
      if (res) return res.status(401).json({ success: false, error: 'No valid token' });
      return { success: false, error: 'No valid token' };
    }
    const data = await ebayService.getOrders(token);
    const orders = data.orders || [];
    
    const Product = require('../models/Product');
    const Listing = require('../models/Listing');

    let syncedCount = 0;
    for (const o of orders) {
      const lineItems = [];
      for (const li of (o.lineItems || [])) {
        let thumbnail = li.image?.imageUrl;
        if (!thumbnail) {
          try {
            const matchedProd = await Product.findOne({
              user: userId,
              $or: [
                { sku: li.sku ? li.sku : '___NONE___' },
                { ebayListingId: li.legacyItemId ? li.legacyItemId : '___NONE___' },
                { title: li.title }
              ]
            }).select('images');
            if (matchedProd && matchedProd.images && matchedProd.images.length > 0) {
              thumbnail = matchedProd.images[0];
            } else {
              const matchedListing = await Listing.findOne({
                user: userId,
                $or: [
                  { sku: li.sku ? li.sku : '___NONE___' },
                  { ebayListingId: li.legacyItemId ? li.legacyItemId : '___NONE___' },
                  { ebayItemId: li.legacyItemId ? li.legacyItemId : '___NONE___' },
                  { title: li.title }
                ]
              }).select('images photoUrls');
              if (matchedListing) {
                thumbnail = matchedListing.images?.[0] || matchedListing.photoUrls?.[0];
              }
            }
          } catch (e) {}
        }

        lineItems.push({
          lineItemId: li.lineItemId,
          legacyItemId: li.legacyItemId,
          title: li.title,
          sku: li.sku,
          quantity: li.quantity,
          price: li.lineItemCost?.value,
          thumbnail: thumbnail || ''
        });
      }

      const orderData = {
        user: userId,
        orderId: o.orderId,
        ebayOrderId: o.orderId,
        sellerId: o.sellerId,
        buyerUsername: o.buyer?.username,
        totalAmount: o.totalFeeBasisAmount?.value,
        currency: o.totalFeeBasisAmount?.currency,
        status: o.orderFulfillmentStatus,
        paymentStatus: o.orderPaymentStatus,
        createdDate: o.creationDate,
        paidDate: o.paymentSummary?.payments?.[0]?.paymentDate,
        lineItems,
        shippingStep: o.fulfillmentStartInstructions?.[0]?.shippingStep,
        // Real figures straight from eBay's own order response, for the Analytics profit table -
        // pricingSummary.total is what the buyer actually paid (order total); priceSubtotal is the
        // item price alone, before shipping; deliveryCost is what the buyer paid for shipping;
        // totalMarketplaceFee is eBay's real final-value/transaction fee for this order (all confirmed
        // via a live GetOrder call, not estimated).
        grossAmount: parseFloat(o.pricingSummary?.total?.value) || undefined,
        itemPriceAmount: parseFloat(o.pricingSummary?.priceSubtotal?.value) || undefined,
        buyerShippingAmount: parseFloat(o.pricingSummary?.deliveryCost?.value) || undefined,
        platformFeeAmount: parseFloat(o.totalMarketplaceFee?.value) || undefined
      };

      const existingOrder = await Order.findOne({ orderId: o.orderId, user: userId });
      const isNewOrder = !existingOrder;

      // findOneAndUpdate below with a plain object (no $set) replaces the whole document on a match -
      // explicitly carry over the seller's own manually-entered profit fields so a re-sync never wipes
      // them. shippingLabelCost is always purely seller-entered (what they actually paid for postage)
      // and is kept separate from buyerShippingAmount (what the buyer paid, a different real number) -
      // never auto-filled from one into the other, both are shown as their own column.
      if (existingOrder) {
        orderData.shippingLabelCost = existingOrder.shippingLabelCost;
        orderData.cogsAmount = existingOrder.cogsAmount;
      }

      await Order.findOneAndUpdate(
        { orderId: o.orderId, user: userId },
        orderData,
        { upsert: true, returnDocument: 'after' }
      );

      // Trigger Cross-Platform Auto-Delist and mark Master Listing as Sold (only for new or unlinked orders)
      if (isNewOrder || !existingOrder?.listingId) {
        try {
          const { handleItemSold } = require('../services/autoDelistService');
          for (const item of lineItems) {
            handleItemSold({
              userId,
              soldPlatform: 'ebay',
              sku: item.sku,
              listingId: item.legacyItemId || item.lineItemId,
              title: item.title,
              orderId: o.orderId,
              orderDate: o.creationDate,
              soldPrice: item.price || o.totalFeeBasisAmount?.value
            }).catch(e => console.error('[eBay Order Sync] Auto-delist hook error:', e.message));
          }
        } catch (hookErr) {
          console.warn('[eBay Order Sync] Failed to dispatch auto-delist hook:', hookErr.message);
        }
      }

      syncedCount++;
    }

    if (syncedCount > 0) {
      console.log(`[eBay Orders] Synced ${syncedCount} orders for user: ${userId}`);
    }
    if (res) {
      return res.status(200).json({ success: true, count: syncedCount });
    }
    return { success: true, count: syncedCount };
  } catch (error) {
    console.error('Sync Orders Error:', error.message);
    if (res) {
      return res.status(500).json({ success: false, message: error.message });
    }
    throw error;
  }
};

// Core eBay Inventory Synchronization Function
async function executeEbayInventorySync(userId) {
  try {
    let token = await getValidToken(userId);
    if (!token) {
      return { success: false, error: 'No valid token' };
    }

    // NOTE: eBay's Sell Inventory API has no bulk "list all offers" endpoint -
    // GET /sell/inventory/v1/offer requires a `sku` query param per call. Offer
    // status/listingId is therefore resolved per-SKU below, batched per page of
    // inventory items rather than pre-fetched in bulk.
    const offersMap = {}; // sku -> { status, listingId }

    let offset = 0;
    let limit = 200;
    let hasMore = true;
    let totalSynced = 0;

    // Preload tombstones and existing eBay products to eliminate thousands of DB roundtrips
    const tombstones = await DeletedProduct.find({ user: userId }).lean();
    const deletedSkus = new Set(tombstones.map(t => t.sku?.toLowerCase()).filter(Boolean));
    const deletedEbayIds = new Set(tombstones.map(t => String(t.ebayListingId || t.listingId || '')).filter(Boolean));
    const deletedTitles = new Set(tombstones.filter(t => t.source === 'ebay').map(t => t.title?.trim().toLowerCase()).filter(Boolean));

    const isTombstone = (sku, itemId, title) => {
      if (sku && deletedSkus.has(sku.toLowerCase())) return true;
      if (itemId && deletedEbayIds.has(String(itemId))) return true;
      if (title && deletedTitles.has(title.trim().toLowerCase())) return true;
      return false;
    };

    const existingEbayProducts = await Product.find({ user: userId, source: 'ebay' });
    const productByEbayId = new Map();

    existingEbayProducts.forEach(p => {
      if (p.ebayListingId) productByEbayId.set(String(p.ebayListingId), p);
    });

    const bulkOps = [];
    const flushBulkOps = async () => {
      if (bulkOps.length > 0) {
        await Product.bulkWrite(bulkOps, { ordered: false });
        bulkOps.length = 0;
      }
    };

    // --- STEP 1: Sync via Sell Inventory API ---
    try {
      while (hasMore) {
        const data = await ebayService.getInventoryItems(token, limit, offset);
        const items = data.inventoryItems || [];

        if (items.length === 0) break;

        // Resolve offer status/listingId in chunks of 25 to avoid burst rate limits with limit=200
        const chunkSize = 25;
        for (let i = 0; i < items.length; i += chunkSize) {
          const chunk = items.slice(i, i + chunkSize);
          await Promise.all(chunk.map(async (item) => {
            if (!item.sku || offersMap[item.sku]) return;
            try {
              const offers = await ebayService.getOffers(token, item.sku);
              const published = (offers || []).find(o => o.status === 'PUBLISHED');
              const anyOffer = published || (offers || [])[0];
              const listingId = anyOffer?.listing?.listingId || null;
              const isActive = anyOffer?.listing?.listingStatus === 'ACTIVE';
              const isInactive = anyOffer?.status === 'WITHDRAWN' || (listingId && !isActive);
              const resolvedStatus = isActive ? 'active' : (isInactive ? 'inactive' : 'draft');
              const categoryId = anyOffer?.categoryId || null;

              offersMap[item.sku] = anyOffer
                ? { 
                    status: resolvedStatus, 
                    listingId, 
                    categoryId,
                    price: anyOffer.pricingSummary?.price?.value || null 
                  }
                : { status: 'draft', listingId: null, categoryId: null, price: null };
            } catch (err) {
              offersMap[item.sku] = { status: 'draft', listingId: null, categoryId: null, price: null };
            }
          }));
        }

        for (const item of items) {
          if (!item.product) continue;
          if (isTombstone(item.sku, null, item.product.title)) continue;

          const offerInfo = offersMap[item.sku] || { status: 'inactive', listingId: null };
          let sizeVal = '';
          let colorVal = '';
          let brandVal = item.product.brand || '';
          if (item.product.aspects) {
            const sizeKey = Object.keys(item.product.aspects).find(k => k.toLowerCase() === 'size' || k.toLowerCase().includes('size ('));
            if (sizeKey && item.product.aspects[sizeKey]?.[0]) sizeVal = item.product.aspects[sizeKey][0];
            const colorKey = Object.keys(item.product.aspects).find(k => k.toLowerCase() === 'color' || k.toLowerCase() === 'colour');
            if (colorKey && item.product.aspects[colorKey]?.[0]) colorVal = item.product.aspects[colorKey][0];
            if (!brandVal) {
              const brandKey = Object.keys(item.product.aspects).find(k => k.toLowerCase() === 'brand');
              if (brandKey && item.product.aspects[brandKey]?.[0]) brandVal = item.product.aspects[brandKey][0];
            }
          }

          const existingProduct = offerInfo.listingId ? productByEbayId.get(String(offerInfo.listingId)) : null;

          if (existingProduct) {
            bulkOps.push({
              updateOne: {
                filter: { _id: existingProduct._id },
                update: {
                  $set: {
                    ebayListingId: offerInfo.listingId || existingProduct.ebayListingId,
                    ebayUrl: offerInfo.listingId ? `https://www.ebay.com/itm/${offerInfo.listingId}` : existingProduct.ebayUrl,
                    selling_price: offerInfo.price ? parseFloat(offerInfo.price) : existingProduct.selling_price,
                    status: offerInfo.status,
                    sku: item.sku || existingProduct.sku,
                    title: item.product.title || existingProduct.title,
                    description: item.product.description || existingProduct.description,
                    brand: brandVal || existingProduct.brand,
                    size: sizeVal || existingProduct.size,
                    color: colorVal || existingProduct.color,
                    categoryId: offerInfo.categoryId || existingProduct.categoryId,
                    itemSpecifics: item.product.aspects || existingProduct.itemSpecifics,
                    images: (item.product.imageUrls && item.product.imageUrls.length > 0) ? item.product.imageUrls : existingProduct.images,
                    updated_at: Date.now()
                  }
                }
              }
            });
          } else {
            bulkOps.push({
              insertOne: {
                document: {
                  user: userId,
                  title: item.product.title,
                  description: item.product.description,
                  sku: item.sku,
                  brand: brandVal,
                  size: sizeVal,
                  color: colorVal,
                  categoryId: offerInfo.categoryId || '',
                  itemSpecifics: item.product.aspects || {},
                  images: item.product.imageUrls || [],
                  selling_price: offerInfo.price ? parseFloat(offerInfo.price) : 0,
                  source: 'ebay',
                  status: offerInfo.status,
                  ebayListingId: offerInfo.listingId,
                  ebayUrl: offerInfo.listingId ? `https://www.ebay.com/itm/${offerInfo.listingId}` : null,
                  updated_at: Date.now()
                }
              }
            });
          }
          totalSynced++;
        }

        if (bulkOps.length >= 300) await flushBulkOps();

        if (items.length < limit) {
          hasMore = false;
        } else {
          offset += limit;
        }
      }
      await flushBulkOps();
    } catch (restErr) {
      console.warn(`[SYNC] Sell Inventory API notice: ${restErr.message}`);
    }

    // --- STEP 2: Sync all Active Listings via Trading API (legacy, web & mobile active listings) ---
    const activeTradingIds = new Set();
    let allTradingPagesSucceeded = true;
    let totalExpectedEntries = 0;
    try {
      console.log(`[SYNC] Fetching active listings via Trading API for user: ${userId}`);
      let tradingPage = 1;
      let tradingHasMore = true;
      const entriesPerPage = 200;

      while (tradingHasMore) {
        let tradingData = null;
        let retries = 0;
        while (retries < 3) {
          try {
            tradingData = await ebayService.getTradingListings(token, 'ActiveList', tradingPage, entriesPerPage);
            break;
          } catch (pageErr) {
            retries++;
            console.warn(`[SYNC] Trading API Active Page ${tradingPage} attempt ${retries} error: ${pageErr.message}`);
            if (retries >= 3) throw pageErr;
            await new Promise(r => setTimeout(r, 1500 * retries));
          }
        }

        const tradingItems = tradingData?.items || [];
        const totalPages = tradingData?.totalPages || 1;
        totalExpectedEntries = tradingData?.totalEntries || totalExpectedEntries;
        console.log(`[SYNC] Trading API Active Page ${tradingPage}/${totalPages}: found ${tradingItems.length} active items (Total in Store: ${totalExpectedEntries})`);

        for (const item of tradingItems) {
          if (item.itemId) activeTradingIds.add(String(item.itemId));
          if (isTombstone(item.sku, item.itemId, item.title)) continue;

          const existingProduct = item.itemId ? productByEbayId.get(String(item.itemId)) : null;

          bulkOps.push({
            updateOne: {
              filter: { user: userId, source: 'ebay', ebayListingId: item.itemId },
              update: {
                $set: {
                  user: userId,
                  ebayListingId: item.itemId,
                  sku: item.sku || (existingProduct ? existingProduct.sku : ''),
                  ebayUrl: item.viewUrl || `https://www.ebay.com/itm/${item.itemId}`,
                  selling_price: item.price ? parseFloat(item.price) : (existingProduct ? existingProduct.selling_price : 0),
                  status: 'active',
                  title: item.title || (existingProduct ? existingProduct.title : `eBay Item ${item.itemId}`),
                  categoryId: item.categoryId || (existingProduct ? existingProduct.categoryId : ''),
                  images: (item.images && item.images.length > 0) ? item.images : (existingProduct?.images || []),
                  source: 'ebay',
                  updated_at: Date.now(),
                  listedAt: item.startTime || (existingProduct ? existingProduct.listedAt : undefined)
                },
                $setOnInsert: {
                  description: item.title || '',
                }
              },
              upsert: true
            }
          });
          productByEbayId.set(String(item.itemId), {
            ebayListingId: item.itemId,
            title: item.title,
            images: item.images,
            listedAt: item.startTime,
            sku: item.sku
          });
          totalSynced++;
        }

        if (bulkOps.length >= 300) await flushBulkOps();

        if (tradingPage >= totalPages || tradingItems.length === 0) {
          tradingHasMore = false;
        } else {
          tradingPage++;
        }
      }
      await flushBulkOps();
    } catch (tradingErr) {
      allTradingPagesSucceeded = false;
      console.warn(`[SYNC] Trading API sync notice: ${tradingErr.message}`);
    }

    // --- STEP 3: Sync Inactive / Ended Listings via Trading API (UnsoldList) ---
    try {
      console.log(`[SYNC] Fetching unsold/inactive listings via Trading API for user: ${userId}`);
      let unsoldPage = 1;
      let unsoldHasMore = true;
      const entriesPerPage = 200;

      while (unsoldHasMore) {
        let unsoldData = null;
        try {
          unsoldData = await ebayService.getTradingListings(token, 'UnsoldList', unsoldPage, entriesPerPage);
        } catch (unsoldPageErr) {
          console.warn(`[SYNC] Trading API Unsold Page ${unsoldPage} notice: ${unsoldPageErr.message}`);
          break;
        }
        const unsoldItems = unsoldData?.items || [];
        const totalPages = unsoldData?.totalPages || 1;
        console.log(`[SYNC] Trading API Unsold Page ${unsoldPage}/${totalPages}: found ${unsoldItems.length} inactive items`);

        for (const item of unsoldItems) {
          if (isTombstone(item.sku, item.itemId, item.title)) continue;

          // Never mark an item inactive if it was verified active in Step 2
          const isCurrentlyActive = item.itemId && activeTradingIds.has(String(item.itemId));
          if (isCurrentlyActive) continue;

          const existingProduct = item.itemId ? productByEbayId.get(String(item.itemId)) : null;

          if (existingProduct) {
            bulkOps.push({
              updateOne: {
                filter: { _id: existingProduct._id },
                update: {
                  $set: {
                    status: 'inactive',
                    selling_price: (item.price && !existingProduct.selling_price) ? parseFloat(item.price) : existingProduct.selling_price,
                    title: item.title || existingProduct.title,
                    categoryId: item.categoryId || existingProduct.categoryId,
                    images: (item.images && item.images.length > 0) ? item.images : existingProduct.images,
                    updated_at: Date.now()
                  }
                }
              }
            });
          }
          totalSynced++;
        }

        if (bulkOps.length >= 300) await flushBulkOps();

        if (unsoldPage >= totalPages || unsoldItems.length < entriesPerPage) {
          unsoldHasMore = false;
        } else {
          unsoldPage++;
        }
      }
      await flushBulkOps();
    } catch (unsoldErr) {
      console.warn(`[SYNC] Trading API unsold sync notice: ${unsoldErr.message}`);
    }

    // --- STEP 4: Active Listings Integrity Check ---
    // Only execute if active trading sync completed 100% of pages without error and matches expected count
    if (allTradingPagesSucceeded && activeTradingIds.size > 0 && (totalExpectedEntries === 0 || activeTradingIds.size >= (totalExpectedEntries - 10))) {
      await Product.updateMany(
        {
          user: userId,
          source: 'ebay',
          status: 'active',
          ebayListingId: { $nin: Array.from(activeTradingIds) }
        },
        { $set: { status: 'inactive', updated_at: Date.now() } }
      );
    }

    console.log(`--- SYNC COMPLETE: ${totalSynced} items processed, ${activeTradingIds.size} active confirmed ---`);
    return { success: true, count: totalSynced, activeCount: activeTradingIds.size };
  } catch (error) {
    console.error('Sync Inventory Error:', error.message);
    throw error;
  }
}

// @desc    Sync Inventory from eBay for Logged-In User
// After a sync, set each eBay record's real state from eBay's own lists.
// Records no longer on eBay are marked removed, so they drop out of the eBay tab.
async function reconcileEbayAfterSync(userId) {
  const mongoose = require('mongoose');
  const { reconcileEbayStates } = require('../services/ebayStateSync');
  const User = require('../models/User');
  const me = await User.findById(userId).select('ebayAccount').lean();
  const username = me?.ebayAccount?.username;
  const linked = username ? await User.find({ 'ebayAccount.username': username }).select('_id').lean() : [];
  const userIds = linked.length ? linked.map(u => u._id) : [new mongoose.Types.ObjectId(String(userId))];
  const token = await getValidToken(userId);
  const result = await reconcileEbayStates(mongoose.connection.db, userIds, token);
  console.log('[eBay State Sync]', JSON.stringify(result));
  return result;
}

// @route   POST /api/ebay/sync/inventory
// @access  Private
exports.syncInventory = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id?.toString();
    if (!userId) {
      if (res) return res.status(401).json({ success: false, message: 'User not authenticated' });
      return { success: false, message: 'User not authenticated' };
    }

    const token = await getValidToken(userId);
    if (!token) {
      if (res) return res.status(401).json({ success: false, message: 'No valid eBay connection or token found' });
      return { success: false, message: 'No valid eBay connection or token found' };
    }

    // If invoked via HTTP from frontend, respond immediately to prevent browser timeout
    if (res && typeof res.status === 'function') {
      res.status(200).json({
        success: true,
        message: 'eBay inventory sync is running in the background. Listings are updating automatically.'
      });

      setImmediate(async () => {
        try {
          console.log(`[eBay Background Sync] Starting sync for user ${userId}...`);
          await executeEbayInventorySync(userId);
          await reconcileEbayAfterSync(userId).catch(e => console.error('[eBay State Sync] failed:', e.message));
          console.log(`[eBay Background Sync] Sync finished for user ${userId}.`);
        } catch (bgErr) {
          console.error(`[eBay Background Sync] Error:`, bgErr.message);
        }
      });
      return;
    }

    // If called internally by cron
    const syncResult = await executeEbayInventorySync(userId);
    await reconcileEbayAfterSync(userId).catch(e => console.error('[eBay State Sync] failed:', e.message));
    return syncResult;
  } catch (err) {
    console.error('[eBay syncInventory] Error:', err.message);
    if (res) {
      return res.status(500).json({ success: false, message: err.message });
    }
    return { success: false, error: err.message };
  }
};

// Explicit Sync Trigger Endpoint
exports.triggerSync = async (req, res) => {
  return exports.syncInventory(req, res);
};

// @desc    Get eBay Policies for Logged-In User
// @route   GET /api/ebay/policies
// @access  Private
exports.getUserPolicies = async (req, res) => {
  try {
    const userId = req.user.id;
    const token = await getValidToken(userId);
    if (!token) return res.status(401).json({ error: 'eBay not connected' });

    const [fulfillment, payment, returns, locations] = await Promise.allSettled([
      ebayService.getFulfillmentPolicies(token),
      ebayService.getPaymentPolicies(token),
      ebayService.getReturnPolicies(token),
      ebayService.getLocations(token)
    ]);

    res.status(200).json({
      success: true,
      data: {
        fulfillment: fulfillment.status === 'fulfilled' ? fulfillment.value : [],
        payment: payment.status === 'fulfilled' ? payment.value : [],
        returns: returns.status === 'fulfilled' ? returns.value : [],
        locations: locations.status === 'fulfilled' ? locations.value : []
      }
    });
  } catch (error) {
    console.error('getUserPolicies crash:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch policies', details: error.message });
  }
};
exports.getEbayPolicies = exports.getUserPolicies;

// @desc    Get eBay Inventory Locations
// @route   GET /api/ebay/locations
// @access  Private
exports.getInventoryLocations = async (req, res) => {
  try {
    const userId = req.user.id;
    const token = await getValidToken(userId);
    if (!token) return res.status(401).json({ error: 'eBay not connected' });

    const response = await require('axios').get('https://api.ebay.com/sell/inventory/v1/location', {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    res.json(response.data.locations || []);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch locations', details: error.message });
  }
};

// @desc    Get Connection Status & Seller Name (Self Healing Support)
// @route   GET /api/ebay/status
// @access  Private
exports.getEbayStatus = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const token = await getValidToken(userId);
    let sellerName = user.ebayAccount.name || user.ebayAccount.username;
    let sellerEmail = user.ebayAccount.email;
    let profileFetched = false;
    
    // Self-healing: If connected but name or email is missing, fetch it now.
    if (token && (!sellerName || sellerName === 'Unknown User' || !sellerEmail)) {
      try {
        console.log('--- SELF HEALING: FETCHING EBAY PROFILE ---');
        const profile = await ebayService.getUserProfile(token);
        console.log('--- RAW EBAY PROFILE DATA:', JSON.stringify(profile));
        if (profile) {
          const { name, email } = extractSellerProfile(profile);
          
          if (name) {
            sellerName = name;
            user.ebayAccount.name = name;
            user.ebayAccount.username = profile.username || name;
          }
          if (email) {
            sellerEmail = email;
            user.ebayAccount.email = email;
          }
          profileFetched = true;
          await user.save();
          console.log('--- SUCCESSFULLY SAVED EBAY PROFILE:', { name, email });
        }
      } catch (err) {
        console.error('Self-healing profile fetch failed:', err.message);
      }
    }
    
    const isConnected = !!token;
    
    res.status(200).json({
      success: true,
      data: {
        connected: isConnected,
        username: user.ebayAccount.username || sellerName,
        name: sellerName || null,
        email: sellerEmail || null,
        phone: user.ebayAccount.phone || '',
        profileDataAvailable: isConnected ? Boolean(sellerName || sellerEmail) : false,
        profileFetched,
        environment: 'PRODUCTION'
      }
    });
  } catch (error) {
    console.error('getConnectionStatus Error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch connection status' });
  }
};
exports.getConnectionStatus = exports.getEbayStatus;

// @desc    Get Category Conditions
// @route   GET /api/ebay/conditions
// @access  Private
exports.getCategoryConditions = async (req, res) => {
  try {
    const { categoryId } = req.query;
    if (!categoryId) return res.status(400).json({ error: 'CategoryID is required' });

    // Use app token to retrieve conditions
    const token = await ebayService.getAppToken(); 
    console.log(`[EBAY] Fetching conditions for CategoryID: ${categoryId} using App Token`);
    const conditions = await ebayService.getCategoryConditions(token, categoryId);
    res.json({ conditions });
  } catch (error) {
    console.error('Error in getCategoryConditions controller:', error.message);
    res.status(500).json({ error: 'Failed to fetch category conditions' });
  }
};

// @desc    Disconnect eBay (Logout)
// @route   DELETE /api/ebay/disconnect
// @access  Private
exports.disconnectEbay = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.ebayAccount = {
      connected: false,
      username: '',
      email: '',
      name: '',
      phone: '',
      accessToken: '',
      refreshToken: '',
      tokenExpires: null
    };

    await cleanupPlatformDisconnect(userId, 'ebay');
    await user.save();

    console.log(`--- EBAY ACCOUNT DISCONNECTED SUCCESSFULLY FOR USER: ${userId} ---`);
    res.json({ success: true, message: 'Disconnected from eBay' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to disconnect' });
  }
};

// @desc    Get Category Suggestions from eBay
// @route   GET /api/ebay/categories/suggest
// @access  Private
exports.suggestCategories = async (req, res) => {
  try {
    const query = req.query.q || '';
    if (!query) {
      return res.status(200).json({ success: true, data: [] });
    }
    const appToken = await ebayService.getAppToken();
    const suggestions = await ebayService.getCategorySuggestions(appToken, query);
    
    const formatted = (suggestions || []).map(s => {
      let ancestors = s.categoryTreeNodeAncestors || [];
      ancestors.sort((a, b) => a.categoryTreeNodeLevel - b.categoryTreeNodeLevel);
      const path = ancestors.map(a => a.categoryName).concat(s.category.categoryName).join(' > ');
      return {
        id: s.category.categoryId,
        label: path
      };
    });

    res.status(200).json({ success: true, data: formatted });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get Item Aspects for a category
// @route   GET /api/ebay/categories/:id/aspects
// @access  Private
exports.getCategoryAspects = async (req, res) => {
  try {
    const categoryId = req.params.id;
    const appToken = await ebayService.getAppToken();
    const aspectsData = await ebayService.getItemAspectsForCategory(appToken, categoryId);

    let officialAspects = [];
    if (aspectsData && aspectsData.aspects) {
      officialAspects = aspectsData.aspects.map(aspect => ({
        localizedAspectName: aspect.localizedAspectName,
        aspectConstraint: {
          aspectRequired: aspect.aspectConstraint?.aspectRequired || false,
          aspectUsage: aspect.aspectConstraint?.aspectUsage || 'OPTIONAL'
        },
        aspectValues: aspect.aspectValues ? aspect.aspectValues.map(v => ({ localizedValue: v.localizedValue })) : []
      }));
    }

    res.status(200).json({ success: true, data: officialAspects });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get Synced Inventory from Database
// @route   GET /api/ebay/inventory
// @access  Private
exports.getSyncedInventory = async (req, res) => {
  try {
    // Only real eBay items: must have an eBay listing ID and must not be marked removed.
    const products = await Product.find({
      user: req.user.id,
      $or: [
        { source: 'ebay' },
        { source: { $exists: false } }
      ],
      ebayListingId: { $exists: true, $nin: [null, ''] },
      ebayState: { $ne: 'removed' }
    }).sort({ updated_at: -1 });
    res.status(200).json({ success: true, count: products.length, data: products });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
