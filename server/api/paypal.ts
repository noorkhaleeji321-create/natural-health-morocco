import express from 'express';
import {
  claimWebhookEventProcessingAdmin,
  confirmPaypalOrderCaptureAdmin,
  createPendingPaypalOrderAdmin,
  fetchAuthoritativeCatalogAdmin,
  finalizeWebhookEventAdmin,
  findOrderByPaypalCaptureIdAdmin,
  findOrderByPaypalOrderIdAdmin,
  getOrderAdmin,
  isAdminCredentialsConfigured,
  markPaypalOrderFailedAdmin,
  markPaypalOrderRefundedAdmin,
} from '../services/firestoreAdminSdk.js';
import {
  capturePaypalOrderApi,
  convertMadToSettlement,
  createPaypalOrderApi,
  resolvePaypalConfig,
  verifyPaypalWebhookSignatureApi,
} from '../services/paypalClient.js';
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

function sanitizePaypalError(err: any, fallback: string): string {
  const raw = String(err?.message || '').trim();
  if (!raw) return fallback;
  return raw.replace(/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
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
  const countryCode = isMorocco ? MOROCCO_COUNTRY_CODE : (rawCountryCode || INTERNATIONAL_COUNTRY_CODE);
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

// Public non-secret PayPal checkout readiness & conversion config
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
        console.warn('[PayPal Config] Admin Firestore check warning:', err?.message || err);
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
        console.warn('[PayPal Config] Public Firestore fallback warning:', fallbackErr?.message || fallbackErr);
      }
    }

    const config = resolvePaypalConfig(bankSettings);
    const hasCredentials = Boolean(config.clientId && config.clientSecret);
    const hasExchangeRate = Boolean(config.exchangeRateMad && config.exchangeRateMad > 0);
    const webhookConfigured = Boolean(config.webhookId);
    const isEnabled = bankSettings?.isPaypalEnabled !== false;

    return res.json({
      success: true,
      configured: Boolean(isEnabled && hasCredentials && hasExchangeRate && adminReady),
      isEnabled,
      hasCredentials,
      hasExchangeRate,
      webhookConfigured,
      adminReady,
      clientId: config.clientId || null,
      mode: config.mode,
      settlementCurrency: config.settlementCurrency,
      exchangeRateMad: config.exchangeRateMad,
      exchangeRateSource: config.exchangeRateSource,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      configured: false,
      error: sanitizePaypalError(err, 'Failed to inspect PayPal configuration.'),
    });
  }
});

// Authoritative PayPal Order Creation (server computes MAD price + shipping + USD conversion + saves pending order via Admin SDK)
router.post('/create-order', async (req, res) => {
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
        error: 'خدمة حفظ الطلبات المؤمنة (Firebase Admin) غير مفعلة على الخادم بعد.',
      });
    }

    const catalog = await fetchAuthoritativeCatalogAdmin();
    if (catalog.bankSettings?.isPaypalEnabled === false) {
      return res.status(403).json({
        success: false,
        error: 'تم تعطيل الدفع عبر PayPal من إعدادات المتجر حالياً.',
      });
    }

    const config = resolvePaypalConfig(catalog.bankSettings);
    if (!config.clientId || !config.clientSecret) {
      return res.status(503).json({
        success: false,
        error: 'بيانات ربط PayPal السرية غير مضبوطة على الخادم بعد.',
      });
    }

    if (!config.exchangeRateMad || config.exchangeRateMad <= 0) {
      return res.status(503).json({
        success: false,
        error: `سعر صرف الدرهم مقابل ${config.settlementCurrency} غير مضبوط في متغيرات البيئة (PAYPAL_EXCHANGE_RATE_MAD).`,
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
    const settlementAmount = convertMadToSettlement(totalMad, config.exchangeRateMad);

    const orderId = `SAID-${Math.floor(100000 + Math.random() * 900000)}`;
    const customerId =
      typeof body.customerId === 'string' && isValidSafeId(body.customerId)
        ? body.customerId
        : undefined;
    const notes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim().slice(0, 1000)
        : customerCheck.sanitized.notes;

    // 1. Create PayPal Order via REST v2 API
    const paypalOrder = await createPaypalOrderApi({
      config,
      orderId,
      currencyCode: config.settlementCurrency,
      settlementAmount,
      description: `Natural Health Morocco Order ${orderId} (${totalMad} MAD)`,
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
      paymentMethod: 'paypal',
      paymentStatus: 'pending',
      status: 'new',
      ...(notes ? { notes } : {}),
      paypalOrderId: paypalOrder.paypalOrderId,
      settlementCurrency: config.settlementCurrency,
      settlementAmount,
      exchangeRateMad: config.exchangeRateMad,
      exchangeRateSource: config.exchangeRateSource,
      webhookVerified: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // 2. Persist pending order atomically using Firebase Admin SDK
    await createPendingPaypalOrderAdmin(orderRecord);

    try {
      dbService.saveOrder(orderRecord);
    } catch (syncErr) {
      console.warn('[PayPal Create] SQLite local sync notice:', syncErr);
    }

    return res.status(201).json({
      success: true,
      orderId,
      paypalOrderId: paypalOrder.paypalOrderId,
      totalMad,
      subtotalMad,
      shippingMad,
      settlementCurrency: config.settlementCurrency,
      settlementAmount,
      exchangeRateMad: config.exchangeRateMad,
      exchangeRateSource: config.exchangeRateSource,
    });
  } catch (err: any) {
    console.error('[PayPal Create Order] Error:', sanitizePaypalError(err, 'Unknown error'));
    return res.status(500).json({
      success: false,
      error: sanitizePaypalError(err, 'تعذر إنشاء طلب الدفع عبر PayPal حالياً.'),
    });
  }
});

// Authoritative PayPal Order Capture & Firestore Transaction Confirmation
router.post('/capture-order', async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || '').trim();
    const paypalOrderId = String(req.body?.paypalOrderId || '').trim();

    if (!isValidSafeId(orderId, 3, 128) || !isValidSafeId(paypalOrderId, 8, 64)) {
      return res.status(400).json({
        success: false,
        error: 'معرّف الطلب أو معرّف PayPal غير صالح.',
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

    if (existingOrder.paymentMethod !== 'paypal') {
      return res.status(400).json({
        success: false,
        error: 'هذا الطلب غير مخصص للدفع عبر PayPal.',
      });
    }

    if (existingOrder.paypalOrderId !== paypalOrderId) {
      return res.status(400).json({
        success: false,
        error: 'معرّف PayPal لا يطابق الطلب المسجل.',
      });
    }

    // Idempotency shortcut if already confirmed
    if (existingOrder.paymentStatus === 'confirmed' && existingOrder.paypalCaptureId) {
      return res.json({
        success: true,
        alreadyConfirmed: true,
        order: existingOrder,
      });
    }

    const catalog = await fetchAuthoritativeCatalogAdmin();
    const config = resolvePaypalConfig(catalog.bankSettings);

    const capture = await capturePaypalOrderApi(config, paypalOrderId, orderId);

    if (
      capture.orderStatus !== 'COMPLETED' ||
      capture.captureStatus !== 'COMPLETED' ||
      !capture.captureId ||
      !capture.captureCurrency ||
      capture.captureAmount === null
    ) {
      const failStatus = capture.captureStatus || capture.orderStatus || 'INCOMPLETE';
      if (failStatus !== 'PENDING') {
        await markPaypalOrderFailedAdmin(
          orderId,
          `PayPal capture incomplete (${failStatus}): ${capture.rawStatusIssue || 'Uncompleted'}`
        );
      }
      return res.status(402).json({
        success: false,
        paymentStatus: failStatus === 'PENDING' ? 'pending' : 'failed',
        paypalStatus: failStatus,
        error:
          capture.rawStatusIssue ||
          'لم يكتمل الدفع عبر PayPal بعد. لم يتم تأكيد الطلب ولا تفريغ سلتك.',
      });
    }

    const result = await confirmPaypalOrderCaptureAdmin({
      orderId,
      paypalOrderId,
      paypalCaptureId: capture.captureId,
      captureCurrency: capture.captureCurrency,
      captureAmount: capture.captureAmount,
      paypalPayerEmail: capture.payerEmail,
      paypalPayerId: capture.payerId,
      paidAt: capture.paidAt,
    });

    try {
      dbService.saveOrder(result.order);
    } catch (syncErr) {
      console.warn('[PayPal Capture] SQLite local sync notice:', syncErr);
    }

    return res.json({
      success: true,
      alreadyConfirmed: result.alreadyConfirmed,
      order: result.order,
    });
  } catch (err: any) {
    console.error('[PayPal Capture Order] Error:', sanitizePaypalError(err, 'Unknown error'));
    return res.status(500).json({
      success: false,
      error: sanitizePaypalError(err, 'حدث خطأ أثناء تأكيد الدفع مع PayPal.'),
    });
  }
});

// Helper to resolve matching store order for a verified webhook event
async function resolveOrderForWebhookEvent(params: {
  orderIdHint?: string;
  paypalOrderId?: string;
  paypalCaptureId?: string;
}): Promise<Order | null> {
  if (params.orderIdHint && isValidSafeId(params.orderIdHint, 3, 128)) {
    const byId = await getOrderAdmin(params.orderIdHint);
    if (byId) return byId;
  }
  if (params.paypalOrderId) {
    const byPaypalOrder = await findOrderByPaypalOrderIdAdmin(params.paypalOrderId);
    if (byPaypalOrder) return byPaypalOrder;
  }
  if (params.paypalCaptureId) {
    const byCapture = await findOrderByPaypalCaptureIdAdmin(params.paypalCaptureId);
    if (byCapture) return byCapture;
  }
  return null;
}

// Verified, Idempotent PayPal Webhook Receiver
router.post('/webhook', async (req, res) => {
  const event = req.body;
  const eventId = typeof event?.id === 'string' ? event.id.trim() : '';
  const eventType = typeof event?.event_type === 'string' ? event.event_type.trim() : '';

  if (!event || typeof event !== 'object' || !isValidSafeId(eventId, 4, 128) || !eventType) {
    return res.status(400).json({
      success: false,
      error: 'Invalid PayPal webhook payload.',
    });
  }

  const authAlgo = String(req.headers['paypal-auth-algo'] || '').trim();
  const certUrl = String(req.headers['paypal-cert-url'] || '').trim();
  const transmissionId = String(req.headers['paypal-transmission-id'] || '').trim();
  const transmissionSig = String(req.headers['paypal-transmission-sig'] || '').trim();
  const transmissionTime = String(req.headers['paypal-transmission-time'] || '').trim();

  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    return res.status(401).json({
      success: false,
      error: 'Missing required PayPal webhook signature headers.',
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
    config = resolvePaypalConfig(catalog.bankSettings);
  } catch (err: any) {
    console.error('[PayPal Webhook] Failed to load config:', err?.message || err);
    return res.status(503).json({ success: false, error: 'Failed to load server configuration.' });
  }

  if (!config.clientId || !config.clientSecret || !config.webhookId) {
    return res.status(503).json({
      success: false,
      error: 'PayPal webhook verification credentials are not configured.',
    });
  }

  // 1. Cryptographically verify signature via PayPal REST API
  try {
    const verification = await verifyPaypalWebhookSignatureApi({
      config,
      authAlgo,
      certUrl,
      transmissionId,
      transmissionSig,
      transmissionTime,
      webhookEvent: event,
    });

    if (!verification.verified) {
      console.warn('[PayPal Webhook] Rejected unverified signature:', {
        eventId,
        eventType,
        status: verification.status,
      });
      return res.status(401).json({
        success: false,
        error: 'PayPal webhook signature verification failed.',
      });
    }
  } catch (err: any) {
    console.error('[PayPal Webhook] Signature verification error:', err?.message || err);
    return res.status(502).json({
      success: false,
      error: 'Unable to verify PayPal webhook signature upstream.',
    });
  }

  // 2. Claim event idempotency lock inside Firestore transaction
  try {
    const claim = await claimWebhookEventProcessingAdmin(eventId, eventType);
    if (claim.alreadyProcessed) {
      return res.status(200).json({
        received: true,
        duplicate: true,
        eventId,
        previousOutcome: claim.previousOutcome,
      });
    }
  } catch (err: any) {
    console.error('[PayPal Webhook] Failed idempotency claim:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Failed to lock webhook event.' });
  }

  // 3. Process verified event and update authoritative Firestore order state
  const resource = (event.resource || {}) as Record<string, any>;
  let resolvedOrderId: string | undefined;
  let resolvedPaypalOrderId: string | undefined;
  let resolvedCaptureId: string | undefined;

  try {
    if (eventType === 'PAYMENT.CAPTURE.COMPLETED') {
      const captureId = String(resource.id || '').trim();
      const paypalOrderId = String(
        resource.supplementary_data?.related_ids?.order_id || ''
      ).trim();
      const orderIdHint = String(
        resource.custom_id || resource.invoice_id || ''
      ).trim();
      const captureCurrency = String(resource.amount?.currency_code || '').trim().toUpperCase();
      const captureAmount = Number(resource.amount?.value);
      const paidAt = resource.create_time ? String(resource.create_time) : undefined;

      resolvedPaypalOrderId = paypalOrderId || undefined;
      resolvedCaptureId = captureId || undefined;

      const targetOrder = await resolveOrderForWebhookEvent({
        orderIdHint,
        paypalOrderId,
        paypalCaptureId: captureId,
      });

      if (!targetOrder) {
        await finalizeWebhookEventAdmin({
          eventId,
          eventType,
          outcome: 'ignored',
          paypalOrderId: resolvedPaypalOrderId,
          paypalCaptureId: resolvedCaptureId,
          errorMessage: 'No matching local order found.',
        });
        return res.status(200).json({ received: true, ignored: true });
      }

      resolvedOrderId = targetOrder.id;
      const effectivePaypalOrderId = paypalOrderId || targetOrder.paypalOrderId || '';
      if (!effectivePaypalOrderId || !captureId || !captureCurrency || !Number.isFinite(captureAmount)) {
        throw new Error('Webhook capture payload missing required order, capture, currency, or amount.');
      }

      const confirmed = await confirmPaypalOrderCaptureAdmin({
        orderId: targetOrder.id,
        paypalOrderId: effectivePaypalOrderId,
        paypalCaptureId: captureId,
        captureCurrency,
        captureAmount,
        paidAt,
        webhookEventId: eventId,
      });

      try {
        dbService.saveOrder(confirmed.order);
      } catch (syncErr) {
        console.warn('[PayPal Webhook] SQLite sync notice:', syncErr);
      }

      await finalizeWebhookEventAdmin({
        eventId,
        eventType,
        outcome: 'processed',
        orderId: targetOrder.id,
        paypalOrderId: effectivePaypalOrderId,
        paypalCaptureId: captureId,
      });

      return res.status(200).json({
        received: true,
        processed: true,
        orderId: targetOrder.id,
      });
    }

    if (
      eventType === 'PAYMENT.CAPTURE.DENIED' ||
      eventType === 'PAYMENT.CAPTURE.DECLINED' ||
      eventType === 'CHECKOUT.PAYMENT-APPROVAL.REVERSED'
    ) {
      const captureId = eventType === 'CHECKOUT.PAYMENT-APPROVAL.REVERSED' ? '' : String(resource.id || '').trim();
      const paypalOrderId = String(
        resource.supplementary_data?.related_ids?.order_id ||
          (eventType === 'CHECKOUT.PAYMENT-APPROVAL.REVERSED' ? resource.order_id || '' : '')
      ).trim();
      const orderIdHint = String(resource.custom_id || resource.invoice_id || '').trim();

      resolvedPaypalOrderId = paypalOrderId || undefined;
      resolvedCaptureId = captureId || undefined;

      const targetOrder = await resolveOrderForWebhookEvent({
        orderIdHint,
        paypalOrderId,
        paypalCaptureId: captureId,
      });

      if (targetOrder) {
        resolvedOrderId = targetOrder.id;
        const updated = await markPaypalOrderFailedAdmin(
          targetOrder.id,
          `PayPal webhook event: ${eventType}`,
          eventId
        );
        if (updated) {
          try {
            dbService.saveOrder(updated);
          } catch (syncErr) {
            console.warn('[PayPal Webhook] SQLite sync notice:', syncErr);
          }
        }
      }

      await finalizeWebhookEventAdmin({
        eventId,
        eventType,
        outcome: targetOrder ? 'processed' : 'ignored',
        orderId: resolvedOrderId,
        paypalOrderId: resolvedPaypalOrderId,
        paypalCaptureId: resolvedCaptureId,
      });

      return res.status(200).json({ received: true, processed: Boolean(targetOrder) });
    }

    if (
      eventType === 'PAYMENT.CAPTURE.REFUNDED' ||
      eventType === 'PAYMENT.CAPTURE.REVERSED'
    ) {
      const refundId = String(resource.id || '').trim();
      const links = Array.isArray(resource.links) ? resource.links : [];
      const upLink = links.find((l: any) => l?.rel === 'up' && typeof l?.href === 'string');
      const captureFromLink = upLink
        ? String(upLink.href).split('/captures/')[1]?.split('/')[0] || ''
        : '';
      const captureId = String(
        resource.supplementary_data?.related_ids?.capture_id || captureFromLink || ''
      ).trim();
      const paypalOrderId = String(
        resource.supplementary_data?.related_ids?.order_id || ''
      ).trim();
      const orderIdHint = String(resource.custom_id || resource.invoice_id || '').trim();

      resolvedPaypalOrderId = paypalOrderId || undefined;
      resolvedCaptureId = captureId || refundId || undefined;

      const targetOrder = await resolveOrderForWebhookEvent({
        orderIdHint,
        paypalOrderId,
        paypalCaptureId: captureId,
      });

      if (targetOrder) {
        resolvedOrderId = targetOrder.id;
        const updated = await markPaypalOrderRefundedAdmin({
          orderId: targetOrder.id,
          paypalCaptureId: captureId || undefined,
          eventType,
          webhookEventId: eventId,
        });
        if (updated) {
          try {
            dbService.saveOrder(updated);
          } catch (syncErr) {
            console.warn('[PayPal Webhook] SQLite sync notice:', syncErr);
          }
        }
      }

      await finalizeWebhookEventAdmin({
        eventId,
        eventType,
        outcome: targetOrder ? 'processed' : 'ignored',
        orderId: resolvedOrderId,
        paypalOrderId: resolvedPaypalOrderId,
        paypalCaptureId: resolvedCaptureId,
      });

      return res.status(200).json({ received: true, processed: Boolean(targetOrder) });
    }

    // Informational events (e.g. CHECKOUT.ORDER.APPROVED before capture, PAYMENT.CAPTURE.PENDING)
    await finalizeWebhookEventAdmin({
      eventId,
      eventType,
      outcome: 'ignored',
      orderId: String(resource.purchase_units?.[0]?.custom_id || resource.custom_id || '').trim() || undefined,
      paypalOrderId: String(resource.id || resource.supplementary_data?.related_ids?.order_id || '').trim() || undefined,
    });

    return res.status(200).json({ received: true, ignored: true });
  } catch (err: any) {
    console.error('[PayPal Webhook] Processing error:', sanitizePaypalError(err, 'Unknown error'));
    await finalizeWebhookEventAdmin({
      eventId,
      eventType,
      outcome: 'failed',
      orderId: resolvedOrderId,
      paypalOrderId: resolvedPaypalOrderId,
      paypalCaptureId: resolvedCaptureId,
      errorMessage: sanitizePaypalError(err, 'Unknown error'),
    }).catch(() => {});

    return res.status(500).json({
      success: false,
      error: 'Failed to process verified webhook event.',
    });
  }
});

export default router as express.Router;
