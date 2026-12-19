import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BarChart3,
  Users,
  Eye,
  ShoppingCart,
  ShoppingBag,
  Search,
  RefreshCw,
  Smartphone,
  Monitor,
  Tablet,
  Globe,
  Trash2,
  Clock,
  Activity,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { getAuthHeaders } from '../../lib/api';
import type { Order, Product } from '../../types';

interface AdminAnalyticsTabProps {
  products: Product[];
  orders: Order[];
  showNotification: (msg: string, type?: 'success' | 'error') => void;
}

interface AnalyticsSessionAction {
  type: string;
  label: string;
  page?: string;
  productId?: string;
  at: string;
}

interface AnalyticsSession {
  sessionId: string;
  date: string;
  device: 'mobile' | 'tablet' | 'desktop';
  source: 'direct' | 'google' | 'social' | 'whatsapp' | 'referral';
  entryPage: string;
  actionsCount: number;
  addedToCart: boolean;
  completedOrder: boolean;
  startedAt: string;
  lastActivityAt: string;
  actions: AnalyticsSessionAction[];
}

interface AnalyticsSummary {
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
  devices: Array<{ device: 'mobile' | 'tablet' | 'desktop'; count: number }>;
  sources: Array<{ source: 'direct' | 'google' | 'social' | 'whatsapp' | 'referral'; count: number }>;
  topProducts: Array<{ productId: string; name: string; views: number; carts: number; orders: number }>;
  topSearches: Array<{ term: string; count: number }>;
  recentSessions: AnalyticsSession[];
  quotaNote: {
    estimatedDailyReadsForView: number;
    sessionLimit: number;
    dailyDocsLimit: number;
  };
}

const PAGE_LABELS: Record<string, string> = {
  home: 'الصفحة الرئيسية',
  products: 'صفحة المنتجات والتصنيفات',
  'product-detail': 'تفاصيل المنتج',
  cart: 'السلة وإتمام الطلب',
  'order-tracking': 'تتبع الطلب',
  policy: 'السياسات ومعلومات المتجر',
  other: 'صفحات أخرى',
};

const SOURCE_LABELS: Record<string, { label: string; color: string }> = {
  direct: { label: 'دخول مباشر', color: 'bg-[#10B981]' },
  google: { label: 'بحث Google', color: 'bg-[#3B82F6]' },
  social: { label: 'شبكات اجتماعية', color: 'bg-[#D97706]' },
  whatsapp: { label: 'واتساب', color: 'bg-[#22C55E]' },
  referral: { label: 'مواقع أخرى', color: 'bg-[#8B5CF6]' },
};

const DEVICE_LABELS: Record<string, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  mobile: { label: 'هاتف', icon: Smartphone },
  desktop: { label: 'حاسوب', icon: Monitor },
  tablet: { label: 'لوحي', icon: Tablet },
};

function formatTimeAgo(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `منذ ${diffHr} ساعة`;
  const diffDays = Math.floor(diffHr / 24);
  return `منذ ${diffDays} يوم`;
}

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('ar-MA', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatShortDate(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  return `${parts[2]}/${parts[1]}`;
}

export const AdminAnalyticsTab: React.FC<AdminAnalyticsTabProps> = ({
  products,
  orders,
  showNotification,
}) => {
  const [rangeDays, setRangeDays] = useState<number>(7);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [cleaning, setCleaning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [confirmClearProducts, setConfirmClearProducts] = useState<boolean>(false);
  const [confirmClearSessions, setConfirmClearSessions] = useState<boolean>(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const loadSummary = useCallback(async (days: number) => {
    setLoading(true);
    setError(null);
    setConfirmClearProducts(false);
    setConfirmClearSessions(false);
    try {
      const res = await fetch(`/api/analytics/summary?days=${days}`, {
        headers: { ...getAuthHeaders() },
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setSummary(json.data);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل الإحصائيات الحقيقية');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary(rangeDays);
  }, [rangeDays, loadSummary]);

  const handleCleanup = async () => {
    setCleaning(true);
    try {
      const res = await fetch('/api/analytics/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ retentionDays: 30 }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      showNotification(
        json.deleted > 0
          ? `تم تنظيف ${json.deleted} جلسة قديمة (أكثر من 30 يوماً) بنجاح`
          : 'لا توجد جلسات قديمة تحتاج إلى حذف — التخزين نظيف',
        'success'
      );
      await loadSummary(rangeDays);
    } catch (err: any) {
      showNotification(err?.message || 'فشل تنظيف السجلات القديمة', 'error');
    } finally {
      setCleaning(false);
    }
  };

  const handleDeleteProductStat = async (productId: string, label: string) => {
    setDeletingKey(`prod:${productId}`);
    try {
      const res = await fetch(
        `/api/analytics/products/${encodeURIComponent(productId)}?days=${rangeDays}`,
        {
          method: 'DELETE',
          headers: { ...getAuthHeaders() },
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              topProducts: prev.topProducts.filter((p) => p.productId !== productId),
            }
          : prev
      );
      showNotification(`تم حذف إحصائيات المنتج: ${label}`, 'success');
    } catch (err: any) {
      showNotification(err?.message || 'تعذر حذف إحصائيات المنتج', 'error');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleClearAllProductStats = async () => {
    setDeletingKey('prod:all');
    try {
      const res = await fetch('/api/analytics/products/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ days: rangeDays }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setSummary((prev) => (prev ? { ...prev, topProducts: [] } : prev));
      setConfirmClearProducts(false);
      showNotification('تم مسح إحصائيات المنتجات لهذه الفترة بنجاح', 'success');
    } catch (err: any) {
      showNotification(err?.message || 'تعذر مسح إحصائيات المنتجات', 'error');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setDeletingKey(`sess:${sessionId}`);
    try {
      const res = await fetch(`/api/analytics/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: { ...getAuthHeaders() },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              recentSessions: prev.recentSessions.filter((s) => s.sessionId !== sessionId),
            }
          : prev
      );
      if (expandedSessionId === sessionId) {
        setExpandedSessionId(null);
      }
      showNotification('تم حذف الجلسة بنجاح', 'success');
    } catch (err: any) {
      showNotification(err?.message || 'تعذر حذف الجلسة', 'error');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleClearAllSessions = async () => {
    setDeletingKey('sess:all');
    try {
      const res = await fetch('/api/analytics/sessions/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setSummary((prev) => (prev ? { ...prev, recentSessions: [] } : prev));
      setExpandedSessionId(null);
      setConfirmClearSessions(false);
      showNotification(
        json.deleted > 0
          ? `تم مسح ${json.deleted} جلسة من السجل بنجاح`
          : 'السجل فارغ بالفعل',
        'success'
      );
    } catch (err: any) {
      showNotification(err?.message || 'تعذر مسح سجل الجلسات', 'error');
    } finally {
      setDeletingKey(null);
    }
  };

  const productLookup = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const realOrdersInRange = useMemo(() => {
    const cutoff = Date.now() - rangeDays * 24 * 60 * 60 * 1000;
    return orders.filter((o) => {
      const ts = o.createdAt ? Date.parse(o.createdAt) : 0;
      return ts >= cutoff;
    }).length;
  }, [orders, rangeDays]);

  const maxDailyVisits = useMemo(() => {
    if (!summary?.daily?.length) return 1;
    return Math.max(1, ...summary.daily.map((d) => Math.max(d.visits, d.pageViews)));
  }, [summary]);

  const totalDevices = useMemo(() => {
    if (!summary?.devices?.length) return 0;
    return summary.devices.reduce((acc, d) => acc + d.count, 0);
  }, [summary]);

  const totalSources = useMemo(() => {
    if (!summary?.sources?.length) return 0;
    return summary.sources.reduce((acc, s) => acc + s.count, 0);
  }, [summary]);

  const backendLabel =
    summary?.storageBackend === 'firestore'
      ? 'Firebase Firestore (سحابي حقيقي)'
      : summary?.storageBackend === 'local_file'
      ? 'ملف محلي حقيقي (بيئة المعاينة)'
      : 'ذاكرة الخادم (مؤقت)';

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 sm:p-6 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#D97706]/20 border border-[#D97706]/40 text-[#F3BA63] flex items-center justify-center shrink-0">
            <BarChart3 className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-black text-white font-['Cairo']">
              إحصائيات الزوار والنشاط الحقيقي
            </h2>
            <p className="text-xs text-[#8A9B90] mt-0.5 flex flex-wrap items-center gap-2">
              <span>أرقام حقيقية 100% من زوار المتجر (دون حساب زيارات الإدارة أو البوتات)</span>
              {summary && (
                <span className="inline-flex items-center gap-1 bg-[#15241C] border border-[#243E30] text-[#6EE7B7] px-2 py-0.5 rounded-full text-[10px] font-bold">
                  <ShieldCheck className="w-3 h-3" />
                  {backendLabel}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-[#0B110E] border border-[#213027] rounded-xl p-1 gap-1">
            {[
              { days: 1, label: 'اليوم' },
              { days: 7, label: '7 أيام' },
              { days: 30, label: '30 يوماً' },
              { days: 90, label: '90 يوماً' },
            ].map((opt) => (
              <button
                key={opt.days}
                type="button"
                onClick={() => setRangeDays(opt.days)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  rangeDays === opt.days
                    ? 'bg-[#D97706] text-white'
                    : 'text-[#A89C89] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => loadSummary(rangeDays)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 bg-[#15201A] hover:bg-[#1D2D24] border border-[#2A3F32] text-[#E5DCce] text-xs font-bold px-3.5 py-2 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#34D399] ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          <button
            type="button"
            onClick={handleCleanup}
            disabled={cleaning}
            className="inline-flex items-center gap-1.5 bg-[#1A1612] hover:bg-[#2A1D15] border border-[#3F2E22] text-[#F3BA63] text-xs font-bold px-3 py-2 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            title="حذف تفاصيل الجلسات الأقدم من 30 يوماً للحفاظ على المساحة المجانية"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>تنظيف (+30 يوم)</span>
          </button>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-[#2A1515] border border-[#EF4444]/40 text-[#FCA5A5] rounded-2xl p-4 flex items-center gap-3 text-xs sm:text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-[#101713] border border-[#213027] rounded-2xl animate-pulse" />
          ))}
        </div>
      )}

      {summary && (
        <>
          {/* Quota Efficiency Info Bar */}
          <div className="bg-[#0D1611] border border-[#1E3328] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#A89C89]">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
              <span>
                وضع توفير الحصة المجانية مفعّل: تجميع يومي في مستند واحد + إرسال مجمّع كل 8 ثوانٍ + بدون تحديث تلقائي مستمر.
              </span>
            </span>
            <span className="font-mono text-[#6EE7B7]">
              قراءات هذا العرض: {summary.quotaNote.estimatedDailyReadsForView} مستند فقط (من 50,000 يومياً مجاناً)
            </span>
          </div>

          {/* Primary KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-[#101713] border border-[#213027] rounded-2xl p-4 sm:p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#A89C89] text-xs font-bold">
                <span>الزيارات الحقيقية</span>
                <Users className="w-4 h-4 text-[#D97706]" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white font-mono">
                {summary.totals.visits.toLocaleString('en-US')}
              </div>
              <p className="text-[11px] text-[#6EE7B7]">
                زوار فريدون: <strong className="font-mono">{summary.totals.uniqueVisitors}</strong>
                {rangeDays > 1 && ` • اليوم: ${summary.today.visits}`}
              </p>
            </div>

            <div className="bg-[#101713] border border-[#213027] rounded-2xl p-4 sm:p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#A89C89] text-xs font-bold">
                <span>مشاهدات الصفحات والمنتجات</span>
                <Eye className="w-4 h-4 text-[#38BDF8]" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white font-mono">
                {summary.totals.pageViews.toLocaleString('en-US')}
              </div>
              <p className="text-[11px] text-[#93C5FD]">
                مشاهدات المنتجات: <strong className="font-mono">{summary.totals.productViews}</strong>
                {rangeDays > 1 && ` • اليوم: ${summary.today.productViews}`}
              </p>
            </div>

            <div className="bg-[#101713] border border-[#213027] rounded-2xl p-4 sm:p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#A89C89] text-xs font-bold">
                <span>الإضافات إلى السلة</span>
                <ShoppingCart className="w-4 h-4 text-[#F59E0B]" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white font-mono">
                {summary.totals.addToCarts.toLocaleString('en-US')}
              </div>
              <p className="text-[11px] text-[#F3BA63]">
                نسبة الإضافة: <strong className="font-mono">{summary.totals.addToCartRate}%</strong> • دخول الدفع:{' '}
                <strong className="font-mono">{summary.totals.checkoutsStarted}</strong>
              </p>
            </div>

            <div className="bg-[#101713] border border-[#213027] rounded-2xl p-4 sm:p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#A89C89] text-xs font-bold">
                <span>الطلبات المسجّلة</span>
                <ShoppingBag className="w-4 h-4 text-[#10B981]" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white font-mono">
                {summary.totals.ordersCompleted.toLocaleString('en-US')}
              </div>
              <p className="text-[11px] text-[#6EE7B7]">
                نسبة التحويل: <strong className="font-mono">{summary.totals.conversionRate}%</strong>
                {realOrdersInRange > 0 && ` • في الطلبات: ${realOrdersInRange}`}
              </p>
            </div>
          </div>

          {/* Honest Empty State when zero tracked events exist yet */}
          {summary.totals.visits === 0 && summary.totals.pageViews === 0 && summary.recentSessions.length === 0 ? (
            <div className="bg-[#101713] border border-[#213027] rounded-3xl p-8 sm:p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-[#16231C] border border-[#273E31] text-[#6EE7B7] flex items-center justify-center mx-auto">
                <Activity className="w-7 h-7" />
              </div>
              <h3 className="text-base sm:text-lg font-black text-white font-['Cairo']">
                لا توجد زيارات مسجّلة بعد في هذه الفترة
              </h3>
              <p className="text-xs sm:text-sm text-[#A89C89] max-w-xl mx-auto leading-relaxed">
                بمجرد دخول أي زبون حقيقي إلى المتجر أو مشاهدة منتج أو البحث أو الإضافة إلى السلة، ستظهر الأرقام الحقيقية هنا مباشرة (لا نعرض أي أرقام وهمية). ملاحظة: زياراتك وأنت مسجّل الدخول كمدير لا تُحتسب حتى تبقى الإحصائيات دقيقة.
              </p>
            </div>
          ) : (
            <>
              {/* Daily Trend Chart */}
              <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-[#D97706]" />
                    <h3 className="text-sm sm:text-base font-black text-white font-['Cairo']">
                      تطور الزيارات والنشاط اليومي
                    </h3>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-[#A89C89]">
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#D97706]" /> الزيارات
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#10B981]" /> مشاهدات الصفحات
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto pb-2">
                  <div className="flex items-end gap-2 sm:gap-3 min-w-[320px] h-44 pt-4">
                    {summary.daily.slice(-30).map((day) => {
                      const visitH = Math.round((day.visits / maxDailyVisits) * 100);
                      const pvH = Math.round((day.pageViews / maxDailyVisits) * 100);
                      return (
                        <div
                          key={day.date}
                          className="flex-1 min-w-[26px] flex flex-col items-center gap-1.5 group"
                          title={`${day.date}: ${day.visits} زيارة، ${day.pageViews} مشاهدة صفحة، ${day.addToCarts} إضافة للسلة`}
                        >
                          <div className="w-full h-32 flex items-end justify-center gap-1">
                            <div
                              className="w-2.5 sm:w-3.5 bg-[#D97706] rounded-t-md transition-all min-h-[2px]"
                              style={{ height: `${Math.max(day.visits > 0 ? 6 : 2, visitH)}%` }}
                            />
                            <div
                              className="w-2.5 sm:w-3.5 bg-[#10B981]/80 rounded-t-md transition-all min-h-[2px]"
                              style={{ height: `${Math.max(day.pageViews > 0 ? 6 : 2, pvH)}%` }}
                            />
                          </div>
                          <span className="text-[10px] font-mono text-[#8A9B90]">
                            {formatShortDate(day.date)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Sources, Devices, Pages Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Traffic Sources */}
                <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-black text-white font-['Cairo']">
                    <Globe className="w-4 h-4 text-[#38BDF8]" />
                    <span>مصادر الزوار</span>
                  </div>
                  <div className="space-y-2.5">
                    {summary.sources.map((s) => {
                      const info = SOURCE_LABELS[s.source] || { label: s.source, color: 'bg-[#64748B]' };
                      const pct = totalSources > 0 ? Math.round((s.count / totalSources) * 100) : 0;
                      return (
                        <div key={s.source} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-[#D8CFBF] font-medium">{info.label}</span>
                            <span className="font-mono text-[#A89C89]">
                              {s.count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 bg-[#16201A] rounded-full overflow-hidden">
                            <div className={`h-full ${info.color} rounded-full`} style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Devices */}
                <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-black text-white font-['Cairo']">
                    <Smartphone className="w-4 h-4 text-[#F3BA63]" />
                    <span>الأجهزة المستخدمة</span>
                  </div>
                  <div className="space-y-2.5">
                    {summary.devices.map((d) => {
                      const info = DEVICE_LABELS[d.device] || { label: d.device, icon: Smartphone };
                      const Icon = info.icon;
                      const pct = totalDevices > 0 ? Math.round((d.count / totalDevices) * 100) : 0;
                      return (
                        <div key={d.device} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5 text-[#D8CFBF] font-medium">
                              <Icon className="w-3.5 h-3.5 text-[#D97706]" />
                              {info.label}
                            </span>
                            <span className="font-mono text-[#A89C89]">
                              {d.count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 bg-[#16201A] rounded-full overflow-hidden">
                            <div className="h-full bg-[#D97706] rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Most Visited Pages */}
                <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-black text-white font-['Cairo']">
                    <Eye className="w-4 h-4 text-[#10B981]" />
                    <span>الصفحات الأكثر زيارة</span>
                  </div>
                  {summary.pages.length === 0 ? (
                    <p className="text-xs text-[#8A9B90]">لا توجد بيانات كافية بعد.</p>
                  ) : (
                    <div className="space-y-2">
                      {summary.pages.slice(0, 6).map((p) => (
                        <div
                          key={p.page}
                          className="flex items-center justify-between bg-[#0B110E] border border-[#1B2820] px-3 py-2 rounded-xl text-xs"
                        >
                          <span className="text-[#D8CFBF] truncate">{PAGE_LABELS[p.page] || p.page}</span>
                          <span className="font-mono font-bold text-[#6EE7B7]">{p.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Top Products & Top Searches */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 bg-[#101713] border border-[#213027] rounded-3xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-black text-white font-['Cairo'] flex items-center gap-2">
                      <ShoppingCart className="w-4 h-4 text-[#F59E0B]" />
                      <span>أكثر المنتجات مشاهدة وإضافة إلى السلة</span>
                    </h3>
                    {summary.topProducts.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        {confirmClearProducts ? (
                          <>
                            <button
                              type="button"
                              onClick={handleClearAllProductStats}
                              disabled={deletingKey === 'prod:all'}
                              className="inline-flex items-center gap-1 bg-[#EF4444] hover:bg-[#DC2626] text-white text-[11px] font-bold px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{deletingKey === 'prod:all' ? 'جاري المسح...' : 'تأكيد المسح'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearProducts(false)}
                              disabled={deletingKey === 'prod:all'}
                              className="bg-[#1B2820] hover:bg-[#24362B] text-[#D8CFBF] text-[11px] font-bold px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmClearProducts(true)}
                            className="inline-flex items-center gap-1.5 bg-[#2A1515] hover:bg-[#3B1B1B] border border-[#EF4444]/40 text-[#FCA5A5] text-[11px] font-bold px-2.5 py-1.5 rounded-xl transition-colors cursor-pointer"
                            title="مسح جميع إحصائيات المنتجات المعروضة"
                            aria-label="مسح جميع إحصائيات المنتجات"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>مسح الكل</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {summary.topProducts.length === 0 ? (
                    <p className="text-xs text-[#8A9B90] py-4">
                      لم تتم مشاهدة أو إضافة أي منتج بعد خلال هذه الفترة.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-right">
                        <thead>
                          <tr className="text-[#8A9B90] border-b border-[#1E2C23]">
                            <th className="py-2 font-bold">المنتج</th>
                            <th className="py-2 px-2 font-bold text-center">المشاهدات</th>
                            <th className="py-2 px-2 font-bold text-center">أُضيف للسلة</th>
                            <th className="py-2 px-2 font-bold text-center w-12">مسح</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1A261E]">
                          {summary.topProducts.map((tp) => {
                            const live = productLookup.get(tp.productId);
                            const isDeleting = deletingKey === `prod:${tp.productId}`;
                            const displayName = live?.name || tp.name;
                            return (
                              <tr key={tp.productId} className="hover:bg-[#141E18]">
                                <td className="py-2.5">
                                  <div className="flex items-center gap-2.5 min-w-[160px]">
                                    {live?.image && (
                                      <img
                                        src={live.image}
                                        alt=""
                                        className="w-9 h-9 rounded-lg object-cover border border-[#25372C] shrink-0"
                                      />
                                    )}
                                    <span className="text-[#E5DCce] font-semibold line-clamp-1">
                                      {displayName}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-center font-mono text-[#93C5FD] font-bold">
                                  {tp.views}
                                </td>
                                <td className="py-2.5 px-2 text-center font-mono text-[#F3BA63] font-bold">
                                  {tp.carts}
                                </td>
                                <td className="py-2.5 px-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteProductStat(tp.productId, displayName)}
                                    disabled={isDeleting || deletingKey === 'prod:all'}
                                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[#2A1515]/80 hover:bg-[#EF4444] text-[#FCA5A5] hover:text-white border border-[#EF4444]/30 transition-colors cursor-pointer disabled:opacity-50"
                                    title="حذف إحصائيات هذا المنتج"
                                    aria-label={`حذف إحصائيات ${displayName}`}
                                  >
                                    {isDeleting ? (
                                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Trash2 className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 space-y-3">
                  <h3 className="text-sm sm:text-base font-black text-white font-['Cairo'] flex items-center gap-2">
                    <Search className="w-4 h-4 text-[#38BDF8]" />
                    <span>أكثر كلمات البحث ({summary.totals.searches})</span>
                  </h3>
                  {summary.topSearches.length === 0 ? (
                    <p className="text-xs text-[#8A9B90] py-4">لا توجد عمليات بحث مسجّلة بعد.</p>
                  ) : (
                    <div className="space-y-2">
                      {summary.topSearches.map((item) => (
                        <div
                          key={item.term}
                          className="flex items-center justify-between bg-[#0B110E] border border-[#1B2820] px-3 py-2 rounded-xl text-xs"
                        >
                          <span className="text-[#E5DCce] truncate">&ldquo;{item.term}&rdquo;</span>
                          <span className="font-mono font-bold text-[#93C5FD]">{item.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Recent Real Visitor Sessions & Activity Timeline */}
              <div className="bg-[#101713] border border-[#213027] rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-sm sm:text-base font-black text-white font-['Cairo'] flex items-center gap-2">
                      <Activity className="w-5 h-5 text-[#10B981]" />
                      <span>ماذا فعل الزوار داخل المتجر؟ (آخر {summary.recentSessions.length} جلسة حقيقية)</span>
                    </h3>
                    <p className="text-[11px] text-[#8A9B90]">
                      بدون حفظ أي بيانات شخصية (لا أسماء أو هواتف أو عناوين IP)
                    </p>
                  </div>

                  {summary.recentSessions.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {confirmClearSessions ? (
                        <>
                          <button
                            type="button"
                            onClick={handleClearAllSessions}
                            disabled={deletingKey === 'sess:all'}
                            className="inline-flex items-center gap-1.5 bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-bold px-3 py-1.5 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{deletingKey === 'sess:all' ? 'جاري المسح...' : 'تأكيد مسح السجل'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearSessions(false)}
                            disabled={deletingKey === 'sess:all'}
                            className="bg-[#1B2820] hover:bg-[#24362B] text-[#D8CFBF] text-xs font-bold px-3 py-1.5 rounded-xl transition-colors cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearSessions(true)}
                          className="inline-flex items-center gap-1.5 bg-[#2A1515] hover:bg-[#3B1B1B] border border-[#EF4444]/40 text-[#FCA5A5] text-xs font-bold px-3 py-1.5 rounded-xl transition-colors cursor-pointer"
                          title="مسح سجل الجلسات لتوفير المساحة"
                          aria-label="مسح جميع جلسات الزوار"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>مسح سجل الجلسات</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {summary.recentSessions.length === 0 ? (
                  <p className="text-xs text-[#8A9B90] py-4">لا توجد جلسات مسجّلة بعد.</p>
                ) : (
                  <div className="space-y-2.5">
                    {summary.recentSessions.map((session) => {
                      const isExpanded = expandedSessionId === session.sessionId;
                      const dev = DEVICE_LABELS[session.device] || { label: session.device, icon: Smartphone };
                      const DevIcon = dev.icon;
                      const srcLabel = SOURCE_LABELS[session.source]?.label || session.source;
                      const lastAction = session.actions?.[session.actions.length - 1];
                      const isDeletingSession = deletingKey === `sess:${session.sessionId}`;

                      return (
                        <div
                          key={session.sessionId}
                          className="bg-[#0B110E] border border-[#1E2C23] rounded-2xl overflow-hidden"
                        >
                          <div className="flex items-stretch hover:bg-[#121A15] transition-colors">
                            <button
                              type="button"
                              onClick={() => setExpandedSessionId(isExpanded ? null : session.sessionId)}
                              className="flex-1 min-w-0 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-right cursor-pointer"
                            >
                              <div className="flex items-start sm:items-center gap-3 min-w-0">
                                <div className="w-9 h-9 rounded-xl bg-[#16231C] border border-[#24392D] text-[#F3BA63] flex items-center justify-center shrink-0">
                                  <DevIcon className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <span className="font-bold text-white">{dev.label}</span>
                                    <span className="text-[#4B5F53]">•</span>
                                    <span className="text-[#93C5FD]">{srcLabel}</span>
                                    <span className="text-[#4B5F53]">•</span>
                                    <span className="text-[#8A9B90] font-mono">
                                      {session.actionsCount} إجراء
                                    </span>
                                    {session.addedToCart && (
                                      <span className="bg-[#D97706]/20 border border-[#D97706]/40 text-[#F3BA63] px-2 py-0.5 rounded-full text-[10px] font-bold">
                                        أضاف للسلة
                                      </span>
                                    )}
                                    {session.completedOrder && (
                                      <span className="bg-[#10B981]/20 border border-[#10B981]/40 text-[#6EE7B7] px-2 py-0.5 rounded-full text-[10px] font-bold">
                                        أتم طلباً ✓
                                      </span>
                                    )}
                                  </div>
                                  {lastAction && (
                                    <p className="text-[11px] text-[#A89C89] mt-1 truncate">
                                      آخر نشاط: {lastAction.label}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-2 text-[11px] text-[#8A9B90] shrink-0">
                                <span className="flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {formatTimeAgo(session.lastActivityAt)}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 text-[#D97706]" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" />
                                )}
                              </div>
                            </button>

                            <div className="flex items-center pl-3 pr-1 border-r border-[#1A261E]/70 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleDeleteSession(session.sessionId)}
                                disabled={isDeletingSession || deletingKey === 'sess:all'}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#2A1515]/80 hover:bg-[#EF4444] text-[#FCA5A5] hover:text-white border border-[#EF4444]/30 transition-colors cursor-pointer disabled:opacity-50"
                                title="حذف هذه الجلسة"
                                aria-label="حذف هذه الجلسة"
                              >
                                {isDeletingSession ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="px-4 pb-4 pt-2 border-t border-[#1A261E] bg-[#080C0A]/60">
                              <ol className="space-y-2 border-r-2 border-[#23362B] pr-4 mr-2">
                                {(session.actions || []).map((act, idx) => (
                                  <li key={`${session.sessionId}-${idx}`} className="text-xs flex items-center justify-between gap-2">
                                    <span className="text-[#D8CFBF]">{act.label}</span>
                                    <span className="text-[10px] font-mono text-[#7C8F83] shrink-0">
                                      {formatClock(act.at)}
                                    </span>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};
