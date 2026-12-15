import React, { useState, useEffect, useRef } from 'react';
import { CreditCard, CheckCircle2, AlertCircle, Save, Building2 } from 'lucide-react';
import { api } from '../../lib/api';

export interface AdminPaymentTabProps {
  bankSettings: any;
  onUpdate: (updates: any) => Promise<any> | void;
  showNotification: (msg: string, type?: 'success' | 'error') => void;
}

export const AdminPaymentTab: React.FC<AdminPaymentTabProps> = ({
  bankSettings,
  onUpdate,
  showNotification,
}) => {
  const [bankName, setBankName] = useState(bankSettings.bankName || '');
  const [accountHolder, setAccountHolder] = useState(bankSettings.accountHolder || '');
  const [rib, setRib] = useState(bankSettings.rib || '');
  const [instructions, setInstructions] = useState(bankSettings.instructions || '');
  const [isBankTransferEnabled, setIsBankTransferEnabled] = useState(
    bankSettings.isBankTransferEnabled !== false
  );
  const [isCodEnabled, setIsCodEnabled] = useState(bankSettings.isCodEnabled !== false);
  const [isCardEnabled, setIsCardEnabled] = useState(bankSettings.isCardEnabled === true);
  const [isPaypalEnabled, setIsPaypalEnabled] = useState(bankSettings.isPaypalEnabled === true);
  const [paymentMode, setPaymentMode] = useState<'sandbox' | 'live'>(
    bankSettings.paymentMode || 'sandbox'
  );
  const [youcanPayPublicKey, setYoucanPayPublicKey] = useState(
    bankSettings.youcanPayPublicKey || bankSettings.cardPublishableKey || ''
  );
  const [paypalClientId, setPaypalClientId] = useState(bankSettings.paypalClientId || '');
  const [paypalSettlementCurrency, setPaypalSettlementCurrency] = useState<'USD' | 'EUR'>(
    bankSettings.paypalSettlementCurrency === 'EUR' ? 'EUR' : 'USD'
  );
  const [paypalExchangeRateMad, setPaypalExchangeRateMad] = useState<string>(
    bankSettings.paypalExchangeRateMad ? String(bankSettings.paypalExchangeRateMad) : ''
  );
  const [paypalServerStatus, setPaypalServerStatus] = useState<{
    configured: boolean;
    hasCredentials?: boolean;
    hasExchangeRate?: boolean;
    webhookConfigured?: boolean;
    adminReady?: boolean;
    exchangeRateMad?: number | null;
    settlementCurrency?: 'USD' | 'EUR';
  } | null>(null);
  const [youcanServerStatus, setYoucanServerStatus] = useState<{
    configured: boolean;
    hasPublicKey?: boolean;
    hasPrivateKey?: boolean;
    adminReady?: boolean;
    mode?: 'sandbox' | 'live';
  } | null>(null);

  const [saveStatus, setSaveStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const isDirtyRef = useRef(false);

  useEffect(() => {
    api.getPaypalConfig().then((cfg) => {
      if (cfg && cfg.success) {
        setPaypalServerStatus(cfg);
      }
    }).catch(() => {});
    api.getYoucanPayConfig().then((cfg) => {
      if (cfg && cfg.success) {
        setYoucanServerStatus(cfg);
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isDirtyRef.current) {
      setBankName(bankSettings.bankName || '');
      setAccountHolder(bankSettings.accountHolder || '');
      setRib(bankSettings.rib || '');
      setInstructions(bankSettings.instructions || '');
      setIsBankTransferEnabled(bankSettings.isBankTransferEnabled !== false);
      setIsCodEnabled(bankSettings.isCodEnabled !== false);
      setIsCardEnabled(bankSettings.isCardEnabled === true);
      setIsPaypalEnabled(bankSettings.isPaypalEnabled === true);
      setPaymentMode(bankSettings.paymentMode || 'sandbox');
      setYoucanPayPublicKey(
        bankSettings.youcanPayPublicKey || bankSettings.cardPublishableKey || ''
      );
      setPaypalClientId(bankSettings.paypalClientId || '');
      setPaypalSettlementCurrency(bankSettings.paypalSettlementCurrency === 'EUR' ? 'EUR' : 'USD');
      setPaypalExchangeRateMad(
        bankSettings.paypalExchangeRateMad ? String(bankSettings.paypalExchangeRateMad) : ''
      );
    }
  }, [bankSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanRib = rib.replace(/\s+/g, '');
    const parsedRate = Number(paypalExchangeRateMad);

    setIsSaving(true);
    try {
      const res: any = await onUpdate({
        bankName: bankName.trim(),
        accountHolder: accountHolder.trim(),
        rib: cleanRib,
        instructions: instructions.trim(),
        isBankTransferEnabled,
        isCodEnabled,
        isCardEnabled,
        isPaypalEnabled,
        paymentMode,
        youcanPayPublicKey: youcanPayPublicKey.trim(),
        cardPublishableKey: youcanPayPublicKey.trim(),
        paypalClientId: paypalClientId.trim(),
        paypalSettlementCurrency,
        ...(Number.isFinite(parsedRate) && parsedRate > 0 ? { paypalExchangeRateMad: parsedRate } : {}),
      });

      if (res && res.error && !res.success) {
        setSaveStatus({
          type: 'error',
          message: `تعذر التحديث: ${res.error}.`,
        });
        showNotification(`تنبيه: تعذر التحديث: ${res.error}`, 'error');
        setIsSaving(false);
        return;
      }

      isDirtyRef.current = false;
      const isSyncedToFirebase = res?.firestoreSaved === true;

      if (isSyncedToFirebase) {
        const successMsg = '✓ تم حفظ وتحديث طرق الدفع وتشفيرها بنجاح في قاعدة بيانات Firebase 🟢';
        setSaveStatus({ type: 'success', message: successMsg });
        showNotification(successMsg, 'success');
      } else {
        const warningMsg = '🚨 علامة خطر: المعلومات لم تحفظ في Firebase! (تعذر الحفظ السحابي في Firebase).';
        setSaveStatus({ type: 'error', message: warningMsg });
        showNotification(warningMsg, 'error');
      }

      setTimeout(() => {
        setSaveStatus(null);
      }, 7000);
    } catch (err: any) {
      setSaveStatus({ type: 'error', message: `🚨 علامة خطر: حدث خطأ أثناء حفظ معلومات الدفع في Firebase: ${err?.message || 'إعادة المحاولة'}` });
      showNotification('علامة خطر: فشل حفظ معلومات الدفع في Firebase', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="bg-[#101713] border border-[#213027] rounded-3xl p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center gap-3 pb-4 border-b border-[#213027] mb-6">
          <div className="w-12 h-12 rounded-xl bg-[#D97706]/10 text-[#D97706] flex items-center justify-center">
            <CreditCard className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-black text-white font-['Cairo']">
              إدارة وتفعيل طرق الدفع
            </h3>
            <p className="text-xs text-[#8A9B90]">
              التحكم في تفعيل أو تعطيل الدفع عند الاستلام والتحويل البنكي وتعديل الـ RIB المغربي
            </p>
          </div>
        </div>

        {saveStatus && (
          <div
            className={`mb-6 p-4 rounded-2xl flex items-center gap-3 text-xs sm:text-sm font-bold border transition-all animate-in fade-in ${
              saveStatus.type === 'success'
                ? 'bg-[#102A1C] text-[#6EE7B7] border-[#10B981]'
                : 'bg-[#2A1515] text-[#FCA5A5] border-[#EF4444]'
            }`}
          >
            {saveStatus.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 text-[#10B981]" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0 text-[#EF4444]" />
            )}
            <span>{saveStatus.message}</span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-6 text-xs sm:text-sm">
          <div className="bg-[#141D17] border border-[#223127] rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-[#F3BA63]">وضع تشغيل بوابات الدفع:</h4>
              <span className="text-[11px] bg-[#1d2d22] text-[#34D399] border border-[#234533] px-2.5 py-0.5 rounded-full font-bold">
                {paymentMode === 'sandbox' ? '🧪 بيئة الاختبار (Sandbox)' : '⚡ بيئة الإنتاج المباشرة (Live Mode)'}
              </span>
            </div>
            <div className="flex gap-4">
              <label className="flex items-center gap-2 cursor-pointer text-white text-xs font-bold">
                <input
                  type="radio"
                  name="paymentMode"
                  value="sandbox"
                  checked={paymentMode === 'sandbox'}
                  onChange={() => {
                    isDirtyRef.current = true;
                    setPaymentMode('sandbox');
                  }}
                  className="accent-[#D97706]"
                />
                <span>اختبار تجريبي (Sandbox Test)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-white text-xs font-bold">
                <input
                  type="radio"
                  name="paymentMode"
                  value="live"
                  checked={paymentMode === 'live'}
                  onChange={() => {
                    isDirtyRef.current = true;
                    setPaymentMode('live');
                  }}
                  className="accent-[#D97706]"
                />
                <span>إنتاج حقيقي (Live Production)</span>
              </label>
            </div>
          </div>

          <div className="bg-[#141D17] border border-[#223127] rounded-2xl p-4 sm:p-5 space-y-4">
            <h4 className="text-xs font-bold text-[#F3BA63]">تفعيل طرق الدفع في المتجر:</h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#18241E] border border-[#27372D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCardEnabled}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setIsCardEnabled(e.target.checked);
                  }}
                  className="w-5 h-5 accent-[#D97706]"
                />
                <div>
                  <span className="font-bold text-white block">💳 البطاقة البنكية (Visa / Mastercard)</span>
                  <span className="text-[11px] text-[#8A9B90]">تحويل مباشر عبر خوادم البنك المعتمد</span>
                </div>
              </label>

              <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#18241E] border border-[#27372D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPaypalEnabled}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setIsPaypalEnabled(e.target.checked);
                  }}
                  className="w-5 h-5 accent-[#D97706]"
                />
                <div>
                  <span className="font-bold text-white block">🅿️ بايبال (PayPal Express)</span>
                  <span className="text-[11px] text-[#8A9B90]">الدفع الآمن بالحساب العالمي</span>
                </div>
              </label>

              <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#18241E] border border-[#27372D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCodEnabled}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setIsCodEnabled(e.target.checked);
                  }}
                  className="w-5 h-5 accent-[#D97706]"
                />
                <div>
                  <span className="font-bold text-white block">💵 الدفع عند الاستلام (COD)</span>
                  <span className="text-[11px] text-[#8A9B90]">نقداً لمندوب التوصيل عند الباب</span>
                </div>
              </label>

              <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#18241E] border border-[#27372D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isBankTransferEnabled}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setIsBankTransferEnabled(e.target.checked);
                  }}
                  className="w-5 h-5 accent-[#D97706]"
                />
                <div>
                  <span className="font-bold text-white block">🏦 التحويل البنكي (Virement RIB)</span>
                  <span className="text-[11px] text-[#8A9B90]">تحويل عادي إلى الحساب البنكي</span>
                </div>
              </label>
            </div>
          </div>

          {isCardEnabled && (
            <div className="bg-[#141D17] border border-[#223127] rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h4 className="text-xs font-bold text-[#F3BA63] flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#D97706]" />
                  <span>المعرفات العامة لبوابة YouCan Pay للدفع بالبطاقات:</span>
                </h4>
                <span className="text-[11px] bg-[#162820] text-[#6EE7B7] border border-[#10B981]/30 px-2.5 py-0.5 rounded-full font-bold">
                  Visa / Mastercard / CMI 🇲🇦
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                  YouCan Pay Public Key (المفتاح العام فقط — pub_...)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={youcanPayPublicKey}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setYoucanPayPublicKey(e.target.value);
                  }}
                  placeholder="pub_sandbox_xxxxxxxx... أو pub_live_xxxxxxxx..."
                  className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white font-mono text-xs focus:outline-hidden focus:border-[#D97706]"
                />
              </div>

              {youcanServerStatus && (
                <div className="bg-[#0F1714] border border-[#233529] rounded-xl p-3 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8A9B90]">جاهزية خادم YouCan Pay:</span>
                    <span className={youcanServerStatus.configured ? 'text-[#34D399] font-bold' : 'text-amber-300 font-bold'}>
                      {youcanServerStatus.configured ? '✅ جاهز للاستقبال بالدرهم (MAD)' : '⚠️ يحتاج إكمال الإعداد في Vercel'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[#A89C89]">
                    <span>• Public Key: {youcanServerStatus.hasPublicKey ? '✅' : '❌'}</span>
                    <span>• Private Key (pri_...): {youcanServerStatus.hasPrivateKey ? '✅' : '❌'}</span>
                    <span>• Firebase Admin: {youcanServerStatus.adminReady ? '✅' : '❌'}</span>
                    <span>• البيئة: {youcanServerStatus.mode === 'live' ? '⚡ Live' : '🧪 Sandbox'}</span>
                  </div>
                </div>
              )}

              <div className="text-[11px] text-[#6EE7B7] bg-[#10241A] border border-[#10B981]/30 rounded-xl p-3.5 space-y-1 leading-relaxed">
                <p className="font-bold">🛡️ حماية المفتاح السري (YouCan Pay Private Key):</p>
                <p className="text-[#A8D5BA]">
                  لا تقم أبداً بوضع المفتاح السري (<code>pri_...</code>) داخل لوحة التحكم أو Firebase. أضف <code>YOUCAN_PAY_PRIVATE_KEY</code> و <code>YOUCAN_PAY_PUBLIC_KEY</code> و <code>YOUCAN_PAY_MODE</code> داخل <strong>Vercel Environment Variables</strong>، وفعّل رابط الـ Webhook التالي في حسابك على YouCan Pay للتحقق المشفّر: <code dir="ltr">/api/youcanpay/webhook</code>.
                </p>
              </div>
            </div>
          )}

          {isPaypalEnabled && (
            <div className="bg-[#141D17] border border-[#223127] rounded-2xl p-4 sm:p-5 space-y-4">
              <h4 className="text-xs font-bold text-[#F3BA63] flex items-center gap-2">
                <span>🅿️ إعدادات بايبال الآمنة (PayPal Checkout):</span>
              </h4>
              <div>
                <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                  PayPal Client ID (المعرف العام فقط)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={paypalClientId}
                  onChange={(e) => {
                    isDirtyRef.current = true;
                    setPaypalClientId(e.target.value);
                  }}
                  placeholder="AXXXXXXXXXXXXXXXXXXXXXXXXXX..."
                  className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white font-mono text-xs focus:outline-hidden focus:border-[#D97706]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                    عملة تسوية PayPal
                  </label>
                  <select
                    value={paypalSettlementCurrency}
                    onChange={(e) => {
                      isDirtyRef.current = true;
                      setPaypalSettlementCurrency(e.target.value === 'EUR' ? 'EUR' : 'USD');
                    }}
                    className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white font-mono text-xs focus:outline-hidden focus:border-[#D97706]"
                  >
                    <option value="USD">USD ($ دولار أمريكي)</option>
                    <option value="EUR">EUR (€ يورو أوروبي)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                    سعر الصرف (كم درهم = 1 {paypalSettlementCurrency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    dir="ltr"
                    value={paypalExchangeRateMad}
                    onChange={(e) => {
                      isDirtyRef.current = true;
                      setPaypalExchangeRateMad(e.target.value);
                    }}
                    placeholder="مثال: 10.0"
                    className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white font-mono text-xs focus:outline-hidden focus:border-[#D97706]"
                  />
                </div>
              </div>

              {paypalServerStatus && (
                <div className="bg-[#0F1714] border border-[#233529] rounded-xl p-3 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8A9B90]">جاهزية خادم PayPal:</span>
                    <span className={paypalServerStatus.configured ? 'text-[#34D399] font-bold' : 'text-amber-300 font-bold'}>
                      {paypalServerStatus.configured ? '✅ جاهز للاستقبال' : '⚠️ يحتاج إكمال الإعداد في Vercel'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[#A89C89]">
                    <span>• Secret Key: {paypalServerStatus.hasCredentials ? '✅' : '❌'}</span>
                    <span>• Firebase Admin: {paypalServerStatus.adminReady ? '✅' : '❌'}</span>
                    <span>• سعر الصرف: {paypalServerStatus.hasExchangeRate ? '✅' : '❌'}</span>
                    <span>• Webhook ID: {paypalServerStatus.webhookConfigured ? '✅' : '⏳'}</span>
                  </div>
                </div>
              )}

              <div className="text-[11px] text-[#6EE7B7] bg-[#10241A] border border-[#10B981]/30 rounded-xl p-3.5 space-y-1 leading-relaxed">
                <p className="font-bold">🛡️ حماية المفاتيح السرية (الأمن السيبراني):</p>
                <p className="text-[#A8D5BA]">
                  تمت إزالة حقل <strong>PayPal Secret Key</strong> من لوحة التحكم ومن Firebase لمنع أي تسريب. يجب إضافة <code>PAYPAL_CLIENT_SECRET</code> و <code>PAYPAL_WEBHOOK_ID</code> و <code>PAYPAL_MODE</code> و <code>PAYPAL_SETTLEMENT_CURRENCY</code> و <code>PAYPAL_EXCHANGE_RATE_MAD</code> و <code>FIREBASE_SERVICE_ACCOUNT_JSON</code> داخل إعدادات <strong>Vercel Environment Variables</strong> فقط.
                </p>
              </div>
            </div>
          )}

          <div className="bg-[#141D17] border border-[#223127] rounded-2xl p-4 sm:p-5 space-y-4">
            <h4 className="text-xs font-bold text-[#F3BA63] flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#D97706]" />
              <span>معلومات الحساب البنكي الرسمي (RIB المغربي):</span>
            </h4>

            <div>
              <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                اسم البنك <span className="text-[#D97706]">*</span>
              </label>
              <input
                type="text"
                value={bankName}
                onChange={(e) => {
                  isDirtyRef.current = true;
                  setBankName(e.target.value);
                  setSaveStatus(null);
                }}
                placeholder="مثال: التجاري وفا بنك (Attijariwafa Bank)"
                className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white focus:outline-hidden focus:border-[#D97706]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                اسم صاحب الحساب (Titulaire du compte) <span className="text-[#D97706]">*</span>
              </label>
              <input
                type="text"
                value={accountHolder}
                onChange={(e) => {
                  isDirtyRef.current = true;
                  setAccountHolder(e.target.value);
                  setSaveStatus(null);
                }}
                placeholder="مثال: متجر الهوية الرقمية"
                className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white focus:outline-hidden focus:border-[#D97706]"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-[#E5DCce]">
                  رقم الـ RIB المغربي (24 رقماً بالضبط) <span className="text-[#D97706]">*</span>
                </label>
                <span className="text-[11px] font-mono text-[#F3BA63]">
                  {rib.replace(/\s+/g, '').length} / 24 رقماً
                </span>
              </div>
              <input
                type="text"
                dir="ltr"
                value={rib}
                onChange={(e) => {
                  isDirtyRef.current = true;
                  setRib(e.target.value);
                  setSaveStatus(null);
                }}
                placeholder="007780000123456789012345"
                className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white font-mono text-sm tracking-wider focus:outline-hidden focus:border-[#D97706]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#E5DCce] mb-1">
                تعليمات التحويل للزبون:
              </label>
              <textarea
                rows={3}
                value={instructions}
                onChange={(e) => {
                  isDirtyRef.current = true;
                  setInstructions(e.target.value);
                  setSaveStatus(null);
                }}
                placeholder="تعليمات خاصة بإرسال وصل التحويل البنكي..."
                className="w-full bg-[#18231D] border border-[#2B3C31] rounded-xl px-3.5 py-2.5 text-white focus:outline-hidden focus:border-[#D97706]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="w-full bg-[#D97706] hover:bg-[#B45309] disabled:opacity-50 text-white font-bold py-3.5 rounded-xl text-sm shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-transform hover:scale-101"
          >
            {isSaving ? (
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>{isSaving ? 'جاري الحفظ...' : 'حفظ وتحديث معلومات الدفع في المتجر'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
