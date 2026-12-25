import React, { useState } from 'react';
import { ShoppingBag, ShoppingCart, Star, Check, Sparkles, Eye, MessageCircle, Package } from 'lucide-react';
import { Product } from '../types';
import { storeInfo } from '../data/storeData';
import { formatThumbUrl, handleImageError } from '../lib/utils';

interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product) => void;
  onViewDetails?: (product: Product) => void;
  priority?: boolean;
  eager?: boolean;
  lowPriority?: boolean;
  whatsappNumber?: string;
}

// Helper function to extract first two words of description followed by dots
const getShortDescription = (desc?: string) => {
  if (!desc) return '';
  const words = desc.trim().split(/\s+/);
  if (words.length <= 2) return desc;
  return `${words[0]} ${words[1]} ...`;
};

export const ProductCard: React.FC<ProductCardProps> = React.memo(({
  product,
  onAddToCart,
  onViewDetails,
  priority = false,
  eager = false,
  lowPriority = false,
  whatsappNumber,
}) => {
  const [added, setAdded] = useState(false);
  const formattedImgUrl = formatThumbUrl(product.image, 420, 72);

  const handleAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    onAddToCart(product);
    setAdded(true);
    setTimeout(() => {
      setAdded(false);
    }, 1800);
  };

  const handleOrderNow = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onViewDetails) {
      onViewDetails(product);
    } else {
      handleAdd(e);
    }
  };

  const handleWhatsAppOrder = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rawPhone = whatsappNumber || storeInfo.whatsapp || storeInfo.phone || '+212661234567';
    const cleanPhone = rawPhone.replace(/[^0-9]/g, '');
    const message = `السلام عليكم ورحمة الله، أود طلب هذا المنتج من عِطارة عند سعيد:
🌿 المنتج: ${product.name}
💰 السعر: ${product.price} درهم (${product.unit})
المرجو تأكيد توفر الطلب وتفاصيل التوصيل. شكراً جزيلاً!`;
    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleCardClick = () => {
    if (onViewDetails) {
      onViewDetails(product);
    }
  };

  const shortDesc = getShortDescription(product.description);
  const currentPriceNum = Number(product.price) || 0;
  const oldPriceNum = Number(product.oldPrice) || 0;
  const hasOldPrice = oldPriceNum > currentPriceNum;
  const discountPercent = hasOldPrice
    ? Math.round(((oldPriceNum - currentPriceNum) / oldPriceNum) * 100)
    : 0;

  return (
    <div
      onClick={handleCardClick}
      className="group relative bg-[#121A16] rounded-xl sm:rounded-2xl border border-[#223128] shadow-sm hover:shadow-2xl hover:border-[#D97706]/70 transition-all duration-300 flex flex-col justify-between overflow-hidden hover:-translate-y-1 cursor-pointer h-full"
    >
      {/* Product Image Container */}
      <div className="relative aspect-square w-full overflow-hidden bg-[#121A16] shrink-0">
        {formattedImgUrl ? (
          <img
            src={formattedImgUrl}
            alt={product.name}
            width={400}
            height={400}
            className="w-full h-full object-cover object-center group-hover:scale-108 transition-transform duration-500 ease-out"
            loading={priority || eager ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : lowPriority ? 'low' : eager ? 'auto' : 'low'}
            decoding={priority ? 'sync' : 'async'}
            onError={handleImageError}
          />
        ) : null}
        <div
          className={`prod-fallback w-full h-full flex-col items-center justify-center bg-[#0C120F] text-[#8A9B90] ${
            formattedImgUrl ? 'hidden' : 'flex'
          }`}
        >
          <Package className="w-10 h-10 text-[#D97706]/60 mb-1" />
          <span className="text-[10px] text-[#A89C89] px-2 text-center truncate w-full">{product.name}</span>
        </div>

        {/* Hover overlay hint */}
        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
          <span className="hidden sm:inline-flex items-center gap-1.5 bg-[#0D1511]/95 text-[#F3BA63] text-xs font-bold px-3 py-1.5 rounded-full border border-[#D97706]/40 shadow-lg">
            <Eye className="w-3.5 h-3.5" />
            عرض تفاصيل المنتج
          </span>
        </div>

        {/* Badges Overlay */}
        <div className="absolute top-1.5 right-1.5 sm:top-2.5 sm:right-2.5 flex flex-col gap-1 z-10">
          {product.isBestSeller && (
            <span className="inline-flex items-center gap-0.5 sm:gap-1 bg-[#D97706] text-white text-[8.5px] sm:text-[11px] font-bold px-1.5 sm:px-2.5 py-0.5 rounded-full shadow-md border border-[#F59E0B]/30">
              <Sparkles className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
              الأكثر طلباً
            </span>
          )}
          {product.isNew && (
            <span className="inline-flex items-center gap-0.5 sm:gap-1 bg-[#1E3328] text-[#F3BA63] text-[8.5px] sm:text-[11px] font-bold px-1.5 sm:px-2.5 py-0.5 rounded-full shadow-md border border-[#D97706]/30">
              جديد
            </span>
          )}
        </div>

        {/* Discount Badge Overlay */}
        {hasOldPrice && discountPercent > 0 && (
          <div className="absolute top-1.5 left-1.5 sm:top-2.5 sm:left-2.5 z-10">
            <span
              className="inline-flex items-center bg-[#DC2626] text-white text-[9px] sm:text-[11px] font-black px-1.5 sm:px-2 py-0.5 rounded-full shadow-md font-mono"
              dir="ltr"
            >
              -{discountPercent}%
            </span>
          </div>
        )}

        {/* Category Pill */}
        <div className="absolute bottom-1.5 right-1.5 sm:bottom-2.5 sm:right-2.5 z-10">
          <span className="bg-black/90 text-[#FAF5EC] text-[8.5px] sm:text-[10.5px] px-1.5 sm:px-2 py-0.5 rounded-md font-medium border border-white/10">
            {product.category}
          </span>
        </div>
      </div>

      {/* Product Details */}
      <div className="p-2 sm:p-3.5 md:p-4 flex-1 flex flex-col justify-between">
        <div>
          {/* Rating & Stock status header */}
          <div className="flex items-center justify-between text-[10px] sm:text-xs text-[#A39683] h-4 mb-1 gap-1">
            <div className="flex items-center gap-1 min-w-0">
              <span
                className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full inline-block shrink-0 ${
                  product.inStock
                    ? 'bg-[#22C55E] shadow-[0_0_4px_#22c55e]'
                    : 'bg-[#EF4444] shadow-[0_0_4px_#ef4444]'
                }`}
              />
              <span
                className={`text-[9px] sm:text-[11px] font-medium truncate ${
                  product.inStock ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'
                }`}
              >
                {product.inStock ? 'متوفر' : 'غير متوفر'}
              </span>
            </div>
            
            <div className="flex items-center gap-0.5 text-[#F59E0B] font-bold shrink-0 text-[10px] sm:text-xs">
              <Star className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 fill-current" />
              <span>{product.rating}</span>
            </div>
          </div>

          {/* Product Title */}
          <h3 className="font-bold text-[11.5px] sm:text-base text-[#FAF5EC] group-hover:text-[#F59E0B] transition-colors leading-[14px] sm:leading-snug line-clamp-2 min-h-[28px] sm:min-h-[2.75rem]">
            {product.name}
          </h3>

          {/* Shortened Product Description (أول كلمتين متبوعة بـ نقاط ...) */}
          <p className="text-[10px] sm:text-xs leading-4 sm:leading-5 h-4 sm:h-5 text-[#A89C89] mt-1 font-medium text-right truncate" dir="rtl">
            {shortDesc || '\u00A0'}
          </p>
        </div>

        {/* Price, Unit & Action */}
        <div className="pt-1.5 sm:pt-2.5 mt-1.5 sm:mt-2.5 border-t border-[#202D25] space-y-1.5 sm:space-y-2.5">
          <div className="flex items-center justify-between gap-1 h-6 sm:h-7 overflow-hidden">
            <div className="flex items-baseline gap-1 min-w-0 whitespace-nowrap">
              <div className="flex items-baseline gap-0.5">
                <span className="text-sm sm:text-xl font-black text-[#FAF5EC] font-['Cairo']">
                  {product.price}
                </span>
                <span className="text-[9px] sm:text-xs font-bold text-[#F59E0B]">DH</span>
              </div>
              {hasOldPrice && (
                <span
                  className="text-[9px] sm:text-xs text-[#8E8272] line-through font-mono decoration-[#EF4444]/70"
                  aria-label={`السعر القديم ${oldPriceNum} درهم`}
                >
                  {oldPriceNum} DH
                </span>
              )}
            </div>
            <span className="text-[8.5px] sm:text-[10px] text-[#A89C89] font-medium bg-[#1A2520] border border-[#28392F] px-1 py-0.5 rounded-xs sm:rounded-sm max-w-[44%] truncate shrink-0">
              {product.unit}
            </span>
          </div>

          {/* Action Buttons: Primary Order Now & WhatsApp + subtle secondary Add to Cart */}
          {product.inStock ? (
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                {/* Primary Direct Order Button */}
                <button
                  type="button"
                  onClick={handleOrderNow}
                  className="h-9 sm:h-10 px-1.5 sm:px-2 rounded-lg sm:rounded-xl font-bold text-[10.5px] sm:text-xs flex items-center justify-center gap-1 bg-[#B45309] hover:bg-[#92400E] text-white transition-all active:scale-95 shadow-md hover:shadow-lg cursor-pointer whitespace-nowrap"
                  aria-label={`اطلب ${product.name} الآن`}
                  title="إدخال معلومات الطلب مباشرة"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-white shrink-0" />
                  <span className="truncate">اطلب الآن</span>
                </button>

                {/* WhatsApp Order Button */}
                <button
                  type="button"
                  onClick={handleWhatsAppOrder}
                  className="h-9 sm:h-10 px-1.5 sm:px-2 rounded-lg sm:rounded-xl font-bold text-[10.5px] sm:text-xs flex items-center justify-center gap-1 bg-[#15803D] hover:bg-[#166534] text-white shadow-md border border-[#22C55E]/30 hover:border-[#22C55E]/60 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                  aria-label={`طلب ${product.name} عبر الواتساب`}
                  title="طلب فوري عبر الواتساب"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-white shrink-0" />
                  <span className="truncate">واتساب</span>
                </button>
              </div>

              {/* Quiet Secondary Add to Cart Button (for multi-product orders) */}
              <button
                type="button"
                onClick={handleAdd}
                className={`w-full h-7 px-2 rounded-lg text-[10px] sm:text-[11px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  added
                    ? 'bg-[#12261B] text-[#4ADE80]'
                    : 'bg-transparent text-[#A89C89] hover:text-[#F3BA63] hover:bg-[#18241E]'
                }`}
                aria-label={`أضف ${product.name} إلى السلة`}
                title="إضافة للسلة لشراء أكثر من منتج"
              >
                {added ? (
                  <>
                    <Check className="w-3 h-3 shrink-0" />
                    <span className="truncate">تمت الإضافة للسلة</span>
                  </>
                ) : (
                  <>
                    <ShoppingCart className="w-3 h-3 shrink-0" />
                    <span className="truncate">أضف للسلة</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
              <button
                disabled
                onClick={(e) => e.stopPropagation()}
                className="h-9 sm:h-10 px-1.5 rounded-lg sm:rounded-xl font-bold text-[10px] sm:text-xs flex items-center justify-center gap-1 bg-[#231A1A] text-[#A89C89] border border-[#3E2525] cursor-not-allowed opacity-75"
                aria-label={`${product.name} غير متوفر`}
              >
                <span className="truncate">غير متوفر</span>
              </button>
              <button
                type="button"
                onClick={handleWhatsAppOrder}
                className="py-1.5 sm:py-2 px-1.5 rounded-lg sm:rounded-xl font-bold text-[10px] sm:text-xs flex items-center justify-center gap-1 bg-[#15803D]/70 hover:bg-[#15803D] text-white border border-[#22C55E]/30 cursor-pointer"
                title="استفسار عن موعد توفر المنتج عبر الواتساب"
              >
                <MessageCircle className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white shrink-0" />
                <span className="truncate">طلب بالطلب</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
