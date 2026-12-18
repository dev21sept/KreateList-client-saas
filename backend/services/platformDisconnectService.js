const Listing = require('../models/Listing');
const Product = require('../models/Product');

// Fields each platform owns on a Listing doc. A Master listing can hold several of these
// at once (crosslisted), so disconnecting one platform must only ever touch its own fields.
const PLATFORM_FIELDS = {
  ebay: ['ebayListingId', 'ebayUrl'],
  poshmark: ['poshmarkListingId', 'poshmarkUrl', 'poshmarkLastSharedAt'],
  etsy: ['etsyListingId', 'etsyUrl'],
  depop: ['depopListingId', 'depopUrl'],
  mercari: ['mercariListingId', 'mercariUrl'],
  amazon: ['amazonListingId', 'amazonAsin', 'amazonUrl', 'amazonProductType', 'amazonBulletPoints', 'amazonGenericKeywords']
};

const ID_FIELD_BY_PLATFORM = Object.fromEntries(
  Object.keys(PLATFORM_FIELDS).map(p => [p, `${p}ListingId`])
);
const ALL_ID_FIELDS = Object.values(ID_FIELD_BY_PLATFORM);

/**
 * Called whenever a seller disconnects a platform. Two cases, per listing:
 *  - The listing exists ONLY on the disconnecting platform (no other platform's id set):
 *    delete it outright, from the database and therefore from Master.
 *  - The listing is crosslisted (it also carries another platform's id, i.e. it's a Master
 *    item still live elsewhere): keep the record and the other platforms' data, and only
 *    strip this platform's own fields, so it stops showing as present on this platform.
 * Any listing that was itself a merge target (other listings pointed mergedInto at it) gets
 * those children unmerged first, so deleting it never orphans/hides them.
 */
async function cleanupPlatformDisconnect(userId, platform) {
  const idField = ID_FIELD_BY_PLATFORM[platform];
  if (!idField) throw new Error(`Unknown platform: ${platform}`);
  const otherIdFields = ALL_ID_FIELDS.filter(f => f !== idField);

  const soleOwnerFilter = {
    user: userId,
    [idField]: { $exists: true, $nin: [null, ''] },
    $and: otherIdFields.map(f => ({ [f]: { $in: [null, '', undefined] } }))
  };

  const toDelete = await Listing.find(soleOwnerFilter).select('_id').lean();
  const idsToDelete = toDelete.map(d => d._id);

  if (idsToDelete.length > 0) {
    // Restore visibility for anything merged into a listing we're about to delete, rather
    // than leaving it pointed at a now-missing document.
    await Listing.updateMany({ mergedInto: { $in: idsToDelete } }, { $set: { mergedInto: null } });
    await Listing.deleteMany({ _id: { $in: idsToDelete } });
  }

  const crosslinkedFilter = {
    user: userId,
    [idField]: { $exists: true, $nin: [null, ''] },
    $or: otherIdFields.map(f => ({ [f]: { $exists: true, $nin: [null, ''] } }))
  };
  const unsetDoc = {};
  for (const f of PLATFORM_FIELDS[platform]) unsetDoc[f] = '';
  const updateResult = await Listing.updateMany(crosslinkedFilter, { $unset: unsetDoc });

  await Product.deleteMany({ user: userId, source: platform });

  return { deleted: idsToDelete.length, unlinkedFromMaster: updateResult.modifiedCount || 0 };
}

module.exports = { cleanupPlatformDisconnect, PLATFORM_FIELDS, ID_FIELD_BY_PLATFORM };
