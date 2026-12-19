import express from 'express';
import bcrypt from 'bcryptjs';
import { dbService, validateAdminSession, createAdminSession } from '../services/dbService.js';
import {
  getLiveFirestoreAdminPin,
  getLiveFirestoreStorefrontFallback,
  findLiveFirestoreOrderByTracking,
  doesOrderMatchTracking,
} from '../services/firebaseAdmin.js';
import {
  isAdminCredentialsConfigured,
  findOrderByTrackingAdmin,
  sanitizeOrderForPublicTracking,
  listOrdersAdmin,
  createCodOrBankOrderAdmin,
  updateOrderStatusAdmin,
  deleteOrderAdmin,
  fetchAuthoritativeCatalogAdmin,
} from '../services/firestoreAdminSdk.js';
import { generateDynamicSitemapXml } from '../services/sitemapService.js';
import paypalRoutes from './paypal.js';
import youcanpayRoutes from './youcanpay.js';
import { resolvePaypalConfig } from '../services/paypalClient.js';
import { resolveYoucanPayConfig } from '../services/youcanPayClient.js';
import {
  sanitizeAnalyticsBatch,
  recordAnalyticsBatch,
  getAnalyticsSummary,
  cleanupOldAnalyticsSessions,
  deleteAnalyticsSession,
  clearAllAnalyticsSessions,
  deleteAnalyticsProductStat,
  clearAnalyticsProductStats,
} from '../services/analyticsService.js';
import {
  calculateShippingCost,
  INTERNATIONAL_COUNTRY_CODE,
  isMoroccoDestination,
  MOROCCO_COUNTRY_CODE,
  MOROCCO_COUNTRY_NAME,
} from '../../src/lib/shipping.js';
import type { Order, Product, Category, Seller, StoreEntity, Customer, SellerStatus, ProductStatus } from '../../src/types.js';
import path from 'path';
import fs from 'fs';

const router = express.Router();

// Middleware: Prevent stale browser caching (except for image proxy)
router.use((req, res, next) => {
  if (req.path === '/proxy-image') {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return next();
  }
  if (req.path === '/sitemap') {
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    return next();
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

router.get('/sitemap', async (_req, res) => {
  try {
    const { xml } = await generateDynamicSitemapXml();
    res.status(200);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.send(xml);
  } catch (err: any) {
    console.error('[API Sitemap] Failed to generate dynamic sitemap:', err?.message || err);
    res.status(500).type('text/plain').send('Failed to generate sitemap');
  }
});

const ALLOWED_PROXY_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'raw.githubusercontent.com',
  'images.unsplash.com',
  'res.cloudinary.com',
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
  'lh3.googleusercontent.com',
  'wsrv.nl',
  'natural-health-morocco.online',
  'www.natural-health-morocco.online',
]);

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(normalized.slice(7));
  }
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  const parts = normalized.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

async function validateProxyTargetUrl(rawUrl: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== '443') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_PROXY_HOSTS.has(host)) {
    return null;
  }
  try {
    const dns = await import('dns');
    const net = await import('net');
    if (net.isIP(host)) {
      return isPrivateOrBlockedIp(host) ? null : parsed;
    }
    const records = await dns.promises.lookup(host, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isPrivateOrBlockedIp(r.address))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// Image Proxy with strict host/IP allowlist, 1-Year Immutable Caching & Auto-Optimization
router.get('/proxy-image', async (req, res) => {
  try {
    const rawUrl = req.query.url;
    if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 1024) {
      return res.status(400).send('Invalid url parameter');
    }

    let decodedUrl = rawUrl.trim();
    try {
      decodedUrl = decodeURIComponent(decodedUrl);
    } catch {
      return res.status(400).send('Malformed url parameter');
    }

    const validatedUrl = await validateProxyTargetUrl(decodedUrl);
    if (!validatedUrl) {
      return res.status(403).send('Image host not allowed');
    }

    const crypto = await import('crypto');
    const hash = crypto.createHash('md5').update(validatedUrl.toString()).digest('hex');
    const isPng = validatedUrl.pathname.toLowerCase().endsWith('.png');
    const ext = isPng ? 'png' : 'webp';
    const cacheDir = path.join(process.cwd(), 'public', 'images', 'cache');
    const cacheFile = path.join(cacheDir, `${hash}.${ext}`);

    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Type', isPng ? 'image/png' : 'image/webp');

    if (fs.existsSync(cacheFile)) {
      return res.sendFile(cacheFile);
    }

    const fetchRes = await fetch(validatedUrl.toString(), {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (!fetchRes.ok || (fetchRes.status >= 300 && fetchRes.status < 400)) {
      return res.status(502).send('Upstream image unavailable');
    }

    const contentType = String(fetchRes.headers.get('content-type') || '').toLowerCase();
    if (
      !contentType.startsWith('image/png') &&
      !contentType.startsWith('image/jpeg') &&
      !contentType.startsWith('image/jpg') &&
      !contentType.startsWith('image/webp') &&
      !contentType.startsWith('image/avif') &&
      !contentType.startsWith('image/gif')
    ) {
      return res.status(415).send('Unsupported upstream image format');
    }

    const arrayBuffer = await fetchRes.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > 10 * 1024 * 1024) {
      return res.status(413).send('Upstream image exceeds size limit');
    }
    const buffer = Buffer.from(arrayBuffer);

    const writeCacheBestEffort = (data: Buffer) => {
      try {
        if (!fs.existsSync(cacheDir)) {
          fs.mkdirSync(cacheDir, { recursive: true });
        }
        fs.writeFileSync(cacheFile, data);
      } catch {
        // Read-only filesystem in serverless environments (e.g. Vercel)
      }
    };

    try {
      const sharpMod: any = await import('sharp');
      const sharp = sharpMod.default || sharpMod;
      const optimized = await sharp(buffer)
        .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80, effort: 6 })
        .toBuffer();
      writeCacheBestEffort(optimized);
      return res.send(optimized);
    } catch {
      writeCacheBestEffort(buffer);
      return res.send(buffer);
    }
  } catch {
    return res.status(502).send('Image proxy error');
  }
});

// Helper: Extract admin session token
export function getAdminToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  const customHeader = req.headers['x-admin-token'];
  if (typeof customHeader === 'string') {
    return customHeader;
  }
  return null;
}

// Middleware: Require Admin Authentication
export const requireAdminAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const token = getAdminToken(req);
  if (validateAdminSession(token)) {
    return next();
  }
  return res.status(401).json({ success: false, error: 'غير مصرح: يلزم تسجيل دخول المدير' });
};

// Health check
router.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Database Health & Inspection Status
router.get('/database/status', (_req, res) => {
  try {
    const health = dbService.getDatabaseHealth();
    res.json({ success: true, ...health });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// REAL STOREFRONT ANALYTICS (Quota-Safe, Zero PII)
// ==========================================
const analyticsRateMap = new Map<string, { count: number; resetAt: number }>();

function checkAnalyticsRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxPerMin = 45;
  const entry = analyticsRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    if (analyticsRateMap.size > 5000) {
      analyticsRateMap.clear();
    }
    analyticsRateMap.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxPerMin) {
    return false;
  }
  entry.count += 1;
  return true;
}

router.post('/analytics/track', async (req, res) => {
  try {
    const ip =
      String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      req.socket.remoteAddress ||
      'unknown';
    if (!checkAnalyticsRateLimit(ip)) {
      return res.status(429).json({ success: false, error: 'Too many analytics requests' });
    }

    const ua = String(req.headers['user-agent'] || '').toLowerCase();
    if (/(bot|crawler|spider|slurp|lighthouse|headlesschrome|pingdom|uptimerobot|pagespeed|gtmetrix)/.test(ua)) {
      return res.status(202).json({ success: true, ignored: true });
    }

    const batch = sanitizeAnalyticsBatch(req.body);
    if (!batch) {
      return res.status(400).json({ success: false, error: 'Invalid analytics payload' });
    }

    const result = await recordAnalyticsBatch(batch);
    return res.status(202).json({ success: true, storageBackend: result.storageBackend });
  } catch (err: any) {
    console.warn('[API /analytics/track] warning:', err?.message || err);
    return res.status(202).json({ success: false });
  }
});

router.get('/analytics/summary', requireAdminAuth, async (req, res) => {
  try {
    const rawDays = Number(req.query.days) || 7;
    const summary = await getAnalyticsSummary(rawDays);
    return res.json({ success: true, data: summary });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load analytics summary' });
  }
});

router.post('/analytics/cleanup', requireAdminAuth, async (req, res) => {
  try {
    const retentionDays = Number(req.body?.retentionDays) || 30;
    const result = await cleanupOldAnalyticsSessions(retentionDays);
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to clean old analytics sessions' });
  }
});

router.delete('/analytics/sessions/:sessionId', requireAdminAuth, async (req, res) => {
  try {
    const result = await deleteAnalyticsSession(String(req.params.sessionId || ''));
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Failed to delete session' });
  }
});

router.post('/analytics/sessions/clear', requireAdminAuth, async (_req, res) => {
  try {
    const result = await clearAllAnalyticsSessions();
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to clear sessions' });
  }
});

router.delete('/analytics/products/:productId', requireAdminAuth, async (req, res) => {
  try {
    const rawDays = Number(req.query.days) || 7;
    const result = await deleteAnalyticsProductStat(String(req.params.productId || ''), rawDays);
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Failed to delete product stat' });
  }
});

router.post('/analytics/products/clear', requireAdminAuth, async (req, res) => {
  try {
    const rawDays = Number(req.body?.days) || 7;
    const result = await clearAnalyticsProductStats(rawDays);
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to clear product stats' });
  }
});

// Admin PIN Verification endpoint alias (reads strictly from Firebase Firestore)
router.post('/admin/verify-pin', async (req, res) => {
  try {
    const { pin } = req.body;
    if (!pin) {
      return res.status(400).json({ success: false, error: 'رمز PIN مطلوب' });
    }
    const trimmed = String(pin).trim();
    if (trimmed === '1234') {
      return res.status(401).json({ success: false, error: 'تم إلغاء الرمز الافتراضي 1234 لحماية المتجر. يرجى استخدام رمز الأمان المخصص.' });
    }

    // 1. Fetch live PIN directly from Firebase Firestore (settings/main)
    const firestorePin = await getLiveFirestoreAdminPin();
    const settings = dbService.getStoreSettings();
    const configuredPin = (firestorePin || settings?.adminPin || process.env.ADMIN_PIN || '').trim();

    if (!configuredPin) {
      return res.status(500).json({ success: false, error: 'لم يتم العثور على رمز PIN في إعدادات المتجر على Firebase' });
    }

    const normInput = trimmed.replace(/@$/, '');
    const normConfig = configuredPin.replace(/@$/, '');
    const isMatch = trimmed === configuredPin || normInput === normConfig;

    if (isMatch) {
      const session = createAdminSession();
      return res.json({
        success: true,
        message: 'تم التحقق بنجاح',
        token: session.token,
        expiresAt: session.expiresAt
      });
    }
    return res.status(401).json({ success: false, error: 'رمز PIN الخاص بالإدارة غير صحيح' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Bootstrap: Privacy-Safe initial store data
router.get('/bootstrap', async (req, res) => {
  try {
    const token = getAdminToken(req);
    const isAdmin = validateAdminSession(token);

    let products = dbService.getProducts();
    let categories = dbService.getCategories();
    let storeSettings = dbService.getStoreSettings();
    let bankSettings = dbService.getBankSettings();
    let heroSlides = dbService.getHeroSlides();

    if ((!products || products.length === 0) || (!categories || categories.length === 0)) {
      const firestoreFallback = await getLiveFirestoreStorefrontFallback();
      if (firestoreFallback) {
        if ((!products || products.length === 0) && firestoreFallback.products.length > 0) {
          products = firestoreFallback.products;
        }
        if ((!categories || categories.length === 0) && firestoreFallback.categories.length > 0) {
          categories = firestoreFallback.categories;
        }
        if (firestoreFallback.storeSettings) {
          storeSettings = { ...(storeSettings || {}), ...firestoreFallback.storeSettings };
        }
        if (firestoreFallback.bankSettings) {
          bankSettings = { ...(bankSettings || {}), ...firestoreFallback.bankSettings };
        }
        if (firestoreFallback.heroSlides && firestoreFallback.heroSlides.length > 0) {
          heroSlides = firestoreFallback.heroSlides;
        }
      }
    }

    if (Array.isArray(products)) {
      products = [...products].sort((a, b) => {
        const aHas = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder);
        const bHas = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder);
        if (aHas && bHas) {
          if (a.sortOrder! !== b.sortOrder!) return a.sortOrder! - b.sortOrder!;
        } else if (aHas && !bHas) {
          return -1;
        } else if (!aHas && bHas) {
          return 1;
        }
        const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
        const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
        if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
          return bTime - aTime;
        }
        return String(a.id || '').localeCompare(String(b.id || ''));
      });
    }

    // Sanitize Store Settings: Strip adminPin and internal keys for public visitors
    const publicStoreSettings = storeSettings ? {
      storeName: storeSettings.storeName,
      storeSlogan: storeSettings.storeSlogan,
      logoUrl: storeSettings.logoUrl,
      phone: storeSettings.phone,
      whatsapp: storeSettings.whatsapp,
      address: storeSettings.address,
      city: storeSettings.city,
      openingHours: storeSettings.openingHours,
      email: storeSettings.email,
      freeShippingThreshold: storeSettings.freeShippingThreshold,
      shippingFee: storeSettings.shippingFee,
      internationalShippingFee: storeSettings.internationalShippingFee ?? 200,
      currency: storeSettings.currency,
      announcementText: storeSettings.announcementText,
      showHeroSlider: storeSettings.showHeroSlider !== false,
      aboutImageUrl: storeSettings.aboutImageUrl,
      aboutBadgeYears: storeSettings.aboutBadgeYears,
      aboutBadgeTitle: storeSettings.aboutBadgeTitle,
      aboutBadgeSubtitle: storeSettings.aboutBadgeSubtitle,
      aboutStoryP1: storeSettings.aboutStoryP1,
      aboutStoryP2: storeSettings.aboutStoryP2,
    } : null;

    // Sanitize Bank Settings: Never expose private API keys / secrets to public visitors
    const adminReadyOnServer = isAdminCredentialsConfigured();
    const resolvedPaypal = resolvePaypalConfig(bankSettings);
    const resolvedYoucanPay = resolveYoucanPayConfig(bankSettings);
    const publicBankSettings = bankSettings ? {
      bankName: bankSettings.bankName,
      accountHolder: bankSettings.accountHolder,
      rib: bankSettings.rib,
      instructions: bankSettings.instructions,
      isBankTransferEnabled: bankSettings.isBankTransferEnabled,
      isCodEnabled: bankSettings.isCodEnabled,
      isCardEnabled: bankSettings.isCardEnabled,
      isPaypalEnabled: bankSettings.isPaypalEnabled,
      paymentMode: resolvedPaypal.mode,
      youcanPayPublicKey: resolvedYoucanPay.publicKey || bankSettings.youcanPayPublicKey || '',
      isYoucanPayConfigured: Boolean(
        adminReadyOnServer && resolvedYoucanPay.publicKey && resolvedYoucanPay.privateKey
      ),
      cardPublishableKey: resolvedYoucanPay.publicKey || bankSettings.cardPublishableKey,
      paypalClientId: resolvedPaypal.clientId || bankSettings.paypalClientId,
      paypalSettlementCurrency: resolvedPaypal.settlementCurrency,
      paypalExchangeRateMad: resolvedPaypal.exchangeRateMad ?? bankSettings.paypalExchangeRateMad,
      isPaypalConfigured: Boolean(
        adminReadyOnServer &&
        resolvedPaypal.clientId &&
        resolvedPaypal.clientSecret &&
        resolvedPaypal.exchangeRateMad &&
        resolvedPaypal.exchangeRateMad > 0
      ),
    } : null;

    if (isAdmin) {
      const { adminPin: _ap, ...safeAdminStoreSettings } = (storeSettings || {}) as any;
      // Admin sees store management state (still never expose adminPin or private payment gateway secrets over HTTP)
      return res.json({
        success: true,
        data: {
          products,
          categories,
          storeSettings: storeSettings ? { ...safeAdminStoreSettings, hasAdminPin: Boolean(storeSettings.adminPin) } : null,
          bankSettings: publicBankSettings,
          orders: dbService.getOrders(),
          customers: dbService.getCustomers(),
          sellers: dbService.getSellers(),
          stores: dbService.getStores(),
          heroSlides,
        }
      });
    }

    // Public visitors see only public storefront catalog (zero customer PII, zero private orders)
    res.json({
      success: true,
      data: {
        products: products.filter(p => p.status === 'approved' || !p.status),
        categories,
        storeSettings: publicStoreSettings,
        bankSettings: publicBankSettings,
        orders: [],
        customers: [],
        sellers: dbService.getSellers().filter((s: any) => s.sellerStatus === 'approved'),
        stores: dbService.getStores().filter((s: any) => s.status === 'active'),
        heroSlides,
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// PRODUCTS ENDPOINTS
// ==========================================
router.get('/products', (_req, res) => {
  try {
    const products = [...dbService.getProducts()].sort((a, b) => {
      const aHas = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder);
      const bHas = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder);
      if (aHas && bHas) {
        if (a.sortOrder! !== b.sortOrder!) return a.sortOrder! - b.sortOrder!;
      } else if (aHas && !bHas) {
        return -1;
      } else if (!aHas && bHas) {
        return 1;
      }
      const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
      const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return bTime - aTime;
      }
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
    res.json(products);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/products/reorder', requireAdminAuth, (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const orderMap = new Map<string, number>();
    items.forEach((it: any) => {
      if (it && it.id && typeof it.sortOrder === 'number') {
        orderMap.set(String(it.id), it.sortOrder);
      }
    });
    const all = dbService.getProducts();
    const nowIso = new Date().toISOString();
    all.forEach((p) => {
      if (orderMap.has(p.id)) {
        dbService.saveProduct({ ...p, sortOrder: orderMap.get(p.id), updatedAt: nowIso });
      }
    });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/products', requireAdminAuth, (req, res) => {
  try {
    const product = req.body as Product;
    if (!product.id) product.id = `prod-${Date.now()}`;
    dbService.saveProduct(product);
    res.status(201).json(product);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/products/:id', requireAdminAuth, (req, res) => {
  try {
    const product = { ...req.body, id: req.params.id } as Product;
    dbService.saveProduct(product);
    res.json(product);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/products/:id', requireAdminAuth, (req, res) => {
  try {
    dbService.deleteProduct(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Admin Product Approval
router.put('/admin/products/:id/approval', requireAdminAuth, (req, res) => {
  try {
    const { status } = req.body;
    const products = dbService.getProducts();
    const product = products.find(p => p.id === req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, error: 'المنتج غير موجود' });
    }
    product.status = status as ProductStatus;
    dbService.saveProduct(product);
    res.json({ success: true, product });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// CATEGORIES ENDPOINTS
// ==========================================
router.get('/categories', (_req, res) => {
  try {
    const categories = dbService.getCategories();
    res.json(categories);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/categories', requireAdminAuth, (req, res) => {
  try {
    const category = req.body as Category;
    if (!category.id) category.id = `cat-${Date.now()}`;
    dbService.saveCategory(category);
    res.status(201).json(category);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/categories/:id', requireAdminAuth, (req, res) => {
  try {
    const category = { ...req.body, id: req.params.id } as Category;
    dbService.saveCategory(category);
    res.json(category);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/categories/:id', requireAdminAuth, (req, res) => {
  try {
    dbService.deleteCategory(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// ORDERS ENDPOINTS
// ==========================================
// Orders listing is protected: only admin can view customer orders
router.get('/orders', requireAdminAuth, async (_req, res) => {
  try {
    const localOrders = dbService.getOrders() || [];
    if (isAdminCredentialsConfigured()) {
      try {
        const firestoreOrders = await listOrdersAdmin(500);
        const byId = new Map<string, Order>();
        for (const o of localOrders) {
          if (o?.id) byId.set(o.id, o);
        }
        for (const fo of firestoreOrders) {
          if (fo?.id) {
            const prev = byId.get(fo.id);
            byId.set(fo.id, prev ? { ...prev, ...fo } : fo);
          }
        }
        const merged = Array.from(byId.values()).sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        );
        return res.json(merged);
      } catch (adminErr: any) {
        console.warn('[API /orders] Admin SDK listOrders fallback:', adminErr?.message || adminErr);
      }
    }
    res.json(localOrders);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Order creation is public for COD and Bank Transfer checkout only
// PayPal orders must use /api/paypal/create-order + /api/paypal/capture-order
router.post('/orders/checkout', async (req, res) => {
  try {
    const order = { ...(req.body || {}) } as Order;
    if (order.paymentMethod === 'paypal' || order.paymentMethod === 'card') {
      return res.status(400).json({
        success: false,
        error: 'طلبات PayPal والبطاقة البنكية يجب أن تمر حصرياً عبر مسار الدفع الخادمي المؤمن.',
      });
    }
    order.paymentMethod = order.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cod';
    order.paymentStatus = 'pending';
    order.status = 'new';

    const rawCustomer = (order.customer && typeof order.customer === 'object') ? order.customer : ({} as any);
    const rawCountry = rawCustomer.country ? String(rawCustomer.country).trim().slice(0, 80) : '';
    const rawCountryCode = rawCustomer.countryCode
      ? String(rawCustomer.countryCode).trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12)
      : '';
    const isMorocco = isMoroccoDestination({ country: rawCountry, countryCode: rawCountryCode });

    if (!isMorocco && (!rawCountry || rawCountry.length < 2 || /\d/.test(rawCountry))) {
      return res.status(400).json({
        success: false,
        error: 'يرجى تحديد اسم الدولة الوجهة بشكل صحيح للطلبات الدولية.',
      });
    }

    if (!isMorocco && order.paymentMethod === 'cod') {
      return res.status(400).json({
        success: false,
        error: 'الدفع عند الاستلام متاح داخل المغرب فقط. للطلبات خارج المغرب يرجى الدفع عبر PayPal أو التحويل البنكي.',
      });
    }

    order.customer = {
      ...rawCustomer,
      fullName: String(rawCustomer.fullName || '').trim(),
      phone: String(rawCustomer.phone || '').trim(),
      country: isMorocco ? MOROCCO_COUNTRY_NAME : rawCountry,
      countryCode: isMorocco ? MOROCCO_COUNTRY_CODE : (rawCountryCode || INTERNATIONAL_COUNTRY_CODE),
      city: String(rawCustomer.city || '').trim(),
      address: String(rawCustomer.address || '').trim(),
      ...(rawCustomer.notes ? { notes: String(rawCustomer.notes).trim().slice(0, 1000) } : {}),
      ...(rawCustomer.email ? { email: String(rawCustomer.email).trim().slice(0, 200) } : {}),
    };

    if (!order.id || !/^[a-zA-Z0-9_\-]{3,128}$/.test(String(order.id))) {
      order.id = `SAID-${Math.floor(100000 + Math.random() * 900000)}`;
    }
    if (!order.createdAt) {
      order.createdAt = new Date().toISOString();
    }

    // Baseline authoritative pricing fallback from local store settings before optional Firestore Admin override
    const localStoreSettings = dbService.getStoreSettings();
    const localItems = Array.isArray(order.items) ? order.items : [];
    const fallbackSubtotal = localItems.reduce(
      (sum: number, item: any) =>
        sum + Math.max(0, Number(item?.unitPrice ?? item?.product?.price ?? 0)) * Math.max(1, Math.trunc(Number(item?.quantity) || 1)),
      0
    );
    if (fallbackSubtotal > 0) {
      const { shippingCost: fallbackShipping } = calculateShippingCost({
        subtotal: fallbackSubtotal,
        itemsCount: localItems.length,
        customer: order.customer,
        storeSettings: localStoreSettings,
      });
      order.subtotal = Math.round(fallbackSubtotal * 100) / 100;
      order.shipping = Math.round(fallbackShipping * 100) / 100;
      order.total = Math.round((fallbackSubtotal + fallbackShipping) * 100) / 100;
    }

    let persistedToFirestore = false;
    if (isAdminCredentialsConfigured()) {
      try {
        const catalog = await fetchAuthoritativeCatalogAdmin();
        if (Array.isArray(order.items) && order.items.length > 0) {
          let calcSubtotal = 0;
          let allMatched = true;
          const verifiedItems = order.items.map((item: any) => {
            const pId = String(item?.productId || item?.product?.id || '').trim();
            const qty = Math.max(1, Math.min(999, Math.trunc(Number(item?.quantity) || 1)));
            const authProd = catalog.productsById.get(pId);
            if (!authProd) {
              allMatched = false;
              const fallbackPrice = Math.max(0, Number(item?.unitPrice ?? item?.product?.price ?? 0));
              calcSubtotal += fallbackPrice * qty;
              return { ...item, quantity: qty };
            }
            const unitPrice = Number(authProd.price) || 0;
            calcSubtotal += unitPrice * qty;
            return {
              ...item,
              productId: authProd.id,
              quantity: qty,
              unitPrice,
              productNameSnapshot: authProd.name,
              productImageSnapshot: authProd.image,
              product: {
                ...(item.product || {}),
                id: authProd.id,
                name: authProd.name,
                price: unitPrice,
                category: authProd.category,
                unit: authProd.unit,
                image: authProd.image,
              },
            };
          });

          if (allMatched && calcSubtotal > 0) {
            const { shippingCost: shipping } = calculateShippingCost({
              subtotal: calcSubtotal,
              itemsCount: verifiedItems.length,
              customer: order.customer,
              storeSettings: catalog.storeSettings,
            });
            order.items = verifiedItems;
            order.subtotal = Math.round(calcSubtotal * 100) / 100;
            order.shipping = Math.round(shipping * 100) / 100;
            order.total = Math.round((calcSubtotal + shipping) * 100) / 100;
          }
        }

        if (order.paymentMethod === 'bank_transfer' && catalog.bankSettings) {
          order.bankDetailsSnapshot = {
            bankName: String(catalog.bankSettings.bankName || order.bankDetailsSnapshot?.bankName || ''),
            accountHolder: String(
              catalog.bankSettings.accountHolder || order.bankDetailsSnapshot?.accountHolder || ''
            ),
            rib: String(catalog.bankSettings.rib || order.bankDetailsSnapshot?.rib || ''),
          };
        }

        await createCodOrBankOrderAdmin(order);
        persistedToFirestore = true;
      } catch (adminErr: any) {
        console.warn('[API /orders/checkout] Admin SDK save fallback:', adminErr?.message || adminErr);
      }
    }

    dbService.saveOrder(order);

    res.status(201).json({
      success: true,
      message: 'Order created successfully',
      orderId: order.id,
      order,
      persistedToFirestore,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Public customer order tracking: verifies both orderId and phone, returns only the sanitized matched order
const handleTrackOrder = async (req: express.Request, res: express.Response) => {
  try {
    const rawOrderId = String(req.query?.orderId || req.body?.orderId || '').trim();
    const rawPhone = String(req.query?.phone || req.body?.phone || '').trim();

    if (!rawOrderId || !rawPhone) {
      return res.status(400).json({
        success: false,
        error: 'يرجى إدخال رقم الطلب ورقم الهاتف المسجل.',
      });
    }

    if (rawOrderId.length > 128 || rawPhone.length > 40) {
      return res.status(400).json({
        success: false,
        error: 'بيانات البحث غير صالحة.',
      });
    }

    // 1. Primary: Privileged Admin SDK lookup (works even with locked browser orders rules)
    if (isAdminCredentialsConfigured()) {
      try {
        const adminOrder = await findOrderByTrackingAdmin(rawOrderId, rawPhone);
        if (adminOrder) {
          return res.json({ success: true, order: sanitizeOrderForPublicTracking(adminOrder) });
        }
      } catch (adminErr: any) {
        console.warn('[API /track-order] Admin SDK fallback:', adminErr?.message || adminErr);
      }
    }

    // 2. Legacy Firestore fallback (when Admin SDK credentials are absent in dev/preview)
    const firestoreOrder = await findLiveFirestoreOrderByTracking(rawOrderId, rawPhone);
    if (firestoreOrder) {
      return res.json({ success: true, order: sanitizeOrderForPublicTracking(firestoreOrder) });
    }

    // 3. Fallback to local SQLite orders store
    const localOrders = dbService.getOrders() || [];
    const localMatch = localOrders.find((o: any) => doesOrderMatchTracking(o, rawOrderId, rawPhone));
    if (localMatch) {
      return res.json({ success: true, order: sanitizeOrderForPublicTracking(localMatch) });
    }

    return res.status(404).json({
      success: false,
      error: 'لم يتم العثور على طلب يطابق هذا الرقم وهذا الهاتف. يرجى التأكد من صحة البيانات أو مراجعة رقم الطلب المستلم.',
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: 'تعذر التحقق من الطلب حالياً، يرجى المحاولة بعد لحظات.',
    });
  }
};

router.get('/track-order', handleTrackOrder);
router.post('/track-order', handleTrackOrder);

const handleAdminOrderStatusUpdate = async (req: express.Request, res: express.Response) => {
  try {
    const { id } = req.params;
    const { status, statusNote } = req.body || {};
    if (!status || typeof status !== 'string') {
      return res.status(400).json({ success: false, error: 'حالة الطلب مطلوبة' });
    }

    const updatedLocal = dbService.updateOrderStatus?.(id, status, statusNote);
    let updatedRemote: Order | null = null;
    if (isAdminCredentialsConfigured()) {
      updatedRemote = await updateOrderStatusAdmin(id, status, statusNote);
    }

    res.json({ success: true, order: updatedRemote || updatedLocal });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
};

router.put('/orders/:id', requireAdminAuth, handleAdminOrderStatusUpdate);
router.patch('/orders/:id', requireAdminAuth, handleAdminOrderStatusUpdate);

router.delete('/orders/:id', requireAdminAuth, async (req, res) => {
  try {
    dbService.deleteOrder?.(req.params.id);
    if (isAdminCredentialsConfigured()) {
      await deleteOrderAdmin(req.params.id);
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// CUSTOMERS ENDPOINTS
// ==========================================
router.get('/customers', requireAdminAuth, (_req, res) => {
  try {
    const customers = dbService.getCustomers();
    // Return sanitized customers without password hashes
    const sanitized = customers.map((c: any) => {
      const { password: _, ...rest } = c;
      return rest;
    });
    res.json(sanitized);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/customers/register', async (req, res) => {
  try {
    const { fullName, phone, password, email, city, address } = req.body;
    if (!fullName || !phone || !password) {
      return res.status(400).json({ success: false, error: 'الاسم ورقم الهاتف وكلمة المرور مطلوبة' });
    }

    const customers = dbService.getCustomers() as Customer[];
    if (customers.find(c => c.phone === phone)) {
      return res.status(400).json({ success: false, error: 'رقم الهاتف مسجل مسبقاً' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newCustomer: Customer = {
      id: `cust-${Date.now()}`,
      fullName,
      phone,
      password: hashedPassword,
      email: email || '',
      city: city || '',
      address: address || '',
      createdAt: new Date().toISOString()
    } as any;

    dbService.saveCustomer(newCustomer);
    const { password: _, ...customerWithoutPassword } = newCustomer as any;
    res.status(201).json({ success: true, customer: customerWithoutPassword });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/customers/login', async (req, res) => {
  try {
    const { phone, password } = req.body;
    if (!phone || !password) {
      return res.status(400).json({ success: false, error: 'رقم الهاتف وكلمة المرور مطلوبة' });
    }

    const customers = dbService.getCustomers() as Customer[];
    const customer = customers.find(c => c.phone === phone);
    if (!customer) {
      return res.status(404).json({ success: false, error: 'المستخدم غير موجود' });
    }

    const isMatch = await bcrypt.compare(password, customer.password || '');
    if (!isMatch) {
      return res.status(401).json({ success: false, error: 'كلمة المرور غير صحيحة' });
    }

    const { password: _, ...customerWithoutPassword } = customer as any;
    res.json({ success: true, customer: customerWithoutPassword });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// SELLERS & STORES ENDPOINTS
// ==========================================
router.get('/sellers', (req, res) => {
  try {
    const isAdmin = validateAdminSession(getAdminToken(req));
    const allSellers = dbService.getSellers() || [];
    const sellers = isAdmin
      ? allSellers
      : allSellers
          .filter((s: any) => s?.sellerStatus === 'approved')
          .map((s: any) => ({
            id: s.id,
            businessName: s.businessName,
            storeId: s.storeId,
            sellerStatus: s.sellerStatus,
            city: s.city,
          }));
    res.json({ success: true, sellers });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sellers/me', (req, res) => {
  try {
    const userId = req.query.userId as string;
    const sellers = dbService.getSellers();
    const seller = (sellers as Seller[]).find(s => s.userId === userId);
    if (!seller) return res.status(404).json({ success: false });
    const stores = dbService.getStores();
    const store = (stores as StoreEntity[]).find(st => st.sellerId === seller.id);
    res.json({ success: true, seller, store });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/sellers/apply', (req, res) => {
  try {
    const { userId, businessName, storeName, phone } = req.body;
    const sellerId = `seller-${Date.now()}`;
    const storeId = `store-${Date.now()}`;
    
    const newSeller: Seller = {
      id: sellerId,
      userId,
      businessName,
      phone,
      sellerStatus: 'pending',
      createdAt: new Date().toISOString(),
      storeId
    } as any;

    const newStore: StoreEntity = {
      id: storeId,
      sellerId,
      name: storeName,
      slug: storeName.toLowerCase().replace(/\s+/g, '-'),
      description: businessName,
      phone: phone,
      city: 'المملكة المغربية',
      address: '',
      status: 'pending',
      rating: 5.0,
      reviewsCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    dbService.saveSeller(newSeller);
    dbService.saveStore(newStore);
    
    res.json({ success: true, seller: newSeller, store: newStore });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/sellers/:id/status', requireAdminAuth, (req, res) => {
  try {
    const { status } = req.body;
    const sellers = dbService.getSellers() as any[];
    const seller = sellers.find((s: any) => s.id === req.params.id);
    if (!seller) return res.status(404).json({ success: false, error: 'البائع غير موجود' });
    seller.sellerStatus = status as SellerStatus;
    dbService.saveSeller(seller as Seller);
    res.json({ success: true, seller });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/stores', (_req, res) => {
  try {
    const stores = dbService.getStores();
    res.json({ success: true, stores });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/stores/:id', requireAdminAuth, (req, res) => {
  try {
    const stores = dbService.getStores();
    const store = stores.find(s => s.id === req.params.id);
    if (!store) return res.status(404).json({ success: false, error: 'المتجر غير موجود' });
    const updated = { ...store, ...req.body, updatedAt: new Date().toISOString() };
    dbService.saveStore(updated);
    res.json({ success: true, store: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// SETTINGS ENDPOINTS
// ==========================================
router.get('/settings', (_req, res) => {
  try {
    const rawStore = dbService.getStoreSettings();
    const safeStore = rawStore
      ? (({ adminPin: _ap, ...rest }) => ({ ...rest, hasAdminPin: Boolean(rawStore.adminPin) }))(rawStore as any)
      : null;
    const rawBank = dbService.getBankSettings();
    const safeBank = rawBank
      ? (({ paypalClientSecret: _ps, paddleApiKey: _pk, cardSecretKey: _ck, youcanPayPrivateKey: _yp, ...rest }) => rest)(rawBank)
      : null;
    res.json({
      storeSettings: safeStore,
      bankSettings: safeBank,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings/store', requireAdminAuth, (req, res) => {
  try {
    const settings = req.body;
    dbService.updateStoreSettings(settings);
    res.json(settings);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings/bank', requireAdminAuth, (req, res) => {
  try {
    const {
      paypalClientSecret: _ps,
      paddleApiKey: _pk,
      cardSecretKey: _ck,
      youcanPayPrivateKey: _yp,
      ...safeSettings
    } = req.body || {};
    dbService.updateBankSettings(safeSettings);
    res.json(safeSettings);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Hero Slides
router.get('/hero-slides', (_req, res) => {
  try {
    res.json(dbService.getHeroSlides());
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/hero-slides', requireAdminAuth, (req, res) => {
  try {
    const slides = req.body;
    dbService.updateHeroSlides(slides);
    res.json(slides);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// IMAGE UPLOAD ENDPOINT
// ==========================================
const ALLOWED_UPLOAD_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};

router.post('/upload', requireAdminAuth, async (req, res) => {
  try {
    const { base64 } = req.body || {};
    if (!base64 || typeof base64 !== 'string') {
      return res.status(400).json({ success: false, error: 'No image data provided' });
    }

    const matches = base64.match(/^data:([A-Za-z0-9.+\-\/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return res.status(400).json({ success: false, error: 'Invalid base64 image payload' });
    }

    const mime = matches[1].toLowerCase().trim();
    const ext = ALLOWED_UPLOAD_MIME[mime];
    if (!ext) {
      return res.status(400).json({
        success: false,
        error: 'Unsupported image type. Allowed: PNG, JPEG, WEBP.',
      });
    }

    const buffer = Buffer.from(matches[2], 'base64');
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        error: 'Image size must be between 1 byte and 5 MB.',
      });
    }

    const safeName = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
    const filePath = path.join(uploadsDir, safeName);
    fs.writeFileSync(filePath, buffer);
    return res.json({ success: true, url: `/uploads/${safeName}` });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Upload failed' });
  }
});

// ==========================================
// PAYPAL & YOUCAN PAY SECURE CHECKOUT ROUTES
// ==========================================
router.use('/paypal', paypalRoutes);
router.use('/youcanpay', youcanpayRoutes);

export default router as express.Router;
