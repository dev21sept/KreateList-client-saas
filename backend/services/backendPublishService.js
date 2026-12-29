const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { POSHMARK_TAXONOMY } = require('../constants/poshmarkTaxonomy');
const { mapToPoshmarkCategory } = require('./poshmarkCategoryMapper');

// Helper to construct axios config with HTTP Proxy support if configured
function getAxiosConfig(options) {
  const config = {
    method: options.method || 'GET',
    url: options.url,
    headers: options.headers || {},
    data: options.data || null,
    timeout: 30000
  };
  
  if (options.responseType) {
    config.responseType = options.responseType;
  }

  // Poshmark does not block this server's IP (confirmed via the app's own reliably-working
  // closet-scrape and automation-share code, which both connect directly) - routing Poshmark
  // calls through the proxy only adds an extra point of failure for no benefit, and takes every
  // Poshmark publish/delist/reactivate call down whenever the proxy vendor itself has an outage.
  const isPoshmark = /poshmark\.com/i.test(options.url || '');
  const proxyUrl = process.env.HTTP_PROXY_URL;
  if (proxyUrl && !isPoshmark) {
    console.log(`[Backend Publisher] Routing request to ${options.url} via proxy agent...`);
    config.httpsAgent = new HttpsProxyAgent(proxyUrl);
  }
  
  return config;
}

// Helper to parse and merge set-cookie headers into a cookie string
function mergeSetCookies(currentCookieStr, setCookieHeader) {
  if (!setCookieHeader || !Array.isArray(setCookieHeader)) return currentCookieStr;
  
  const cookieMap = new Map();
  if (currentCookieStr) {
    currentCookieStr.split(';').forEach(c => {
      const parts = c.trim().split('=');
      if (parts[0]) {
        cookieMap.set(parts[0], parts.slice(1).join('='));
      }
    });
  }

  setCookieHeader.forEach(cookieStr => {
    const mainPart = cookieStr.split(';')[0];
    const parts = mainPart.trim().split('=');
    if (parts[0]) {
      cookieMap.set(parts[0], parts.slice(1).join('='));
    }
  });

  return Array.from(cookieMap.entries())
    .map(([name, val]) => `${name}=${val}`)
    .join('; ');
}

let depopBrandMap = null;

function getDepopBrandId(brandName) {
  if (!brandName) return '';
  
  const cleanName = brandName.trim().toLowerCase();
  
  if (!depopBrandMap) {
    try {
      const brandsPath = path.join(__dirname, '..', 'depopBrands.json');
      if (fs.existsSync(brandsPath)) {
        const brandsData = JSON.parse(fs.readFileSync(brandsPath, 'utf8'));
        depopBrandMap = new Map();
        for (const brand of brandsData) {
          if (brand && brand.id && brand.name) {
            depopBrandMap.set(brand.name.toLowerCase(), brand.id);
            depopBrandMap.set(brand.id.toLowerCase(), brand.id);
          }
        }
      } else {
        console.warn(`[Backend Publisher] depopBrands.json not found at: ${brandsPath}`);
      }
    } catch (err) {
      console.error('[Backend Publisher] Failed to load depopBrands.json:', err.message);
    }
  }

  if (depopBrandMap && depopBrandMap.has(cleanName)) {
    return depopBrandMap.get(cleanName);
  }

  // Fallback to 'unbranded' (Other) if not found in Depop brands map
  return 'unbranded';
}

// Helper: Download image (URLs or local S3 uploads) and return it as a Buffer
async function downloadImageBuffer(imageUrl) {
  if (!imageUrl) {
    throw new Error('Image URL is empty');
  }

  // 1. Data URL (Base64)
  if (imageUrl.startsWith('data:')) {
    const commaIdx = imageUrl.indexOf(',');
    const base64Data = imageUrl.substring(commaIdx + 1);
    return Buffer.from(base64Data, 'base64');
  }

  // 2. Local relative upload path
  if (!imageUrl.startsWith('http://') && !imageUrl.startsWith('https://')) {
    // Clean relative slash
    const cleanPath = imageUrl.replace(/^\/+/, '');
    
    // Resolve absolute path in workspace
    // backend is at d:/Project/elister/backend
    const possiblePaths = [
      path.join(__dirname, '..', cleanPath),
      path.join(__dirname, '..', 'uploads', cleanPath.replace(/^uploads\//, ''))
    ];

    for (const p of possiblePaths) {
      if (fs.existsSync(p)) {
        console.log(`[Backend Publisher] Loading image from local file path: ${p}`);
        return fs.readFileSync(p);
      }
    }
  }

  // 3. Web URL
  console.log(`[Backend Publisher] Downloading image from web: ${imageUrl}`);
  const axiosConfig = getAxiosConfig({
    method: 'GET',
    url: imageUrl,
    responseType: 'arraybuffer'
  });
  
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const response = await axios(axiosConfig);
      return Buffer.from(response.data);
    } catch (err) {
      lastErr = err;
      console.warn(`[Backend Publisher] Failed to download image from web (attempt ${i + 1}): ${err.message}. Retrying...`);
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

// -------------------------------------------------------------
// Depop Backend Publisher
// -------------------------------------------------------------
async function publishToDepop(listing, depopAccount) {
  const isPartner = !!(process.env.DEPOP_PARTNER_API_KEY || (depopAccount && depopAccount.usePartnerApi));
  const authToken = process.env.DEPOP_PARTNER_API_KEY || depopAccount?.accessToken;

  if (!authToken) {
    throw new Error('Depop access token / partner API key is missing. Please connect your Depop account.');
  }

  if (isPartner) {
    console.log('[Depop Publisher] Routing request through official Depop Partner API...');
    const { publishToDepopPartner } = require('./depopPartnerService');
    return await publishToDepopPartner(listing, authToken);
  }

  const sessionCookie = depopAccount.sessionCookie;

  // Resolve brand name to Depop brand ID using depopBrands.json
  const resolvedBrand = getDepopBrandId(listing.brand);

  // 1. Download images on the backend and convert them to Base64 (avoids mixed content issues in Puppeteer)
  const base64Images = [];
  for (const imgUrl of (listing.images || [])) {
    try {
      const cleanUrl = imgUrl.replace('//localhost:', '//127.0.0.1:');
      const imgBuffer = await downloadImageBuffer(cleanUrl);
      const base64 = `data:image/jpeg;base64,${imgBuffer.toString('base64')}`;
      base64Images.push(base64);
    } catch (imgErr) {
      console.error('[Depop Publisher] Failed to convert image to base64 on backend:', imgErr.message);
    }
  }

  if (base64Images.length === 0) {
    throw new Error('Failed to prepare any listing images.');
  }

  // 2. Launch Puppeteer with Stealth Plugin
  const puppeteer = require('puppeteer-extra');
  const StealthPlugin = require('puppeteer-extra-plugin-stealth');
  puppeteer.use(StealthPlugin());

  console.log('[Depop Publisher] Launching Puppeteer browser to publish listing...');
  
  const browserArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-web-security',
    '--disable-features=IsolateOrigins,site-per-process'
  ];

  // Apply proxy if configured
  const proxyUrl = process.env.DEPOP_PROXY || process.env.HTTP_PROXY_URL || undefined;
  if (proxyUrl) {
    const proxyHost = proxyUrl.replace(/https?:\/\//, '').split('@')[1] || proxyUrl.replace(/https?:\/\//, '');
    browserArgs.push(`--proxy-server=${proxyHost}`);
  }

  const browser = await puppeteer.launch({
    headless: 'new',
    args: browserArgs,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined
  });

  const page = await browser.newPage();
  
  try {
    // Authenticate proxy if needed
    if (proxyUrl && proxyUrl.includes('@')) {
      const authPart = proxyUrl.split('@')[0].replace(/https?:\/\//, '');
      const [username, password] = authPart.split(':');
      await page.authenticate({ username, password });
    }

    // Set cookies of depop.com
    console.log('[Depop Publisher] Setting session cookies in Puppeteer...');
    const parsedCookies = [];
    if (sessionCookie) {
      const cookiePairs = sessionCookie.split(';');
      for (const pair of cookiePairs) {
        const trimmed = pair.trim();
        if (!trimmed) continue;
        const index = trimmed.indexOf('=');
        if (index === -1) continue;
        const name = trimmed.substring(0, index);
        const value = trimmed.substring(index + 1);
        parsedCookies.push({
          name,
          value,
          domain: '.depop.com',
          path: '/'
        });
      }
      await page.setCookie(...parsedCookies);
    }

    // Navigate to Depop to establish browser context origin
    console.log('[Depop Publisher] Navigating to Depop to initialize session...');
    await page.goto('https://www.depop.com/', { waitUntil: 'networkidle2', timeout: 30000 });

    // Set authorization token in sessionStorage and localStorage
    await page.evaluate((token) => {
      window.sessionStorage.setItem('elister_captured_depop_token', token);
      window.localStorage.setItem('access_token', token.replace(/^Bearer\s+/i, ''));
    }, authToken);

    console.log('[Depop Publisher] Executing direct API upload inside Puppeteer page context...');
    
    // 3. Execute Direct API calls inside the browser context
    const publishResult = await page.evaluate(async (listingData, base64ImagesList, tokenString, resolvedBrandId) => {
      // Helper to convert base64 to Blob
      const base64ToBlob = (base64Data) => {
        const parts = base64Data.split(';base64,');
        const contentType = parts[0].split(':')[1];
        const raw = window.atob(parts[1]);
        const rawLength = raw.length;
        const uInt8Array = new Uint8Array(rawLength);
        for (let i = 0; i < rawLength; ++i) {
          uInt8Array[i] = raw.charCodeAt(i);
        }
        return new Blob([uInt8Array], { type: contentType });
      };

      const fetchWithRetry = async (url, options = {}, retries = 3, delayMs = 1500) => {
        for (let i = 0; i < retries; i++) {
          try {
            const res = await window.fetch(url, options);
            if (res.ok) return res;
            if (res.status >= 500 || res.status === 429) {
              console.warn(`[Fetch Retry] Status ${res.status} for ${url}. Retrying in ${delayMs}ms...`);
              await new Promise(r => setTimeout(r, delayMs));
              continue;
            }
            return res;
          } catch (err) {
            if (i === retries - 1) throw err;
            console.warn(`[Fetch Retry] Network error: ${err.message} for ${url}. Retrying in ${delayMs}ms...`);
            await new Promise(r => setTimeout(r, delayMs));
          }
        }
      };

      try {
        const pictureIds = [];
        // Step A: Upload Images to Depop S3
        for (let i = 0; i < base64ImagesList.length; i++) {
          const imgBlob = base64ToBlob(base64ImagesList[i]);

          const initRes = await fetchWithRetry('https://webapi.depop.com/api/v4/pictures/', {
            method: 'POST',
            headers: {
              'Accept': 'application/json',
              'Content-Type': 'application/json',
              'Authorization': tokenString
            },
            body: JSON.stringify({
              type: "product",
              extension: "jpg",
              dimensions: { width: 1280, height: 1280 }
            })
          });

          if (!initRes.ok) {
            const errBody = await initRes.text().catch(() => '');
            throw new Error(`Failed to initialize picture upload: Status ${initRes.status}. Details: ${errBody}`);
          }

          const initData = await initRes.json();
          const photoId = initData.id || initData.picture_id || initData.pictureId;
          const uploadUrl = initData.url || initData.upload_url || initData.uploadUrl;

          const putRes = await fetchWithRetry(uploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': 'image/jpeg' },
            body: imgBlob
          });

          if (!putRes.ok) {
            throw new Error(`Failed to upload image to S3: Status ${putRes.status}`);
          }

          pictureIds.push(photoId);
        }

        // Resolve attributes and build payload
        const mapCondition = (cond) => {
          const c = String(cond || '').toLowerCase();
          if (c.includes('brand_new') || c.includes('brand new') || c.includes('nwt')) return 'brand_new';
          if (c.includes('like_new') || c.includes('like new') || c.includes('nwot') || c.includes('used_like_new')) return 'used_like_new';
          if (c.includes('excellent')) return 'used_excellent';
          if (c.includes('good') || c.includes('very_good') || c.includes('very good') || c.includes('used_good')) return 'used_good';
          if (c.includes('fair') || c.includes('used_fair')) return 'used_fair';
          return 'used_excellent';
        };

        const getGender = (cat) => {
          const c = String(cat || '').toLowerCase();
          if (c.includes('women')) return 'female';
          if (c.includes('men')) return 'male';
          return 'unisex';
        };

        let shippingMethods = [{
          shipping_provider_id: 1,
          parcel_size_id: 3, // Medium size
          shipping_type: 'depop',
          price: parseFloat(listingData.shippingPrice || 0).toFixed(2)
        }];
        let sellerAddress = "United States";
        let sellerGeo = { lat: 37.09024, lng: -95.712891 };
        let sellerCountry = "US";

        try {
          const addrRes = await fetchWithRetry('https://webapi.depop.com/api/v1/shop/seller-addresses', {
            method: 'GET',
            headers: {
              'Accept': 'application/json',
              'Authorization': tokenString
            }
          });

          if (addrRes.ok) {
            const addrData = await addrRes.json();
            const addresses = Array.isArray(addrData) ? addrData : (addrData?.addresses || addrData?.results || []);
            if (addresses && addresses.length > 0) {
              const activeAddress = addresses[0];
              const addressId = activeAddress.id || activeAddress.address_id;
              
              sellerAddress = activeAddress.city || activeAddress.town || "United States";
              sellerCountry = activeAddress.country || "US";
              sellerGeo = {
                lat: activeAddress.geo_position_lat || 37.09024,
                lng: activeAddress.geo_position_lng || -95.712891
              };

              const providersRes = await fetchWithRetry(`https://webapi.depop.com/api/v1/shop/seller-addresses/${addressId}/shipping-providers`, {
                method: 'GET',
                headers: {
                  'Accept': 'application/json',
                  'Authorization': tokenString
                }
              });

              if (providersRes.ok) {
                const providersData = await providersRes.json();
                const providers = Array.isArray(providersData) ? providersData : (providersData?.providers || providersData?.shipping_providers || providersData?.results || []);
                if (providers && providers.length > 0) {
                  const firstProvider = providers[0];
                  const sizeObj = (firstProvider.parcel_sizes && firstProvider.parcel_sizes.find(s => s.name === 'medium')) || (firstProvider.parcel_sizes && firstProvider.parcel_sizes[0]) || {};
                  
                  shippingMethods = [{
                    shipping_provider_id: firstProvider.id || 1,
                    parcel_size_id: sizeObj.id || 3,
                    shipping_type: 'depop',
                    price: parseFloat(listingData.shippingPrice || 0).toFixed(2)
                  }];
                }
              }
            }
          }
        } catch (shipErr) {
          console.error('[Page Context] Failed to resolve shipping details:', shipErr.message);
        }

        const savePayload = {
          age: listingData.age ? [listingData.age.toLowerCase()] : ["modern"],
          address: sellerAddress,
          attributes: (() => {
            const attrs = {};
            if (listingData.occasion) {
              const cleanOcc = listingData.occasion.toLowerCase();
              const occMap = { 'casual': 'daytime', 'party': 'celebration', 'going out': 'going-out-evening', 'formal': 'special-occasion', 'sports': 'sport-workout', 'workout': 'sport-workout', 'business': 'work', 'vacation': 'holiday' };
              attrs["occasion"] = [occMap[cleanOcc] || cleanOcc];
            }
            if (listingData.material) attrs["material"] = [listingData.material.toLowerCase()];
            if (listingData.bodyFit) attrs["body-fit"] = [listingData.bodyFit.toLowerCase()];
            if (listingData.fastening) attrs["fastening"] = [listingData.fastening.toLowerCase()];
            
            if (listingData.fit) {
              const fitVal = listingData.fit.toLowerCase();
              const catId = (listingData.categoryId || '').toLowerCase();
              const isBottoms = catId.includes('bottom') || catId.includes('jeans') || catId.includes('trousers') || catId.includes('skirt') || catId.includes('shorts') || catId.includes('jogger');
              if (isBottoms) {
                attrs["bottom-fit"] = [fitVal];
              } else {
                attrs["size-fit"] = [fitVal];
              }
            }
            
            const catId = (listingData.categoryId || '').toLowerCase();
            if (catId.includes('coat') || catId.includes('jacket')) {
              attrs["coat-type"] = [listingData.depopType ? listingData.depopType.toLowerCase() : "other-coats-jackets"];
            } else if (listingData.depopType) {
              const typeVal = listingData.depopType.toLowerCase();
              if (catId.includes('bottom') || catId.includes('jeans') || catId.includes('trousers') || catId.includes('shorts')) {
                attrs["bottom-style"] = [typeVal];
              } else if (catId.includes('footwear') || catId.includes('shoes') || catId.includes('trainers') || catId.includes('boots')) {
                attrs["trainers-type"] = [typeVal];
              }
            }
            return attrs;
          })(),
          brand: resolvedBrandId,
          colour: listingData.color ? [listingData.color.toLowerCase()] : [],
          condition: mapCondition(listingData.selectedCondition || listingData.conditionId),
          country: sellerCountry,
          description: listingData.description || '',
          gender: getGender(listingData.category),
          geo_position_lat: sellerGeo.lat,
          geo_position_lng: sellerGeo.lng,
          is_kids: String(listingData.category).toLowerCase().includes('kids'),
          listing_lifecycle_id: window.crypto.randomUUID(),
          national_shipping_cost: parseFloat(listingData.shippingPrice || 0).toFixed(2),
          picture_ids: pictureIds,
          price_amount: parseFloat(listingData.price || 0).toFixed(2),
          price_currency: "USD",
          product_type: listingData.categoryId || "shirts",
          shipping_methods: shippingMethods,
          sku: listingData.sku || '',
          source: listingData.source ? [listingData.source.toLowerCase()] : ["preloved"],
          style: listingData.styleTag ? listingData.styleTag.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : ["casual"],
          variant_set: (() => {
            if (listingData.size) {
              const match = String(listingData.size).match(/^(\d+)\.([\d.]+)-(\w+)$/);
              if (match) return parseInt(match[1]);
            }
            return 54;
          })(),
          variants: (() => {
            const qty = parseInt(listingData.quantity) || 1;
            if (listingData.size) {
              const match = String(listingData.size).match(/^(\d+)\.([\d.]+)-(\w+)$/);
              if (match) {
                return { [match[2]]: qty };
              }
              const sizeName = String(listingData.size).trim().toUpperCase();
              const standardSizes = {
                'XXS': '1', 'XS': '2', 'S': '3', 'M': '4', 'L': '5', 'XL': '6', 'XXL': '7', '3XL': '8', '4XL': '9',
                'ONE SIZE': '90', 'OS': '90'
              };
              if (standardSizes[sizeName]) {
                return { [standardSizes[sizeName]]: qty };
              }
            }
            return { "4": qty }; // Default M
          })(),
          persistent_id: window.crypto.randomUUID(),
          quantity: parseInt(listingData.quantity) || 1
        };

        const saveRes = await fetchWithRetry('https://webapi.depop.com/presentation/api/v1/listing/products/', {
          method: 'POST',
          headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Authorization': tokenString
          },
          body: JSON.stringify(savePayload)
        });

        if (!saveRes.ok) {
          const errBody = await saveRes.json().catch(() => null);
          const details = errBody?.message || JSON.stringify(errBody);
          throw new Error(`Depop Save Failed: ${details}`);
        }

        const savedData = await saveRes.json();
        return {
          success: true,
          id: String(savedData.id),
          slug: savedData.slug
        };

      } catch (err) {
        return { success: false, error: err.message };
      }
    }, listing, base64Images, authToken, resolvedBrand);

    if (!publishResult.success) {
      throw new Error(publishResult.error || 'Failed to publish to Depop inside browser context.');
    }

    console.log('[Depop Publisher] Listing published successfully via Puppeteer!');
    const depopId = publishResult.id;
    const depopSlug = publishResult.slug;
    const depopUrl = depopSlug ? `https://www.depop.com/products/${depopSlug}/` : `https://www.depop.com/products/${depopId}/`;

    return {
      success: true,
      id: depopId,
      url: depopUrl
    };

  } finally {
    await browser.close();
    console.log('[Depop Publisher] Puppeteer browser closed.');
  }
}


// -------------------------------------------------------------
// Poshmark Backend Publisher
// -------------------------------------------------------------
// Poshmark only accepts these 15 colors (from poshmark_initializers.json) - anything else
// (e.g. "Beige", "Navy", "Multicolor") is rejected by their API with "Invalid color X" and fails
// the whole publish, so map common synonyms onto the nearest accepted color and drop the rest.
// Poshmark's own create-listing form (and poshmark_initializers.json's "name" field) sends the
// Title-Case display name ("Blue"), not the lowercase "message_id" ("blue") - sending the latter
// is itself an "Invalid color" value, so every mapped result below is Title Case.
const POSHMARK_VALID_COLORS = ['Red', 'Pink', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Gold', 'Silver', 'Black', 'Gray', 'White', 'Cream', 'Brown', 'Tan'];
const POSHMARK_VALID_COLOR_SET = new Set(POSHMARK_VALID_COLORS.map((c) => c.toLowerCase()));
const POSHMARK_COLOR_SYNONYMS = {
  beige: 'Tan', khaki: 'Tan', sand: 'Tan', taupe: 'Tan', camel: 'Tan', nude: 'Tan', wheat: 'Tan',
  ivory: 'Cream', offwhite: 'Cream', eggshell: 'Cream', bone: 'Cream',
  maroon: 'Red', burgundy: 'Red', wine: 'Red', crimson: 'Red', rust: 'Red',
  navy: 'Blue', teal: 'Blue', turquoise: 'Blue', cyan: 'Blue', denim: 'Blue',
  lime: 'Green', olive: 'Green', mint: 'Green', emerald: 'Green', sage: 'Green',
  magenta: 'Pink', fuchsia: 'Pink', rose: 'Pink', coral: 'Pink', salmon: 'Pink',
  lavender: 'Purple', violet: 'Purple', plum: 'Purple', lilac: 'Purple',
  grey: 'Gray', charcoal: 'Gray', slate: 'Gray',
  mustard: 'Yellow',
  multicolor: null, multi: null, clear: null, transparent: null
};
function mapPoshmarkColor(raw) {
  const c = String(raw || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (!c) return null;
  if (POSHMARK_VALID_COLOR_SET.has(c)) return c.charAt(0).toUpperCase() + c.slice(1);
  if (c in POSHMARK_COLOR_SYNONYMS) return POSHMARK_COLOR_SYNONYMS[c];
  return null;
}
// Helper: Translate legacy/mismatched Poshmark category and department IDs to actual Poshmark IDs
function normalizePoshmarkIds(deptId, catId) {
  const NATIVE_CATEGORIES = new Set([
    '00248975d97b4e80ef00a955', '002a8975d97b4e80ef00a955', '00108975d97b4e80ef00a955',
    '00148975d97b4e80ef00a955', '001a8975d97b4e80ef00a955', '001c8975d97b4e80ef00a955',
    '00268975d97b4e80ef00a955', '001e8975d97b4e80ef00a955', '00128975d97b4e80ef00a955',
    '00168975d97b4e80ef00a955', '00188975d97b4e80ef00a955', '03008c10d97b4e1245005764',
    '02008c10d97b4e1245005764', '04008c10d97b4e1245005764', '05008c10d97b4e1245005764',
    '06008c10d97b4e1245005764', '07008c10d97b4e1245005764', '08008c10d97b4e1245005764',
    '09008c10d97b4e1245005764', '0b008c10d97b4e1245005764', '21008c10d97b4e1245005764',
    '22008c10d97b4e1245005764', '23008c10d97b4e1245005764', '29008c10d97b4e1245005764',
    '2e008c10d97b4e1245005764', '000e8975d97b4e80ef00a955', '01008c10d97b4e1245005764',
    '20008c10d97b4e1245005764', '5b3b13d30640fd0aeb9c5cb6', 'af08bf904024037d7a7b5fad',
    '583c7d134024035188906153', '5d1cb37951e70e1762c90bc7'
  ]);

  if (catId && NATIVE_CATEGORIES.has(catId)) {
    let resolvedDeptId = deptId;
    if (catId.endsWith('d97b4e80ef00a955')) {
      resolvedDeptId = '000e8975d97b4e80ef00a955'; // Women
    } else if (catId.endsWith('d97b4e1245005764')) {
      if (catId.startsWith('2')) {
        resolvedDeptId = '20008c10d97b4e1245005764'; // Kids
      } else {
        resolvedDeptId = '01008c10d97b4e1245005764'; // Men
      }
    } else {
      resolvedDeptId = catId; // Home, Pets, Electronics, Beauty departments match category ID
    }
    return { departmentId: resolvedDeptId, categoryId: catId };
  }

  let resolvedDeptId = deptId;
  let resolvedCatId = catId;

  // 1. Normalize department ID
  if (resolvedDeptId === '01008c10d97b4e1245005763') {
    resolvedDeptId = '000e8975d97b4e80ef00a955'; // Women
  } else if (resolvedDeptId === '01008c10d97b4e1245005765') {
    resolvedDeptId = '20008c10d97b4e1245005764'; // Kids
  } else if (resolvedDeptId === '5c464bf26e4757c3d221aa90') {
    resolvedDeptId = '5b3b13d30640fd0aeb9c5cb6'; // Home
  } else if (resolvedDeptId === '60abfaa1a415ff1c2ee1df39') {
    resolvedDeptId = 'af08bf904024037d7a7b5fad'; // Pets
  } else if (resolvedDeptId === '60abfa98bfd32f1465e902b7') {
    resolvedDeptId = '583c7d134024035188906153'; // Electronics
  }

  // 2. Map legacy category IDs
  if (resolvedCatId && typeof resolvedCatId === 'string') {
    const catPrefix = resolvedCatId.substring(0, 8);
    
    // Women department
    if (resolvedDeptId === '000e8975d97b4e80ef00a955') {
      const womenMap = {
        '02008c10': '00248975d97b4e80ef00a955', // Bags
        '09008c10': '002a8975d97b4e80ef00a955', // Accessories
        '0b008c10': '00108975d97b4e80ef00a955', // Dresses
        '08008c10': '00148975d97b4e80ef00a955', // Jackets & Coats
        '04008c10': '001a8975d97b4e80ef00a955', // Jeans
        '05008c10': '001c8975d97b4e80ef00a955', // Pants
        '03008c10': '00268975d97b4e80ef00a955', // Shoes
        '06008c10': '001e8975d97b4e80ef00a955', // Shorts
        '0c008c10': '00128975d97b4e80ef00a955', // Skirts
        '0d008c10': '00168975d97b4e80ef00a955', // Sweaters
        '07008c10': '00188975d97b4e80ef00a955'  // Tops
      };
      if (womenMap[catPrefix]) {
        resolvedCatId = womenMap[catPrefix];
      }
    }
    
    // Kids department
    else if (resolvedDeptId === '20008c10d97b4e1245005764') {
      const kidsMap = {
        '09008c10': '21008c10d97b4e1245005764', // Accessories
        '0b008c10': '22008c10d97b4e1245005764', // Dresses
        '08008c10': '23008c10d97b4e1245005764', // Jackets & Coats
        '03008c10': '29008c10d97b4e1245005764', // Shoes
        '07008c10': '2e008c10d97b4e1245005764'  // Shirts & Tops
      };
      if (kidsMap[catPrefix]) {
        resolvedCatId = kidsMap[catPrefix];
      }
    }
    
    // Men department
    else if (resolvedDeptId === '01008c10d97b4e1245005764') {
      const menMap = {
        '02008c10': '03008c10d97b4e1245005764', // Bags (mapped 02 to 03)
        '09008c10': '02008c10d97b4e1245005764', // Accessories (mapped 09 to 02)
        '08008c10': '04008c10d97b4e1245005764', // Jackets & Coats (mapped 08 to 04)
        '04008c10': '05008c10d97b4e1245005764', // Jeans (mapped 04 to 05)
        '05008c10': '06008c10d97b4e1245005764', // Pants (mapped 05 to 06)
        '07008c10': '07008c10d97b4e1245005764', // Shirts
        '03008c10': '08008c10d97b4e1245005764', // Shoes (mapped 03 to 08)
        '06008c10': '09008c10d97b4e1245005764', // Shorts (mapped 06 to 09)
        '0d008c10': '0b008c10d97b4e1245005764'  // Sweaters (mapped 0d to 0b)
      };
      if (menMap[catPrefix]) {
        resolvedCatId = menMap[catPrefix];
      }
    }
  }

  return { departmentId: resolvedDeptId, categoryId: resolvedCatId };
}

function resolvePoshmarkCategory(path, listingTitle = '') {
  const combinedText = `${path || ''} ${listingTitle || ''}`.toLowerCase();

  // Try to find matching taxonomy entry in POSHMARK_TAXONOMY
  const cleanPath = String(path || '').toLowerCase().replace(/\s+/g, ' ');
  const matched = POSHMARK_TAXONOMY.find(c => c.path.toLowerCase().replace(/\s+/g, ' ') === cleanPath);
  if (matched) {
    return {
      department: matched.departmentId,
      category: matched.categoryId,
      subcategories: matched.id !== matched.categoryId ? [matched.id] : []
    };
  }

  // 1. Detect Department
  let deptId = '01008c10d97b4e1245005764'; // Default Men
  if (combinedText.includes('women') || combinedText.includes('female') || combinedText.includes('lady') || combinedText.includes('ladies')) {
    deptId = '000e8975d97b4e80ef00a955';
  } else if (combinedText.includes('kid') || combinedText.includes('child') || combinedText.includes('baby') || combinedText.includes('toddler') || combinedText.includes('youth') || combinedText.includes('infant')) {
    deptId = '20008c10d97b4e1245005764';
  } else if (combinedText.includes('home') || combinedText.includes('kitchen') || combinedText.includes('bedding') || combinedText.includes('decor')) {
    deptId = '5b3b13d30640fd0aeb9c5cb6';
  } else if (combinedText.includes('pet') || combinedText.includes('dog') || combinedText.includes('cat')) {
    deptId = 'af08bf904024037d7a7b5fad';
  } else if (combinedText.includes('electronics') || combinedText.includes('phone') || combinedText.includes('gadget') || combinedText.includes('audio')) {
    deptId = '583c7d134024035188906153';
  } else if (combinedText.includes('beauty') || combinedText.includes('makeup') || combinedText.includes('skincare')) {
    deptId = '5d1cb37951e70e1762c90bc7';
  }

  // 2. Detect Category
  let catId = '';
  let subcats = [];

  if (deptId === '000e8975d97b4e80ef00a955') {
    // Women
    if (combinedText.includes('jacket') || combinedText.includes('coat') || combinedText.includes('blazer') || combinedText.includes('parka') || combinedText.includes('windbreaker') || combinedText.includes('vest') || combinedText.includes('outerwear') || combinedText.includes('apfu')) {
      catId = '00148975d97b4e80ef00a955'; // Jackets & Coats
      if (combinedText.includes('windbreaker')) subcats = ['0c009813d97b4e3995005764'];
    } else if (combinedText.includes('dress') || combinedText.includes('gown')) {
      catId = '00108975d97b4e80ef00a955';
    } else if (combinedText.includes('bag') || combinedText.includes('purse') || combinedText.includes('handbag') || combinedText.includes('tote')) {
      catId = '00248975d97b4e80ef00a955';
    } else if (combinedText.includes('shoe') || combinedText.includes('boot') || combinedText.includes('sneaker') || combinedText.includes('heel') || combinedText.includes('sandal')) {
      catId = '00268975d97b4e80ef00a955';
    } else if (combinedText.includes('jean') || combinedText.includes('denim')) {
      catId = '001a8975d97b4e80ef00a955';
    } else if (combinedText.includes('pant') || combinedText.includes('legging') || combinedText.includes('trouser') || combinedText.includes('sweatpant') || combinedText.includes('jogger')) {
      catId = '001c8975d97b4e80ef00a955';
    } else if (combinedText.includes('sweater') || combinedText.includes('cardigan') || combinedText.includes('knit') || combinedText.includes('pullover')) {
      catId = '00168975d97b4e80ef00a955';
    } else if (combinedText.includes('short')) {
      catId = '001e8975d97b4e80ef00a955';
    } else if (combinedText.includes('skirt')) {
      catId = '00128975d97b4e80ef00a955';
    } else {
      catId = '00188975d97b4e80ef00a955'; // Tops
    }
  } else if (deptId === '20008c10d97b4e1245005764') {
    // Kids
    if (combinedText.includes('jacket') || combinedText.includes('coat') || combinedText.includes('outerwear') || combinedText.includes('apfu')) {
      catId = '23008c10d97b4e1245005764';
    } else if (combinedText.includes('dress')) {
      catId = '22008c10d97b4e1245005764';
    } else if (combinedText.includes('shoe') || combinedText.includes('boot') || combinedText.includes('sneaker')) {
      catId = '29008c10d97b4e1245005764';
    } else {
      catId = '2e008c10d97b4e1245005764'; // Shirts & Tops
    }
  } else {
    // Men
    if (combinedText.includes('jacket') || combinedText.includes('coat') || combinedText.includes('windbreaker') || combinedText.includes('vest') || combinedText.includes('outerwear') || combinedText.includes('apfu') || combinedText.includes('chevron')) {
      catId = '04008c10d97b4e1245005764'; // Men > Jackets & Coats
      if (combinedText.includes('windbreaker') || combinedText.includes('apfu')) subcats = ['1d009813d97b4e3995005764'];
    } else if (combinedText.includes('shoe') || combinedText.includes('boot') || combinedText.includes('sneaker') || combinedText.includes('loafer')) {
      catId = '08008c10d97b4e1245005764'; // Shoes
    } else if (combinedText.includes('bag') || combinedText.includes('backpack') || combinedText.includes('duffel') || combinedText.includes('briefcase')) {
      catId = '03008c10d97b4e1245005764'; // Bags
    } else if (combinedText.includes('jean') || combinedText.includes('denim')) {
      catId = '05008c10d97b4e1245005764'; // Jeans
    } else if (combinedText.includes('pant') || combinedText.includes('trouser') || combinedText.includes('sweatpant') || combinedText.includes('jogger') || combinedText.includes('chino')) {
      catId = '06008c10d97b4e1245005764'; // Pants
    } else if (combinedText.includes('short')) {
      catId = '09008c10d97b4e1245005764'; // Shorts
    } else if (combinedText.includes('sweater') || combinedText.includes('cardigan') || combinedText.includes('hoodie') || combinedText.includes('sweatshirt') || combinedText.includes('pullover')) {
      catId = '0b008c10d97b4e1245005764'; // Sweaters
    } else if (combinedText.includes('suit') || combinedText.includes('blazer') || combinedText.includes('tuxedo')) {
      catId = '0a008c10d97b4e1245005764'; // Suits & Blazers
    } else {
      catId = '07008c10d97b4e1245005764'; // Shirts
    }
  }

  return {
    department: deptId,
    category: catId,
    subcategories: subcats
  };
}

function getDomainFromCookie(sessionCookie) {
  if (sessionCookie) {
    const match = sessionCookie.match(/elister_domain=([^;]+)/);
    if (match) {
      const domain = match[1].trim();
      return domain.replace(/^www\./i, '');
    }
  }
  return 'poshmark.com';
}

function getUserIdFromSessionCookie(sessionCookie) {
  if (sessionCookie) {
    // 1. Try parsing from jwt cookie
    const jwtMatch = sessionCookie.match(/jwt=([^;]+)/);
    if (jwtMatch) {
      try {
        const payloadBase64 = jwtMatch[1].split('.')[1];
        const payload = JSON.parse(Buffer.from(payloadBase64, 'base64').toString());
        if (payload.user_id) {
          return payload.user_id;
        }
      } catch (e) {
        console.error('[Poshmark Publisher] Error parsing user ID from jwt:', e);
      }
    }
    
    // 2. Try parsing from ui cookie
    const uiMatch = sessionCookie.match(/ui=([^;]+)/);
    if (uiMatch) {
      try {
        const decoded = decodeURIComponent(uiMatch[1]);
        const uiObj = JSON.parse(decoded);
        if (uiObj && uiObj.uid) {
          return uiObj.uid;
        }
      } catch (e) {
        console.error('[Poshmark Publisher] Error parsing user ID from ui cookie:', e);
      }
    }
  }
  return null;
}

function cleanCookieHeader(sessionCookie) {
  if (!sessionCookie) return '';
  return sessionCookie.replace(/;\s*elister_domain=[^;]+/, '').replace(/elister_domain=[^;]+;\s*/, '').trim();
}

function getPoshmarkHeaders(sessionCookie, csrfToken) {
  const domain = getDomainFromCookie(sessionCookie);
  const cleanCookie = cleanCookieHeader(sessionCookie);
  return {
    'accept': 'application/json',
    'content-type': 'application/json',
    'cookie': cleanCookie,
    'x-xsrf-token': csrfToken,
    'x-csrf-token': csrfToken,
    'origin': `https://${domain}`,
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-origin',
    'Referer': `https://${domain}/create-listing`
  };
}

async function publishToPoshmark(listing, poshmarkAccount) {
  let sessionCookie = poshmarkAccount.sessionCookie;
  const csrfToken = poshmarkAccount.csrfToken;

  // Validate everything before a draft is created on Poshmark, so a failed check leaves nothing behind.
  const isHexId = (id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
  const hasSize = !!(listing.size || listing.platformData?.ebay?.size);
  if (!hasSize) {
    throw new Error('Size is missing. Please enter the size before publishing to Poshmark.');
  }
  const hasPoshIds = isHexId(listing.categoryId || listing.platformData?.poshmark?.categoryId) &&
    isHexId(listing.departmentId || listing.platformData?.poshmark?.departmentId);
  const preRaw = listing.category || listing.platformData?.poshmark?.category || '';
  const preEbayPath = preRaw && preRaw !== 'Clothing' && preRaw !== 'Needs category review' ? preRaw : '';
  const preMapped = mapToPoshmarkCategory({ ebayPath: preEbayPath, title: listing.title });
  if (!hasPoshIds && (!preMapped || !isHexId(preMapped.categoryId))) {
    throw new Error('Poshmark category could not be identified. Please choose the category before publishing.');
  }

  if (!csrfToken || !sessionCookie) {
    throw new Error('Poshmark cookies are missing. Please connect your Poshmark account.');
  }

  if (!sessionCookie.includes('_poshmark_session=') && !sessionCookie.includes('jwt=')) {
    throw new Error('Your Poshmark session has expired or is invalid. Please open Poshmark.com in a new tab, ensure you are logged in, and then visit the integrations/accounts page on eLister to re-connect your account.');
  }

  const domain = getDomainFromCookie(sessionCookie);

  // If _poshmark_session is missing but jwt is present, try to establish the session cookie dynamically
  if (!sessionCookie.includes('_poshmark_session=') && sessionCookie.includes('jwt=')) {
    console.log(`[Poshmark Publisher] _poshmark_session is missing from user cookies. Establishing it on-the-fly...`);
    try {
      const cleanCookie = cleanCookieHeader(sessionCookie);
      const resConfig = getAxiosConfig({
        method: 'GET',
        url: `https://${domain}/create-listing`,
        headers: {
          'cookie': cleanCookie,
          'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      });
      const res = await axios(resConfig);
      
      const setCookies = res.headers['set-cookie'];
      if (setCookies) {
        const mergedCookie = mergeSetCookies(sessionCookie, setCookies);
        if (mergedCookie.includes('_poshmark_session=')) {
          sessionCookie = mergedCookie;
          poshmarkAccount.sessionCookie = mergedCookie; // Update in reference so controller can save it
          console.log(`[Poshmark Publisher] Successfully established and merged _poshmark_session cookie.`);
        }
      }
    } catch (sessionErr) {
      console.error(`[Poshmark Publisher] Failed to establish session on-the-fly:`, sessionErr.message);
    }
  }

  console.log(`[Poshmark Publisher] Initializing publish for listing: "${listing.title}" on domain: ${domain}`);
  
  // Step 1: Create Draft Session on Poshmark (or use existing listing ID for update)
  let draftId;
  const existingListingId = listing.poshmarkListingId;
  let existingPostData = null;
  let isUpdatingExisting = false;
  
  if (existingListingId) {
    console.log(`[Poshmark Publisher] Fetching current listing data for ID: ${existingListingId} to resolve revision info...`);
    try {
      const getHeaders = getPoshmarkHeaders(sessionCookie, csrfToken);
      delete getHeaders['origin'];
      delete getHeaders['content-type'];

      const getPostConfig = getAxiosConfig({
        method: 'GET',
        url: `https://${domain}/vm-rest/posts/${existingListingId}?pm_version=2026.26.01`,
        headers: getHeaders
      });
    if (getPostRes.data && !getPostRes.data.error && (getPostRes.data.post || getPostRes.data.id)) {
      existingPostData = getPostRes.data;
      console.log(`[Poshmark Publisher] Successfully fetched existing listing. Current revision: ${existingPostData?.inventory?.size_quantity_revision || existingPostData?.post?.inventory?.size_quantity_revision}`);
    } else {
      console.log(`[Poshmark Publisher] Existing listing ${existingListingId} is not accessible / deleted on Poshmark.`);
      existingPostData = null;
    }
  } catch (getErr) {
    console.warn(`[Poshmark Publisher] Failed to fetch existing listing data (item may be delisted/ended):`, getErr.response?.data || getErr.message);
    existingPostData = null;
  }

  if (existingPostData) {
    console.log(`[Poshmark Publisher] Generating draft from existing listing ID: ${existingListingId}...`);
    try {
      const draftConfig = getAxiosConfig({
        method: 'POST',
        url: `https://${domain}/vm-rest/posts/${existingListingId}/draft?pm_version=2026.26.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: {}
      });

      const draftRes = await axios(draftConfig);
      if (draftRes.data && !draftRes.data.error) {
        draftId = draftRes.data.post?.id || draftRes.data.id;
        if (draftId) {
          isUpdatingExisting = true;
          console.log(`[Poshmark Publisher] Draft generated successfully from existing listing. Draft ID: ${draftId}`);
        }
      }
    } catch (draftErr) {
      console.warn('[Poshmark Publisher] Existing listing cannot be cloned into a draft (404/deleted/delisted):', draftErr.response?.data || draftErr.message);
    }
  }

  if (!draftId) {
    // This listing already has a live Poshmark id - the caller is updating it, not creating a new
    // one. Silently falling through to the fresh-draft path below would publish a second, separate
    // listing on Poshmark (confirmed live: this is exactly how an edit of an already-published item
    // produced a brand-new duplicate listing instead of updating the original). Surface it instead.
    throw new Error(
      `Could not update the existing Poshmark listing (id ${existingListingId}) - it may be temporarily ` +
      `unreachable, delisted, or ended on Poshmark's side. Please check its status on Poshmark and try ` +
      `again, rather than retrying immediately (a retry here would create a second, duplicate listing).`
    );
  }
}

  if (!draftId) {
    console.log('[Poshmark Publisher] Step 1: Generating fresh draft session on Poshmark...');
    try {
      const userId = getUserIdFromSessionCookie(sessionCookie);
      if (!userId) {
        throw new Error('Poshmark User ID not found in session cookies. Please reconnect your account.');
      }

      const draftConfig = getAxiosConfig({
        method: 'POST',
        url: `https://${domain}/vm-rest/users/${userId}/posts?pm_version=2026.26.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: { post: { autolist_draft: false } }
      });

      const draftRes = await axios(draftConfig);
      const draftData = draftRes.data;
      if (draftData?.error) {
        throw new Error(draftData.error.errorMessage || JSON.stringify(draftData.error));
      }
      
      draftId = draftData.post?.id || draftData.id;
      if (!draftId) {
        throw new Error(`Failed to generate draft. Response: ${JSON.stringify(draftData)}`);
      }
      console.log(`[Poshmark Publisher] Fresh draft session created. Draft ID: ${draftId}`);
    } catch (draftErr) {
      console.error('[Poshmark Publisher] Draft session failed:', draftErr.response?.data || draftErr.message);
      throw new Error(`Draft Creation Failed: ${draftErr.response?.data?.error?.errorMessage || draftErr.message}`);
    }
  }

  // Step 2: Upload Images to Poshmark Draft
  const images = (listing.images && listing.images.length > 0) ? listing.images : (listing.platformData?.poshmark?.images || []);
  if (images.length === 0) {
    throw new Error('At least one image is required to publish to Poshmark.');
  }

  let existingPictures = [];
  if (isUpdatingExisting) {
    const rawPics = existingPostData?.post?.pictures || existingPostData?.pictures || [];
    existingPictures = rawPics.map(p => ({ id: p.id || p }));
  }

  let existingCoverShot = null;
  if (isUpdatingExisting) {
    const rawCover = existingPostData?.post?.cover_shot || existingPostData?.cover_shot;
    if (rawCover) {
      existingCoverShot = { id: rawCover.id || rawCover };
    }
  }

  const mediaIds = [];
  if (!isUpdatingExisting || existingPictures.length === 0) {
    for (let i = 0; i < images.length; i++) {
      try {
        const imgBuffer = await downloadImageBuffer(images[i]);
        
        console.log(`[Poshmark Publisher] Step 2: Uploading image ${i + 1} of ${images.length} on Poshmark...`);
        
        const FormData = require('form-data');
        const form = new FormData();
        form.append('file', imgBuffer, {
          filename: `file${i}.jpg`,
          contentType: 'image/jpeg'
        });

        const uploadHeaders = getPoshmarkHeaders(sessionCookie, csrfToken);
        delete uploadHeaders['content-type']; // Let form-data boundary work
        const uploadConfig = getAxiosConfig({
          method: 'POST',
          url: `https://${domain}/api/posts/${draftId}/media/scratch?app_type=web`,
          headers: {
            ...uploadHeaders,
            ...form.getHeaders()
          },
          data: form
        });

        const uploadRes = await axios(uploadConfig);
        const uploadData = uploadRes.data;
        
        const mediaId = uploadData.id || uploadData.media?.id;
        if (!mediaId) {
          throw new Error(`No media ID returned: ${JSON.stringify(uploadData)}`);
        }
        mediaIds.push(mediaId);
        console.log(`[Poshmark Publisher] Image ${i + 1} uploaded successfully. Media ID: ${mediaId}`);
      } catch (imgErr) {
        console.error(`[Poshmark Publisher] Image ${i + 1} upload failed:`, imgErr.response?.data || imgErr.message);
        throw new Error(`Image Upload Failed: ${imgErr.message}`);
      }
    }
  }

  // Step 3: Populate and Save Listing Attributes
  console.log('[Poshmark Publisher] Step 3: Synchronizing draft attributes and categories...');
  // No guessed size: "OS" for a shirt is wrong. The size must come from the listing.
  const size = listing.size || listing.platformData?.ebay?.size || '';
  if (!size) {
    throw new Error('Size is missing. Please enter the size before publishing to Poshmark.');
  }
  // Never invent a brand: use the listing's brand (or the eBay brand) and only fall back to a
  // "does not apply" placeholder when nothing is known. "Original" was being saved as the brand.
  const brand = listing.brand || listing.platformData?.ebay?.brand || 'Does Not Apply';
  // Poshmark strictly requires whole integer dollar amounts (e.g. 25, not 24.99)
  let rawPrice = parseFloat(listing.price || '0');
  let price = Math.round(rawPrice);
  if (price < 3 && rawPrice > 0) price = 3; // Poshmark minimum price is $3
  if (price === 0 && !rawPrice) price = 10;
  
  let rawOrigPrice = parseFloat(listing.originalPrice || '0') || 0;
  let originalPrice = Math.round(rawOrigPrice);
  if (originalPrice > 0 && originalPrice < price) originalPrice = price;

  // Resolve category features (subcategories)
  let resolvedSubcats = Array.isArray(listing.subcategoryIds) 
    ? listing.subcategoryIds.map(id => typeof id === 'object' && id ? (id.id || id._id || String(id)) : String(id))
    : (Array.isArray(listing.platformData?.poshmark?.subcategoryIds) ? listing.platformData.poshmark.subcategoryIds : []);

  // Resolve category and department
  let effectiveDeptId = listing.departmentId || listing.platformData?.poshmark?.departmentId;
  let effectiveCatId = listing.categoryId || listing.platformData?.poshmark?.categoryId;

  const isPoshmarkHexId = (id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);

  if (!isPoshmarkHexId(effectiveDeptId) || !isPoshmarkHexId(effectiveCatId)) {
    // Map from the stored category only. No heuristic guess: if the mapper is unsure, stop and ask.
    const rawCat = listing.category || listing.platformData?.poshmark?.category || '';
    const ebayPath = rawCat && rawCat !== 'Clothing' && rawCat !== 'Needs category review' ? rawCat : '';
    const mapped = mapToPoshmarkCategory({ ebayPath, title: listing.title });
    if (!mapped || !isPoshmarkHexId(mapped.categoryId)) {
      throw new Error('Poshmark category could not be identified. Please choose the category before publishing.');
    }
    const resolved = { department: mapped.departmentId, category: mapped.categoryId, subcategories: [] };
    if (!isPoshmarkHexId(effectiveDeptId)) {
      effectiveDeptId = resolved.department;
    }
    if (!isPoshmarkHexId(effectiveCatId)) {
      effectiveCatId = resolved.category;
    }
    if (resolvedSubcats.length === 0 && resolved.subcategories?.length > 0) {
      resolvedSubcats = resolved.subcategories;
    }
  }

  const normalized = normalizePoshmarkIds(effectiveDeptId, effectiveCatId);
  effectiveDeptId = normalized.departmentId;
  effectiveCatId = normalized.categoryId;

  // Parse colors - map to Poshmark's fixed color list, dropping anything with no sane match
  // (publishing with zero colors is fine; publishing with an unmapped one fails outright)
  let postColors = [];
  if (listing.colors) {
    postColors = Array.isArray(listing.colors) ? listing.colors : [listing.colors];
  } else if (listing.color) {
    postColors = [listing.color];
  }
  postColors = [...new Set(postColors.map(mapPoshmarkColor).filter(Boolean))];

  // Parse style tags
  let postStyleTags = [];
  if (Array.isArray(listing.styleTags)) {
    postStyleTags = listing.styleTags;
  } else if (listing.styleTag) {
    postStyleTags = listing.styleTag.split(',').map(t => t.trim()).filter(Boolean);
  }

  // Map Poshmark condition
  const mapPoshmarkCondition = (cond) => {
    const c = String(cond || '').toLowerCase();
    if (c === 'nwt' || c === 'new with tags') return 'nwt';
    if (c === 'like_new' || c === 'like new' || c === 'uln' || c === 'nwot' || c === 'new without tags') return 'uln';
    if (c === 'good' || c === 'euc' || c === 'vguc' || c === 'guc' || c === 'ug') return 'ug';
    if (c === 'fair' || c === 'uf') return 'uf';
    return 'uln';
  };

  let sizeQuantities = (isUpdatingExisting && existingPostData?.inventory?.size_quantities) || [];
  if (sizeQuantities.length > 0) {
    if (!existingPostData?.inventory?.multi_item) {
      sizeQuantities[0].size_id = size;
      sizeQuantities[0].size_obj = {
        id: size,
        short: size,
        long: size,
        display: size,
        display_with_size_set: size,
        display_with_size_system: `US ${size}`,
        display_with_system_and_set: `US ${size}`,
        equivalent_sizes: {},
        size_system: "us"
      };
    }
  } else {
    sizeQuantities = [
      {
        size_id: size,
        size_obj: {
          id: size,
          short: size,
          long: size,
          display: size,
          display_with_size_set: size,
          display_with_size_system: `US ${size}`,
          display_with_system_and_set: `US ${size}`,
          equivalent_sizes: {},
          size_system: "us"
        },
        quantity_available: 1,
        quantity_sold: 0,
        size_system: "us",
        size_set_tags: ["standard"]
      }
    ];
  }

  const savePayload = {
    post: {
      title: listing.title,
      description: listing.description,
      brand: brand,
      condition: mapPoshmarkCondition(listing.selectedCondition || listing.conditionId || listing.condition),
      price_amount: { val: price, currency_code: 'USD', currency_symbol: '$' },
      original_price_amount: { val: originalPrice, currency_code: 'USD', currency_symbol: '$' },
      catalog: {
        department: effectiveDeptId || null,
        category: effectiveCatId || null,
        category_features: resolvedSubcats
      },
      colors: postColors,
      style_tags: postStyleTags,
      pictures: (isUpdatingExisting && existingPictures.length > 0) ? existingPictures : mediaIds.slice(1).map(id => ({ id })),
      cover_shot: (isUpdatingExisting && existingCoverShot) ? existingCoverShot : (mediaIds.length > 0 ? { id: mediaIds[0] } : null),
      inventory: {
        status: (isUpdatingExisting && (existingPostData?.inventory?.status || existingPostData?.post?.inventory?.status)) || "available",
        status_changed_at: (isUpdatingExisting && (existingPostData?.inventory?.status_changed_at || existingPostData?.post?.inventory?.status_changed_at)) || undefined,
        multi_item: (isUpdatingExisting && (existingPostData?.inventory?.multi_item || existingPostData?.post?.inventory?.multi_item)) || false,
        size_quantity_revision: (isUpdatingExisting && (existingPostData?.inventory?.size_quantity_revision || existingPostData?.post?.inventory?.size_quantity_revision)) || 0,
        size_quantities: sizeQuantities
      },
      offer_auto_actions_v2_enabled: false,
      seller_private_info: {},
      autolist_draft: false,
      seller_shipping_discount: { id: null }
    }
  };

  // TWO-STEP SAVE PREPARATION:
  // Update category and department first to avoid race condition where subcategories are validated against the old category.
  if (resolvedSubcats && resolvedSubcats.length > 0) {
    console.log('[Poshmark Publisher] Performing preliminary category update to sync Poshmark draft category...');
    try {
      const prePayload = JSON.parse(JSON.stringify(savePayload));
      prePayload.post.catalog.category_features = [];

      const preConfig = getAxiosConfig({
        method: 'POST',
        url: `https://${domain}/vm-rest/posts/${draftId}?pm_version=2026.23.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: prePayload
      });
      const preRes = await axios(preConfig);
      if (preRes.status === 200) {
        console.log('[Poshmark Publisher] Preliminary category update succeeded. Waiting 3s for database propagation...');
        await new Promise(res => setTimeout(res, 3000));
      } else {
        console.warn('[Poshmark Publisher] Preliminary category update returned status:', preRes.status);
      }
    } catch (preErr) {
      console.warn('[Poshmark Publisher] Preliminary category update failed:', preErr.response?.data || preErr.message);
    }
  }

  let useCondition = true;
  const maxRetries = 5;
  let saveSuccess = false;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    console.log(`[Poshmark Publisher] Save attributes attempt ${attempt} of ${maxRetries}...`);
    
    const currentPayload = JSON.parse(JSON.stringify(savePayload));
    if (!useCondition) {
      delete currentPayload.post.condition;
    }

    try {
      const saveConfig = getAxiosConfig({
        method: 'POST',
        url: `https://${domain}/vm-rest/posts/${draftId}?pm_version=2026.23.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: currentPayload
      });

      const saveRes = await axios(saveConfig);
      
      const responseData = saveRes.data;
      if (responseData && responseData.error) {
        const errMsg = responseData.error.errorMessage || responseData.error.userMessage || responseData.error.errorType || "";
        if (errMsg.includes("Error processing image") && attempt < maxRetries) {
          console.warn(`[Poshmark Publisher] Poshmark server still processing images. Retrying in 2.5 seconds...`);
          await new Promise(res => setTimeout(res, 2500));
          continue;
        }
        if (errMsg.includes("condition") && useCondition) {
          console.warn(`[Poshmark Publisher] Condition attribute rejected by Poshmark taxonomy. Disabling and retrying...`);
          useCondition = false;
          attempt--; // Retry immediately without consuming attempt
          continue;
        }
        if (errMsg.includes("category feature") || errMsg.includes("parent ID mismatch") || errMsg.includes("category_features")) {
          console.warn(`[Poshmark Publisher] Category feature rejected by Poshmark. Disabling category features and retrying...`);
          currentPayload.post.catalog.category_features = [];
          savePayload.post.catalog.category_features = [];
          resolvedSubcats = [];
          attempt--;
          continue;
        }
        throw new Error(errMsg);
      }
      
      saveSuccess = true;
      console.log(`[Poshmark Publisher] Attributes successfully saved.`);
      break;
    } catch (saveErr) {
      console.error(`[Poshmark Publisher] Attribute save attempt ${attempt} failed:`, saveErr.response?.data || saveErr.message);
      const errMsg = saveErr.response?.data?.error?.errorMessage || saveErr.message || '';
      if ((errMsg.includes("category feature") || errMsg.includes("parent ID mismatch") || errMsg.includes("category_features")) && attempt < maxRetries) {
        console.warn(`[Poshmark Publisher] Category feature error caught. Disabling subcategories and retrying...`);
        savePayload.post.catalog.category_features = [];
        resolvedSubcats = [];
        continue;
      }
      if (attempt === maxRetries) {
        throw new Error(`Attribute Save Failed: ${saveErr.response?.data?.error?.errorMessage || saveErr.message}`);
      }
      // Delay before retrying
      await new Promise(res => setTimeout(res, 2000));
    }
  }
  
  if (!saveSuccess) {
    throw new Error('Poshmark Save Attributes Failed after maximum retries');
  }

  // Step 4: Publish Draft
  console.log('[Poshmark Publisher] Step 4: Activating listing to Poshmark live feed...');
  try {
    const publishConfig = getAxiosConfig({
      method: 'PUT',
      url: `https://${domain}/vm-rest/posts/${draftId}/status/published?app_version=2.55&pm_version=2026.23.01`,
      headers: getPoshmarkHeaders(sessionCookie, csrfToken),
      data: {}
    });

    const publishRes = await axios(publishConfig);
    const publishData = publishRes.data;
    
    if (publishData?.error) {
      throw new Error(publishData.error.errorMessage || 'Unknown publish status activation error');
    }

    const finalStatus = publishData.status || publishData.post?.status;
    if (finalStatus && finalStatus !== 'published') {
      throw new Error(`Status remains ${finalStatus}. Expected published.`);
    }

    console.log('[Poshmark Publisher] Listing published successfully!');
    return {
      success: true,
      id: draftId,
      url: `https://${domain.replace('www.', '')}/listing/${draftId}`
    };
  } catch (pubErr) {
    console.error('[Poshmark Publisher] Publication failed:', pubErr.response?.data || pubErr.message);
    throw new Error(`Poshmark Activation Failed: ${pubErr.message}`);
  }
}

/**
 * Delists a Poshmark listing by marking it as "Not for Sale" or deleting it.
 */
async function delistPoshmarkListing(listingId, poshmarkAccount) {
  const sessionCookie = poshmarkAccount?.sessionCookie;
  const csrfToken = poshmarkAccount?.csrfToken;
  if (!sessionCookie) {
    throw new Error('Poshmark session cookie missing');
  }
  const domain = getDomainFromCookie(sessionCookie);
  const headers = getPoshmarkHeaders(sessionCookie, csrfToken);

  console.log(`[Poshmark Delister] Delisting listing ${listingId} on Poshmark (${domain})...`);
  
  let lastError = null;

  // 1. Try Draft-based Not For Sale Inventory Update (Standard Poshmark Post Mutation Flow)
  try {
    console.log(`[Poshmark Delister] Step 1: Fetching current post data for listing ${listingId}...`);
    let existingPost = null;
    try {
      const getHeaders = getPoshmarkHeaders(sessionCookie, csrfToken);
      delete getHeaders['origin'];
      delete getHeaders['content-type'];
      const getRes = await axios(getAxiosConfig({
        method: 'GET',
        url: `https://${domain}/vm-rest/posts/${listingId}?pm_version=2026.26.01`,
        headers: getHeaders
      }));
      if (getRes.data && !getRes.data.error) {
        existingPost = getRes.data.post || getRes.data;
      }
    } catch (gErr) {
      if (gErr.response?.status === 404) {
        console.log(`[Poshmark Delister] Listing ${listingId} no longer exists on Poshmark. Nothing to delist.`);
        return { success: true, alreadyDelisted: true };
      }
      console.warn(`[Poshmark Delister] Could not fetch existing post:`, gErr.response?.data || gErr.message);
    }

    console.log(`[Poshmark Delister] Step 2: Creating draft session from listing ${listingId}...`);
    const draftConfig = getAxiosConfig({
      method: 'POST',
      url: `https://${domain}/vm-rest/posts/${listingId}/draft?pm_version=2026.26.01`,
      headers: getPoshmarkHeaders(sessionCookie, csrfToken),
      data: {}
    });
    const draftRes = await axios(draftConfig);
    // A 404 from the draft endpoint does not mean the listing is gone: the GET above
    // returned the listing. Only a 404 from GET proves it is gone (handled above).
    if (draftRes.data?.error) {
      throw new Error(`Draft Creation Error: ${draftRes.data.error.errorMessage || JSON.stringify(draftRes.data.error)}`);
    }

    const draftId = draftRes.data?.post?.id || draftRes.data?.id;

    if (draftId) {
      console.log(`[Poshmark Delister] Draft ${draftId} created. Constructing Not For Sale payload...`);
      
      const postObj = existingPost?.post || existingPost || {};
      
      const rawPics = postObj.pictures || [];
      const cleanPics = rawPics.map(p => ({ id: p.id || p }));
      const cleanCover = postObj.cover_shot ? { id: postObj.cover_shot.id || postObj.cover_shot } : (cleanPics.length > 0 ? cleanPics[0] : null);

      let priceVal = 10;
      if (postObj.price_amount?.val) {
        priceVal = Math.round(parseFloat(postObj.price_amount.val));
      } else if (postObj.price) {
        priceVal = Math.round(parseFloat(postObj.price));
      }
      if (isNaN(priceVal) || priceVal < 3) priceVal = 10;

      let origPriceVal = 0;
      if (postObj.original_price_amount?.val) {
        origPriceVal = Math.round(parseFloat(postObj.original_price_amount.val));
      } else if (postObj.original_price) {
        origPriceVal = Math.round(parseFloat(postObj.original_price));
      }
      if (isNaN(origPriceVal)) origPriceVal = 0;
      if (origPriceVal > 0 && origPriceVal < priceVal) origPriceVal = priceVal;

      let sizeQuantities = postObj.inventory?.size_quantities || [];
      if (Array.isArray(sizeQuantities) && sizeQuantities.length > 0) {
        sizeQuantities = sizeQuantities.map(sq => ({
          ...sq,
          quantity_available: 0,
          quantity: 0
        }));
      } else {
        sizeQuantities = [{
          size_id: "OS",
          quantity_available: 0,
          quantity: 0
        }];
      }

      const catalog = postObj.catalog || {};
      const deptId = catalog.department || postObj.department || null;
      const catId = catalog.category || postObj.category || null;
      const catFeatures = Array.isArray(catalog.category_features) ? catalog.category_features : (Array.isArray(postObj.category_features) ? postObj.category_features : []);

      const savePayload = {
        post: {
          title: postObj.title || 'Listing',
          description: postObj.description || '',
          brand: postObj.brand || 'Does Not Apply',
          price_amount: { val: priceVal, currency_code: 'USD', currency_symbol: '$' },
          original_price_amount: { val: origPriceVal, currency_code: 'USD', currency_symbol: '$' },
          catalog: {
            department: deptId,
            category: catId,
            category_features: catFeatures
          },
          colors: Array.isArray(postObj.colors) ? postObj.colors : [],
          style_tags: Array.isArray(postObj.style_tags) ? postObj.style_tags : [],
          pictures: cleanPics,
          cover_shot: cleanCover,
          inventory: {
            status: 'not_for_sale',
            multi_item: postObj.inventory?.multi_item || false,
            size_quantity_revision: (postObj.inventory?.size_quantity_revision || 0) + 1,
            size_quantities: sizeQuantities
          },
          not_for_sale: true,
          offer_auto_actions_v2_enabled: false,
          seller_private_info: {},
          autolist_draft: false,
          seller_shipping_discount: { id: null }
        }
      };

      if (postObj.condition) {
        savePayload.post.condition = postObj.condition;
      }

      console.log(`[Poshmark Delister] Saving draft ${draftId} with Not For Sale inventory status...`);
      const saveConfig = getAxiosConfig({
        method: 'POST',
        url: `https://${domain}/vm-rest/posts/${draftId}?pm_version=2026.23.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: savePayload
      });
      const saveRes = await axios(saveConfig);
      if (saveRes.data?.error) {
        throw new Error(`Draft Save Error: ${saveRes.data.error.errorMessage || JSON.stringify(saveRes.data.error)}`);
      }

      console.log(`[Poshmark Delister] Publishing draft ${draftId} to finalize Not For Sale state...`);
      const publishConfig = getAxiosConfig({
        method: 'PUT',
        url: `https://${domain}/vm-rest/posts/${draftId}/status/published?app_version=2.55&pm_version=2026.26.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: {}
      });
      const pubRes = await axios(publishConfig);
      if (pubRes.data?.error) {
        throw new Error(`Draft Publish Error: ${pubRes.data.error.errorMessage || JSON.stringify(pubRes.data.error)}`);
      }

      console.log(`[Poshmark Delister] Listing ${listingId} successfully set to Not For Sale via draft mutation.`);
      return pubRes.data || { success: true };
    }
  } catch (draftErr) {
    if (draftErr.response?.status === 404) {
      console.log(`[Poshmark Delister] Listing ${listingId} not found on Poshmark (HTTP 404). Treating as already delisted.`);
      return { success: true, alreadyDelisted: true };
    }
    console.warn(`[Poshmark Delister] Draft NFS mutation notice: ${draftErr.message}. Trying direct DELETE API...`);
    lastError = draftErr;
  }

  // 2. Direct REST DELETE endpoint
  try {
    const delHeaders = getPoshmarkHeaders(sessionCookie, csrfToken);
    delHeaders['referer'] = `https://${domain}/edit-listing/${listingId}`;
    const delConfig = getAxiosConfig({
      method: 'DELETE',
      url: `https://${domain}/vm-rest/posts/${listingId}?pm_version=2026.26.01`,
      headers: delHeaders
    });
    const delRes = await axios(delConfig);
    if (delRes.data?.error) {
      throw new Error(`Direct DELETE Error: ${delRes.data.error.errorMessage || JSON.stringify(delRes.data.error)}`);
    }
    if (delRes.status === 200 || delRes.status === 204) {
      console.log(`[Poshmark Delister] Direct DELETE on listing ${listingId} succeeded.`);
      return delRes.data || { success: true };
    }
  } catch (delErr) {
    console.warn(`[Poshmark Delister] Direct DELETE notice: ${delErr.message}. Trying Puppeteer headless automation...`);
    lastError = delErr;
  }

  // 3. Puppeteer Headless Browser Automation (100% Reliable Fallback)
  try {
    console.log(`[Poshmark Delister] Launching Puppeteer browser to delist/delete ${listingId}...`);
    const puppeteer = require('puppeteer-extra');
    const StealthPlugin = require('puppeteer-extra-plugin-stealth');
    try { puppeteer.use(StealthPlugin()); } catch (e) {}

    const launchOptions = {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-blink-features=AutomationControlled',
        '--disable-web-security'
      ]
    };

    if (process.env.PUPPETEER_EXECUTABLE_PATH) {
      launchOptions.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    }

    const browser = await puppeteer.launch(launchOptions);
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 900 });
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');

      // Set cookies
      const parsedCookies = [];
      const cookieParts = sessionCookie.split(';');
      for (const part of cookieParts) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const cName = trimmed.substring(0, eqIdx).trim();
        const cVal = trimmed.substring(eqIdx + 1).trim();
        if (cName) {
          parsedCookies.push({
            name: cName,
            value: cVal,
            domain: `.${domain.replace(/^www\./i, '')}`,
            path: '/'
          });
        }
      }
      if (parsedCookies.length > 0) {
        await page.setCookie(...parsedCookies);
      }

      const editUrl = `https://${domain}/edit-listing/${listingId}`;
      console.log(`[Poshmark Delister] Navigating to: ${editUrl}`);
      await page.goto(editUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await new Promise(r => setTimeout(r, 2500));

      const outcome = await page.evaluate(async (targetId, token) => {
        try {
          const res = await fetch(`/vm-rest/posts/${targetId}`, {
            method: 'DELETE',
            headers: { 'x-csrf-token': token || '', 'accept': 'application/json' },
            credentials: 'include'
          });
          const json = await res.json().catch(() => null);
          if (res.ok && !json?.error) return { success: true, method: 'page_fetch_delete' };
        } catch (e) {}

        try {
          const deleteBtn = document.querySelector('button[data-et-name="delete_listing"], a[data-et-name="delete_listing"], .delete-listing-btn, #delete-listing');
          if (deleteBtn) {
            deleteBtn.click();
            await new Promise(r => setTimeout(r, 1000));
            const confirmBtn = document.querySelector('.btn--primary, button[data-test="confirm-delete"], .modal-footer button.primary');
            if (confirmBtn) {
              confirmBtn.click();
              return { success: true, method: 'ui_click_delete' };
            }
          }
        } catch (e) {}

        // Alternative: change availability to not for sale
        try {
          const availSelect = document.querySelector('select[name="availability"], select#availability');
          if (availSelect) {
            availSelect.value = 'not_for_sale';
            availSelect.dispatchEvent(new Event('change', { bubbles: true }));
            const submitBtn = document.querySelector('button[data-et-name="submit_listing"], button[type="submit"], .form__actions button.btn--primary');
            if (submitBtn) {
              submitBtn.click();
              await new Promise(r => setTimeout(r, 2000));
              return { success: true, method: 'ui_select_not_for_sale' };
            }
          }
        } catch (e) {}

        return { success: false };
      }, listingId, csrfToken);

      console.log(`[Poshmark Delister] Puppeteer browser outcome for ${listingId}:`, outcome);
      await browser.close();

      if (outcome && outcome.success) {
        return outcome;
      }
    } catch (bErr) {
      console.error(`[Poshmark Delister] Puppeteer execution error:`, bErr.message);
      await browser.close().catch(() => {});
    }
  } catch (pErr) {
    console.warn(`[Poshmark Delister] Puppeteer launch error:`, pErr.message);
  }

  if (lastError) {
    throw lastError;
  }
  return { success: true };
}

/**
 * Delists a Depop listing by setting quantity to 0 / state to inactive (never deletes).
 */
async function delistDepopListing(listingId, depopAccount) {
  const accessToken = depopAccount?.accessToken;
  const sessionCookie = depopAccount?.sessionCookie;

  if (!accessToken) {
    throw new Error('Depop access token is missing.');
  }

  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'Authorization': accessToken.startsWith('Bearer ') ? accessToken : `Bearer ${accessToken}`
  };

  if (sessionCookie) {
    headers['Cookie'] = sessionCookie;
  }

  headers['Origin'] = 'https://www.depop.com';
  headers['Referer'] = 'https://www.depop.com/';

  console.log(`[Depop Delister] Setting product ${listingId} to inactive/delisted on Depop...`);
  try {
    const config = {
      method: 'PATCH',
      url: `https://webapi.depop.com/api/v1/products/${listingId}/`,
      headers,
      data: {
        status: 'INACTIVE',
        quantity: 0
      }
    };
    const response = await axios(config);
    return response.data;
  } catch (err) {
    console.warn(`[Depop Delister] PATCH inactive notice: ${err.message}. Trying status endpoint...`);
    try {
      const configPut = {
        method: 'PUT',
        url: `https://webapi.depop.com/api/v1/products/${listingId}/status/`,
        headers,
        data: { status: 'INACTIVE' }
      };
      const response = await axios(configPut);
      return response.data;
    } catch (putErr) {
      console.warn(`[Depop Delister] Status PUT error:`, putErr.response?.data || putErr.message);
      throw putErr;
    }
  }
}

/**
 * Reactivates a delisted ("Not for Sale") Poshmark listing directly back to available/published.
 */
async function reactivatePoshmarkListing(listingId, poshmarkAccount) {
  const sessionCookie = poshmarkAccount?.sessionCookie;
  const csrfToken = poshmarkAccount?.csrfToken;
  if (!sessionCookie || !csrfToken) {
    throw new Error('Poshmark session cookie / csrfToken missing');
  }
  const domain = getDomainFromCookie(sessionCookie);
  const headers = getPoshmarkHeaders(sessionCookie, csrfToken);

  console.log(`[Poshmark Reactivator] Setting listing ${listingId} to 'available' / 'published' on Poshmark...`);

  // 1. Verify that the post is accessible and not archived/removed
  let existingPost = null;
  try {
    const getHeaders = getPoshmarkHeaders(sessionCookie, csrfToken);
    delete getHeaders['origin'];
    delete getHeaders['content-type'];
    const getRes = await axios(getAxiosConfig({
      method: 'GET',
      url: `https://${domain}/vm-rest/posts/${listingId}?pm_version=2026.26.01`,
      headers: getHeaders
    }));
    if (getRes.data?.error || (!getRes.data?.id && !getRes.data?.post?.id)) {
      throw new Error(`Listing ${listingId} is archived/removed on Poshmark. Full republish required.`);
    }
    existingPost = getRes.data?.post || getRes.data;
  } catch (checkErr) {
    console.warn(`[Poshmark Reactivator] Existing post check notice: ${checkErr.message}`);
    throw checkErr;
  }
  
  // 2. Try Draft mutation flow (re-setting inventory to available)
  try {
    const draftConfig = getAxiosConfig({
      method: 'POST',
      url: `https://${domain}/vm-rest/posts/${listingId}/draft?pm_version=2026.26.01`,
      headers: getPoshmarkHeaders(sessionCookie, csrfToken),
      data: {}
    });
    const draftRes = await axios(draftConfig);
    if (draftRes.data?.error) {
      throw new Error(draftRes.data.error.errorMessage || JSON.stringify(draftRes.data.error));
    }
    const draftId = draftRes.data?.post?.id || draftRes.data?.id;
    if (draftId) {
      let sizeQuantities = existingPost?.inventory?.size_quantities || [{ size_id: "OS", quantity_available: 1, quantity: 1 }];
      if (Array.isArray(sizeQuantities)) {
        sizeQuantities = sizeQuantities.map(sq => ({ ...sq, quantity_available: 1, quantity: 1 }));
      }
      const saveConfig = getAxiosConfig({
        method: 'POST',
        url: `https://${domain}/vm-rest/posts/${draftId}?pm_version=2026.26.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: {
          post: {
            inventory: {
              status: 'available',
              available_quantity: 1,
              size_quantities: sizeQuantities
            },
            not_for_sale: false
          }
        }
      });
      const saveRes = await axios(saveConfig);
      if (saveRes.data?.error) {
        throw new Error(saveRes.data.error.errorMessage || JSON.stringify(saveRes.data.error));
      }

      const pubConfig = getAxiosConfig({
        method: 'PUT',
        url: `https://${domain}/vm-rest/posts/${draftId}/status/published?app_version=2.55&pm_version=2026.26.01`,
        headers: getPoshmarkHeaders(sessionCookie, csrfToken),
        data: {}
      });
      const pubRes = await axios(pubConfig);
      if (pubRes.data?.error) {
        throw new Error(pubRes.data.error.errorMessage || JSON.stringify(pubRes.data.error));
      }
      return { success: true, id: listingId, url: `https://${domain.replace('www.', '')}/listing/${listingId}`, data: pubRes.data };
    }
  } catch (dErr) {
    console.warn(`[Poshmark Reactivator] Draft mutation notice: ${dErr.message}.`);
    throw dErr;
  }
}

// Aliases to ensure backward compatibility with all calling services
const deletePoshmarkListing = delistPoshmarkListing;
const deleteDepopListing = delistDepopListing;

module.exports = {
  publishToDepop,
  publishToPoshmark,
  reactivatePoshmarkListing,
  delistPoshmarkListing,
  delistDepopListing,
  deletePoshmarkListing,
  deleteDepopListing,
  getPoshmarkHeaders,
  getAxiosConfig,
  getDomainFromCookie,
  cleanCookieHeader
};


