import React, { useState, useEffect } from 'react';
import {
  User,
  Phone,
  MapPin,
  Home,
  Truck,
  Banknote,
  Building2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShoppingCart,
  Check,
  MessageCircle,
  Globe,
  ShieldCheck,
  ArrowLeft,
  Copy,
} from 'lucide-react';
import { Order, PaymentMethod, Product } from '../types';
import { useStore } from '../context/StoreContext';
import { api } from '../lib/api';
import { storeInfo } from '../data/storeData';
import {
  calculateShippingCost,
  INTERNATIONAL_COUNTRY_CODE,
  MOROCCO_COUNTRY_CODE,
  MOROCCO_COUNTRY_NAME,
} from '../lib/shipping';
import { trackOrderCompleted } from '../lib/analytics';

interface DirectOrderFormProps {
  product: Product;
  quantity: number;
  onAddToCart: (product: Product, quantity?: number) => void;
  onTrackOrder?: (orderId: string, phone: string) => void;
  onContinueShopping?: () => void;
}

const POPULAR_CITIES = [
  'الدار البيضاء',
  'مراكش',
  'الرباط',
  'فاس',
  'طنجة',
  'أكادير',
];

const ALL_MOROCCAN_CITIES = [
  ...POPULAR_CITIES,
  'مكناس',
  'وجدة',
  'القنيطرة',
  'تطوان',
  'آسفي',
  'الجديدة',
  'بني ملال',
  'الناظور',
  'خريبكة',
  'سطات',
  'تازة',
  'العيون',
  'الداخلة',
  'الصويرة',
  'ورزازات',
  'المحمدية',
  'سلا',
  'تمارة',
];

export const DirectOrderForm: React.FC<DirectOrderFormProps> = ({
  product,
  quantity,
  onAddToCart,
  onTrackOrder,
  onContinueShopping,
}) => {
  const {
    bankSettings,
    storeSettings,
    currentUser,
    createOrder,
    addOrderToLocal,
    refreshData,
  } = useStore();

  const [fullName, setFullName] = useState(currentUser?.fullName || '');
  const [phone, setPhone] = useState(currentUser?.phone || '');
  const [isMorocco, setIsMorocco] = useState(true);
  const [country, setCountry] = useState(MOROCCO_COUNTRY_NAME);
  const [city, setCity] = useState(currentUser?.city || '');
  const [address, setAddress] = useState(currentUser?.address || '');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [addedToCart, setAddedToCart] = useState(false);
  const [copiedRib, setCopiedRib] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  const isCodActive = bankSettings.isCodEnabled !== false;
  const isCodEligible = isCodActive && isMorocco;
  const isBankTransferActive = bankSettings.isBankTransferEnabled === true;

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(() => {
    if (isCodActive) return 'cod';
    if (isBankTransferActive) return 'bank_transfer';
    return 'cod';
  });

  // Reset confirmation and transient errors when navigating to another product
  useEffect(() => {
    setConfirmedOrder(null);
    setFormErrors({});
    setSubmitError('');
    setAddedToCart(false);
  }, [product.id]);

  // Keep user info synced if logged in after mount
  useEffect(() => {
    if (currentUser) {
      if (!fullName && currentUser.fullName) setFullName(currentUser.fullName);
      if (!phone && currentUser.phone) setPhone(currentUser.phone);
      if (!city && currentUser.city) setCity(currentUser.city);
      if (!address && currentUser.address) setAddress(currentUser.address);
    }
  }, [currentUser]);

  // Keep payment method valid when toggling Morocco / International or settings
  useEffect(() => {
    if (paymentMethod === 'cod' && !isCodEligible) {
      if (isBankTransferActive) setPaymentMethod('bank_transfer');
    } else if (paymentMethod === 'bank_transfer' && !isBankTransferActive && isCodEligible) {
      setPaymentMethod('cod');
    }
  }, [isCodEligible, isBankTransferActive, paymentMethod]);

  const subtotal = Math.max(0, Number(product.price) || 0) * Math.max(1, quantity);
  const {
    isFreeShipping,
    shippingCost,
    domesticFee,
    internationalFee,
    freeThreshold,
    remainingForFreeShipping,
  } = calculateShippingCost({
    subtotal,
    itemsCount: 1,
    customer: {
      countryCode: isMorocco ? MOROCCO_COUNTRY_CODE : INTERNATIONAL_COUNTRY_CODE,
      country: isMorocco ? MOROCCO_COUNTRY_NAME : country,
    },
    storeSettings,
  });
  const total = subtotal + shippingCost;

  const rawWhatsApp = storeSettings.whatsapp || storeInfo.whatsapp || storeInfo.phone || '+212661234567';
  const cleanWhatsApp = rawWhatsApp.replace(/[^0-9]/g, '');

  const buildProductWhatsAppUrl = () => {
    const message = `السلام عليكم ورحمة الله، أود طلب هذا المنتج من ${storeSettings.storeName || 'عِطارة عند سعيد'}:
المنتج: ${product.name}
الكمية: ${quantity}
الإجمالي: ${total} درهم${shippingCost === 0 ? ' (توصيل مجاني)' : ` (شامل التوصيل ${shippingCost} DH)`}
${fullName.trim() ? `الاسم: ${fullName.trim()}\n` : ''}${city.trim() ? `المدينة: ${city.trim()}\n` : ''}المرجو تأكيد الطلب وتفاصيل التوصيل. شكراً جزيلاً!`;
    return `https://wa.me/${cleanWhatsApp}?text=${encodeURIComponent(message)}`;
  };

  const buildOrderWhatsAppUrl = (order: Order) => {
    const paymentText =
      order.paymentMethod === 'bank_transfer'
        ? 'التحويل البنكي المباشر'
        : 'الدفع نقداً عند الاستلام';
    const shippingText = order.shipping === 0 ? 'مجاني' : `${order.shipping} DH`;
    const message = `السلام عليكم ورحمة الله، أود تأكيد طلبي من ${storeSettings.storeName || 'عِطارة عند سعيد'}:
رقم الطلب: #${order.id}
المنتج: ${product.name} (${product.unit}) × ${quantity}
الاسم: ${order.customer.fullName}
الهاتف: ${order.customer.phone}
المدينة: ${order.customer.city}
العنوان: ${order.customer.address}
طريقة الدفع: ${paymentText}
التوصيل: ${shippingText}
المجموع الإجمالي: ${order.total} DH`;
    return `https://wa.me/${cleanWhatsApp}?text=${encodeURIComponent(message)}`;
  };

  const handleToggleDestination = () => {
    const nextIsMorocco = !isMorocco;
    setIsMorocco(nextIsMorocco);
    setCountry(nextIsMorocco ? MOROCCO_COUNTRY_NAME : '');
    setFormErrors((prev) => {
      const next = { ...prev };
      delete next.country;
      delete next.phone;
      return next;
    });
    setSubmitError('');
  };

  const validate = () => {
    const errors: Record<string, string> = {};

    const nameTrimmed = fullName.trim();
    const nameLetterCount = (nameTrimmed.match(/[\p{L}]/gu) || []).length;
    if (!nameTrimmed) {
      errors.fullName = 'يرجى كتابة الاسم الكامل';
    } else if (/\d/.test(nameTrimmed)) {
      errors.fullName = 'الاسم يجب أن يحتوي على حروف فقط بدون أرقام';
    } else if (nameLetterCount < 3) {
      errors.fullName = 'الاسم قصير جداً (مثال: محمد العلوي)';
    }

    const rawPhone = phone.trim();
    const cleanDigits = rawPhone.replace(/[\s\-+()]/g, '');
    const onlyDigits = /^\d+$/.test(cleanDigits);
    const validPhone = isMorocco
      ? /^(?:212|0)[5-7]\d{8}$/.test(cleanDigits) ||
        (onlyDigits && cleanDigits.length >= 9 && cleanDigits.length <= 12)
      : onlyDigits && cleanDigits.length >= 9 && cleanDigits.length <= 15;

    if (!rawPhone) {
      errors.phone = 'يرجى إدخال رقم الهاتف لتأكيد الطلب';
    } else if (!onlyDigits || !validPhone) {
      errors.phone = isMorocco
        ? 'رقم الهاتف غير صحيح (مثال: 0612345678)'
        : 'أدخل رقم هاتف دولي صحيح مع رمز الدولة (مثال: +33612345678)';
    }

    if (!isMorocco) {
      const countryTrimmed = country.trim();
      const countryLetters = (countryTrimmed.match(/[\p{L}]/gu) || []).length;
      if (!countryTrimmed || countryLetters < 2 || /\d/.test(countryTrimmed)) {
        errors.country = 'يرجى كتابة اسم الدولة (مثال: فرنسا، إسبانيا...)';
      }
    }

    const cityTrimmed = city.trim();
    const cityLetters = (cityTrimmed.match(/[\p{L}]/gu) || []).length;
    if (!cityTrimmed) {
      errors.city = 'يرجى اختيار أو كتابة المدينة';
    } else if (/\d/.test(cityTrimmed) || cityLetters < 2) {
      errors.city = 'يرجى إدخال اسم مدينة صحيح';
    }

    const addressTrimmed = address.trim();
    if (!addressTrimmed) {
      errors.address = 'يرجى كتابة العنوان (الحي، الشارع، رقم المنزل)';
    } else if (addressTrimmed.length < 5) {
      errors.address = 'يرجى توضيح العنوان أكثر لضمان وصول الموزع إليك';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    if (!product.inStock) {
      setSubmitError('هذا المنتج غير متوفر في المخزون حالياً.');
      return;
    }

    if (!validate()) return;

    // International requires non-COD method
    if (!isMorocco && paymentMethod === 'cod' && !isBankTransferActive) {
      setSubmitError('الطلبات خارج المغرب تُؤكد عبر واتساب أو التحويل البنكي. اضغط على زر «طلب عبر واتساب» أدناه لإتمام الطلب بسرعة.');
      return;
    }

    const effectivePayment: PaymentMethod = !isMorocco ? 'bank_transfer' : paymentMethod;
    const effectiveCountry = isMorocco ? MOROCCO_COUNTRY_NAME : country.trim();
    const effectiveCountryCode = isMorocco ? MOROCCO_COUNTRY_CODE : INTERNATIONAL_COUNTRY_CODE;

    const safeImage =
      product.image && product.image.startsWith('data:') && product.image.length > 150000
        ? '/assets/aistudio/WhatsApp_Image_2026-10-28_at_19.35.25_6c594579.jpeg'
        : product.image || '';

    const itemPayload = {
      productId: product.id,
      quantity,
      selectedWeight: product.unit,
      product: {
        id: product.id,
        name: product.name,
        price: product.price,
        category: product.category,
        unit: product.unit,
        image: safeImage,
      },
      image: safeImage,
      productImageSnapshot: safeImage,
      productNameSnapshot: product.name,
      unitPrice: product.price,
    };

    setIsSubmitting(true);
    try {
      const res = await api.checkoutOrder({
        customerId: currentUser?.id,
        customer: {
          fullName: fullName.trim(),
          phone: phone.trim(),
          country: effectiveCountry,
          countryCode: effectiveCountryCode,
          city: city.trim(),
          address: address.trim(),
          email: currentUser?.email,
        },
        paymentMethod: effectivePayment,
        items: [itemPayload],
      });

      if (res.success && res.order) {
        addOrderToLocal(res.order, !res.persistedToFirestore);
        refreshData().catch(console.warn);
        trackOrderCompleted(res.order.id);
        setConfirmedOrder(res.order);
        return;
      }

      if (res.error) {
        setSubmitError(res.error);
        return;
      }
    } catch (err) {
      console.warn('[DirectOrderForm] Server checkout fallback:', err);
      try {
        const created = await createOrder({
          customer: {
            fullName: fullName.trim(),
            phone: phone.trim(),
            country: effectiveCountry,
            countryCode: effectiveCountryCode,
            city: city.trim(),
            address: address.trim(),
            email: currentUser?.email,
          },
          items: [
            {
              ...itemPayload,
              product: {
                ...product,
                image: safeImage,
                images: undefined,
                description: '',
              },
            },
          ],
          total,
          subtotal,
          shipping: shippingCost,
          paymentMethod: effectivePayment,
          status: 'new',
        });
        trackOrderCompleted(created.id);
        setConfirmedOrder(created);
        return;
      } catch (fallbackErr: any) {
        setSubmitError(fallbackErr?.message || 'تعذر تسجيل الطلب حالياً. المرجو المحاولة مجدداً أو الطلب عبر واتساب.');
        return;
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSecondaryAddToCart = () => {
    if (!product.inStock) return;
    onAddToCart(product, quantity);
    setAddedToCart(true);
    setTimeout(() => setAddedToCart(false), 2000);
  };

  const handleCopyRib = () => {
    navigator.clipboard.writeText(bankSettings.rib.replace(/\s+/g, ''));
    setCopiedRib(true);
    setTimeout(() => setCopiedRib(false), 2200);
  };

  // Inline confirmation receipt after successful order submission
  if (confirmedOrder) {
    return (
      <div
        id="direct-order-success"
        className="bg-[#0F1B15] rounded-2xl border border-[#22C55E]/40 p-5 sm:p-6 space-y-4 text-right"
      >
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-full bg-[#153022] border border-[#22C55E]/40 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-6 h-6 text-[#4ADE80]" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base sm:text-lg font-black text-[#FAF5EC] font-['Cairo']">
              تم تسجيل طلبك بنجاح
            </h3>
            <p className="text-xs text-[#A89C89] mt-0.5 leading-relaxed">
              شكراً لثقتك بنا. سنتواصل معك هاتفياً قريباً لتأكيد وقت التوصيل.
            </p>
          </div>
        </div>

        <div className="border-t border-b border-[#1E3328] py-3.5 space-y-2 text-xs sm:text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8C9E94]">رقم الطلب:</span>
            <span className="font-mono tabular-nums font-black text-[#F59E0B]" dir="ltr">
              #{confirmedOrder.id}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8C9E94]">الاسم:</span>
            <span className="font-bold text-[#FAF5EC]">{confirmedOrder.customer.fullName}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8C9E94]">الهاتف:</span>
            <span className="font-mono tabular-nums text-[#FAF5EC]" dir="ltr">
              {confirmedOrder.customer.phone}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8C9E94]">العنوان:</span>
            <span className="text-[#FAF5EC] text-left">
              {confirmedOrder.customer.city} — {confirmedOrder.customer.address}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1A2D23]">
            <span className="font-bold text-[#FAF5EC]">المجموع الإجمالي:</span>
            <span className="font-mono tabular-nums font-black text-base text-[#4ADE80]">
              {confirmedOrder.total} DH
            </span>
          </div>
        </div>

        {confirmedOrder.paymentMethod === 'bank_transfer' && bankSettings.rib && (
          <div className="bg-[#121A16] border border-[#D97706]/35 rounded-xl p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#F3BA63] flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" />
                بيانات التحويل البنكي ({bankSettings.bankName})
              </span>
              <button
                type="button"
                onClick={handleCopyRib}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FAF5EC] hover:text-[#F59E0B] cursor-pointer whitespace-nowrap"
              >
                {copiedRib ? <Check className="w-3.5 h-3.5 text-[#4ADE80]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedRib ? 'تم النسخ' : 'نسخ RIB'}
              </button>
            </div>
            <p className="font-mono tabular-nums text-[11px] text-[#FAF5EC] break-all" dir="ltr">
              {bankSettings.rib}
            </p>
            <p className="text-[11px] text-[#A89C89]">
              المرجو إرسال صورة وصل التحويل عبر واتساب مع رقم الطلب #{confirmedOrder.id}.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <a
            href={buildOrderWhatsAppUrl(confirmedOrder)}
            target="_blank"
            rel="noopener noreferrer"
            className="h-11 px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>تأكيد عبر واتساب</span>
          </a>

          {onTrackOrder && (
            <button
              type="button"
              onClick={() => onTrackOrder(confirmedOrder.id, confirmedOrder.customer.phone)}
              className="h-11 px-4 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Truck className="w-4 h-4 shrink-0" />
              <span>تتبع حالة الطلب</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 pt-1 text-xs">
          <button
            type="button"
            onClick={() => setConfirmedOrder(null)}
            className="text-[#A89C89] hover:text-[#FAF5EC] font-medium cursor-pointer"
          >
            إرسال طلب آخر لنفس المنتج
          </button>
          {onContinueShopping && (
            <button
              type="button"
              onClick={onContinueShopping}
              className="inline-flex items-center gap-1 text-[#F3BA63] hover:text-[#F59E0B] font-bold cursor-pointer"
            >
              <span>متابعة التسوق</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      id="direct-order-form"
      onSubmit={handleSubmit}
      noValidate
      className="bg-[#141E18] rounded-2xl border border-[#283B30] p-4 sm:p-5 space-y-4"
    >
      {/* Form Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#213128]">
        <div>
          <h2 className="text-base sm:text-lg font-black text-[#FAF5EC] font-['Cairo']">
            استمارة الطلب السريع
          </h2>
          <p className="text-xs text-[#A89C89] mt-0.5">
            {isMorocco
              ? isFreeShipping
                ? 'توصيل مجاني لجميع مدن المغرب والدفع عند الاستلام'
                : `التوصيل ${domesticFee} DH · مجاني ابتداءً من ${freeThreshold} DH`
              : `شحن دولي موحد ${internationalFee} DH`}
          </p>
        </div>

        <button
          type="button"
          onClick={handleToggleDestination}
          className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F3BA63] hover:text-[#FAF5EC] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Globe className="w-3.5 h-3.5 shrink-0" />
          <span>{isMorocco ? 'خارج المغرب؟' : 'داخل المغرب؟'}</span>
        </button>
      </div>

      {/* Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Full Name */}
        <div className="space-y-1">
          <label htmlFor="direct-order-name" className="text-xs font-bold text-[#E5DCce] flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-[#D97706]" />
            <span>الاسم الكامل</span>
          </label>
          <input
            id="direct-order-name"
            type="text"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (formErrors.fullName) setFormErrors((p) => ({ ...p, fullName: '' }));
            }}
            placeholder="مثال: محمد العلوي"
            autoComplete="name"
            className={`w-full h-11 px-3.5 rounded-xl bg-[#0D1410] text-sm text-[#FAF5EC] placeholder-[#6B7B72] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#D97706]/60 ${
              formErrors.fullName ? 'border-[#EF4444]' : 'border-[#2A3D32] focus:border-[#D97706]'
            }`}
          />
          {formErrors.fullName && (
            <p className="text-[11px] text-[#FCA5A5] flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{formErrors.fullName}</span>
            </p>
          )}
        </div>

        {/* Phone */}
        <div className="space-y-1">
          <label htmlFor="direct-order-phone" className="text-xs font-bold text-[#E5DCce] flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5 text-[#D97706]" />
            <span>رقم الهاتف</span>
          </label>
          <input
            id="direct-order-phone"
            type="tel"
            dir="ltr"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              if (formErrors.phone) setFormErrors((p) => ({ ...p, phone: '' }));
            }}
            placeholder={isMorocco ? '0612345678' : '+33612345678'}
            autoComplete="tel"
            className={`w-full h-11 px-3.5 rounded-xl bg-[#0D1410] text-sm text-[#FAF5EC] placeholder-[#6B7B72] font-mono text-right border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#D97706]/60 ${
              formErrors.phone ? 'border-[#EF4444]' : 'border-[#2A3D32] focus:border-[#D97706]'
            }`}
          />
          {formErrors.phone && (
            <p className="text-[11px] text-[#FCA5A5] flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{formErrors.phone}</span>
            </p>
          )}
        </div>

        {/* Country (International only) */}
        {!isMorocco && (
          <div className="sm:col-span-2 space-y-1">
            <label htmlFor="direct-order-country" className="text-xs font-bold text-[#E5DCce] flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>الدولة</span>
            </label>
            <input
              id="direct-order-country"
              type="text"
              value={country}
              onChange={(e) => {
                setCountry(e.target.value);
                if (formErrors.country) setFormErrors((p) => ({ ...p, country: '' }));
              }}
              placeholder="مثال: فرنسا، إسبانيا، بلجيكا..."
              className={`w-full h-11 px-3.5 rounded-xl bg-[#0D1410] text-sm text-[#FAF5EC] placeholder-[#6B7B72] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#D97706]/60 ${
                formErrors.country ? 'border-[#EF4444]' : 'border-[#2A3D32] focus:border-[#D97706]'
              }`}
            />
            {formErrors.country && (
              <p className="text-[11px] text-[#FCA5A5] flex items-center gap-1">
                <AlertCircle className="w-3 h-3 shrink-0" />
                <span>{formErrors.country}</span>
              </p>
            )}
          </div>
        )}

        {/* City */}
        <div className="sm:col-span-2 space-y-1.5">
          <label htmlFor="direct-order-city" className="text-xs font-bold text-[#E5DCce] flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#D97706]" />
            <span>المدينة</span>
          </label>
          <input
            id="direct-order-city"
            type="text"
            list="direct-order-cities-list"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              if (formErrors.city) setFormErrors((p) => ({ ...p, city: '' }));
            }}
            placeholder={isMorocco ? 'اختر مدينتك أو اكتبها' : 'اكتب اسم المدينة'}
            autoComplete="address-level2"
            className={`w-full h-11 px-3.5 rounded-xl bg-[#0D1410] text-sm text-[#FAF5EC] placeholder-[#6B7B72] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#D97706]/60 ${
              formErrors.city ? 'border-[#EF4444]' : 'border-[#2A3D32] focus:border-[#D97706]'
            }`}
          />
          {isMorocco && (
            <>
              <datalist id="direct-order-cities-list">
                {ALL_MOROCCAN_CITIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {POPULAR_CITIES.map((c) => {
                  const selected = city.trim() === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setCity(c);
                        if (formErrors.city) setFormErrors((p) => ({ ...p, city: '' }));
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        selected
                          ? 'bg-[#D97706] text-white'
                          : 'bg-[#0D1410] text-[#C4B8A6] hover:text-[#FAF5EC] border border-[#24372D] hover:border-[#D97706]/50'
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {formErrors.city && (
            <p className="text-[11px] text-[#FCA5A5] flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{formErrors.city}</span>
            </p>
          )}
        </div>

        {/* Address */}
        <div className="sm:col-span-2 space-y-1">
          <label htmlFor="direct-order-address" className="text-xs font-bold text-[#E5DCce] flex items-center gap-1.5">
            <Home className="w-3.5 h-3.5 text-[#D97706]" />
            <span>العنوان بالتفصيل</span>
          </label>
          <input
            id="direct-order-address"
            type="text"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              if (formErrors.address) setFormErrors((p) => ({ ...p, address: '' }));
            }}
            placeholder="الحي، الشارع، رقم المنزل أو الشقة"
            autoComplete="street-address"
            className={`w-full h-11 px-3.5 rounded-xl bg-[#0D1410] text-sm text-[#FAF5EC] placeholder-[#6B7B72] border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#D97706]/60 ${
              formErrors.address ? 'border-[#EF4444]' : 'border-[#2A3D32] focus:border-[#D97706]'
            }`}
          />
          {formErrors.address && (
            <p className="text-[11px] text-[#FCA5A5] flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{formErrors.address}</span>
            </p>
          )}
        </div>
      </div>

      {/* Payment Method (only shows segmented choice when more than 1 option applies) */}
      {isCodEligible && isBankTransferActive ? (
        <div className="space-y-1.5">
          <span className="text-xs font-bold text-[#E5DCce] block">طريقة الدفع:</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPaymentMethod('cod')}
              className={`h-10 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                paymentMethod === 'cod'
                  ? 'bg-[#1D3126] text-[#FAF5EC] border-[#D97706]'
                  : 'bg-[#0D1410] text-[#A89C89] border-[#24372D] hover:text-[#FAF5EC]'
              }`}
            >
              <Banknote className="w-4 h-4 text-[#4ADE80] shrink-0" />
              <span>الدفع عند الاستلام</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('bank_transfer')}
              className={`h-10 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                paymentMethod === 'bank_transfer'
                  ? 'bg-[#1D3126] text-[#FAF5EC] border-[#D97706]'
                  : 'bg-[#0D1410] text-[#A89C89] border-[#24372D] hover:text-[#FAF5EC]'
              }`}
            >
              <Building2 className="w-4 h-4 text-[#F3BA63] shrink-0" />
              <span>تحويل بنكي</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xs text-[#C4B8A6]">
          {isMorocco ? (
            <>
              <ShieldCheck className="w-4 h-4 text-[#4ADE80] shrink-0" />
              <span>الدفع نقداً عند الاستلام بعد معاينة الطرد.</span>
            </>
          ) : (
            <>
              <Globe className="w-4 h-4 text-[#60A5FA] shrink-0" />
              <span>
                {isBankTransferActive
                  ? 'الشحن الدولي يتم عبر التحويل البنكي أو واتساب.'
                  : 'للطلبات خارج المغرب يرجى تأكيد الطلب مباشرة عبر واتساب.'}
              </span>
            </>
          )}
        </div>
      )}

      {/* Compact Live Order Summary */}
      <div className="border-t border-[#213128] pt-3 space-y-1.5 text-xs sm:text-sm">
        <div className="flex items-center justify-between text-[#A89C89]">
          <span>
            ثمن المنتج ({quantity} × {product.price} DH)
          </span>
          <span className="font-mono tabular-nums text-[#FAF5EC] font-bold">{subtotal} DH</span>
        </div>
        <div className="flex items-center justify-between text-[#A89C89]">
          <span>التوصيل {isMorocco ? '(المغرب)' : '(دولي)'}</span>
          <span className={`font-mono tabular-nums font-bold ${shippingCost === 0 ? 'text-[#4ADE80]' : 'text-[#FAF5EC]'}`}>
            {shippingCost === 0 ? 'مجاني' : `${shippingCost} DH`}
          </span>
        </div>
        {isMorocco && !isFreeShipping && remainingForFreeShipping > 0 && (
          <p className="text-[11px] text-[#A89C89]">
            أضف {remainingForFreeShipping} DH للحصول على توصيل مجاني.
          </p>
        )}
        <div className="flex items-center justify-between pt-2 border-t border-[#213128]">
          <span className="font-black text-[#FAF5EC] text-sm sm:text-base">المجموع النهائي:</span>
          <span className="font-mono tabular-nums font-black text-lg sm:text-xl text-[#F59E0B]">
            {total} DH
          </span>
        </div>
      </div>

      {/* Server/Submit Error */}
      {submitError && (
        <div className="bg-[#251212] border border-[#EF4444]/40 rounded-xl p-3 text-xs text-[#FCA5A5] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
          <span>{submitError}</span>
        </div>
      )}

      {/* Primary CTA */}
      <button
        id="confirm-direct-order-btn"
        type="submit"
        disabled={isSubmitting}
        className="w-full h-12 px-5 rounded-xl bg-[#D97706] hover:bg-[#B45309] disabled:opacity-65 disabled:cursor-not-allowed text-white font-black text-sm sm:text-base flex items-center justify-center gap-2 transition-colors shadow-lg cursor-pointer"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            <span>جاري تسجيل طلبك...</span>
          </>
        ) : (
          <>
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span className="tabular-nums">تأكيد الطلب الآن ({total} DH)</span>
          </>
        )}
      </button>

      {/* Secondary Quiet Options: Add to Cart (multi-product) & WhatsApp */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
        <button
          id="add-to-cart-action-btn"
          type="button"
          onClick={handleSecondaryAddToCart}
          className={`h-10 px-3.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
            addedToCart
              ? 'bg-[#153022] text-[#4ADE80] border-[#22C55E]/40'
              : 'bg-transparent text-[#C4B8A6] hover:text-[#FAF5EC] border-[#2A3D32] hover:border-[#D97706]/50'
          }`}
          title="أضف للسلة إذا كنت تريد شراء أكثر من منتج"
        >
          {addedToCart ? (
            <>
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>تمت الإضافة للسلة ({quantity})</span>
            </>
          ) : (
            <>
              <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
              <span>أضف للسلة (لشراء أكثر من منتج)</span>
            </>
          )}
        </button>

        <a
          href={buildProductWhatsAppUrl()}
          target="_blank"
          rel="noopener noreferrer"
          className="h-10 px-3.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 bg-[#15803D] hover:bg-[#166534] text-white border border-[#22C55E]/30 transition-colors whitespace-nowrap"
        >
          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
          <span>طلب عبر واتساب</span>
        </a>
      </div>
    </form>
  );
};
