import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, cert, type App, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { BankSettings, Order, Product, StoreSettings } from '../../src/types.js';

const ADMIN_APP_NAME = 'nhm-admin-sdk';

let cachedAdminApp: App | null = null;
let cachedAdminDb: Firestore | null = null;

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  let fileConfig: Record<string, any> = {};

  if (fs.existsSync(configPath)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch {
      fileConfig = {};
    }
  }

  const projectId = String(
    fileConfig.projectId || process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || ''
  ).trim();

  const firestoreDatabaseId = String(
    fileConfig.firestoreDatabaseId || process.env.VITE_FIREBASE_DATABASE_ID || process.env.FIREBASE_DATABASE_ID || ''
  ).trim();

  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase project configuration is missing or not provisioned.');
  }
  if (firestoreDatabaseId === 'remixed-firestore-database-id') {
    throw new Error('Firebase database configuration is still a placeholder.');
  }

  return {
    projectId,
    firestoreDatabaseId: firestoreDatabaseId || undefined,
  };
}

function parseServiceAccountFromEnv(): ServiceAccount | null {
  let raw = (
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 ||
    ''
  ).trim();

  if (!raw) return null;

  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    raw = raw.slice(1, -1).trim();
  }

  let jsonString = raw;
  if (!raw.startsWith('{')) {
    try {
      jsonString = Buffer.from(raw, 'base64').toString('utf8');
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor valid base64.');
    }
  }

  const parsed = JSON.parse(jsonString);
  if (!parsed || typeof parsed !== 'object' || !parsed.client_email || !parsed.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing required client_email or private_key fields.');
  }

  return {
    projectId: parsed.project_id,
    clientEmail: parsed.client_email,
    privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
  };
}

export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export function isAdminCredentialsConfigured(): boolean {
  try {
    loadFirebaseAppletConfig();
    const hasExplicitServiceAccount = Boolean(
      (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim() ||
        (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '').trim() ||
        (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim()
    );
    if (hasExplicitServiceAccount) return true;
    // On Vercel, explicit service account credentials are required
    if (process.env.VERCEL) return false;
    // Outside Vercel (e.g. Cloud Run / GCP / AI Studio preview), ADC may be available via metadata
    return Boolean(process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCE_METADATA_HOST);
  } catch {
    return false;
  }
}

export function getAdminFirestore(): Firestore {
  if (cachedAdminDb) return cachedAdminDb;

  const config = loadFirebaseAppletConfig();
  const existingApp = getApps().find((a) => a.name === ADMIN_APP_NAME);

  if (existingApp) {
    cachedAdminApp = existingApp;
  } else {
    const serviceAccount = parseServiceAccountFromEnv();
    cachedAdminApp = serviceAccount
      ? initializeApp(
          {
            credential: cert(serviceAccount),
            projectId: serviceAccount.projectId || config.projectId,
          },
          ADMIN_APP_NAME
        )
      : initializeApp(
          {
            projectId: config.projectId,
          },
          ADMIN_APP_NAME
        );
  }

  cachedAdminDb =
    config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
      ? getFirestore(cachedAdminApp, config.firestoreDatabaseId)
      : getFirestore(cachedAdminApp);

  return cachedAdminDb;
}

export interface AuthoritativeCatalog {
  productsById: Map<string, Product>;
  storeSettings: Partial<StoreSettings>;
  bankSettings: Partial<BankSettings>;
}

export async function fetchAuthoritativeCatalogAdmin(): Promise<AuthoritativeCatalog> {
  const db = getAdminFirestore();

  const [productsSnap, mainSettingsSnap, bankSettingsSnap] = await Promise.all([
    db.collection('products').get(),
    db.collection('settings').doc('main').get(),
    db.collection('settings').doc('bank').get(),
  ]);

  const productsById = new Map<string, Product>();
  for (const docSnap of productsSnap.docs) {
    const data = docSnap.data() as Product;
    productsById.set(docSnap.id, { ...data, id: docSnap.id });
  }

  const storeSettings = mainSettingsSnap.exists
    ? ((mainSettingsSnap.data() || {}) as Partial<StoreSettings>)
    : {};
  const bankSettings = bankSettingsSnap.exists
    ? ((bankSettingsSnap.data() || {}) as Partial<BankSettings>)
    : {};

  return {
    productsById,
    storeSettings,
    bankSettings,
  };
}

export async function createPendingPaypalOrderAdmin(order: Order): Promise<void> {
  const db = getAdminFirestore();
  const payload = stripUndefinedDeep({
    ...order,
    paymentMethod: 'paypal',
    paymentStatus: 'pending',
    status: order.status || 'new',
    currency: order.currency || 'MAD',
    webhookVerified: false,
  });

  await db.collection('orders').doc(order.id).create(payload);
}

export async function getOrderAdmin(orderId: string): Promise<Order | null> {
  const db = getAdminFirestore();
  const snap = await db.collection('orders').doc(orderId).get();
  if (!snap.exists) return null;
  return { ...(snap.data() as Order), id: snap.id };
}

export async function findOrderByPaypalOrderIdAdmin(paypalOrderId: string): Promise<Order | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('orders')
    .where('paypalOrderId', '==', paypalOrderId)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const docSnap = snap.docs[0];
  return { ...(docSnap.data() as Order), id: docSnap.id };
}

export async function findOrderByPaypalCaptureIdAdmin(paypalCaptureId: string): Promise<Order | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('orders')
    .where('paypalCaptureId', '==', paypalCaptureId)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const docSnap = snap.docs[0];
  return { ...(docSnap.data() as Order), id: docSnap.id };
}

export async function claimWebhookEventProcessingAdmin(
  eventId: string,
  eventType: string
): Promise<{ alreadyProcessed: boolean; previousOutcome?: string }> {
  const db = getAdminFirestore();
  const eventRef = db.collection('paypal_webhook_events').doc(eventId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    const nowMs = Date.now();
    if (snap.exists) {
      const data = snap.data() || {};
      const outcome = String(data.outcome || '');
      const startedAtMs = Number(data.processingStartedAt || 0);
      const isStaleProcessing = outcome === 'processing' && startedAtMs > 0 && nowMs - startedAtMs > 5 * 60 * 1000;
      if (outcome === 'processed' || outcome === 'ignored' || (outcome === 'processing' && !isStaleProcessing)) {
        return { alreadyProcessed: true, previousOutcome: outcome };
      }
    }

    tx.set(
      eventRef,
      stripUndefinedDeep({
        id: eventId,
        eventType,
        outcome: 'processing',
        processingStartedAt: nowMs,
        receivedAt: new Date(nowMs).toISOString(),
      }),
      { merge: true }
    );

    return { alreadyProcessed: false };
  });
}

export async function finalizeWebhookEventAdmin(params: {
  eventId: string;
  eventType: string;
  outcome: 'processed' | 'ignored' | 'failed';
  orderId?: string;
  paypalOrderId?: string;
  paypalCaptureId?: string;
  errorMessage?: string;
}): Promise<void> {
  const db = getAdminFirestore();
  const eventRef = db.collection('paypal_webhook_events').doc(params.eventId);

  await eventRef.set(
    stripUndefinedDeep({
      id: params.eventId,
      eventType: params.eventType,
      outcome: params.outcome,
      orderId: params.orderId,
      paypalOrderId: params.paypalOrderId,
      paypalCaptureId: params.paypalCaptureId,
      errorMessage: params.errorMessage,
      completedAt: new Date().toISOString(),
    }),
    { merge: true }
  );
}

export interface ConfirmPaypalCaptureInput {
  orderId: string;
  paypalOrderId: string;
  paypalCaptureId: string;
  captureCurrency: string;
  captureAmount: number;
  paypalPayerEmail?: string;
  paypalPayerId?: string;
  paidAt?: string;
  webhookEventId?: string;
}

export interface ConfirmPaypalCaptureResult {
  alreadyConfirmed: boolean;
  order: Order;
}

export async function confirmPaypalOrderCaptureAdmin(
  input: ConfirmPaypalCaptureInput
): Promise<ConfirmPaypalCaptureResult> {
  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(input.orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      throw new Error(`Order ${input.orderId} not found in Firestore.`);
    }

    const current = { ...(snap.data() as Order), id: snap.id };

    if (current.paymentMethod !== 'paypal') {
      throw new Error(`Order ${input.orderId} is not a PayPal order.`);
    }

    if (current.paypalOrderId && current.paypalOrderId !== input.paypalOrderId) {
      throw new Error(`PayPal order ID mismatch for order ${input.orderId}.`);
    }

    // Strict settlement currency & amount verification
    const expectedCurrency = String(current.settlementCurrency || '').toUpperCase();
    const receivedCurrency = String(input.captureCurrency || '').toUpperCase();
    if (!expectedCurrency || expectedCurrency !== receivedCurrency) {
      throw new Error(
        `Settlement currency mismatch: expected ${expectedCurrency || 'UNSET'}, got ${receivedCurrency}`
      );
    }

    const expectedAmount = Number(current.settlementAmount);
    const receivedAmount = Number(input.captureAmount);
    if (
      !Number.isFinite(expectedAmount) ||
      !Number.isFinite(receivedAmount) ||
      Math.abs(expectedAmount - receivedAmount) > 0.01
    ) {
      throw new Error(
        `Settlement amount mismatch: expected ${expectedAmount}, got ${receivedAmount}`
      );
    }

    const nowIso = new Date().toISOString();
    const existingWebhookIds = Array.isArray(current.webhookEventIds)
      ? current.webhookEventIds
      : [];
    const nextWebhookIds =
      input.webhookEventId && !existingWebhookIds.includes(input.webhookEventId)
        ? [...existingWebhookIds, input.webhookEventId]
        : existingWebhookIds;

    // Idempotent return if already confirmed with the same capture
    if (current.paymentStatus === 'confirmed' && current.paypalCaptureId) {
      if (current.paypalCaptureId !== input.paypalCaptureId) {
        throw new Error(
          `Order ${input.orderId} already confirmed under capture ${current.paypalCaptureId}.`
        );
      }
      if (input.webhookEventId && (!current.webhookVerified || nextWebhookIds.length !== existingWebhookIds.length)) {
        const webhookPatch = stripUndefinedDeep({
          webhookVerified: true,
          webhookEventIds: nextWebhookIds,
          updatedAt: nowIso,
        });
        tx.update(orderRef, webhookPatch);
        return { alreadyConfirmed: true, order: { ...current, ...webhookPatch } };
      }
      return { alreadyConfirmed: true, order: current };
    }

    const nextStatus =
      !current.status || current.status === 'new' || current.status === 'pending'
        ? 'confirmed'
        : current.status;

    const patch = stripUndefinedDeep({
      paymentStatus: 'confirmed' as const,
      status: nextStatus,
      paypalOrderId: input.paypalOrderId,
      paypalCaptureId: input.paypalCaptureId,
      paypalPayerEmail: input.paypalPayerEmail || current.paypalPayerEmail,
      paypalPayerId: input.paypalPayerId || current.paypalPayerId,
      paidAt: input.paidAt || current.paidAt || nowIso,
      updatedAt: nowIso,
      ...(input.webhookEventId
        ? {
            webhookVerified: true,
            webhookEventIds: nextWebhookIds,
          }
        : {}),
    });

    tx.update(orderRef, patch);

    return {
      alreadyConfirmed: false,
      order: {
        ...current,
        ...patch,
      },
    };
  });
}

export async function markPaypalOrderFailedAdmin(
  orderId: string,
  reason: string,
  webhookEventId?: string
): Promise<Order | null> {
  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return null;
    const current = { ...(snap.data() as Order), id: snap.id };
    // Never downgrade a confirmed or refunded payment
    if (current.paymentStatus === 'confirmed' || current.paymentStatus === 'refunded') {
      return current;
    }

    const existingWebhookIds = Array.isArray(current.webhookEventIds)
      ? current.webhookEventIds
      : [];
    const nextWebhookIds =
      webhookEventId && !existingWebhookIds.includes(webhookEventId)
        ? [...existingWebhookIds, webhookEventId]
        : existingWebhookIds;

    const patch = stripUndefinedDeep({
      paymentStatus: 'failed' as const,
      statusNote: reason,
      updatedAt: new Date().toISOString(),
      ...(webhookEventId
        ? {
            webhookVerified: true,
            webhookEventIds: nextWebhookIds,
          }
        : {}),
    });

    tx.update(orderRef, patch);
    return { ...current, ...patch };
  });
}

export async function markPaypalOrderRefundedAdmin(params: {
  orderId: string;
  paypalCaptureId?: string;
  eventType: string;
  webhookEventId: string;
}): Promise<Order | null> {
  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(params.orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return null;
    const current = { ...(snap.data() as Order), id: snap.id };

    if (current.paymentMethod !== 'paypal') {
      throw new Error(`Order ${params.orderId} is not a PayPal order.`);
    }
    if (
      params.paypalCaptureId &&
      current.paypalCaptureId &&
      current.paypalCaptureId !== params.paypalCaptureId
    ) {
      throw new Error(`Capture ID mismatch for refund on order ${params.orderId}.`);
    }

    const existingWebhookIds = Array.isArray(current.webhookEventIds)
      ? current.webhookEventIds
      : [];
    const nextWebhookIds = existingWebhookIds.includes(params.webhookEventId)
      ? existingWebhookIds
      : [...existingWebhookIds, params.webhookEventId];

    const patch = stripUndefinedDeep({
      paymentStatus: 'refunded' as const,
      webhookVerified: true,
      webhookEventIds: nextWebhookIds,
      statusNote: `تم استرجاع/عكس دفعة PayPal (${params.eventType})`,
      updatedAt: new Date().toISOString(),
    });

    tx.update(orderRef, patch);
    return { ...current, ...patch };
  });
}

// ==========================================
// YOUCAN PAY (CARD) TRANSACTIONAL HELPERS
// ==========================================

export async function createPendingCardOrderAdmin(order: Order): Promise<void> {
  const db = getAdminFirestore();
  const payload = stripUndefinedDeep({
    ...order,
    paymentMethod: 'card' as const,
    paymentStatus: 'pending' as const,
    status: order.status || ('new' as const),
    currency: 'MAD',
    webhookVerified: false,
  });

  await db.collection('orders').doc(order.id).create(payload);
}

export async function findOrderByYoucanTransactionIdAdmin(
  transactionId: string
): Promise<Order | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('orders')
    .where('youcanPayTransactionId', '==', transactionId)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const docSnap = snap.docs[0];
  return { ...(docSnap.data() as Order), id: docSnap.id };
}

export async function claimYoucanWebhookEventAdmin(
  eventId: string,
  eventType: string
): Promise<{ alreadyProcessed: boolean; previousOutcome?: string }> {
  const db = getAdminFirestore();
  const eventRef = db.collection('youcanpay_webhook_events').doc(eventId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    const nowMs = Date.now();
    if (snap.exists) {
      const data = snap.data() || {};
      const outcome = String(data.outcome || '');
      const startedAtMs = Number(data.processingStartedAt || 0);
      const isStaleProcessing =
        outcome === 'processing' && startedAtMs > 0 && nowMs - startedAtMs > 5 * 60 * 1000;
      if (
        outcome === 'processed' ||
        outcome === 'ignored' ||
        (outcome === 'processing' && !isStaleProcessing)
      ) {
        return { alreadyProcessed: true, previousOutcome: outcome };
      }
    }

    tx.set(
      eventRef,
      stripUndefinedDeep({
        id: eventId,
        eventType,
        outcome: 'processing',
        processingStartedAt: nowMs,
        receivedAt: new Date(nowMs).toISOString(),
      }),
      { merge: true }
    );

    return { alreadyProcessed: false };
  });
}

export async function finalizeYoucanWebhookEventAdmin(params: {
  eventId: string;
  eventType: string;
  outcome: 'processed' | 'ignored' | 'failed';
  orderId?: string;
  transactionId?: string;
  errorMessage?: string;
}): Promise<void> {
  const db = getAdminFirestore();
  const eventRef = db.collection('youcanpay_webhook_events').doc(params.eventId);

  await eventRef.set(
    stripUndefinedDeep({
      id: params.eventId,
      eventType: params.eventType,
      outcome: params.outcome,
      orderId: params.orderId,
      transactionId: params.transactionId,
      errorMessage: params.errorMessage,
      completedAt: new Date().toISOString(),
    }),
    { merge: true }
  );
}

export interface ConfirmYouCanPayInput {
  orderId: string;
  transactionId: string;
  amountCentimes: number | null;
  currency: string;
  paidAt?: string;
  webhookEventId?: string;
}

export async function confirmYouCanPayOrderAdmin(
  input: ConfirmYouCanPayInput
): Promise<{ alreadyConfirmed: boolean; order: Order }> {
  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(input.orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) {
      throw new Error(`Order ${input.orderId} not found in Firestore.`);
    }

    const current = { ...(snap.data() as Order), id: snap.id };

    if (current.paymentMethod !== 'card') {
      throw new Error(`Order ${input.orderId} is not a card order.`);
    }

    if (
      current.youcanPayTransactionId &&
      current.youcanPayTransactionId !== input.transactionId
    ) {
      throw new Error(
        `YouCan Pay transaction ID mismatch for order ${input.orderId}.`
      );
    }

    const receivedCurrency = String(input.currency || 'MAD').toUpperCase();
    if (receivedCurrency !== 'MAD') {
      throw new Error(`Card payment currency mismatch: expected MAD, got ${receivedCurrency}`);
    }

    const expectedCentimes =
      typeof current.amountCentimes === 'number' && current.amountCentimes > 0
        ? current.amountCentimes
        : Math.round(Number(current.total || 0) * 100);

    if (
      input.amountCentimes !== null &&
      Math.abs(expectedCentimes - input.amountCentimes) > 1
    ) {
      throw new Error(
        `Card payment amount mismatch: expected ${expectedCentimes} centimes, got ${input.amountCentimes}`
      );
    }

    const nowIso = new Date().toISOString();
    const existingWebhookIds = Array.isArray(current.webhookEventIds)
      ? current.webhookEventIds
      : [];
    const nextWebhookIds =
      input.webhookEventId && !existingWebhookIds.includes(input.webhookEventId)
        ? [...existingWebhookIds, input.webhookEventId]
        : existingWebhookIds;

    if (current.paymentStatus === 'confirmed') {
      if (
        input.webhookEventId &&
        (!current.webhookVerified || nextWebhookIds.length !== existingWebhookIds.length)
      ) {
        const webhookPatch = stripUndefinedDeep({
          webhookVerified: true,
          webhookEventIds: nextWebhookIds,
          updatedAt: nowIso,
        });
        tx.update(orderRef, webhookPatch);
        return { alreadyConfirmed: true, order: { ...current, ...webhookPatch } };
      }
      return { alreadyConfirmed: true, order: current };
    }

    const nextStatus =
      !current.status || current.status === 'new' || current.status === 'pending'
        ? 'confirmed'
        : current.status;

    const patch = stripUndefinedDeep({
      paymentStatus: 'confirmed' as const,
      status: nextStatus,
      youcanPayTransactionId: input.transactionId,
      amountCentimes: expectedCentimes,
      paidAt: input.paidAt || current.paidAt || nowIso,
      updatedAt: nowIso,
      ...(input.webhookEventId
        ? {
            webhookVerified: true,
            webhookEventIds: nextWebhookIds,
          }
        : {}),
    });

    tx.update(orderRef, patch);
    return {
      alreadyConfirmed: false,
      order: {
        ...current,
        ...patch,
      },
    };
  });
}

export async function markYouCanPayOrderFailedAdmin(
  orderId: string,
  reason: string,
  webhookEventId?: string
): Promise<Order | null> {
  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return null;
    const current = { ...(snap.data() as Order), id: snap.id };
    if (current.paymentStatus === 'confirmed' || current.paymentStatus === 'refunded') {
      return current;
    }

    const existingWebhookIds = Array.isArray(current.webhookEventIds)
      ? current.webhookEventIds
      : [];
    const nextWebhookIds =
      webhookEventId && !existingWebhookIds.includes(webhookEventId)
        ? [...existingWebhookIds, webhookEventId]
        : existingWebhookIds;

    const patch = stripUndefinedDeep({
      paymentStatus: 'failed' as const,
      statusNote: reason,
      updatedAt: new Date().toISOString(),
      ...(webhookEventId
        ? {
            webhookVerified: true,
            webhookEventIds: nextWebhookIds,
          }
        : {}),
    });

    tx.update(orderRef, patch);
    return { ...current, ...patch };
  });
}

export async function markYouCanPayOrderRefundedAdmin(params: {
  orderId: string;
  transactionId?: string;
  eventType: string;
  webhookEventId: string;
}): Promise<Order | null> {
  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(params.orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return null;
    const current = { ...(snap.data() as Order), id: snap.id };

    if (current.paymentMethod !== 'card') {
      throw new Error(`Order ${params.orderId} is not a card order.`);
    }

    const existingWebhookIds = Array.isArray(current.webhookEventIds)
      ? current.webhookEventIds
      : [];
    const nextWebhookIds = existingWebhookIds.includes(params.webhookEventId)
      ? existingWebhookIds
      : [...existingWebhookIds, params.webhookEventId];

    const patch = stripUndefinedDeep({
      paymentStatus: 'refunded' as const,
      webhookVerified: true,
      webhookEventIds: nextWebhookIds,
      statusNote: `تم استرجاع دفعة البطاقة عبر YouCan Pay (${params.eventType})`,
      updatedAt: new Date().toISOString(),
    });

    tx.update(orderRef, patch);
    return { ...current, ...patch };
  });
}

function toAsciiDigits(input: string): string {
  return String(input || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeTrackingPhoneAdmin(raw: string): string {
  let digits = toAsciiDigits(raw).replace(/\D/g, '');
  if (digits.startsWith('00212') && digits.length >= 13) {
    digits = digits.slice(5);
  } else if (digits.startsWith('212') && digits.length >= 11) {
    digits = digits.slice(3);
  }
  if (digits.startsWith('0') && digits.length >= 9) {
    digits = digits.slice(1);
  }
  return digits;
}

export function normalizeTrackingOrderIdAdmin(raw: string): string {
  return toAsciiDigits(raw).trim().toUpperCase().replace(/^#+/, '').replace(/\s+/g, '');
}

export function matchesOrderTracking(
  order: Record<string, any> | null | undefined,
  rawOrderId: string,
  rawPhone: string
): boolean {
  if (!order) return false;
  const queryId = normalizeTrackingOrderIdAdmin(rawOrderId);
  if (!queryId || queryId.length < 4 || queryId.length > 128) return false;

  const candidateIds = [order.id, order.orderNumber]
    .filter(Boolean)
    .map((v) => normalizeTrackingOrderIdAdmin(String(v)));

  const idMatched = candidateIds.some((oId) => {
    if (oId === queryId) return true;
    if (oId === `SAID-${queryId}`) return true;
    if (queryId.length >= 4 && (oId.endsWith(`-${queryId}`) || oId.endsWith(queryId))) return true;
    return false;
  });

  if (!idMatched) return false;

  const storedPhone =
    order.customer?.phone ||
    order.customerPhoneSnapshot ||
    order.phone ||
    '';

  const a = normalizeTrackingPhoneAdmin(String(storedPhone));
  const b = normalizeTrackingPhoneAdmin(rawPhone);
  if (!a || !b || a.length < 6 || b.length < 6) return false;
  if (a === b) return true;
  if (a.length >= 8 && b.length >= 8) {
    return a.slice(-9) === b.slice(-9) || a.endsWith(b) || b.endsWith(a);
  }
  return false;
}

export function sanitizeOrderForPublicTracking(order: Record<string, any>): Order {
  const safeCustomer = order.customer
    ? {
        fullName: String(order.customer.fullName || ''),
        phone: String(order.customer.phone || ''),
        ...(order.customer.country ? { country: String(order.customer.country) } : {}),
        ...(order.customer.countryCode ? { countryCode: String(order.customer.countryCode) } : {}),
        city: String(order.customer.city || ''),
        address: String(order.customer.address || ''),
        ...(order.customer.notes ? { notes: String(order.customer.notes) } : {}),
      }
    : {
        fullName: String(order.customerNameSnapshot || ''),
        phone: String(order.customerPhoneSnapshot || ''),
        city: '',
        address: String(order.shippingAddressSnapshot || ''),
      };

  const sanitized: Record<string, any> = {
    id: String(order.id || ''),
    orderNumber: order.orderNumber ? String(order.orderNumber) : undefined,
    items: Array.isArray(order.items) ? order.items : [],
    customer: safeCustomer,
    paymentMethod: order.paymentMethod || 'cod',
    paymentStatus: order.paymentStatus || 'pending',
    currency: order.currency || 'MAD',
    subtotal: Number(order.subtotal ?? 0),
    shipping: Number(order.shipping ?? 0),
    total: Number(order.total ?? 0),
    status: order.status || order.orderStatus || 'new',
    orderStatus: order.orderStatus || order.status || 'new',
    statusNote: order.statusNote,
    notes: order.notes,
    bankDetailsSnapshot: order.bankDetailsSnapshot,
    settlementCurrency: order.settlementCurrency,
    settlementAmount: order.settlementAmount,
    exchangeRateMad: order.exchangeRateMad,
    paypalCaptureId: order.paypalCaptureId,
    youcanPayTransactionId: order.youcanPayTransactionId,
    paidAt: order.paidAt,
    createdAt: order.createdAt || new Date().toISOString(),
    updatedAt: order.updatedAt,
  };

  return stripUndefinedDeep(sanitized) as Order;
}

export async function findOrderByTrackingAdmin(
  rawOrderId: string,
  rawPhone: string
): Promise<Order | null> {
  const cleanId = normalizeTrackingOrderIdAdmin(rawOrderId);
  const cleanPhone = normalizeTrackingPhoneAdmin(rawPhone);
  if (!cleanId || cleanId.length < 4 || cleanId.length > 128 || cleanPhone.length < 6) {
    return null;
  }

  const db = getAdminFirestore();
  const directCandidates = Array.from(
    new Set([cleanId, cleanId.startsWith('SAID-') ? cleanId : `SAID-${cleanId}`].filter(Boolean))
  );

  // 1. Direct document lookup by known ID formats (1-2 reads max)
  for (const candidateDocId of directCandidates) {
    try {
      const snap = await db.collection('orders').doc(candidateDocId).get();
      if (snap.exists) {
        const order = { ...(snap.data() as Record<string, any>), id: snap.id };
        if (matchesOrderTracking(order, rawOrderId, rawPhone)) {
          return sanitizeOrderForPublicTracking(order);
        }
      }
    } catch {
      // Continue to next candidate
    }
  }

  // 2. Indexed lookup by orderNumber field
  for (const candidateNum of directCandidates) {
    try {
      const qSnap = await db
        .collection('orders')
        .where('orderNumber', '==', candidateNum)
        .limit(5)
        .get();
      for (const docSnap of qSnap.docs) {
        const order = { ...(docSnap.data() as Record<string, any>), id: docSnap.id };
        if (matchesOrderTracking(order, rawOrderId, rawPhone)) {
          return sanitizeOrderForPublicTracking(order);
        }
      }
    } catch {
      // Continue to bounded fallback
    }
  }

  // 3. Bounded collection fallback (protects read quota)
  const snap = await db.collection('orders').limit(150).get();
  for (const docSnap of snap.docs) {
    const order = { ...(docSnap.data() as Record<string, any>), id: docSnap.id };
    if (matchesOrderTracking(order, rawOrderId, rawPhone)) {
      return sanitizeOrderForPublicTracking(order);
    }
  }

  return null;
}

export async function listOrdersAdmin(maxLimit: number = 500): Promise<Order[]> {
  const db = getAdminFirestore();
  const snap = await db.collection('orders').limit(maxLimit).get();
  return snap.docs.map((docSnap) => ({ ...(docSnap.data() as Order), id: docSnap.id }));
}

export async function createCodOrBankOrderAdmin(order: Order): Promise<Order> {
  if (order.paymentMethod !== 'cod' && order.paymentMethod !== 'bank_transfer') {
    throw new Error('Only COD and Bank Transfer orders can use standard checkout.');
  }
  const db = getAdminFirestore();
  const payload = stripUndefinedDeep({
    ...order,
    paymentMethod: order.paymentMethod,
    paymentStatus: 'pending' as const,
    status: 'new' as const,
    currency: order.currency || 'MAD',
    createdAt: order.createdAt || new Date().toISOString(),
  }) as Order;

  await db.collection('orders').doc(payload.id).set(payload, { merge: true });
  return payload;
}

const ALLOWED_ADMIN_ORDER_STATUSES = new Set([
  'new',
  'pending',
  'confirmed',
  'processing',
  'ready_for_shipping',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
]);

export async function updateOrderStatusAdmin(
  orderId: string,
  status: string,
  statusNote?: string
): Promise<Order | null> {
  const cleanId = String(orderId || '').trim();
  const cleanStatus = String(status || '').trim();
  if (!cleanId || cleanId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(cleanId)) {
    throw new Error('Invalid order ID.');
  }
  if (!ALLOWED_ADMIN_ORDER_STATUSES.has(cleanStatus)) {
    throw new Error('Invalid order status.');
  }

  const db = getAdminFirestore();
  const orderRef = db.collection('orders').doc(cleanId);
  const snap = await orderRef.get();
  if (!snap.exists) return null;

  const patch = stripUndefinedDeep({
    status: cleanStatus,
    updatedAt: new Date().toISOString(),
    ...(statusNote !== undefined ? { statusNote: String(statusNote).slice(0, 1000) } : {}),
  });

  await orderRef.update(patch);
  return { ...(snap.data() as Order), ...patch, id: snap.id } as Order;
}

export async function deleteOrderAdmin(orderId: string): Promise<boolean> {
  const cleanId = String(orderId || '').trim();
  if (!cleanId || cleanId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(cleanId)) {
    throw new Error('Invalid order ID.');
  }
  const db = getAdminFirestore();
  await db.collection('orders').doc(cleanId).delete();
  return true;
}

