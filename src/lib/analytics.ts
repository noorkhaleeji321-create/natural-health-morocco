import type { Product } from '../types';

export type AnalyticsEventType =
  | 'page_view'
  | 'product_view'
  | 'add_to_cart'
  | 'checkout_start'
  | 'order_completed'
  | 'search'
  | 'category_view';

type DeviceType = 'mobile' | 'tablet' | 'desktop';
type SourceType = 'direct' | 'google' | 'social' | 'whatsapp' | 'referral';

interface QueuedEvent {
  type: AnalyticsEventType;
  page?: string;
  productId?: string;
  productName?: string;
  category?: string;
  searchQuery?: string;
  quantity?: number;
  orderId?: string;
  at: string;
}

const SESSION_ID_KEY = 'nhm_sid_v1';
const SESSION_LAST_KEY = 'nhm_sid_last_v1';
const VISIT_SENT_KEY = 'nhm_visit_sent_v1';
const UNIQUE_DAY_KEY = 'nhm_uv_day_v1';
const TRACKED_ORDERS_KEY = 'nhm_tracked_orders_v1';
const ADMIN_TOKEN_KEY = 'said_store_admin_token';

const SESSION_TTL_MS = 30 * 60 * 1000;
const BATCH_FLUSH_MS = 8000;
const MAX_QUEUE_SIZE = 15;

let queue: QueuedEvent[] = [];
let flushTimer: number | null = null;
let listenersBound = false;

let lastPageKey = '';
let lastPageAt = 0;
let lastProductId = '';
let lastProductAt = 0;
let lastCategoryKey = '';
let lastCategoryAt = 0;
let lastSearchKey = '';
let lastSearchAt = 0;

function getMoroccoToday(): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Casablanca',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = fmt.formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return new Date().toISOString().slice(0, 10);
}

function shouldSkipTracking(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return true;
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (path === '/admin' || path.startsWith('/admin/') || hash === '#admin') return true;

  try {
    if (sessionStorage.getItem(ADMIN_TOKEN_KEY)) return true;
  } catch {}

  const ua = navigator.userAgent.toLowerCase();
  if (
    /(bot|crawler|spider|slurp|lighthouse|headlesschrome|pingdom|uptimerobot|pagespeed|gtmetrix|facebookexternalhit|whatsapp)/.test(
      ua
    )
  ) {
    return true;
  }

  return false;
}

function detectDevice(): DeviceType {
  const ua = navigator.userAgent.toLowerCase();
  if (/ipad|tablet/.test(ua) || (window.innerWidth >= 768 && window.innerWidth <= 1024 && 'ontouchstart' in window)) {
    return 'tablet';
  }
  if (/mobile|android|iphone|ipod/.test(ua) || window.innerWidth < 768) {
    return 'mobile';
  }
  return 'desktop';
}

function detectSource(): SourceType {
  try {
    const params = new URLSearchParams(window.location.search);
    const utm = (params.get('utm_source') || '').toLowerCase();
    if (utm.includes('whatsapp') || utm === 'wa') return 'whatsapp';
    if (utm.includes('google')) return 'google';
    if (/facebook|instagram|tiktok|meta|fb|ig|twitter|snapchat|youtube/.test(utm)) return 'social';

    const ref = (document.referrer || '').toLowerCase();
    if (!ref) return 'direct';
    const currentHost = window.location.hostname.toLowerCase();
    if (currentHost && ref.includes(currentHost)) return 'direct';
    if (ref.includes('google.')) return 'google';
    if (ref.includes('whatsapp.com') || ref.includes('wa.me')) return 'whatsapp';
    if (/facebook\.|fb\.|instagram\.|tiktok\.|t\.co|twitter\.|x\.com|youtube\.|snapchat\.|pinterest\./.test(ref)) {
      return 'social';
    }
    return 'referral';
  } catch {
    return 'direct';
  }
}

function getOrCreateSessionId(): string {
  try {
    const now = Date.now();
    const prevId = sessionStorage.getItem(SESSION_ID_KEY);
    const prevLast = Number(sessionStorage.getItem(SESSION_LAST_KEY) || '0');
    if (prevId && /^[a-zA-Z0-9_\-]{6,128}$/.test(prevId) && now - prevLast < SESSION_TTL_MS) {
      sessionStorage.setItem(SESSION_LAST_KEY, String(now));
      return prevId;
    }
    const rand = Math.random().toString(36).slice(2, 10);
    const nextId = `s_${now.toString(36)}_${rand}`;
    sessionStorage.setItem(SESSION_ID_KEY, nextId);
    sessionStorage.setItem(SESSION_LAST_KEY, String(now));
    sessionStorage.removeItem(VISIT_SENT_KEY);
    return nextId;
  } catch {
    return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

function claimNewVisitFlags(): { isNewVisit: boolean; isUniqueVisitor: boolean } {
  let isNewVisit = false;
  let isUniqueVisitor = false;
  try {
    if (!sessionStorage.getItem(VISIT_SENT_KEY)) {
      sessionStorage.setItem(VISIT_SENT_KEY, '1');
      isNewVisit = true;
    }
    const today = getMoroccoToday();
    if (localStorage.getItem(UNIQUE_DAY_KEY) !== today) {
      localStorage.setItem(UNIQUE_DAY_KEY, today);
      isUniqueVisitor = true;
    }
  } catch {}
  return { isNewVisit, isUniqueVisitor };
}

function bindLifecycleListeners() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushAnalyticsQueue(true);
    }
  });
  window.addEventListener('pagehide', () => {
    flushAnalyticsQueue(true);
  });
}

let pendingVisitFlags: { isNewVisit: boolean; isUniqueVisitor: boolean; entryPage: string } | null = null;

export function flushAnalyticsQueue(useKeepalive: boolean = false) {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (queue.length === 0 && !pendingVisitFlags) return;
  if (shouldSkipTracking()) {
    queue = [];
    pendingVisitFlags = null;
    return;
  }

  const eventsToSend = queue.slice(0, 20);
  queue = queue.slice(20);
  const flags = pendingVisitFlags;
  pendingVisitFlags = null;

  const payload = JSON.stringify({
    sessionId: getOrCreateSessionId(),
    device: detectDevice(),
    source: detectSource(),
    entryPage: flags?.entryPage || eventsToSend[0]?.page || 'home',
    isNewVisit: Boolean(flags?.isNewVisit),
    isUniqueVisitor: Boolean(flags?.isUniqueVisitor),
    events: eventsToSend,
  });

  try {
    fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: useKeepalive,
    }).catch(() => {});
  } catch {}
}

function enqueue(event: QueuedEvent, immediate: boolean = false) {
  if (shouldSkipTracking()) return;
  bindLifecycleListeners();

  if (!pendingVisitFlags) {
    const flags = claimNewVisitFlags();
    if (flags.isNewVisit || flags.isUniqueVisitor) {
      pendingVisitFlags = {
        ...flags,
        entryPage: event.page || 'home',
      };
    }
  }

  queue.push(event);
  if (immediate || queue.length >= MAX_QUEUE_SIZE) {
    flushAnalyticsQueue(immediate);
    return;
  }

  if (flushTimer === null) {
    flushTimer = window.setTimeout(() => {
      flushAnalyticsQueue(false);
    }, BATCH_FLUSH_MS);
  }
}

export function trackPageView(page: string) {
  const cleanPage = String(page || 'home').trim();
  const now = Date.now();
  if (cleanPage === lastPageKey && now - lastPageAt < 2500) return;
  lastPageKey = cleanPage;
  lastPageAt = now;
  enqueue({
    type: 'page_view',
    page: cleanPage,
    at: new Date(now).toISOString(),
  });
}

export function trackCategoryView(categoryName: string) {
  const clean = String(categoryName || '').trim().slice(0, 60);
  if (!clean) return;
  const now = Date.now();
  if (clean === lastCategoryKey && now - lastCategoryAt < 3000) return;
  lastCategoryKey = clean;
  lastCategoryAt = now;
  enqueue({
    type: 'category_view',
    page: 'products',
    category: clean,
    at: new Date(now).toISOString(),
  });
}

export function trackProductView(product: Pick<Product, 'id' | 'name' | 'category'>) {
  if (!product?.id) return;
  const now = Date.now();
  if (product.id === lastProductId && now - lastProductAt < 3000) return;
  lastProductId = product.id;
  lastProductAt = now;
  enqueue({
    type: 'product_view',
    page: 'product-detail',
    productId: product.id,
    productName: String(product.name || '').slice(0, 80),
    category: String(product.category || '').slice(0, 60),
    at: new Date(now).toISOString(),
  });
}

export function trackAddToCart(product: Pick<Product, 'id' | 'name' | 'category'>, quantity: number = 1) {
  if (!product?.id) return;
  enqueue(
    {
      type: 'add_to_cart',
      page: 'cart',
      productId: product.id,
      productName: String(product.name || '').slice(0, 80),
      category: String(product.category || '').slice(0, 60),
      quantity: Math.min(Math.max(Math.floor(quantity) || 1, 1), 99),
      at: new Date().toISOString(),
    },
    true
  );
}

export function trackCheckoutStart() {
  enqueue(
    {
      type: 'checkout_start',
      page: 'cart',
      at: new Date().toISOString(),
    },
    true
  );
}

export function trackOrderCompleted(orderId?: string) {
  const cleanId = String(orderId || '').trim().slice(0, 64);
  if (cleanId) {
    try {
      const raw = sessionStorage.getItem(TRACKED_ORDERS_KEY);
      const list: string[] = raw ? JSON.parse(raw) : [];
      if (list.includes(cleanId)) return;
      list.push(cleanId);
      sessionStorage.setItem(TRACKED_ORDERS_KEY, JSON.stringify(list.slice(-30)));
    } catch {}
  }
  enqueue(
    {
      type: 'order_completed',
      page: 'cart',
      ...(cleanId ? { orderId: cleanId } : {}),
      at: new Date().toISOString(),
    },
    true
  );
}

export function trackSearch(query: string) {
  const clean = String(query || '').trim().toLowerCase().slice(0, 40);
  if (clean.length < 2) return;
  const now = Date.now();
  if (clean === lastSearchKey && now - lastSearchAt < 5000) return;
  lastSearchKey = clean;
  lastSearchAt = now;
  enqueue({
    type: 'search',
    page: 'home',
    searchQuery: clean,
    at: new Date(now).toISOString(),
  });
}
