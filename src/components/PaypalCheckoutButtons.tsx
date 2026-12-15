import React, { useEffect, useRef, useState } from 'react';
import { loadScript } from '@paypal/paypal-js';
import { AlertCircle, CheckCircle2, Globe, Loader2, ShieldCheck } from 'lucide-react';
import { CartItem, Order } from '../types';
import { api } from '../lib/api';

interface PaypalCheckoutButtonsProps {
  customerId?: string;
  customer: {
    fullName: string;
    phone: string;
    country?: string;
    countryCode?: string;
    city: string;
    address: string;
    notes?: string;
    email?: string;
  };
  notes?: string;
  items: CartItem[];
  totalMad: number;
  onSuccess: (confirmedOrder: Order) => void;
  onError: (message: string) => void;
  onSwitchPaymentMethod: () => void;
}

interface PendingOrderRefEntry {
  orderId: string;
  settlementCurrency: 'USD' | 'EUR';
  settlementAmount: number;
  exchangeRateMad: number;
}

export const PaypalCheckoutButtons: React.FC<PaypalCheckoutButtonsProps> = ({
  customerId,
  customer,
  notes,
  items,
  totalMad,
  onSuccess,
  onError,
  onSwitchPaymentMethod,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pendingOrdersRef = useRef<Record<string, PendingOrderRefEntry>>({});

  // Keep latest props available to PayPal callbacks without re-rendering SDK buttons unnecessarily
  const latestPayloadRef = useRef({
    customerId,
    customer,
    notes,
    items,
    onSuccess,
    onError,
  });
  latestPayloadRef.current = {
    customerId,
    customer,
    notes,
    items,
    onSuccess,
    onError,
  };

  const [isLoadingConfig, setIsLoadingConfig] = useState(true);
  const [isSdkReady, setIsSdkReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [configError, setConfigError] = useState<string>('');
  const [serverConfig, setServerConfig] = useState<{
    configured: boolean;
    clientId?: string | null;
    mode?: 'sandbox' | 'live';
    settlementCurrency: 'USD' | 'EUR';
    exchangeRateMad: number | null;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function initPaypal() {
      setIsLoadingConfig(true);
      setIsSdkReady(false);
      setConfigError('');

      const cfg = await api.getPaypalConfig();
      if (!isMounted) return;

      const currency: 'USD' | 'EUR' = cfg.settlementCurrency === 'EUR' ? 'EUR' : 'USD';
      const rate = typeof cfg.exchangeRateMad === 'number' && cfg.exchangeRateMad > 0 ? cfg.exchangeRateMad : null;

      setServerConfig({
        configured: cfg.configured,
        clientId: cfg.clientId,
        mode: cfg.mode,
        settlementCurrency: currency,
        exchangeRateMad: rate,
      });
      setIsLoadingConfig(false);

      if (!cfg.configured || !cfg.clientId) {
        if (cfg.success === false) {
          setConfigError(
            `تعذر الاتصال بخادم الدفع حالياً (${cfg.error || 'خطأ في الخادم'}). سلتك محفوظة ويمكنك إتمام الطلب عبر الدفع عند الاستلام أو التحويل البنكي.`
          );
        } else if (cfg.isEnabled === false) {
          setConfigError('تم تعطيل الدفع عبر PayPal مؤقتاً من إعدادات المتجر.');
        } else if (!cfg.hasCredentials || !cfg.hasExchangeRate || !cfg.adminReady) {
          const missingParts = [
            !cfg.hasCredentials ? 'بيانات PayPal' : '',
            !cfg.hasExchangeRate ? 'سعر الصرف' : '',
            !cfg.adminReady ? 'صلاحية Firebase Admin' : '',
          ]
            .filter(Boolean)
            .join('، ');
          setConfigError(
            `بوابة PayPal لم تكتمل تهيئتها على الخادم بعد (${missingParts || 'تحقق من الإعدادات'}). سلتك محفوظة ويمكنك إتمام الطلب عبر الدفع عند الاستلام أو التحويل البنكي.`
          );
        } else {
          setConfigError('تعذر تحميل إعدادات PayPal حالياً.');
        }
        return;
      }

      try {
        const paypal = await loadScript({
          clientId: cfg.clientId,
          currency,
          intent: 'capture',
          components: 'buttons',
        });

        if (!isMounted || !paypal || !paypal.Buttons || !containerRef.current) {
          return;
        }

        containerRef.current.innerHTML = '';

        const buttonsInstance = paypal.Buttons({
          style: {
            layout: 'vertical',
            color: 'gold',
            shape: 'rect',
            label: 'paypal',
            height: 48,
          },
          createOrder: async () => {
            latestPayloadRef.current.onError('');
            const current = latestPayloadRef.current;

            const res = await api.createPaypalOrder({
              customerId: current.customerId,
              customer: current.customer,
              notes: current.notes,
              items: current.items.map((it) => ({
                productId: it.product.id,
                quantity: it.quantity,
                selectedWeight: it.selectedWeight || it.product.unit,
              })),
            });

            if (!res.success || !res.paypalOrderId || !res.orderId) {
              const errMsg = res.error || 'تعذر إنشاء طلب PayPal على الخادم. لم يتم خصم أي مبلغ وسلتك محفوظة.';
              latestPayloadRef.current.onError(errMsg);
              throw new Error(errMsg);
            }

            pendingOrdersRef.current[res.paypalOrderId] = {
              orderId: res.orderId,
              settlementCurrency: res.settlementCurrency || currency,
              settlementAmount: Number(res.settlementAmount || 0),
              exchangeRateMad: Number(res.exchangeRateMad || rate || 0),
            };

            return res.paypalOrderId;
          },
          onApprove: async (data) => {
            if (!isMounted) return;
            const pending = pendingOrdersRef.current[data.orderID];
            if (!pending?.orderId) {
              latestPayloadRef.current.onError(
                'تعذر العثور على مرجع الطلب المطابق لعملية PayPal. يرجى المحاولة مرة أخرى.'
              );
              return;
            }

            setIsCapturing(true);
            try {
              const capRes = await api.capturePaypalOrder({
                orderId: pending.orderId,
                paypalOrderId: data.orderID,
              });

              if (!isMounted) return;

              if (
                capRes.success &&
                capRes.order &&
                capRes.order.paymentStatus === 'confirmed'
              ) {
                latestPayloadRef.current.onSuccess(capRes.order);
                return;
              }

              latestPayloadRef.current.onError(
                capRes.error ||
                  'لم يكتمل تأكيد الدفع من PayPal بعد. لم يتم تأكيد الطلب ولا تفريغ سلتك.'
              );
            } finally {
              if (isMounted) {
                setIsCapturing(false);
              }
            }
          },
          onCancel: () => {
            if (!isMounted) return;
            latestPayloadRef.current.onError(
              'تم إلغاء عملية الدفع عبر PayPal قبل الخصم. سلتك محفوظة كما هي ويمكنك إعادة المحاولة أو اختيار طريقة دفع أخرى.'
            );
          },
          onError: (err) => {
            if (!isMounted) return;
            console.warn('[PayPal Buttons] SDK error:', err);
            latestPayloadRef.current.onError(
              'حدث تعذر تقني أثناء الاتصال بـ PayPal. لم يتم خصم أي مبلغ وسلتك ما زالت محفوظة.'
            );
          },
        });

        if (buttonsInstance.isEligible()) {
          await buttonsInstance.render(containerRef.current);
          if (isMounted) setIsSdkReady(true);
        } else if (isMounted) {
          setConfigError('أزرار PayPal غير متاحة لهذا المتصفح حالياً. يمكنك استخدام الدفع عند الاستلام أو التحويل البنكي.');
        }
      } catch (err: any) {
        if (isMounted) {
          setConfigError(err?.message || 'تعذر تحميل بوابة PayPal الرسمية حالياً.');
        }
      }
    }

    initPaypal();

    return () => {
      isMounted = false;
    };
  }, []);

  const estimatedSettlement =
    serverConfig?.exchangeRateMad && serverConfig.exchangeRateMad > 0
      ? (Math.round((totalMad / serverConfig.exchangeRateMad) * 100) / 100).toFixed(2)
      : null;

  return (
    <div className="space-y-4">
      {/* Transparent MAD -> USD Settlement Summary */}
      <div className="bg-[#111D2B]/70 border border-[#2563EB]/30 rounded-2xl p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between pb-2 border-b border-[#1E3148]">
          <span className="font-bold text-[#93C5FD] flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-[#60A5FA]" />
            <span>ملخص تسوية الدفع عبر PayPal</span>
          </span>
          {serverConfig?.mode === 'sandbox' && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-950/70 text-amber-300 border border-amber-500/30">
              وضع الاختبار Sandbox
            </span>
          )}
        </div>

        <div className="flex justify-between items-center text-[#CBD5E1]">
          <span>المجموع الأصلي بالدرهم المغربي:</span>
          <strong className="font-mono text-white text-sm">{totalMad} DH</strong>
        </div>

        {estimatedSettlement && serverConfig?.exchangeRateMad && (
          <>
            <div className="flex justify-between items-center text-[#94A3B8]">
              <span>سعر الصرف المعتمد:</span>
              <span className="font-mono text-xs text-[#93C5FD]" dir="ltr">
                1 {serverConfig.settlementCurrency} = {serverConfig.exchangeRateMad} MAD
              </span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-[#1E3148]">
              <span className="font-bold text-white">المبلغ المخصوم عبر PayPal:</span>
              <strong className="font-mono font-black text-base text-[#60A5FA]" dir="ltr">
                {serverConfig.settlementCurrency === 'EUR' ? '€' : '$'}{estimatedSettlement} {serverConfig.settlementCurrency}
              </strong>
            </div>
          </>
        )}

        <div className="flex items-center gap-1.5 text-[11px] text-[#93C5FD]/90 pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
          <span>يتم التحقق من الأسعار والخصم وتأكيد الطلب مباشرة عبر خادم المتجر المؤمن.</span>
        </div>
      </div>

      {/* Loading / Verifying States */}
      {(isLoadingConfig || (!isSdkReady && !configError)) && (
        <div className="p-5 rounded-2xl bg-[#141E18] border border-[#223228] flex items-center justify-center gap-2.5 text-xs text-[#C4B7A4]">
          <Loader2 className="w-4 h-4 animate-spin text-[#F59E0B]" />
          <span>جاري تهيئة أزرار الدفع الآمنة عبر PayPal...</span>
        </div>
      )}

      {isCapturing && (
        <div className="p-4 rounded-2xl bg-[#102A1C] border border-[#10B981]/40 flex items-center justify-center gap-2.5 text-xs font-bold text-[#6EE7B7]">
          <Loader2 className="w-4 h-4 animate-spin text-[#10B981]" />
          <span>جاري توثيق عملية الدفع والتحقق من التأكيد الرسمي عبر PayPal...</span>
        </div>
      )}

      {/* Unavailable / Configuration Fallback Notice (Cart remains untouched) */}
      {configError && (
        <div className="p-4 rounded-2xl bg-amber-950/50 border border-amber-500/40 space-y-2.5 text-xs text-amber-200">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed font-bold">{configError}</p>
          </div>
          <button
            type="button"
            onClick={onSwitchPaymentMethod}
            className="inline-flex items-center gap-1.5 text-amber-300 underline font-bold hover:text-amber-100 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>اختيار الدفع عند الاستلام أو التحويل البنكي لإتمام الطلب الآن</span>
          </button>
        </div>
      )}

      {/* Official PayPal Smart Payment Buttons Container */}
      <div
        ref={containerRef}
        className={`min-h-[52px] transition-opacity ${
          isCapturing ? 'opacity-50 pointer-events-none' : 'opacity-100'
        }`}
      />
    </div>
  );
};
