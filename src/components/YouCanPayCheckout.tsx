import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { CartItem, Order } from '../types';
import { api } from '../lib/api';

declare global {
  interface Window {
    YCPay?: new (
      publicKey: string,
      options: {
        formContainer: string;
        locale?: string;
        isSandbox?: boolean;
        errorContainer?: string;
      }
    ) => {
      renderCreditCardForm?: () => void;
      renderAvailableGateways?: () => void;
      pay: (token: string) => Promise<any>;
    };
  }
}

const YOUCAN_PAY_SDK_URL = 'https://youcanpay.com/js/ycpay.js';

let ycPayScriptPromise: Promise<void> | null = null;

function loadYouCanPayScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.YCPay) {
    return Promise.resolve();
  }
  if (ycPayScriptPromise) {
    return ycPayScriptPromise;
  }

  ycPayScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${YOUCAN_PAY_SDK_URL}"]`
    );
    if (existing && window.YCPay) {
      resolve();
      return;
    }

    const script = document.createElement('script');
    script.src = YOUCAN_PAY_SDK_URL;
    script.async = true;
    script.onload = () => {
      if (window.YCPay) {
        resolve();
      } else {
        ycPayScriptPromise = null;
        reject(new Error('تعذر تهيئة مكتبة YouCan Pay للدفع بالبطاقة.'));
      }
    };
    script.onerror = () => {
      ycPayScriptPromise = null;
      reject(new Error('تعذر تحميل سكربت بوابة الدفع YouCan Pay. تحقق من الاتصال بالإنترنت.'));
    };
    document.head.appendChild(script);
  });

  return ycPayScriptPromise;
}

interface YouCanPayCheckoutProps {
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

export const YouCanPayCheckout: React.FC<YouCanPayCheckoutProps> = ({
  customerId,
  customer,
  notes,
  items,
  totalMad,
  onSuccess,
  onError,
  onSwitchPaymentMethod,
}) => {
  const ycPayRef = useRef<InstanceType<NonNullable<typeof window.YCPay>> | null>(null);
  const formContainerId = 'youcanpay-card-container';
  const errorContainerId = 'youcanpay-error-container';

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
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] = useState<string>('');
  const [configError, setConfigError] = useState<string>('');
  const [serverConfig, setServerConfig] = useState<{
    configured: boolean;
    publicKey?: string | null;
    mode?: 'sandbox' | 'live';
  } | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function initYouCanPay() {
      setIsLoadingConfig(true);
      setIsSdkReady(false);
      setConfigError('');

      const cfg = await api.getYoucanPayConfig();
      if (!isMounted) return;

      setServerConfig({
        configured: cfg.configured,
        publicKey: cfg.publicKey,
        mode: cfg.mode,
      });
      setIsLoadingConfig(false);

      if (!cfg.configured || !cfg.publicKey) {
        if (cfg.success === false) {
          setConfigError(
            `تعذر الاتصال بخادم الدفع بالبطاقة حالياً (${cfg.error || 'خطأ في الخادم'}). سلتك محفوظة ويمكنك إتمام الطلب عبر الدفع عند الاستلام أو التحويل البنكي أو PayPal.`
          );
        } else if (cfg.isEnabled === false) {
          setConfigError('تم تعطيل الدفع بالبطاقة البنكية مؤقتاً من إعدادات المتجر.');
        } else if (!cfg.hasPublicKey || !cfg.hasPrivateKey || !cfg.adminReady) {
          const missingParts = [
            !cfg.hasPublicKey ? 'المفتاح العام (pub_...)' : '',
            !cfg.hasPrivateKey ? 'المفتاح السري (YOUCAN_PAY_PRIVATE_KEY)' : '',
            !cfg.adminReady ? 'صلاحية Firebase Admin' : '',
          ]
            .filter(Boolean)
            .join('، ');
          setConfigError(
            `بوابة الدفع بالبطاقات (YouCan Pay) لم تكتمل تهيئتها بعد (${missingParts || 'تحقق من الإعدادات'}). سلتك محفوظة ويمكنك اختيار طريقة دفع أخرى الآن.`
          );
        } else {
          setConfigError('تعذر تحميل إعدادات بوابة البطاقات حالياً.');
        }
        return;
      }

      try {
        await loadYouCanPayScript();
        if (!isMounted || !window.YCPay) return;

        const containerEl = document.getElementById(formContainerId);
        const errEl = document.getElementById(errorContainerId);
        if (!containerEl) return;

        containerEl.innerHTML = '';
        if (errEl) errEl.innerHTML = '';

        const ycPay = new window.YCPay(cfg.publicKey, {
          formContainer: `#${formContainerId}`,
          locale: 'ar',
          isSandbox: cfg.mode !== 'live',
          errorContainer: `#${errorContainerId}`,
        });

        if (typeof ycPay.renderCreditCardForm === 'function') {
          ycPay.renderCreditCardForm();
        } else if (typeof ycPay.renderAvailableGateways === 'function') {
          ycPay.renderAvailableGateways();
        } else {
          throw new Error('نموذج البطاقة غير متاح في مكتبة YouCan Pay.');
        }

        ycPayRef.current = ycPay;
        if (isMounted) setIsSdkReady(true);
      } catch (err: any) {
        if (isMounted) {
          setConfigError(
            err?.message || 'تعذر تحميل نموذج البطاقة البنكية عبر YouCan Pay حالياً.'
          );
        }
      }
    }

    initYouCanPay();

    return () => {
      isMounted = false;
      ycPayRef.current = null;
    };
  }, []);

  const handlePayWithCard = async () => {
    if (isProcessing || !ycPayRef.current || !isSdkReady) return;

    const current = latestPayloadRef.current;
    current.onError('');
    setIsProcessing(true);
    setProcessingStage('جاري تجهيز الطلب وتشفير جلسة الدفع مع الخادم...');

    try {
      // 1. Server calculates authoritative total & creates pending order + tokenizes via pri_key
      const createRes = await api.createYouCanPayPayment({
        customerId: current.customerId,
        customer: current.customer,
        notes: current.notes,
        items: current.items.map((it) => ({
          productId: it.product.id,
          quantity: it.quantity,
          selectedWeight: it.selectedWeight || it.product.unit,
        })),
      });

      if (!createRes.success || !createRes.tokenId || !createRes.orderId) {
        current.onError(
          createRes.error ||
            'تعذر إنشاء جلسة الدفع بالبطاقة على الخادم. لم يتم خصم أي مبلغ وسلتك محفوظة.'
        );
        return;
      }

      // 2. Submit tokenized card form directly to YouCan Pay (supports 3D Secure)
      // Scoped workaround for ycpay.js Sandbox bug: in sandbox mode `n` is undefined,
      // causing `listenerMap['undefined']` to throw "listener already attached for window undefined" on retry/remount.
      setProcessingStage('جاري معالجة البطاقة والتحقق الأمني (3D Secure)...');
      const origHasOwnProperty = Object.prototype.hasOwnProperty;
      Object.prototype.hasOwnProperty = function (this: unknown, prop: PropertyKey) {
        if (
          prop === undefined &&
          this &&
          typeof this === 'object' &&
          typeof (this as Record<string, unknown>)['undefined'] === 'function' &&
          Object.keys(this).every((k) => k === 'undefined' || k.startsWith('w_'))
        ) {
          delete (this as Record<string, unknown>)['undefined'];
          return false;
        }
        return origHasOwnProperty.call(this, prop);
      };

      let gatewayResult: any;
      try {
        gatewayResult = await ycPayRef.current.pay(createRes.tokenId);
      } finally {
        if (Object.prototype.hasOwnProperty !== origHasOwnProperty) {
          Object.prototype.hasOwnProperty = origHasOwnProperty;
        }
      }

      // 3. Authoritative server-side verification against YouCan Pay Transactions API + Firestore confirmation
      setProcessingStage('جاري توثيق عملية الدفع وتأكيد الطلب رسمياً...');
      const txId = String(
        gatewayResult?.transaction_id ||
          gatewayResult?.transaction?.id ||
          createRes.transactionId ||
          ''
      ).trim();

      const verifyRes = await api.verifyYouCanPayPayment({
        orderId: createRes.orderId,
        transactionId: txId || undefined,
      });

      if (
        verifyRes.success &&
        verifyRes.order &&
        verifyRes.order.paymentStatus === 'confirmed'
      ) {
        current.onSuccess(verifyRes.order);
        return;
      }

      current.onError(
        verifyRes.error ||
          'لم يكتمل تأكيد الدفع بالبطاقة. لم يتم تأكيد الطلب وسلتك ما زالت محفوظة.'
      );
    } catch (err: any) {
      const msg =
        err?.message ||
        err?.error?.message ||
        (typeof err === 'string' ? err : '') ||
        'تعذر إتمام الدفع بالبطاقة. يرجى التحقق من بيانات البطاقة أو رصيدك والمحاولة مرة أخرى.';
      current.onError(msg);
    } finally {
      setIsProcessing(false);
      setProcessingStage('');
    }
  };

  return (
    <div className="space-y-4">
      {/* Transparent Card Settlement Summary */}
      <div className="bg-[#111D19] border border-[#10B981]/30 rounded-2xl p-4 space-y-2.5 text-xs">
        <div className="flex items-center justify-between pb-2 border-b border-[#1E332B]">
          <span className="font-bold text-[#6EE7B7] flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-[#10B981]" />
            <span>ملخص الدفع بالبطاقة البنكية (YouCan Pay)</span>
          </span>
          {serverConfig?.mode === 'sandbox' && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-950/70 text-amber-300 border border-amber-500/30">
              وضع الاختبار Sandbox
            </span>
          )}
        </div>

        <div className="flex justify-between items-center text-[#CBD5E1]">
          <span>العملة المعتمدة:</span>
          <strong className="font-mono text-white">MAD (الدرهم المغربي)</strong>
        </div>

        <div className="flex justify-between items-center pt-2 border-t border-[#1E332B]">
          <span className="font-bold text-white">المبلغ الإجمالي المخصوم:</span>
          <strong className="font-mono font-black text-base text-[#34D399]" dir="ltr">
            {totalMad} DH (MAD)
          </strong>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-[#86EFAC]/90 pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
          <span>
            تشفير كامل PCI-DSS وحماية 3D Secure — لا يطّلع متجرنا ولا يخزّن بيانات بطاقتك أبداً.
          </span>
        </div>
      </div>

      {/* Loading State */}
      {(isLoadingConfig || (!isSdkReady && !configError)) && (
        <div className="p-5 rounded-2xl bg-[#141E18] border border-[#223228] flex items-center justify-center gap-2.5 text-xs text-[#C4B7A4]">
          <Loader2 className="w-4 h-4 animate-spin text-[#10B981]" />
          <span>جاري تهيئة نموذج البطاقة البنكية المشفّر عبر YouCan Pay...</span>
        </div>
      )}

      {/* Unavailable / Misconfigured Fallback */}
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
            <span>اختيار طريقة دفع أخرى لإتمام الطلب الآن</span>
          </button>
        </div>
      )}

      {/* YouCan Pay Embedded Card Fields */}
      {!configError && (
        <div className="bg-[#FAF7F0] rounded-2xl p-4 sm:p-5 border border-[#2B3D32] shadow-inner space-y-3">
          <div className="flex items-center justify-between text-xs text-[#1E293B] border-b border-[#E2E8F0] pb-2">
            <span className="font-bold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#059669]" />
              <span>أدخل بيانات بطاقتك البنكية بأمان:</span>
            </span>
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-white">
              <span className="bg-blue-700 px-1.5 py-0.5 rounded font-bold italic">VISA</span>
              <span className="bg-red-600 px-1.5 py-0.5 rounded font-bold">MC</span>
              <span className="bg-[#D97706] px-1.5 py-0.5 rounded font-bold">CMI</span>
            </div>
          </div>

          <div
            id={formContainerId}
            className={`min-h-[140px] transition-opacity ${
              isProcessing ? 'opacity-60 pointer-events-none' : 'opacity-100'
            }`}
          />
          <div
            id={errorContainerId}
            className="text-xs font-bold text-red-600 empty:hidden"
          />
        </div>
      )}

      {/* Processing Progress */}
      {isProcessing && processingStage && (
        <div className="p-4 rounded-2xl bg-[#102A1C] border border-[#10B981]/40 flex items-center justify-center gap-2.5 text-xs font-bold text-[#6EE7B7]">
          <Loader2 className="w-4 h-4 animate-spin text-[#10B981]" />
          <span>{processingStage}</span>
        </div>
      )}

      {/* Submit Payment Button */}
      {isSdkReady && !configError && (
        <button
          type="button"
          disabled={isProcessing}
          onClick={handlePayWithCard}
          className={`w-full inline-flex items-center justify-center gap-2 bg-[#10B981] hover:bg-[#059669] text-black font-black text-sm sm:text-base px-6 py-4 rounded-xl shadow-xl transition-all hover:scale-[1.01] cursor-pointer ${
            isProcessing ? 'opacity-70 cursor-not-allowed' : ''
          }`}
        >
          {isProcessing ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>جاري تأكيد الدفع بالبطاقة...</span>
            </>
          ) : (
            <>
              <Lock className="w-4 h-4" />
              <span>دفع {totalMad} DH بأمان عبر البطاقة</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};
