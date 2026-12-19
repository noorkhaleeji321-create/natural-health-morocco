import fs from 'fs';
import path from 'path';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { getAdminFirestore, isAdminCredentialsConfigured } from './firestoreAdminSdk.js';

export type AnalyticsEventType =
  | 'page_view'
  | 'product_view'
  | 'add_to_cart'
  | 'checkout_start'
  | 'order_completed'
  | 'search'
  | 'category_view';

export type AnalyticsDevice = 'mobile' | 'tablet' | 'desktop';
export type AnalyticsSource = 'direct' | 'google' | 'social' | 'whatsapp' | 'referral';

export interface IncomingAnalyticsEvent {
  type: AnalyticsEventType;
  page?: string;
  productId?: string;
  productName?: string;
  category?: string;
  searchQuery?: string;
  quantity?: number;
  orderId?: string;
  at?: string;
}

export interface IncomingAnalyticsBatch {
  sessionId: string;
  device?: AnalyticsDevice;
  source?: AnalyticsSource;
  isNewVisit?: boolean;
  isUniqueVisitor?: boolean;
  entryPage?: string;
  events: IncomingAnalyticsEvent[];
}

export interface AnalyticsSessionAction {
  type: AnalyticsEventType;
  label: string;
  page?: string;
  productId?: string;
  at: string;
}

export interface AnalyticsSessionRecord {
  sessionId: string;
  date: string;
  device: AnalyticsDevice;
  source: AnalyticsSource;
  entryPage: string;
  actionsCount: number;
  addedToCart: boolean;
  completedOrder: boolean;
  startedAt: string;
  lastActivityAt: string;
  actions: AnalyticsSessionAction[];
}

export interface AnalyticsDailyRecord {
  date: string;
  visits: number;
  uniqueVisitors: number;
  pageViews: number;
  productViews: number;
  addToCarts: number;
  checkoutsStarted: number;
  ordersCompleted: number;
  searches: number;
  pages: Record<string, number>;
  devices: Record<string, number>;
  sources: Record<string, number>;
  productStats: Record<string, { name: string; views: number; carts: number; orders: number }>;
  searchTerms: Record<string, number>;
  updatedAt: string;
}

export interface AnalyticsSummaryResponse {
  rangeDays: number;
  storageBackend: 'firestore' | 'local_file' | 'memory';
  totals: {
    visits: number;
    uniqueVisitors: number;
    pageViews: number;
    productViews: number;
    addToCarts: number;
    checkoutsStarted: number;
    ordersCompleted: number;
    searches: number;
    conversionRate: number;
    addToCartRate: number;
  };
  today: {
    date: string;
    visits: number;
    uniqueVisitors: number;
    pageViews: number;
    productViews: number;
    addToCarts: number;
    ordersCompleted: number;
  };
  daily: Array<{
    date: string;
    visits: number;
    uniqueVisitors: number;
    pageViews: number;
    productViews: number;
    addToCarts: number;
    checkoutsStarted: number;
    ordersCompleted: number;
    searches: number;
  }>;
  pages: Array<{ page: string; count: number }>;
  devices: Array<{ device: AnalyticsDevice; count: number }>;
  sources: Array<{ source: AnalyticsSource; count: number }>;
  topProducts: Array<{ productId: string; name: string; views: number; carts: number; orders: number }>;
  topSearches: Array<{ term: string; count: number }>;
  recentSessions: AnalyticsSessionRecord[];
  quotaNote: {
    estimatedDailyReadsForView: number;
    sessionLimit: number;
    dailyDocsLimit: number;
  };
}

const VALID_EVENT_TYPES = new Set<AnalyticsEventType>([
  'page_view',
  'product_view',
  'add_to_cart',
  'checkout_start',
  'order_completed',
  'search',
  'category_view',
]);

const VALID_DEVICES = new Set<AnalyticsDevice>(['mobile', 'tablet', 'desktop']);
const VALID_SOURCES = new Set<AnalyticsSource>(['direct', 'google', 'social', 'whatsapp', 'referral']);
const VALID_PAGES = new Set([
  'home',
  'products',
  'product-detail',
  'cart',
  'order-tracking',
  'policy',
  'other',
]);

const SESSION_ID_REGEX = /^[a-zA-Z0-9_\-]{6,128}$/;
const MAX_EVENTS_PER_BATCH = 20;
const MAX_ACTIONS_PER_SESSION = 20;
const MAX_TOP_PRODUCTS_PER_DAY = 50;
const MAX_SEARCH_TERMS_PER_DAY = 40;
const ADMIN_READ_SESSION_LIMIT = 40;

const LOCAL_FILE_PATH = path.join(process.cwd(), 'storage', 'analytics.json');

interface LocalAnalyticsStore {
  daily: Record<string, AnalyticsDailyRecord>;
  sessions: Record<string, AnalyticsSessionRecord>;
}

let memoryStore: LocalAnalyticsStore | null = null;
let firestoreDeniedUntil = 0;

export function getMoroccoDateKey(date: Date = new Date()): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Casablanca',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = fmt.formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return date.toISOString().slice(0, 10);
}

function getRecentDateKeys(days: number): string[] {
  const safeDays = Math.min(Math.max(Math.floor(days) || 7, 1), 90);
  const keys: string[] = [];
  const now = new Date();
  for (let i = safeDays - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    keys.push(getMoroccoDateKey(d));
  }
  return Array.from(new Set(keys));
}

function sanitizeSafeMapKey(raw: string, maxLen: number = 64): string {
  return String(raw || '')
    .trim()
    .replace(/[.\/[\]*~`]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

function sanitizeProductId(raw?: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 80);
  return clean;
}

function sanitizeText(raw?: string, maxLen: number = 80): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizePage(raw?: string): string {
  const p = String(raw || 'home').trim().toLowerCase();
  if (VALID_PAGES.has(p)) return p;
  if (p.includes('product-detail') || p.startsWith('product')) return p === 'products' ? 'products' : 'product-detail';
  return 'other';
}

function formatActionLabel(ev: IncomingAnalyticsEvent): string {
  switch (ev.type) {
    case 'page_view': {
      const page = normalizePage(ev.page);
      const map: Record<string, string> = {
        home: 'تصفح الصفحة الرئيسية',
        products: 'تصفح صفحة المنتجات',
        'product-detail': 'عرض تفاصيل منتج',
        cart: 'فتح صفحة السلة وإتمام الطلب',
        'order-tracking': 'فتح صفحة تتبع الطلب',
        policy: 'تصفح صفحة السياسات',
      };
      return map[page] || 'تصفح المتجر';
    }
    case 'category_view':
      return ev.category ? `تصفح تصنيف: ${sanitizeText(ev.category, 48)}` : 'تصفح تصنيف';
    case 'product_view':
      return ev.productName ? `شاهد منتج: ${sanitizeText(ev.productName, 55)}` : 'شاهد منتجاً';
    case 'add_to_cart': {
      const qty = Math.min(Math.max(Math.floor(Number(ev.quantity) || 1), 1), 99);
      const name = sanitizeText(ev.productName, 50) || 'منتج';
      return `أضاف للسلة (${qty}×): ${name}`;
    }
    case 'checkout_start':
      return 'بدأ خطوات إتمام الطلب';
    case 'order_completed':
      return ev.orderId ? `أتم طلباً بنجاح (${sanitizeText(ev.orderId, 32)})` : 'أتم طلباً بنجاح';
    case 'search':
      return ev.searchQuery ? `بحث عن: "${sanitizeText(ev.searchQuery, 40)}"` : 'أجرى بحثاً';
    default:
      return 'نشاط داخل المتجر';
  }
}

export function sanitizeAnalyticsBatch(raw: any): IncomingAnalyticsBatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const sessionId = String(raw.sessionId || '').trim();
  if (!SESSION_ID_REGEX.test(sessionId)) return null;

  const device: AnalyticsDevice = VALID_DEVICES.has(raw.device) ? raw.device : 'mobile';
  const source: AnalyticsSource = VALID_SOURCES.has(raw.source) ? raw.source : 'direct';
  const entryPage = normalizePage(raw.entryPage);
  const isNewVisit = Boolean(raw.isNewVisit);
  const isUniqueVisitor = Boolean(raw.isUniqueVisitor);

  const rawEvents = Array.isArray(raw.events) ? raw.events.slice(0, MAX_EVENTS_PER_BATCH) : [];
  const events: IncomingAnalyticsEvent[] = [];

  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') continue;
    const type = item.type as AnalyticsEventType;
    if (!VALID_EVENT_TYPES.has(type)) continue;

    const cleanEvent: IncomingAnalyticsEvent = {
      type,
      page: normalizePage(item.page),
      at:
        typeof item.at === 'string' && !Number.isNaN(Date.parse(item.at))
          ? new Date(item.at).toISOString()
          : new Date().toISOString(),
    };

    if (item.productId) cleanEvent.productId = sanitizeProductId(item.productId);
    if (item.productName) cleanEvent.productName = sanitizeText(item.productName, 80);
    if (item.category) cleanEvent.category = sanitizeText(item.category, 60);
    if (item.searchQuery) {
      const q = sanitizeText(item.searchQuery, 40).toLowerCase();
      if (q.length >= 2) cleanEvent.searchQuery = q;
      else if (type === 'search') continue;
    } else if (type === 'search') {
      continue;
    }
    if (item.quantity !== undefined) {
      cleanEvent.quantity = Math.min(Math.max(Math.floor(Number(item.quantity) || 1), 1), 99);
    }
    if (item.orderId) cleanEvent.orderId = sanitizeProductId(item.orderId);

    events.push(cleanEvent);
  }

  if (events.length === 0 && !isNewVisit && !isUniqueVisitor) {
    return null;
  }

  return {
    sessionId,
    device,
    source,
    entryPage,
    isNewVisit,
    isUniqueVisitor,
    events,
  };
}

function emptyDaily(date: string): AnalyticsDailyRecord {
  return {
    date,
    visits: 0,
    uniqueVisitors: 0,
    pageViews: 0,
    productViews: 0,
    addToCarts: 0,
    checkoutsStarted: 0,
    ordersCompleted: 0,
    searches: 0,
    pages: {},
    devices: {},
    sources: {},
    productStats: {},
    searchTerms: {},
    updatedAt: new Date().toISOString(),
  };
}

function loadLocalStore(): LocalAnalyticsStore {
  if (memoryStore) return memoryStore;
  if (!process.env.VERCEL && fs.existsSync(LOCAL_FILE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_FILE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        memoryStore = {
          daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {},
          sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        };
        return memoryStore;
      }
    } catch {}
  }
  memoryStore = { daily: {}, sessions: {} };
  return memoryStore;
}

function persistLocalStore(store: LocalAnalyticsStore): 'local_file' | 'memory' {
  if (process.env.VERCEL) {
    return 'memory';
  }
  try {
    const dir = path.dirname(LOCAL_FILE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_FILE_PATH, JSON.stringify(store, null, 2), 'utf8');
    return 'local_file';
  } catch {
    return 'memory';
  }
}

function trimLocalStoreIfNeeded(store: LocalAnalyticsStore) {
  const sessionEntries = Object.values(store.sessions);
  if (sessionEntries.length > 250) {
    sessionEntries.sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
    const kept: Record<string, AnalyticsSessionRecord> = {};
    for (const s of sessionEntries.slice(0, 200)) {
      kept[s.sessionId] = s;
    }
    store.sessions = kept;
  }
  const dayKeys = Object.keys(store.daily).sort();
  if (dayKeys.length > 100) {
    for (const oldKey of dayKeys.slice(0, dayKeys.length - 90)) {
      delete store.daily[oldKey];
    }
  }
}

function canTryFirestoreAdmin(): boolean {
  return isAdminCredentialsConfigured() && Date.now() >= firestoreDeniedUntil;
}

function handleFirestoreAdminError(err: any) {
  const msg = String(err?.message || err || '');
  if (msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions') || err?.code === 7) {
    // Pause Admin SDK attempts briefly in environments without IAM access (e.g., AI Studio preview)
    firestoreDeniedUntil = Date.now() + 5 * 60 * 1000;
  }
  console.warn('[Analytics] Firestore Admin fallback notice:', msg);
}

function buildDailyAndSessionDelta(batch: IncomingAnalyticsBatch, dateKey: string, nowIso: string) {
  const newActions: AnalyticsSessionAction[] = batch.events.map((ev) => ({
    type: ev.type,
    label: formatActionLabel(ev),
    page: ev.page,
    ...(ev.productId ? { productId: ev.productId } : {}),
    at: ev.at || nowIso,
  }));

  let pageViews = 0;
  let productViews = 0;
  let addToCarts = 0;
  let checkoutsStarted = 0;
  let ordersCompleted = 0;
  let searches = 0;
  let addedToCartFlag = false;
  let completedOrderFlag = false;

  const pageCounts: Record<string, number> = {};
  const productDeltas: Record<string, { name: string; views: number; carts: number; orders: number }> = {};
  const searchDeltas: Record<string, number> = {};

  for (const ev of batch.events) {
    switch (ev.type) {
      case 'page_view': {
        pageViews++;
        const p = normalizePage(ev.page);
        pageCounts[p] = (pageCounts[p] || 0) + 1;
        break;
      }
      case 'product_view': {
        productViews++;
        pageViews++;
        pageCounts['product-detail'] = (pageCounts['product-detail'] || 0) + 1;
        if (ev.productId) {
          const prev = productDeltas[ev.productId] || {
            name: sanitizeText(ev.productName, 70) || ev.productId,
            views: 0,
            carts: 0,
            orders: 0,
          };
          prev.views += 1;
          if (ev.productName) prev.name = sanitizeText(ev.productName, 70);
          productDeltas[ev.productId] = prev;
        }
        break;
      }
      case 'add_to_cart': {
        addToCarts++;
        addedToCartFlag = true;
        if (ev.productId) {
          const prev = productDeltas[ev.productId] || {
            name: sanitizeText(ev.productName, 70) || ev.productId,
            views: 0,
            carts: 0,
            orders: 0,
          };
          prev.carts += 1;
          if (ev.productName) prev.name = sanitizeText(ev.productName, 70);
          productDeltas[ev.productId] = prev;
        }
        break;
      }
      case 'checkout_start': {
        checkoutsStarted++;
        break;
      }
      case 'order_completed': {
        ordersCompleted++;
        completedOrderFlag = true;
        break;
      }
      case 'search': {
        searches++;
        if (ev.searchQuery) {
          const safeTerm = sanitizeSafeMapKey(ev.searchQuery, 40);
          if (safeTerm.length >= 2) {
            searchDeltas[safeTerm] = (searchDeltas[safeTerm] || 0) + 1;
          }
        }
        break;
      }
      case 'category_view': {
        pageViews++;
        pageCounts['products'] = (pageCounts['products'] || 0) + 1;
        break;
      }
    }
  }

  return {
    dateKey,
    nowIso,
    newActions,
    pageViews,
    productViews,
    addToCarts,
    checkoutsStarted,
    ordersCompleted,
    searches,
    addedToCartFlag,
    completedOrderFlag,
    pageCounts,
    productDeltas,
    searchDeltas,
  };
}

export async function recordAnalyticsBatch(batch: IncomingAnalyticsBatch): Promise<{
  ok: boolean;
  storageBackend: 'firestore' | 'local_file' | 'memory';
}> {
  const nowIso = new Date().toISOString();
  const dateKey = getMoroccoDateKey();
  const delta = buildDailyAndSessionDelta(batch, dateKey, nowIso);

  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      const dailyRef = db.collection('analytics_daily').doc(dateKey);
      const sessionRef = db.collection('analytics_sessions').doc(batch.sessionId);

      // 1. Atomic daily counter update (1 write, free-tier optimized)
      const dailyPatch: Record<string, any> = {
        date: dateKey,
        updatedAt: nowIso,
      };
      if (batch.isNewVisit) dailyPatch.visits = FieldValue.increment(1);
      if (batch.isUniqueVisitor) dailyPatch.uniqueVisitors = FieldValue.increment(1);
      if (delta.pageViews > 0) dailyPatch.pageViews = FieldValue.increment(delta.pageViews);
      if (delta.productViews > 0) dailyPatch.productViews = FieldValue.increment(delta.productViews);
      if (delta.addToCarts > 0) dailyPatch.addToCarts = FieldValue.increment(delta.addToCarts);
      if (delta.checkoutsStarted > 0) dailyPatch.checkoutsStarted = FieldValue.increment(delta.checkoutsStarted);
      if (delta.ordersCompleted > 0) dailyPatch.ordersCompleted = FieldValue.increment(delta.ordersCompleted);
      if (delta.searches > 0) dailyPatch.searches = FieldValue.increment(delta.searches);

      if (batch.isNewVisit) {
        dailyPatch.devices = { [batch.device || 'mobile']: FieldValue.increment(1) };
        dailyPatch.sources = { [batch.source || 'direct']: FieldValue.increment(1) };
      }

      if (Object.keys(delta.pageCounts).length > 0) {
        dailyPatch.pages = Object.fromEntries(
          Object.entries(delta.pageCounts).map(([k, v]) => [k, FieldValue.increment(v)])
        );
      }

      const productEntries = Object.entries(delta.productDeltas).slice(0, 15);
      if (productEntries.length > 0) {
        const productStatsPatch: Record<string, any> = {};
        for (const [pid, stats] of productEntries) {
          productStatsPatch[pid] = {
            name: stats.name,
            ...(stats.views > 0 ? { views: FieldValue.increment(stats.views) } : {}),
            ...(stats.carts > 0 ? { carts: FieldValue.increment(stats.carts) } : {}),
            ...(stats.orders > 0 ? { orders: FieldValue.increment(stats.orders) } : {}),
          };
        }
        dailyPatch.productStats = productStatsPatch;
      }

      const searchEntries = Object.entries(delta.searchDeltas).slice(0, 10);
      if (searchEntries.length > 0) {
        dailyPatch.searchTerms = Object.fromEntries(
          searchEntries.map(([term, v]) => [term, FieldValue.increment(v)])
        );
      }

      // 2. Single session document per visit (bounded actions array <= 20)
      await Promise.all([
        dailyRef.set(dailyPatch, { merge: true }),
        (async () => {
          const snap = await sessionRef.get();
          const prev = snap.exists ? (snap.data() as AnalyticsSessionRecord) : null;
          const mergedActions = [...(prev?.actions || []), ...delta.newActions].slice(-MAX_ACTIONS_PER_SESSION);
          const sessionDoc: AnalyticsSessionRecord = {
            sessionId: batch.sessionId,
            date: prev?.date || dateKey,
            device: prev?.device || batch.device || 'mobile',
            source: prev?.source || batch.source || 'direct',
            entryPage: prev?.entryPage || batch.entryPage || 'home',
            actionsCount: (prev?.actionsCount || 0) + delta.newActions.length,
            addedToCart: Boolean(prev?.addedToCart || delta.addedToCartFlag),
            completedOrder: Boolean(prev?.completedOrder || delta.completedOrderFlag),
            startedAt: prev?.startedAt || nowIso,
            lastActivityAt: nowIso,
            actions: mergedActions,
          };
          await sessionRef.set(sessionDoc);
        })(),
      ]);

      return { ok: true, storageBackend: 'firestore' };
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  // Fallback to local persistent store (e.g., AI Studio preview where Admin SDK lacks IAM)
  const store = loadLocalStore();
  const daily = store.daily[dateKey] || emptyDaily(dateKey);
  if (batch.isNewVisit) {
    daily.visits += 1;
    const dk = batch.device || 'mobile';
    daily.devices[dk] = (daily.devices[dk] || 0) + 1;
    const sk = batch.source || 'direct';
    daily.sources[sk] = (daily.sources[sk] || 0) + 1;
  }
  if (batch.isUniqueVisitor) daily.uniqueVisitors += 1;
  daily.pageViews += delta.pageViews;
  daily.productViews += delta.productViews;
  daily.addToCarts += delta.addToCarts;
  daily.checkoutsStarted += delta.checkoutsStarted;
  daily.ordersCompleted += delta.ordersCompleted;
  daily.searches += delta.searches;
  daily.updatedAt = nowIso;

  for (const [pageKey, count] of Object.entries(delta.pageCounts)) {
    daily.pages[pageKey] = (daily.pages[pageKey] || 0) + count;
  }
  for (const [pid, stats] of Object.entries(delta.productDeltas)) {
    if (!daily.productStats[pid] && Object.keys(daily.productStats).length >= MAX_TOP_PRODUCTS_PER_DAY) {
      continue;
    }
    const prev = daily.productStats[pid] || { name: stats.name, views: 0, carts: 0, orders: 0 };
    prev.name = stats.name || prev.name;
    prev.views += stats.views;
    prev.carts += stats.carts;
    prev.orders += stats.orders;
    daily.productStats[pid] = prev;
  }
  for (const [term, count] of Object.entries(delta.searchDeltas)) {
    if (!daily.searchTerms[term] && Object.keys(daily.searchTerms).length >= MAX_SEARCH_TERMS_PER_DAY) {
      continue;
    }
    daily.searchTerms[term] = (daily.searchTerms[term] || 0) + count;
  }
  store.daily[dateKey] = daily;

  const prevSession = store.sessions[batch.sessionId];
  const mergedActions = [...(prevSession?.actions || []), ...delta.newActions].slice(-MAX_ACTIONS_PER_SESSION);
  store.sessions[batch.sessionId] = {
    sessionId: batch.sessionId,
    date: prevSession?.date || dateKey,
    device: prevSession?.device || batch.device || 'mobile',
    source: prevSession?.source || batch.source || 'direct',
    entryPage: prevSession?.entryPage || batch.entryPage || 'home',
    actionsCount: (prevSession?.actionsCount || 0) + delta.newActions.length,
    addedToCart: Boolean(prevSession?.addedToCart || delta.addedToCartFlag),
    completedOrder: Boolean(prevSession?.completedOrder || delta.completedOrderFlag),
    startedAt: prevSession?.startedAt || nowIso,
    lastActivityAt: nowIso,
    actions: mergedActions,
  };

  trimLocalStoreIfNeeded(store);
  const backend = persistLocalStore(store);
  return { ok: true, storageBackend: backend };
}

function buildSummaryFromDocs(
  rangeDays: number,
  dateKeys: string[],
  dailyDocs: AnalyticsDailyRecord[],
  recentSessions: AnalyticsSessionRecord[],
  storageBackend: 'firestore' | 'local_file' | 'memory'
): AnalyticsSummaryResponse {
  const byDate = new Map<string, AnalyticsDailyRecord>();
  for (const d of dailyDocs) {
    if (d?.date) byDate.set(d.date, d);
  }

  let visits = 0;
  let uniqueVisitors = 0;
  let pageViews = 0;
  let productViews = 0;
  let addToCarts = 0;
  let checkoutsStarted = 0;
  let ordersCompleted = 0;
  let searches = 0;

  const pageMap = new Map<string, number>();
  const deviceMap = new Map<AnalyticsDevice, number>([
    ['mobile', 0],
    ['desktop', 0],
    ['tablet', 0],
  ]);
  const sourceMap = new Map<AnalyticsSource, number>([
    ['direct', 0],
    ['google', 0],
    ['social', 0],
    ['whatsapp', 0],
    ['referral', 0],
  ]);
  const productMap = new Map<string, { productId: string; name: string; views: number; carts: number; orders: number }>();
  const searchMap = new Map<string, number>();

  const daily = dateKeys.map((dateKey) => {
    const rec = byDate.get(dateKey);
    const row = {
      date: dateKey,
      visits: Number(rec?.visits) || 0,
      uniqueVisitors: Number(rec?.uniqueVisitors) || 0,
      pageViews: Number(rec?.pageViews) || 0,
      productViews: Number(rec?.productViews) || 0,
      addToCarts: Number(rec?.addToCarts) || 0,
      checkoutsStarted: Number(rec?.checkoutsStarted) || 0,
      ordersCompleted: Number(rec?.ordersCompleted) || 0,
      searches: Number(rec?.searches) || 0,
    };

    visits += row.visits;
    uniqueVisitors += row.uniqueVisitors;
    pageViews += row.pageViews;
    productViews += row.productViews;
    addToCarts += row.addToCarts;
    checkoutsStarted += row.checkoutsStarted;
    ordersCompleted += row.ordersCompleted;
    searches += row.searches;

    if (rec?.pages && typeof rec.pages === 'object') {
      for (const [k, v] of Object.entries(rec.pages)) {
        pageMap.set(k, (pageMap.get(k) || 0) + (Number(v) || 0));
      }
    }
    if (rec?.devices && typeof rec.devices === 'object') {
      for (const [k, v] of Object.entries(rec.devices)) {
        if (VALID_DEVICES.has(k as AnalyticsDevice)) {
          deviceMap.set(k as AnalyticsDevice, (deviceMap.get(k as AnalyticsDevice) || 0) + (Number(v) || 0));
        }
      }
    }
    if (rec?.sources && typeof rec.sources === 'object') {
      for (const [k, v] of Object.entries(rec.sources)) {
        if (VALID_SOURCES.has(k as AnalyticsSource)) {
          sourceMap.set(k as AnalyticsSource, (sourceMap.get(k as AnalyticsSource) || 0) + (Number(v) || 0));
        }
      }
    }
    if (rec?.productStats && typeof rec.productStats === 'object') {
      for (const [pid, stats] of Object.entries(rec.productStats)) {
        const prev = productMap.get(pid) || {
          productId: pid,
          name: stats?.name || pid,
          views: 0,
          carts: 0,
          orders: 0,
        };
        if (stats?.name) prev.name = stats.name;
        prev.views += Number(stats?.views) || 0;
        prev.carts += Number(stats?.carts) || 0;
        prev.orders += Number(stats?.orders) || 0;
        productMap.set(pid, prev);
      }
    }
    if (rec?.searchTerms && typeof rec.searchTerms === 'object') {
      for (const [term, v] of Object.entries(rec.searchTerms)) {
        searchMap.set(term, (searchMap.get(term) || 0) + (Number(v) || 0));
      }
    }

    return row;
  });

  const todayKey = getMoroccoDateKey();
  const todayRow = byDate.get(todayKey);

  return {
    rangeDays,
    storageBackend,
    totals: {
      visits,
      uniqueVisitors,
      pageViews,
      productViews,
      addToCarts,
      checkoutsStarted,
      ordersCompleted,
      searches,
      conversionRate: visits > 0 ? Number(((ordersCompleted / visits) * 100).toFixed(1)) : 0,
      addToCartRate: visits > 0 ? Number(((addToCarts / visits) * 100).toFixed(1)) : 0,
    },
    today: {
      date: todayKey,
      visits: Number(todayRow?.visits) || 0,
      uniqueVisitors: Number(todayRow?.uniqueVisitors) || 0,
      pageViews: Number(todayRow?.pageViews) || 0,
      productViews: Number(todayRow?.productViews) || 0,
      addToCarts: Number(todayRow?.addToCarts) || 0,
      ordersCompleted: Number(todayRow?.ordersCompleted) || 0,
    },
    daily,
    pages: Array.from(pageMap.entries())
      .map(([page, count]) => ({ page, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    devices: Array.from(deviceMap.entries())
      .map(([device, count]) => ({ device, count }))
      .sort((a, b) => b.count - a.count),
    sources: Array.from(sourceMap.entries())
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count),
    topProducts: Array.from(productMap.values())
      .sort((a, b) => b.carts * 3 + b.views - (a.carts * 3 + a.views))
      .slice(0, 12),
    topSearches: Array.from(searchMap.entries())
      .map(([term, count]) => ({ term, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    recentSessions: recentSessions.slice(0, ADMIN_READ_SESSION_LIMIT),
    quotaNote: {
      estimatedDailyReadsForView: dateKeys.length + Math.min(recentSessions.length, ADMIN_READ_SESSION_LIMIT),
      sessionLimit: ADMIN_READ_SESSION_LIMIT,
      dailyDocsLimit: dateKeys.length,
    },
  };
}

export async function getAnalyticsSummary(rawDays: number = 7): Promise<AnalyticsSummaryResponse> {
  const rangeDays = [1, 7, 30, 90].includes(rawDays) ? rawDays : 7;
  const dateKeys = getRecentDateKeys(rangeDays);

  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      const docRefs = dateKeys.map((k) => db.collection('analytics_daily').doc(k));

      const [dailySnaps, sessionsSnap] = await Promise.all([
        docRefs.length > 0 ? db.getAll(...docRefs) : Promise.resolve([]),
        db
          .collection('analytics_sessions')
          .orderBy('lastActivityAt', 'desc')
          .limit(ADMIN_READ_SESSION_LIMIT)
          .get(),
      ]);

      const dailyDocs = dailySnaps
        .filter((s) => s.exists)
        .map((s) => ({ ...(s.data() as AnalyticsDailyRecord), date: s.id }));

      const recentSessions = sessionsSnap.docs.map((d) => ({
        ...(d.data() as AnalyticsSessionRecord),
        sessionId: d.id,
      }));

      return buildSummaryFromDocs(rangeDays, dateKeys, dailyDocs, recentSessions, 'firestore');
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  const store = loadLocalStore();
  const dailyDocs = dateKeys
    .map((k) => store.daily[k])
    .filter((d): d is AnalyticsDailyRecord => Boolean(d));

  const recentSessions = Object.values(store.sessions)
    .sort((a, b) => Date.parse(b.lastActivityAt || '') - Date.parse(a.lastActivityAt || ''))
    .slice(0, ADMIN_READ_SESSION_LIMIT);

  const backend: 'local_file' | 'memory' = !process.env.VERCEL && fs.existsSync(LOCAL_FILE_PATH)
    ? 'local_file'
    : 'memory';

  return buildSummaryFromDocs(rangeDays, dateKeys, dailyDocs, recentSessions, backend);
}

export async function cleanupOldAnalyticsSessions(retentionDays: number = 30): Promise<{
  deleted: number;
  storageBackend: 'firestore' | 'local_file' | 'memory';
}> {
  const safeDays = Math.min(Math.max(Math.floor(retentionDays) || 30, 7), 180);
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();

  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      const oldSnap = await db
        .collection('analytics_sessions')
        .where('lastActivityAt', '<', cutoffIso)
        .limit(200)
        .get();

      if (oldSnap.empty) {
        return { deleted: 0, storageBackend: 'firestore' };
      }

      const batch = db.batch();
      for (const docSnap of oldSnap.docs) {
        batch.delete(docSnap.ref);
      }
      await batch.commit();
      return { deleted: oldSnap.size, storageBackend: 'firestore' };
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  const store = loadLocalStore();
  let deleted = 0;
  for (const [sid, session] of Object.entries(store.sessions)) {
    if (session.lastActivityAt && session.lastActivityAt < cutoffIso) {
      delete store.sessions[sid];
      deleted++;
    }
  }
  const backend = persistLocalStore(store);
  return { deleted, storageBackend: backend };
}

export async function deleteAnalyticsSession(sessionId: string): Promise<{
  deleted: boolean;
  storageBackend: 'firestore' | 'local_file' | 'memory';
}> {
  const cleanId = String(sessionId || '').trim();
  if (!SESSION_ID_REGEX.test(cleanId)) {
    throw new Error('Invalid session ID');
  }

  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      await db.collection('analytics_sessions').doc(cleanId).delete();
      return { deleted: true, storageBackend: 'firestore' };
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  const store = loadLocalStore();
  const existed = Boolean(store.sessions[cleanId]);
  if (existed) {
    delete store.sessions[cleanId];
  }
  const backend = persistLocalStore(store);
  return { deleted: existed, storageBackend: backend };
}

export async function clearAllAnalyticsSessions(): Promise<{
  deleted: number;
  storageBackend: 'firestore' | 'local_file' | 'memory';
}> {
  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      const snap = await db.collection('analytics_sessions').limit(200).get();
      if (snap.empty) {
        return { deleted: 0, storageBackend: 'firestore' };
      }
      const batch = db.batch();
      for (const docSnap of snap.docs) {
        batch.delete(docSnap.ref);
      }
      await batch.commit();
      return { deleted: snap.size, storageBackend: 'firestore' };
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  const store = loadLocalStore();
  const count = Object.keys(store.sessions).length;
  store.sessions = {};
  const backend = persistLocalStore(store);
  return { deleted: count, storageBackend: backend };
}

export async function deleteAnalyticsProductStat(
  productId: string,
  rawDays: number = 7
): Promise<{
  updatedDays: number;
  storageBackend: 'firestore' | 'local_file' | 'memory';
}> {
  const cleanPid = sanitizeProductId(productId);
  if (!cleanPid) {
    throw new Error('Invalid product ID');
  }
  const rangeDays = [1, 7, 30, 90].includes(rawDays) ? rawDays : 7;
  const dateKeys = getRecentDateKeys(rangeDays);

  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      const docRefs = dateKeys.map((k) => db.collection('analytics_daily').doc(k));
      const snaps = docRefs.length > 0 ? await db.getAll(...docRefs) : [];
      const toUpdate = snaps.filter((s) => {
        if (!s.exists) return false;
        const data = s.data() as AnalyticsDailyRecord | undefined;
        return Boolean(data?.productStats && Object.prototype.hasOwnProperty.call(data.productStats, cleanPid));
      });

      if (toUpdate.length === 0) {
        return { updatedDays: 0, storageBackend: 'firestore' };
      }

      const batch = db.batch();
      for (const s of toUpdate) {
        batch.update(s.ref, new FieldPath('productStats', cleanPid), FieldValue.delete());
      }
      await batch.commit();
      return { updatedDays: toUpdate.length, storageBackend: 'firestore' };
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  const store = loadLocalStore();
  let updatedDays = 0;
  for (const key of dateKeys) {
    const day = store.daily[key];
    if (day?.productStats && Object.prototype.hasOwnProperty.call(day.productStats, cleanPid)) {
      delete day.productStats[cleanPid];
      updatedDays++;
    }
  }
  const backend = persistLocalStore(store);
  return { updatedDays, storageBackend: backend };
}

export async function clearAnalyticsProductStats(rawDays: number = 7): Promise<{
  updatedDays: number;
  storageBackend: 'firestore' | 'local_file' | 'memory';
}> {
  const rangeDays = [1, 7, 30, 90].includes(rawDays) ? rawDays : 7;
  const dateKeys = getRecentDateKeys(rangeDays);

  if (canTryFirestoreAdmin()) {
    try {
      const db = getAdminFirestore();
      const docRefs = dateKeys.map((k) => db.collection('analytics_daily').doc(k));
      const snaps = docRefs.length > 0 ? await db.getAll(...docRefs) : [];
      const toUpdate = snaps.filter((s) => {
        if (!s.exists) return false;
        const data = s.data() as AnalyticsDailyRecord | undefined;
        return Boolean(data?.productStats && Object.keys(data.productStats).length > 0);
      });

      if (toUpdate.length === 0) {
        return { updatedDays: 0, storageBackend: 'firestore' };
      }

      const batch = db.batch();
      for (const s of toUpdate) {
        batch.update(s.ref, { productStats: {} });
      }
      await batch.commit();
      return { updatedDays: toUpdate.length, storageBackend: 'firestore' };
    } catch (err) {
      handleFirestoreAdminError(err);
    }
  }

  const store = loadLocalStore();
  let updatedDays = 0;
  for (const key of dateKeys) {
    const day = store.daily[key];
    if (day?.productStats && Object.keys(day.productStats).length > 0) {
      day.productStats = {};
      updatedDays++;
    }
  }
  const backend = persistLocalStore(store);
  return { updatedDays, storageBackend: backend };
}
