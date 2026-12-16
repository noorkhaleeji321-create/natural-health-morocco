import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RotateCcw,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';

export type PolicySectionId =
  | 'business-info'
  | 'terms'
  | 'privacy'
  | 'refund'
  | 'shipping'
  | 'contact';

interface LegalPoliciesPageProps {
  initialSection?: PolicySectionId | null;
  onNavigate?: (
    page: 'home' | 'products' | 'cart' | 'order-tracking' | 'policy'
  ) => void;
}

const SECTION_NAV: Array<{
  id: PolicySectionId;
  label: string;
  enLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'business-info', label: 'معلومات النشاط التجاري ومن نحن', enLabel: 'Business Info & About', icon: Building2 },
  { id: 'terms', label: 'الشروط والأحكام', enLabel: 'Terms & Conditions', icon: FileText },
  { id: 'privacy', label: 'سياسة الخصوصية', enLabel: 'Privacy Policy', icon: ShieldCheck },
  { id: 'refund', label: 'الاسترجاع والاستبدال والاسترداد', enLabel: 'Refund & Return Policy', icon: RotateCcw },
  { id: 'shipping', label: 'سياسة التوصيل والشحن', enLabel: 'Shipping & Delivery', icon: Truck },
  { id: 'contact', label: 'اتصل بنا', enLabel: 'Contact Us', icon: Phone },
];

export const LegalPoliciesPage: React.FC<LegalPoliciesPageProps> = ({
  initialSection,
  onNavigate,
}) => {
  const { storeSettings, bankSettings } = useStore();
  const [activeTab, setActiveTab] = useState<PolicySectionId>(initialSection || 'business-info');

  const scrollWithHeaderOffset = (el: HTMLElement) => {
    const header = document.querySelector('header');
    const headerHeight = header ? header.getBoundingClientRect().height : 180;
    const top = el.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };

  useEffect(() => {
    if (initialSection) {
      setActiveTab(initialSection);
      const timer = window.setTimeout(() => {
        const el = document.getElementById(`policy-${initialSection}`);
        if (el) scrollWithHeaderOffset(el);
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [initialSection]);

  const storeName = (storeSettings.storeName || 'Natural Health Morocco').trim();
  const supportEmail = (storeSettings.email || 'aiwebcraft6@gmail.com').trim();
  const supportPhone = (storeSettings.phone || '+212775044615').trim();
  const cleanWhatsapp = (storeSettings.whatsapp || supportPhone).replace(/[^0-9]/g, '');
  const address = (storeSettings.address || 'المملكة المغربية').trim();
  const city = (storeSettings.city || 'المملكة المغربية').trim();
  const openingHours = (storeSettings.openingHours || 'يومياً من 09:00 صباحاً حتى 22:00 مساءً').trim();
  const shippingFee = typeof storeSettings.shippingFee === 'number' ? storeSettings.shippingFee : 35;
  const internationalShippingFee =
    typeof storeSettings.internationalShippingFee === 'number'
      ? storeSettings.internationalShippingFee
      : 200;
  const freeShippingThreshold =
    typeof storeSettings.freeShippingThreshold === 'number' ? storeSettings.freeShippingThreshold : 350;
  const settlementCurrency = bankSettings.paypalSettlementCurrency === 'EUR' ? 'EUR' : 'USD';

  const scrollToSection = (id: PolicySectionId) => {
    setActiveTab(id);
    const el = document.getElementById(`policy-${id}`);
    if (el) {
      scrollWithHeaderOffset(el);
    }
  };

  return (
    <div id="terms-policy" className="min-h-screen bg-[#080C0A] text-[#FAF7F0] py-8 sm:py-12">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Top Back & Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#1D2B22]">
          <div>
            <button
              type="button"
              onClick={() => onNavigate?.('home')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F3BA63] hover:text-white mb-3 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة إلى الرئيسية</span>
            </button>
            <h1 className="text-2xl sm:text-3xl font-black font-['Cairo'] text-white">
              السياسات القانونية ومعلومات النشاط التجاري
            </h1>
            <p className="text-xs sm:text-sm text-[#A89C89] mt-1">
              Legal Policies, Terms &amp; Conditions, Shipping, Refunds &amp; Business Information — {storeName}
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs bg-[#101713] border border-[#24362B] px-3.5 py-2.5 rounded-xl text-[#86EFAC] shrink-0">
            <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0" />
            <span>متجر إلكتروني موثق • المملكة المغربية</span>
          </div>
        </div>

        {/* Sticky Section Navigation Tabs */}
        <div className="flex flex-wrap gap-2">
          {SECTION_NAV.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                  isActive
                    ? 'bg-[#D97706] text-white border-[#F59E0B] shadow-md'
                    : 'bg-[#101713] text-[#D0C5B4] border-[#223228] hover:border-[#D97706]/60 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* 1. Business Information & About Us */}
        <section
          id="policy-business-info"
          className="bg-[#101713] border border-[#24352B] rounded-3xl p-6 sm:p-8 space-y-5 scroll-mt-52 lg:scroll-mt-60"
        >
          <div className="flex items-center gap-3 pb-4 border-b border-[#1E2E24]">
            <div className="w-11 h-11 rounded-2xl bg-[#D97706]/15 border border-[#D97706]/40 text-[#F3BA63] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black font-['Cairo'] text-white">
                1. معلومات النشاط التجاري ومن نحن (Business Information &amp; About Us)
              </h2>
              <p className="text-xs text-[#A89C89]">بيانات التعريف الرسمية للمتجر ونشاطه التجاري</p>
            </div>
          </div>

          <p className="text-sm text-[#D6CBB9] leading-relaxed">
            <strong>Natural Health Morocco ({storeName})</strong> هو متجر إلكتروني مغربي متخصص في بيع المنتجات الطبيعية الأصيلة، الأعشاب الطبية، العسل الحر، الزيوت النباتية المعصورة على البارد، والخلطات التقليدية ومستحضرات العناية الطبيعية 100%، مع توفير خدمة التوصيل المباشر إلى جميع مدن المملكة المغربية.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs sm:text-sm">
            <div className="bg-[#0B110E] border border-[#1E2D24] rounded-2xl p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <Globe className="w-4 h-4 text-[#F3BA63] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[#94A3B8] block text-[11px]">الاسم التجاري والموقع الرسمي (Trade Name &amp; Domain):</span>
                  <strong className="text-white">{storeName} — Natural Health Morocco</strong>
                  <span className="block font-mono text-[11px] text-[#93C5FD]" dir="ltr">
                    https://www.natural-health-morocco.online
                  </span>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#F3BA63] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[#94A3B8] block text-[11px]">بلد النشاط والعنوان (Registered Country &amp; Address):</span>
                  <strong className="text-white">المملكة المغربية (Morocco) — {address}</strong>
                  <span className="block text-[11px] text-[#B5A896]">{city}</span>
                </div>
              </div>
            </div>

            <div className="bg-[#0B110E] border border-[#1E2D24] rounded-2xl p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-[#F3BA63] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[#94A3B8] block text-[11px]">البريد الإلكتروني الرسمي لخدمة الزبائن (Support Email):</span>
                  <a href={`mailto:${supportEmail}`} className="font-mono text-white hover:text-[#F3BA63] underline" dir="ltr">
                    {supportEmail}
                  </a>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Phone className="w-4 h-4 text-[#F3BA63] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[#94A3B8] block text-[11px]">الهاتف والواتساب (Phone &amp; WhatsApp):</span>
                  <span className="font-mono text-white" dir="ltr">{supportPhone}</span>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-[#F3BA63] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[#94A3B8] block text-[11px]">ساعات العمل والدعم (Business Hours):</span>
                  <strong className="text-white">{openingHours}</strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Terms & Conditions */}
        <section
          id="policy-terms"
          className="bg-[#101713] border border-[#24352B] rounded-3xl p-6 sm:p-8 space-y-4 scroll-mt-52 lg:scroll-mt-60"
        >
          <div className="flex items-center gap-3 pb-4 border-b border-[#1E2E24]">
            <div className="w-11 h-11 rounded-2xl bg-[#3B82F6]/15 border border-[#3B82F6]/40 text-[#93C5FD] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black font-['Cairo'] text-white">
                2. الشروط والأحكام (Terms &amp; Conditions)
              </h2>
              <p className="text-xs text-[#A89C89]">أحكام استخدام المتجر وإتمام الطلبات والدفع الإلكتروني</p>
            </div>
          </div>

          <div className="space-y-4 text-xs sm:text-sm text-[#C8BCAB] leading-relaxed">
            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">1. القبول والالتزام بالشروط:</h3>
              <p>
                باستخدامك لموقع <strong className="text-white">natural-health-morocco.online</strong> أو تقديم طلب شراء عبره، فإنك تقر بأهليتك القانونية للتعاقد وموافقتك الكاملة على هذه الشروط والأحكام وسياسات الشحن والاسترجاع والخصوصية المعتمدة في المتجر.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">2. وصف المنتجات وإخلاء المسؤولية الصحية:</h3>
              <p>
                نلتزم بتقديم أوصاف دقيقة وواضحة لجميع المنتجات الطبيعية، الأعشاب، الزيوت، ومستحضرات العناية. المنتجات المعروضة هي منتجات طبيعية وعشبية وتجميلية للاستعمال اليومي العام ولا يُقصد بها أن تكون بديلاً عن التشخيص الطبي أو الأدوية الموصوفة من طرف الطبيب المختص.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">3. الأسعار، العملة، وتسوية الدفع عبر PayPal:</h3>
              <ul className="list-disc list-inside space-y-1">
                <li>تُعرض جميع أسعار المنتجات وتكاليف التوصيل بالدرهم المغربي (<strong className="text-white">MAD / DH</strong>).</li>
                <li>تتوفر في المتجر وسائل الدفع المفعلة في صفحة الدفع: <strong className="text-white">الدفع نقداً عند الاستلام (COD — متاح داخل المغرب فقط)</strong>، التحويل البنكي المباشر، و<strong className="text-white">الدفع الإلكتروني الآمن عبر PayPal</strong> (داخل وخارج المغرب).</li>
                <li>عند اختيار الدفع عبر PayPal، يتم تحويل المبلغ الإجمالي بالدرهم المغربي إلى عملة التسوية المعتمدة (<strong className="text-white">{settlementCurrency}</strong>) وفق سعر الصرف الموضح بشفافية تامة للزبون في صفحة مراجعة الدفع قبل تأكيد الخصم.</li>
              </ul>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">4. تأكيد الطلبات والإلغاء:</h3>
              <p>
                يتم تأكيد الطلبات فور إتمام الدفع عبر PayPal أو بعد مراجعة طلبات الدفع عند الاستلام/التحويل البنكي. يحق للزبون طلب تعديل أو إلغاء طلبه قبل شحن الطرد، كما يحتفظ المتجر بحق إلغاء أي طلب مع إرجاع المبلغ المدفوع بالكامل في حال نفاد المخزون أو وجود خطأ تقني واضح في التسعير.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">5. الملكية الفكرية والقانون الواجب التطبيق:</h3>
              <p>
                جميع النصوص والصور والشعارات والعلامة التجارية الخاصة بـ {storeName} محمية بحقوق الملكية الفكرية. تخضع هذه الشروط والأحكام وتُفسّر وفق القوانين المعمول بها في <strong className="text-white">المملكة المغربية</strong>.
              </p>
            </div>
          </div>
        </section>

        {/* 3. Privacy Policy */}
        <section
          id="policy-privacy"
          className="bg-[#101713] border border-[#24352B] rounded-3xl p-6 sm:p-8 space-y-4 scroll-mt-52 lg:scroll-mt-60"
        >
          <div className="flex items-center gap-3 pb-4 border-b border-[#1E2E24]">
            <div className="w-11 h-11 rounded-2xl bg-[#10B981]/15 border border-[#10B981]/40 text-[#6EE7B7] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black font-['Cairo'] text-white">
                3. سياسة الخصوصية وحماية المعطيات (Privacy Policy)
              </h2>
              <p className="text-xs text-[#A89C89]">توافق تام مع القانون المغربي 09-08 ومعايير أمان المدفوعات PCI-DSS</p>
            </div>
          </div>

          <div className="space-y-4 text-xs sm:text-sm text-[#C8BCAB] leading-relaxed">
            <div className="bg-[#15201A] p-4 rounded-2xl border border-[#273B30]">
              <p className="font-bold text-white mb-1 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                <span>حماية بيانات الدفع الإلكتروني (PayPal &amp; YouCan Pay Cards):</span>
              </p>
              <p className="text-[#B5A896]">
                تتم جميع عمليات الدفع الإلكتروني عبر خوادم <strong className="text-white">PayPal</strong> و<strong className="text-white">YouCan Pay</strong> المشفّرة والمعتمدة وفق معايير الأمان العالمية <strong className="text-white">PCI-DSS</strong> وحماية <strong className="text-white">3D Secure</strong>. لا يجمع متجرنا ولا يطّلع ولا يخزّن نهائياً أرقام بطاقاتكم البنكية أو رموز الأمان CVV أو كلمات مرور حساباتكم.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">1. البيانات التي نجمعها وسبب جمعها:</h3>
              <p>
                نجمع فقط البيانات اللازمة لتنفيذ طلبيتك وخدمتك: الاسم الكامل، رقم الهاتف، البريد الإلكتروني (اختياري للتواصل وتأكيدات الدفع)، والمدينة وعنوان التوصيل، بالإضافة إلى مرجع عملية الدفع (Order ID / PayPal Transaction ID) لتوثيق الطلب وتتبع الشحنة.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">2. مشاركة البيانات مع الأطراف الضرورية فقط:</h3>
              <p>
                نتعهد بعدم بيع أو تأجير أو مشاركة بياناتكم الشخصية لأغراض إعلانية مع أي طرف ثالث. تُشارك فقط المعلومات الضرورية مع شركة التوصيل المعتمدة لتسليم الطرد، ومع بوابة الدفع <strong className="text-white">PayPal</strong> لإتمام والتحقق من معاملات الدفع الإلكتروني وحماية المشتري.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">3. ملفات التخزين المحلي (Local Storage &amp; Essential Cookies):</h3>
              <p>
                يستخدم الموقع التخزين المحلي الضروري تقنياً لحفظ سلة مشترياتك وتسهيل تصفح المتجر، دون تتبع إعلاني تدخلي.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">4. حقوقك (القانون المغربي 09-08):</h3>
              <p>
                يحق لك في أي وقت طلب الاطلاع على بياناتك أو تصحيحها أو حذفها بمراسلتنا على البريد الرسمي{' '}
                <a href={`mailto:${supportEmail}`} className="text-white underline font-mono" dir="ltr">
                  {supportEmail}
                </a>{' '}
                أو عبر الواتساب.
              </p>
            </div>
          </div>
        </section>

        {/* 4. Return, Exchange & Refund Policy */}
        <section
          id="policy-refund"
          className="bg-[#101713] border border-[#24352B] rounded-3xl p-6 sm:p-8 space-y-4 scroll-mt-52 lg:scroll-mt-60"
        >
          <div className="flex items-center gap-3 pb-4 border-b border-[#1E2E24]">
            <div className="w-11 h-11 rounded-2xl bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#FBBF24] flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black font-['Cairo'] text-white">
                4. سياسة الاسترجاع والاستبدال واسترداد الأموال (Return &amp; Refund Policy)
              </h2>
              <p className="text-xs text-[#A89C89]">ضمان واضح لاسترجاع المنتجات واسترداد المبالغ عبر PayPal وطرق الدفع الأخرى</p>
            </div>
          </div>

          <div className="space-y-4 text-xs sm:text-sm text-[#C8BCAB] leading-relaxed">
            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">1. مهلة الاسترجاع والاستبدال:</h3>
              <p>
                نمنح زبناءنا مهلة <strong className="text-white">7 أيام</strong> من تاريخ استلام الطلب لطلب استرجاع أو استبدال أي منتج في حال وجود عيب، تلف أثناء الشحن، أو عدم مطابقة الطلب.
              </p>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">2. شروط قبول الاسترجاع:</h3>
              <ul className="list-disc list-inside space-y-1">
                <li>أن يكون المنتج في عبوته الأصلية المغلقة وغير مفتوح أو مستهلك (للحفاظ على سلامة وجودة المنتجات الطبيعية والغذائية ومستحضرات العناية).</li>
                <li>يُستثنى من شرط الغلق المنتجات التي وصلت تالفة، مكسورة، أو خاطئة حيث يتحمل المتجر كامل المسؤولية.</li>
                <li>تقديم رقم الطلب (<span className="font-mono text-white">SAID-...</span>) ورقم الهاتف المسجل.</li>
              </ul>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">3. آلية ومدة استرداد الأموال (بما فيها PayPal):</h3>
              <div className="bg-[#111D2B]/70 border border-[#2563EB]/30 rounded-2xl p-4 space-y-2">
                <p className="font-bold text-[#93C5FD] flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#60A5FA]" />
                  <span>استرداد المدفوعات الإلكترونية عبر PayPal:</span>
                </p>
                <p>
                  في حال الدفع عبر <strong className="text-white">PayPal</strong>، يتم إصدار الاسترداد (Refund) مباشرة إلى <strong className="text-white">نفس حساب PayPal أو وسيلة الدفع الأصلية</strong> خلال 24 إلى 48 ساعة عمل من الموافقة على الطلب أو استلام المرتجع، ويظهر الرصيد عادة في حساب الزبون خلال <strong className="text-white">3 إلى 7 أيام عمل</strong> حسب معالجة PayPal والبنك المصدر للبطاقة.
                </p>
                <p className="text-[#94A3B8]">
                  بالنسبة لطلبات الدفع عند الاستلام أو التحويل البنكي، يتم رد المبلغ عبر التحويل البنكي المباشر أو نقداً خلال 24 إلى 48 ساعة عمل.
                </p>
              </div>
            </div>

            <div>
              <h3 className="font-bold text-[#F3BA63] mb-1">4. مصاريف الشحن عند الاسترجاع:</h3>
              <p>
                إذا كان سبب الاسترجاع عيباً في المنتج أو خطأ من المتجر، يتحمل المتجر <strong className="text-[#10B981]">100% من مصاريف الشحن</strong>. أما إذا كان الاسترجاع برغبة شخصية للزبون في منتج سليم ومطابق، فيتحمل الزبون مصاريف الإرجاع فقط.
              </p>
            </div>
          </div>
        </section>

        {/* 5. Shipping & Delivery Policy */}
        <section
          id="policy-shipping"
          className="bg-[#101713] border border-[#24352B] rounded-3xl p-6 sm:p-8 space-y-4 scroll-mt-52 lg:scroll-mt-60"
        >
          <div className="flex items-center gap-3 pb-4 border-b border-[#1E2E24]">
            <div className="w-11 h-11 rounded-2xl bg-[#10B981]/15 border border-[#10B981]/40 text-[#34D399] flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black font-['Cairo'] text-white">
                5. سياسة التوصيل والشحن (Shipping &amp; Delivery Policy)
              </h2>
              <p className="text-xs text-[#A89C89]">مدة التجهيز، مناطق التغطية، ورسوم التوصيل الشفافة</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="bg-[#0B110E] border border-[#1E2D24] rounded-2xl p-4 space-y-1">
              <span className="text-[#94A3B8] block">الشحن داخل المغرب 🇲🇦</span>
              <strong className="text-sm text-[#F3BA63] block">{shippingFee} درهم فقط</strong>
              <p className="text-[#6EE7B7] font-bold">
                مجاني للطلبات التي تتجاوز {freeShippingThreshold} درهم
              </p>
              <p className="text-[#A89C89]">الدفع عند الاستلام (COD) وPayPal والتحويل البنكي.</p>
            </div>
            <div className="bg-[#0B110E] border border-[#1E2D24] rounded-2xl p-4 space-y-1">
              <span className="text-[#94A3B8] block">الشحن الدولي خارج المغرب 🌍</span>
              <strong className="text-sm text-[#60A5FA] block">{internationalShippingFee} درهم (رسوم موحدة)</strong>
              <p className="text-[#CBD5E1]">التوصيل الدولي متاح عبر الدفع الإلكتروني PayPal.</p>
              <p className="text-[#A89C89]">الدفع عند الاستلام متاح داخل المغرب فقط.</p>
            </div>
            <div className="bg-[#0B110E] border border-[#1E2D24] rounded-2xl p-4 space-y-1">
              <span className="text-[#94A3B8] block">مدة التجهيز والتوصيل</span>
              <strong className="text-sm text-white block">24 – 72 ساعة داخل المغرب</strong>
              <p className="text-[#A89C89]">تجهيز خلال 24 ساعة عمل، والتوصيل الدولي خلال 5 إلى 12 يوم عمل حسب الوجهة.</p>
            </div>
          </div>

          <div className="space-y-3 text-xs sm:text-sm text-[#C8BCAB] leading-relaxed">
            <p>
              يتم إشعار الزبون برقم الطلب فور إتمام الشراء، ويمكن متابعة حالة التجهيز والشحن في أي وقت عبر صفحة{' '}
              <button
                type="button"
                onClick={() => onNavigate?.('order-tracking')}
                className="text-[#34D399] underline font-bold cursor-pointer"
              >
                تتبع الطلبية المباشر
              </button>
              . في حالة تأخر الشحنة عن 5 أيام عمل أو تعذر التسليم، يتواصل فريق الدعم فوراً لتعويض الطلب أو إعادة إرساله أو إرجاع المبلغ بالكامل.
            </p>
          </div>
        </section>

        {/* 6. Contact Us */}
        <section
          id="policy-contact"
          className="bg-[#101713] border border-[#24352B] rounded-3xl p-6 sm:p-8 space-y-5 scroll-mt-52 lg:scroll-mt-60"
        >
          <div className="flex items-center gap-3 pb-4 border-b border-[#1E2E24]">
            <div className="w-11 h-11 rounded-2xl bg-[#D97706]/15 border border-[#D97706]/40 text-[#F3BA63] flex items-center justify-center shrink-0">
              <Phone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black font-['Cairo'] text-white">
                6. اتصل بنا وخدمة الزبائن (Contact Us)
              </h2>
              <p className="text-xs text-[#A89C89]">قنوات تواصل مباشرة لمتابعة الطلبات، الاسترجاع، أو الدعم التقني</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <a
              href={`mailto:${supportEmail}`}
              className="p-4 rounded-2xl bg-[#0B110E] border border-[#223228] hover:border-[#D97706] transition-all flex items-center gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-[#D97706]/20 text-[#F3BA63] flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[#94A3B8] block text-[11px]">البريد الإلكتروني الرسمي</span>
                <strong className="text-white font-mono truncate block" dir="ltr">
                  {supportEmail}
                </strong>
              </div>
            </a>

            <a
              href={`tel:${supportPhone}`}
              className="p-4 rounded-2xl bg-[#0B110E] border border-[#223228] hover:border-[#D97706] transition-all flex items-center gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-[#D97706]/20 text-[#F3BA63] flex items-center justify-center shrink-0">
                <Phone className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[#94A3B8] block text-[11px]">الهاتف المباشر</span>
                <strong className="text-white font-mono" dir="ltr">
                  {supportPhone}
                </strong>
              </div>
            </a>

            <a
              href={`https://wa.me/${cleanWhatsapp}?text=${encodeURIComponent(`السلام عليكم، أود التواصل مع خدمة زبائن ${storeName}.`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="p-4 rounded-2xl bg-[#112219] border border-[#25D366]/40 hover:border-[#25D366] transition-all flex items-center gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-[#25D366] text-black flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5 fill-current" />
              </div>
              <div>
                <span className="text-[#86EFAC] block text-[11px]">واتساب خدمة الزبائن</span>
                <strong className="text-white font-mono" dir="ltr">
                  +{cleanWhatsapp}
                </strong>
              </div>
            </a>
          </div>
        </section>
      </div>
    </div>
  );
};
