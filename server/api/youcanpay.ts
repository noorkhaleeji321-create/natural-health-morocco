import express from 'express';
import {
  claimYoucanWebhookEventAdmin,
  confirmYouCanPayOrderAdmin,
  createPendingCardOrderAdmin,
  fetchAuthoritativeCatalogAdmin,
  finalizeYoucanWebhookEventAdmin,
  findOrderByYoucanTransactionIdAdmin,
  getOrderAdmin,
  isAdminCredentialsConfigured,
  markYouCanPayOrderFailedAdmin,
  markYouCanPayOrderRefundedAdmin,
  sanitizeOrderForPublicTracking,
} from '../services/firestoreAdminSdk.js';
import {
  fetchYouCanPayTransactionApi,
  isYouCanPayPaidStatus,
  madToCentimes,
  resolveYoucanPayConfig,
  tokenizeYouCanPayOrderApi,
  verifyYouCanPayWebhookSignature,
} from '../services/youcanPayClient.js';
import { dbService } from '../services/dbService.js';
import { getLiveFirestoreStorefrontFallback } from '../services/firebaseAdmin.js';
import {
  calculateShippingCost,
  INTERNATIONAL_COUNTRY_CODE,
  isMoroccoDestination,
  MOROCCO_COUNTRY_CODE,
  MOROCCO_COUNTRY_NAME,
} from '../../src/lib/shipping.js';
import type { CartItem, Order } from '../../src/types.js';

const router = express.Router();

function isValidSafeId(val: unknown, minLen = 2, maxLen = 128): val is string {
  return (
    typeof val === 'string' &&
    val.length >= minLen &&
    val.length <= maxLen &&
    /^[a-zA-Z0-9_-]+$/.test(val)
  );
}

function sanitizeYoucanError(err: any, fallback: string): string {
  const raw = String(err?.message || '').trim();
  if (!raw) return fallback;
  return raw
    .replace(/pri_key=[^&\s]+/gi, 'pri_key=[REDACTED]')
    .replace(/pri_(live|sandbox)_[a-zA-Z0-9_-]+/g, '[REDACTED]')
    .replace(/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
}

function validateCustomerPayload(customer: any): {
  valid: boolean;
  error?: string;
  sanitized?: Order['customer'];
} {
  if (!customer || typeof customer !== 'object') {
    return { valid: false, error: 'بيانات الزبون غير مكتملة.' };
  }

  const fullName = String(customer.fullName || '').trim();
  const phone = String(customer.phone || '').trim();
  const rawCountry = customer.country ? String(customer.country).trim().slice(0, 80) : '';
  const rawCountryCode = customer.countryCode
    ? String(customer.countryCode).trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12)
    : '';
  const isMorocco = isMoroccoDestination({ country: rawCountry, countryCode: rawCountryCode });
  const country = isMorocco ? MOROCCO_COUNTRY_NAME : rawCountry;
  const countryCode = isMorocco
    ? MOROCCO_COUNTRY_CODE
    : rawCountryCode || INTERNATIONAL_COUNTRY_CODE;
  const city = String(customer.city || '').trim();
  const address = String(customer.address || '').trim();
  const notes = customer.notes ? String(customer.notes).trim().slice(0, 1000) : undefined;
  const email = customer.email ? String(customer.email).trim().slice(0, 200) : undefined;

  if (fullName.length < 3 || /\d/.test(fullName) || fullName.length > 120) {
    return { valid: false, error: 'يرجى إدخال الاسم الكامل بشكل صحيح بدون أرقام.' };
  }

  if (!isMorocco && (country.length < 2 || /\d/.test(country))) {
    return { valid: false, error: 'يرجى تحديد اسم الدولة الوجهة بشكل صحيح للطلبات الدولية.' };
  }

  const cleanPhoneDigits = phone.replace(/[\s-+()]/g, '');
  const isValidPhone =
    /^(?:212|0)[5-7]\d{8}$/.test(cleanPhoneDigits) ||
    (/^\d+$/.test(cleanPhoneDigits) && cleanPhoneDigits.length >= 9 && cleanPhoneDigits.length <= 15);
  if (!isValidPhone) {
    return { valid: false, error: 'يرجى إدخال رقم هاتف صحيح.' };
  }

  if (city.length < 2 || /\d/.test(city) || city.length > 80) {
    return { valid: false, error: 'يرجى إدخال اسم المدينة بشكل صحيح.' };
  }

  if (address.length < 5 || address.length > 300) {
    return { valid: false, error: 'يرجى إدخال العنوان بالتفصيل.' };
  }

  return {
    valid: true,
    sanitized: {
      fullName,
      phone,
      country,
      countryCode,
      city,
      address,
      ...(notes ? { notes } : {}),
      ...(email ? { email } : {}),
    },
  };
}

function resolveTrustedOrigin(req: express.Request): string {
  const originHeader = String(req.headers.origin || '').trim();
  if (/^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(originHeader)) {
    return originHeader.replace(/\/$/, '');
  }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  if (host && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(host)) {
    return `${proto === 'http' ? 'http' : 'https'}://${host}`;
  }
  return 'https://www.natural-health-morocco.online';
}

function getClientIp(req: express.Request): string | undefined {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const ip = forwarded || req.ip || '';
  return /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : undefined;
}

// Public non-secret YouCan Pay readiness check
router.get('/config', async (_req, res) => {
  try {
    let bankSettings = dbService.getBankSettings();
    let adminReady = isAdminCredentialsConfigured();
    let loadedLiveBankFromAdmin = false;

    if (adminReady) {
      try {
        const catalog = await fetchAuthoritativeCatalogAdmin();
        bankSettings = { ...(bankSettings || {}), ...(catalog.bankSettings || {}) };
        loadedLiveBankFromAdmin = true;
      } catch (err: any) {
        console.warn('[YouCanPay Config] Admin Firestore check warning:', err?.message || err);
        adminReady = false;
      }
    }

    if (!loadedLiveBankFromAdmin) {
      try {
        const liveFallback = await getLiveFirestoreStorefrontFallback();
        if (liveFallback?.bankSettings) {
          bankSettings = { ...(bankSettings || {}), ...(liveFallback.bankSettings || {}) };
        }
      } catch (fallbackErr: any) {
        console.warn(
          '[YouCanPay Config] Public Firestore fallback warning:',
          fallbackErr?.message || fallbackErr
        );
      }
    }

    const config = resolveYoucanPayConfig(bankSettings);
    const hasPublicKey = Boolean(config.publicKey);
    const hasPrivateKey = Boolean(config.privateKey);
    const isEnabled = bankSettings?.isCardEnabled === true;

    return res.json({
      success: true,
      configured: Boolean(isEnabled && hasPublicKey && hasPrivateKey && adminReady),
      isEnabled,
      hasPublicKey,
      hasPrivateKey,
      adminReady,
      publicKey: config.publicKey || null,
      mode: config.mode,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      configured: false,
      error: sanitizeYoucanError(err, 'تعذر التحقق من إعدادات بوابة البطاقات (YouCan Pay).'),
    });
  }
});

// Authoritative Card Payment Initialization (Server calculates real prices + shipping in MAD centimes + tokenizes via YouCan Pay Private Key)
router.post('/create-payment', async (req, res) => {
  try {
    const body = req.body || {};
    const customerCheck = validateCustomerPayload(body.customer);
    if (!customerCheck.valid || !customerCheck.sanitized) {
      return res.status(400).json({ success: false, error: customerCheck.error });
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 100) {
      return res.status(400).json({
        success: false,
        error: 'سلة المشتريات فارغة أو تتجاوز الحد المسموح.',
      });
    }

    if (!isAdminCredentialsConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'خدمة التحقق المؤمنة (Firebase Admin) غير مفعلة على الخادم بعد.',
      });
    }

    const catalog = await fetchAuthoritativeCatalogAdmin();
    if (catalog.bankSettings?.isCardEnabled !== true) {
      return res.status(403).json({
        success: false,
        error: 'تم تعطيل الدفع بالبطاقة البنكية مؤقتاً من إعدادات المتجر.',
      });
    }

    const config = resolveYoucanPayConfig(catalog.bankSettings);
    if (!config.publicKey || !config.privateKey) {
      return res.status(503).json({
        success: false,
        error: 'بيانات ربط YouCan Pay غير مكتملة على الخادم بعد.',
      });
    }

    const authoritativeItems: CartItem[] = [];
    let subtotalMad = 0;

    for (const rawItem of rawItems) {
      const productId = String(rawItem?.productId || rawItem?.product?.id || '').trim();
      if (!isValidSafeId(productId)) {
        return res.status(400).json({
          success: false,
          error: 'أحد معرفات المنتجات غير صالح.',
        });
      }

      const quantity = Number(rawItem?.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
        return res.status(400).json({
          success: false,
          error: 'كمية المنتج يجب أن تكون عدداً صحيحاً موجباً.',
        });
      }

      const product = catalog.productsById.get(productId);
      if (!product) {
        return res.status(400).json({
          success: false,
          error: `المنتج غير موجود في قاعدة البيانات (${productId}).`,
        });
      }

      if (product.inStock === false || (product.status && product.status !== 'approved')) {
        return res.status(400).json({
          success: false,
          error: `المنتج "${product.name}" غير متوفر حالياً.`,
        });
      }

      const unitPrice = Number(product.price);
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        return res.status(400).json({
          success: false,
          error: `سعر المنتج "${product.name}" غير صالح.`,
        });
      }

      const selectedWeight =
        typeof rawItem?.selectedWeight === 'string' && rawItem.selectedWeight.trim()
          ? rawItem.selectedWeight.trim().slice(0, 60)
          : product.unit;

      subtotalMad += unitPrice * quantity;
      authoritativeItems.push({
        productId: product.id,
        quantity,
        selectedWeight,
        unitPrice,
        productNameSnapshot: product.name,
        productImageSnapshot: product.image || '',
        product: {
          id: product.id,
          name: product.name,
          category: product.category,
          price: unitPrice,
          unit: product.unit,
          image: product.image || '',
          description: '',
          rating: Number(product.rating ?? 5),
          reviewsCount: Number(product.reviewsCount ?? 0),
          inStock: product.inStock,
          sellerId: product.sellerId,
          storeId: product.storeId,
          storeName: product.storeName,
        },
      });
    }

    subtotalMad = Math.round(subtotalMad * 100) / 100;
    const { shippingCost: shippingMad } = calculateShippingCost({
      subtotal: subtotalMad,
      itemsCount: authoritativeItems.length,
      customer: customerCheck.sanitized,
      storeSettings: catalog.storeSettings,
    });
    const totalMad = Math.round((subtotalMad + shippingMad) * 100) / 100;
    const amountCentimes = madToCentimes(totalMad);

    const orderId = `SAID-${Math.floor(100000 + Math.random() * 900000)}`;
    const customerId =
      typeof body.customerId === 'string' && isValidSafeId(body.customerId)
        ? body.customerId
        : undefined;
    const notes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim().slice(0, 1000)
        : customerCheck.sanitized.notes;

    const origin = resolveTrustedOrigin(req);
    const successUrl = `${origin}/?youcan_status=success&order_id=${encodeURIComponent(orderId)}`;
    const errorUrl = `${origin}/?youcan_status=error&order_id=${encodeURIComponent(orderId)}`;

    const tokenized = await tokenizeYouCanPayOrderApi({
      config,
      orderId,
      amountCentimes,
      successUrl,
      errorUrl,
      customerIp: getClientIp(req),
      customer: {
        name: customerCheck.sanitized.fullName,
        phone: customerCheck.sanitized.phone,
        email: customerCheck.sanitized.email,
        address: customerCheck.sanitized.address,
        city: customerCheck.sanitized.city,
        countryCode: customerCheck.sanitized.countryCode,
      },
      metadata: {
        order_id: orderId,
        total_mad: totalMad,
      },
    });

    const nowIso = new Date().toISOString();
    const orderRecord: Order = {
      id: orderId,
      orderNumber: orderId,
      ...(customerId ? { customerId } : {}),
      customer: customerCheck.sanitized,
      items: authoritativeItems,
      subtotal: subtotalMad,
      shipping: shippingMad,
      total: totalMad,
      currency: 'MAD',
      paymentMethod: 'card',
      paymentStatus: 'pending',
      status: 'new',
      ...(notes ? { notes } : {}),
      youcanPayTransactionId: tokenized.transactionId,
      youcanPayTokenId: tokenized.tokenId,
      amountCentimes,
      webhookVerified: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await createPendingCardOrderAdmin(orderRecord);

    try {
      dbService.saveOrder(orderRecord);
    } catch (syncErr) {
      console.warn('[YouCanPay Create] SQLite sync notice:', syncErr);
    }

    return res.status(201).json({
      success: true,
      orderId,
      tokenId: tokenized.tokenId,
      transactionId: tokenized.transactionId,
      publicKey: config.publicKey,
      mode: config.mode,
      totalMad,
      subtotalMad,
      shippingMad,
      amountCentimes,
    });
  } catch (err: any) {
    console.error('[YouCanPay Create Payment] Error:', sanitizeYoucanError(err, 'Unknown error'));
    return res.status(500).json({
      success: false,
      error: sanitizeYoucanError(err, 'تعذر بدء عملية الدفع بالبطاقة عبر YouCan Pay حالياً.'),
    });
  }
});

// Server-Side Authoritative Verification & Atomic Confirmation (for SDK callback & 3DS redirect returns)
router.post('/verify-payment', async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || '').trim();
    const suppliedTxId = String(req.body?.transactionId || '').trim();

    if (!isValidSafeId(orderId, 3, 128)) {
      return res.status(400).json({
        success: false,
        error: 'معرّف الطلب غير صالح.',
      });
    }

    if (suppliedTxId && !isValidSafeId(suppliedTxId, 6, 128)) {
      return res.status(400).json({
        success: false,
        error: 'معرّف المعاملة غير صالح.',
      });
    }

    if (!isAdminCredentialsConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'خدمة التحقق الخادمي (Firebase Admin) غير مفعلة على الخادم.',
      });
    }

    const existingOrder = await getOrderAdmin(orderId);
    if (!existingOrder) {
      return res.status(404).json({
        success: false,
        error: 'الطلب غير موجود.',
      });
    }

    if (existingOrder.paymentMethod !== 'card') {
      return res.status(400).json({
        success: false,
        error: 'هذا الطلب غير مخصص للدفع بالبطاقة البنكية.',
      });
    }

    // Idempotency shortcut if webhook or prior verify call already confirmed payment
    if (existingOrder.paymentStatus === 'confirmed') {
      return res.json({
        success: true,
        alreadyConfirmed: true,
        order: sanitizeOrderForPublicTracking(existingOrder),
      });
    }

    const transactionId = existingOrder.youcanPayTransactionId || suppliedTxId;
    if (!transactionId) {
      return res.status(400).json({
        success: false,
        error: 'لم يتم العثور على مرجع المعاملة البنكية لهذا الطلب.',
      });
    }

    if (
      suppliedTxId &&
      existingOrder.youcanPayTransactionId &&
      suppliedTxId !== existingOrder.youcanPayTransactionId
    ) {
      return res.status(400).json({
        success: false,
        error: 'مرجع المعاملة لا يطابق الطلب المسجل.',
      });
    }

    const catalog = await fetchAuthoritativeCatalogAdmin();
    const config = resolveYoucanPayConfig(catalog.bankSettings);
    const tx = await fetchYouCanPayTransactionApi(config, transactionId);

    if (tx.orderId && tx.orderId !== orderId) {
      return res.status(400).json({
        success: false,
        error: 'عدم تطابق رقم الطلب لدى بوابة الدفع.',
      });
    }

    if (!isYouCanPayPaidStatus(tx.status)) {
      const failStatus = tx.status || 'pending';
      if (failStatus === 'failed' || failStatus === 'canceled' || failStatus === 'cancelled') {
        await markYouCanPayOrderFailedAdmin(
          orderId,
          `YouCan Pay transaction ${failStatus}`
        );
      }
      return res.status(402).json({
        success: false,
        paymentStatus: failStatus === 'pending' || failStatus === 'authorized' ? 'pending' : 'failed',
        gatewayStatus: failStatus,
        error:
          failStatus === 'pending' || failStatus === 'authorized'
            ? 'المعاملة ما زالت قيد المعالجة لدى البنك. سيتم تحديث حالة طلبك فور التأكيد.'
            : 'لم تكتمل عملية الدفع بالبطاقة. لم يتم خصم أي مبلغ وسلتك ما زالت محفوظة.',
      });
    }

    const confirmed = await confirmYouCanPayOrderAdmin({
      orderId,
      transactionId: tx.transactionId || transactionId,
      amountCentimes: tx.amountCentimes,
      currency: tx.currency || 'MAD',
      paidAt: tx.paidAt,
    });

    try {
      dbService.saveOrder(confirmed.order);
    } catch (syncErr) {
      console.warn('[YouCanPay Verify] SQLite sync notice:', syncErr);
    }

    return res.json({
      success: true,
      alreadyConfirmed: confirmed.alreadyConfirmed,
      order: sanitizeOrderForPublicTracking(confirmed.order),
    });
  } catch (err: any) {
    console.error('[YouCanPay Verify Payment] Error:', sanitizeYoucanError(err, 'Unknown error'));
    return res.status(500).json({
      success: false,
      error: sanitizeYoucanError(err, 'حدث خطأ أثناء التحقق من عملية الدفع بالبطاقة.'),
    });
  }
});

async function resolveOrderForCardWebhook(params: {
  orderIdHint?: string;
  transactionId?: string;
}): Promise<Order | null> {
  if (params.orderIdHint && isValidSafeId(params.orderIdHint, 3, 128)) {
    const byId = await getOrderAdmin(params.orderIdHint);
    if (byId) return byId;
  }
  if (params.transactionId && isValidSafeId(params.transactionId, 6, 128)) {
    const byTx = await findOrderByYoucanTransactionIdAdmin(params.transactionId);
    if (byTx) return byTx;
  }
  return null;
}

// Cryptographically Verified & Idempotent YouCan Pay Webhook Receiver
router.post('/webhook', async (req: any, res) => {
  const signatureHeader = String(
    req.headers['x-youcanpay-signature'] || ''
  ).trim();

  if (!signatureHeader) {
    return res.status(401).json({
      success: false,
      error: 'Missing X-YOUCANPAY-SIGNATURE header.',
    });
  }

  if (!isAdminCredentialsConfigured()) {
    return res.status(503).json({
      success: false,
      error: 'Firebase Admin credentials are not configured on server.',
    });
  }

  let config;
  try {
    const catalog = await fetchAuthoritativeCatalogAdmin();
    config = resolveYoucanPayConfig(catalog.bankSettings);
  } catch (err: any) {
    console.error('[YouCanPay Webhook] Failed to load config:', err?.message || err);
    return res.status(503).json({ success: false, error: 'Failed to load server configuration.' });
  }

  if (!config.privateKey) {
    return res.status(503).json({
      success: false,
      error: 'YOUCAN_PAY_PRIVATE_KEY is not configured.',
    });
  }

  const rawBody: Buffer | string = Buffer.isBuffer(req.rawBody)
    ? req.rawBody
    : typeof req.body === 'string'
    ? req.body
    : JSON.stringify(req.body || {});

  const isSignatureValid = verifyYouCanPayWebhookSignature({
    rawBody,
    signatureHeader,
    privateKey: config.privateKey,
  });

  if (!isSignatureValid) {
    console.warn('[YouCanPay Webhook] Rejected invalid HMAC signature');
    return res.status(401).json({
      success: false,
      error: 'Invalid YouCan Pay webhook signature.',
    });
  }

  const event = (req.body || {}) as Record<string, any>;
  const eventType = String(event.event_name || event.event || event.type || '').trim();
  const payload = (event.payload || event.data || event) as Record<string, any>;
  const txObj = (payload.transaction && typeof payload.transaction === 'object'
    ? payload.transaction
    : payload) as Record<string, any>;

  const transactionId = String(txObj.id || txObj.transaction_id || '').trim();
  const orderIdHint = String(txObj.order_id || txObj.metadata?.order_id || '').trim();
  const eventId = String(
    event.id || `${eventType || 'youcan_event'}_${transactionId || orderIdHint}`
  )
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);

  if (!eventType || !eventId) {
    return res.status(400).json({
      success: false,
      error: 'Invalid YouCan Pay webhook payload.',
    });
  }

  try {
    const claim = await claimYoucanWebhookEventAdmin(eventId, eventType);
    if (claim.alreadyProcessed) {
      return res.status(200).json({
        received: true,
        duplicate: true,
        eventId,
        previousOutcome: claim.previousOutcome,
      });
    }
  } catch (err: any) {
    console.error('[YouCanPay Webhook] Failed idempotency claim:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Failed to lock webhook event.' });
  }

  try {
    const targetOrder = await resolveOrderForCardWebhook({
      orderIdHint,
      transactionId,
    });

    if (!targetOrder) {
      await finalizeYoucanWebhookEventAdmin({
        eventId,
        eventType,
        outcome: 'ignored',
        transactionId: transactionId || undefined,
        errorMessage: 'No matching local card order found.',
      });
      return res.status(200).json({ received: true, ignored: true });
    }

    const normalizedEvent = eventType.toLowerCase();

    if (normalizedEvent === 'transaction.paid' || isYouCanPayPaidStatus(String(txObj.status || ''))) {
      const amountNum = txObj.amount !== undefined ? Number(txObj.amount) : NaN;
      const amountCentimes = Number.isFinite(amountNum) ? Math.round(amountNum) : null;
      const currency = String(txObj.currency || 'MAD').toUpperCase();
      const paidAt = txObj.paid_at ? String(txObj.paid_at) : undefined;

      const confirmed = await confirmYouCanPayOrderAdmin({
        orderId: targetOrder.id,
        transactionId: transactionId || targetOrder.youcanPayTransactionId || '',
        amountCentimes,
        currency,
        paidAt,
        webhookEventId: eventId,
      });

      try {
        dbService.saveOrder(confirmed.order);
      } catch (syncErr) {
        console.warn('[YouCanPay Webhook] SQLite sync notice:', syncErr);
      }

      await finalizeYoucanWebhookEventAdmin({
        eventId,
        eventType,
        outcome: 'processed',
        orderId: targetOrder.id,
        transactionId: transactionId || undefined,
      });

      return res.status(200).json({ received: true, processed: true, orderId: targetOrder.id });
    }

    if (
      normalizedEvent === 'transaction.failed' ||
      normalizedEvent === 'transaction.canceled' ||
      normalizedEvent === 'transaction.cancelled'
    ) {
      const updated = await markYouCanPayOrderFailedAdmin(
        targetOrder.id,
        `YouCan Pay webhook: ${eventType}`,
        eventId
      );
      if (updated) {
        try {
          dbService.saveOrder(updated);
        } catch (syncErr) {
          console.warn('[YouCanPay Webhook] SQLite sync notice:', syncErr);
        }
      }

      await finalizeYoucanWebhookEventAdmin({
        eventId,
        eventType,
        outcome: 'processed',
        orderId: targetOrder.id,
        transactionId: transactionId || undefined,
      });

      return res.status(200).json({ received: true, processed: true, orderId: targetOrder.id });
    }

    if (normalizedEvent === 'transaction.refunded') {
      const updated = await markYouCanPayOrderRefundedAdmin({
        orderId: targetOrder.id,
        transactionId: transactionId || undefined,
        eventType,
        webhookEventId: eventId,
      });
      if (updated) {
        try {
          dbService.saveOrder(updated);
        } catch (syncErr) {
          console.warn('[YouCanPay Webhook] SQLite sync notice:', syncErr);
        }
      }

      await finalizeYoucanWebhookEventAdmin({
        eventId,
        eventType,
        outcome: 'processed',
        orderId: targetOrder.id,
        transactionId: transactionId || undefined,
      });

      return res.status(200).json({ received: true, processed: true, orderId: targetOrder.id });
    }

    await finalizeYoucanWebhookEventAdmin({
      eventId,
      eventType,
      outcome: 'ignored',
      orderId: targetOrder.id,
      transactionId: transactionId || undefined,
    });

    return res.status(200).json({ received: true, ignored: true });
  } catch (err: any) {
    console.error('[YouCanPay Webhook] Processing error:', err?.message || err);
    await finalizeYoucanWebhookEventAdmin({
      eventId,
      eventType,
      outcome: 'failed',
      transactionId: transactionId || undefined,
      errorMessage: err?.message || 'Processing failed',
    }).catch(() => {});

    return res.status(500).json({
      success: false,
      error: 'Webhook processing error.',
    });
  }
});

export default router;
