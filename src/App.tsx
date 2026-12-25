/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useLayoutEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { Navbar } from './components/Navbar';
import { HeroSlider } from './components/HeroSlider';
import { TrustHighlights } from './components/TrustHighlights';
import { CategorySection } from './components/CategorySection';
import { BestSellersSection } from './components/BestSellersSection';
import { StoreProvider, useStore } from './context/StoreContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { safeGetItem, safeSetItem } from './utils/storage';
import { Product, CartItem } from './types';
import { Search, Sparkles, ArrowRight, ShieldAlert, X, Loader2 } from 'lucide-react';
import { ProductCard } from './components/ProductCard';
import { updateProductSeo, updateCategorySeo, updatePageSeo } from './utils/seo';
import {
  trackPageView,
  trackProductView,
  trackCategoryView,
  trackAddToCart,
  trackCheckoutStart,
  trackSearch,
} from './lib/analytics';

// Code Splitting & Dynamic Lazy Imports for below-the-fold sections & secondary routes
const NewArrivalsSection = lazy(() =>
  import('./components/NewArrivalsSection').then((m) => ({ default: m.NewArrivalsSection }))
);
const NaturalWellnessGuideSection = lazy(() =>
  import('./components/NaturalWellnessGuideSection').then((m) => ({ default: m.NaturalWellnessGuideSection }))
);
const AboutSection = lazy(() => import('./components/AboutSection').then((m) => ({ default: m.AboutSection })));
const PaymentMethodsSection = lazy(() =>
  import('./components/PaymentMethodsSection').then((m) => ({ default: m.PaymentMethodsSection }))
);
const Footer = lazy(() => import('./components/Footer').then((m) => ({ default: m.Footer })));
const AdminDashboard = lazy(() => import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const ProductsPage = lazy(() => import('./components/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const ProductDetailPage = lazy(() => import('./components/ProductDetailPage').then((m) => ({ default: m.ProductDetailPage })));
const CartCheckoutPage = lazy(() => import('./components/CartCheckoutPage').then((m) => ({ default: m.CartCheckoutPage })));
const OrderTrackingPage = lazy(() => import('./components/OrderTrackingPage').then((m) => ({ default: m.OrderTrackingPage })));
const CartDrawer = lazy(() => import('./components/CartDrawer').then((m) => ({ default: m.CartDrawer })));
const LegalPoliciesPage = lazy(() => import('./components/LegalPoliciesPage').then((m) => ({ default: m.LegalPoliciesPage })));

// Loading Fallback
const PageLoadingFallback: React.FC = () => (
  <div className="min-h-[50vh] flex flex-col items-center justify-center p-8 text-center">
    <Loader2 className="w-10 h-10 text-[#D97706] animate-spin mb-4" />
    <p className="text-sm font-bold text-[#D0C5B4]">جاري التحميل...</p>
  </div>
);

// Viewport / Idle gate so below-the-fold lazy chunks do not download or hydrate during TBT/LCP window
const LazyBelowFold: React.FC<{ children: React.ReactNode; fallback: React.ReactNode; delayMs?: number; forceRender?: boolean }> = ({
  children,
  fallback,
  delayMs = 4200,
  forceRender = false,
}) => {
  const [shouldRender, setShouldRender] = useState(forceRender);
  const hostRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (forceRender) {
      setShouldRender(true);
      return;
    }
    if (shouldRender) return;
    let observer: IntersectionObserver | null = null;
    const timer = window.setTimeout(() => setShouldRender(true), delayMs);

    if (typeof IntersectionObserver !== 'undefined' && hostRef.current) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            setShouldRender(true);
            observer?.disconnect();
          }
        },
        { rootMargin: '450px 0px' }
      );
      observer.observe(hostRef.current);
    }

    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [shouldRender, delayMs, forceRender]);

  return (
    <div ref={hostRef} className="cv-below-fold">
      {shouldRender ? <Suspense fallback={fallback}>{children}</Suspense> : fallback}
    </div>
  );
};

type PageType =
  | 'home'
  | 'products'
  | 'product-detail'
  | 'cart'
  | 'order-tracking'
  | 'policy'
  | 'account'
  | 'admin'
  | 'marketplace'
  | 'customization';

function MainAppContent() {
  const { products, categories, heroSlides, isAdminAuthenticated, storeSettings, isLoadingProducts } = useStore();

  // Navigation & View state (initialized synchronously to prevent hero-slot flash on direct deep links)
  const [currentPage, setCurrentPage] = useState<PageType>(() => {
    if (typeof window === 'undefined') return 'home';
    const pathname = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get('category') || pathname.startsWith('/category/')) return 'products';
    if (pathname === '/admin' || hash === '#admin') return 'admin';
    if (pathname === '/cart' || hash === '#cart') return 'cart';
    if (pathname === '/order-tracking' || hash === '#order-tracking') return 'order-tracking';
    if (pathname === '/policy' || pathname === '/terms') return 'policy';
    if (pathname === '/products' || hash === '#products') return 'products';
    return 'home';
  });
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [productsPageCategory, setProductsPageCategory] = useState<string | null>(null);
  const [policySection, setPolicySection] = useState<'business-info' | 'terms' | 'privacy' | 'refund' | 'shipping' | 'contact' | null>(() => {
    if (typeof window === 'undefined') return null;
    const p = window.location.pathname.toLowerCase();
    const s = new URLSearchParams(window.location.search).get('section');
    if (s === 'business-info' || s === 'terms' || s === 'privacy' || s === 'refund' || s === 'shipping' || s === 'contact') return s;
    if (p === '/terms') return 'terms';
    return null;
  });

  // Security session alert banner
  const [sessionAlert, setSessionAlert] = useState<string | null>(null);

  // Pre-fill parameters for order tracking
  const [trackingOrderId, setTrackingOrderId] = useState<string>('');
  const [trackingPhone, setTrackingPhone] = useState<string>('');

  // Cart state
  const [cartItems, setCartItems] = useState<CartItem[]>(() => {
    const saved = safeGetItem<CartItem[]>('said_store_cart_v1', []);
    return Array.isArray(saved) ? saved : [];
  });
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [forceLoadBelowFold, setForceLoadBelowFold] = useState(false);

  // Auto-dismiss session alert after 5 seconds
  useEffect(() => {
    if (sessionAlert) {
      const timer = setTimeout(() => {
        setSessionAlert(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [sessionAlert]);

  // URL routing & SEO sync (Path, Search Params, Hash & PopState)
  useEffect(() => {
    const handleLocationChange = () => {
      const hash = window.location.hash.toLowerCase();
      const pathname = window.location.pathname.toLowerCase();
      const searchParams = new URLSearchParams(window.location.search);
      const queryProductId = searchParams.get('product') || searchParams.get('id');
      const queryCategory = searchParams.get('category');

      // 1. Direct Product Detail URL: /product/:id or ?product=:id
      let targetProductId = queryProductId;
      if (!targetProductId && pathname.startsWith('/product/')) {
        const rawId = window.location.pathname.substring('/product/'.length).replace(/\/$/, '');
        targetProductId = decodeURIComponent(rawId);
      }

      if (targetProductId) {
        const found = products.find((p) => p.id === targetProductId);
        if (found) {
          setSelectedProduct(found);
          setCurrentPage('product-detail');
          setActiveSection('products');
          updateProductSeo(found);
          return;
        }
        if (isLoadingProducts && products.length === 0) {
          return;
        }
      }

      // 2. Direct Category URL: /category/:slug or ?category=:slug
      let targetCategorySlug = queryCategory;
      if (!targetCategorySlug && pathname.startsWith('/category/')) {
        const rawSlug = window.location.pathname.substring('/category/'.length).replace(/\/$/, '');
        targetCategorySlug = decodeURIComponent(rawSlug);
      }

      if (targetCategorySlug) {
        const normalizedSlug = targetCategorySlug.trim();
        const cat = categories.find(
          (c) => (c.slug || '').trim() === normalizedSlug || (c.name || '').trim() === normalizedSlug
        );
        const catName = cat ? cat.name : normalizedSlug;
        const catSlug = cat ? cat.slug : normalizedSlug;
        setProductsPageCategory(catName);
        setCurrentPage('products');
        setActiveSection('products');
        updateCategorySeo(catName, catSlug);
        return;
      }

      // 3. Other Pages & Routes
      if (pathname === '/admin' || hash === '#admin') {
        setCurrentPage('admin');
        setActiveSection('admin');
      } else if (pathname === '/cart' || hash === '#cart') {
        setCurrentPage('cart');
        setActiveSection('cart');
        updatePageSeo('cart');
      } else if (pathname === '/order-tracking' || hash === '#order-tracking') {
        setCurrentPage('order-tracking');
        setActiveSection('order-tracking');
        updatePageSeo('order-tracking');
      } else if (pathname === '/products' || hash === '#products') {
        setProductsPageCategory(null);
        setCurrentPage('products');
        setActiveSection('products');
        updatePageSeo('products');
      } else if (pathname === '/policy' || pathname === '/terms') {
        const sec = searchParams.get('section');
        if (sec === 'business-info' || sec === 'terms' || sec === 'privacy' || sec === 'refund' || sec === 'shipping' || sec === 'contact') {
          setPolicySection(sec);
        } else if (pathname === '/terms') {
          setPolicySection('terms');
        }
        setCurrentPage('policy');
        setActiveSection('policy');
        updatePageSeo('policy');
      } else {
        // Home page default — avoid redundant head DOM mutations if already on home
        if (currentPage !== 'home') {
          if (currentPage !== 'product-detail' || !selectedProduct) {
            setCurrentPage('home');
            setActiveSection('home');
            updatePageSeo('home');
          }
        }
      }
    };

    handleLocationChange();
    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);
    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
    };
  }, [products, categories]);

  // Sync cart to localStorage
  useEffect(() => {
    safeSetItem('said_store_cart_v1', cartItems);
  }, [cartItems]);

  // Search & Filter state for Home page
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState('home');

  // Remove static navbar shell synchronously on first commit so there is zero height/visual flicker
  useLayoutEffect(() => {
    document.getElementById('initial-nav-shell')?.remove();
  }, []);

  // Scroll to top only on actual page transitions without explicit anchor/section target
  const prevPageRef = React.useRef<PageType>(currentPage);
  const skipNextScrollTopRef = React.useRef(false);
  useEffect(() => {
    if (prevPageRef.current !== currentPage) {
      prevPageRef.current = currentPage;
      if (skipNextScrollTopRef.current) {
        skipNextScrollTopRef.current = false;
        return;
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [currentPage]);

  // Track real page views, product views, categories, checkout starts, and debounced search (quota-safe)
  const trackedCheckoutSessionRef = React.useRef(false);
  useEffect(() => {
    if (currentPage === 'admin') return;
    if (currentPage === 'product-detail' && selectedProduct) {
      trackProductView(selectedProduct);
      return;
    }
    if (currentPage === 'products' && productsPageCategory) {
      trackCategoryView(productsPageCategory);
      return;
    }
    trackPageView(currentPage);
  }, [currentPage, selectedProduct?.id, productsPageCategory]);

  useEffect(() => {
    if (currentPage === 'cart' && cartItems.length > 0 && !trackedCheckoutSessionRef.current) {
      trackedCheckoutSessionRef.current = true;
      trackCheckoutStart();
    } else if (currentPage !== 'cart') {
      trackedCheckoutSessionRef.current = false;
    }
  }, [currentPage, cartItems.length]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || currentPage === 'admin') return;
    const timer = window.setTimeout(() => {
      trackSearch(trimmed);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [searchQuery, currentPage]);

  // Add to cart handler
  const handleAddToCart = (product: Product, quantity: number = 1) => {
    trackAddToCart(product, quantity);
    setCartItems((prevItems) => {
      const existing = prevItems.find((item) => item.product.id === product.id);
      if (existing) {
        return prevItems.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + quantity }
            : item
        );
      }
      return [...prevItems, { product, quantity }];
    });
  };

  // Update quantity handler
  const handleUpdateQuantity = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      handleRemoveFromCart(productId);
      return;
    }
    setCartItems((prevItems) =>
      prevItems.map((item) =>
        item.product.id === productId ? { ...item, quantity } : item
      )
    );
  };

  // Remove from cart handler
  const handleRemoveFromCart = (productId: string) => {
    setCartItems((prevItems) =>
      prevItems.filter((item) => item.product.id !== productId)
    );
  };

  // Clear cart handler
  const handleClearCart = () => {
    setCartItems([]);
  };

  // Total item count in cart
  const cartCount = useMemo(() => {
    return cartItems.reduce((acc, item) => acc + item.quantity, 0);
  }, [cartItems]);

  // Filtered products when searching on Home page
  const searchFilteredProducts = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const query = searchQuery.trim().toLowerCase();
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        p.category.toLowerCase().includes(query) ||
        p.description.toLowerCase().includes(query)
    );
  }, [searchQuery, products]);

  // Home page filtered best sellers
  const filteredBestSellers = useMemo(() => {
    let list = products.filter((p) => p.isBestSeller && p.inStock !== false);
    if (!selectedCategory) return list;
    const cat = categories.find((c) => c.slug === selectedCategory);
    if (!cat) return list;
    return list.filter((p) => p.category === cat.name);
  }, [selectedCategory, products, categories]);

  // Home page filtered new arrivals
  const filteredNewArrivals = useMemo(() => {
    let list = products.filter((p) => p.isNew && p.inStock !== false);
    if (!selectedCategory) return list;
    const cat = categories.find((c) => c.slug === selectedCategory);
    if (!cat) return list;
    return list.filter((p) => p.category === cat.name);
  }, [selectedCategory, products, categories]);

  // Navigation handlers with clean URL history and dynamic SEO
  const handleNavigate = (page: PageType, category?: string | null) => {
    setSearchQuery('');

    if (page === 'products') {
      setProductsPageCategory(category || null);
      setCurrentPage('products');
      setActiveSection('products');
      if (category) {
        const cat = categories.find((c) => c.name === category || c.slug === category);
        const slug = cat ? cat.slug : encodeURIComponent(category);
        try {
          window.history.pushState({ page: 'products', category }, '', `/category/${slug}`);
        } catch {}
        updateCategorySeo(category, slug);
      } else {
        try {
          window.history.pushState({ page: 'products' }, '', '/products');
        } catch {}
        updatePageSeo('products');
      }
    } else if (page === 'cart') {
      setCurrentPage('cart');
      setActiveSection('cart');
      try {
        window.history.pushState({ page: 'cart' }, '', '/cart');
      } catch {}
      updatePageSeo('cart');
    } else if (page === 'order-tracking') {
      setCurrentPage('order-tracking');
      setActiveSection('order-tracking');
      try {
        window.history.pushState({ page: 'order-tracking' }, '', '/order-tracking');
      } catch {}
      updatePageSeo('order-tracking');
    } else if (page === 'policy') {
      const validSec =
        category === 'business-info' ||
        category === 'terms' ||
        category === 'privacy' ||
        category === 'refund' ||
        category === 'shipping' ||
        category === 'contact'
          ? category
          : null;
      setPolicySection(validSec);
      if (validSec) {
        skipNextScrollTopRef.current = true;
      }
      setCurrentPage('policy');
      setActiveSection('policy');
      try {
        const nextUrl = validSec ? `/policy?section=${validSec}` : '/policy';
        window.history.pushState({ page: 'policy', section: validSec }, '', nextUrl);
      } catch {}
      updatePageSeo('policy');
    } else if (page === 'admin') {
      setCurrentPage('admin');
      setActiveSection('admin');
      try {
        window.history.pushState({ page: 'admin' }, '', '/#admin');
      } catch {}
    } else {
      const anchorTarget =
        category === 'wellness-guide' || category === 'categories' || category === 'about'
          ? category
          : null;
      setSelectedProduct(null);
      if (anchorTarget) {
        skipNextScrollTopRef.current = true;
        setForceLoadBelowFold(true);
      }
      setCurrentPage('home');
      setActiveSection(anchorTarget || 'home');
      try {
        const nextUrl = anchorTarget ? `/#${anchorTarget}` : '/';
        window.history.pushState({ page: 'home', section: anchorTarget }, '', nextUrl);
      } catch {}
      updatePageSeo('home');
    }
  };

  const handleViewProduct = (product: Product) => {
    setSelectedProduct(product);
    setCurrentPage('product-detail');
    try {
      window.history.pushState(
        { page: 'product-detail', productId: product.id },
        '',
        `/product/${encodeURIComponent(product.id)}`
      );
    } catch {}
    updateProductSeo(product);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackFromDetail = () => {
    setSelectedProduct(null);
    setCurrentPage('products');
    try {
      window.history.pushState({ page: 'products' }, '', '/products');
    } catch {}
    updatePageSeo('products');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Handler to jump directly to order tracking with credentials
  const handleTrackSpecificOrder = (orderId: string, phone: string) => {
    setTrackingOrderId(orderId);
    setTrackingPhone(phone);
    setCurrentPage('order-tracking');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Related products for details view
  const relatedProducts = useMemo(() => {
    if (!selectedProduct) return [];
    return products.filter(
      (p) => p.category === selectedProduct.category && p.id !== selectedProduct.id
    );
  }, [selectedProduct, products]);

  const isPendingProductDeepLink =
    typeof window !== 'undefined' &&
    currentPage === 'home' &&
    (window.location.pathname.toLowerCase().startsWith('/product/') ||
      new URLSearchParams(window.location.search).has('product') ||
      new URLSearchParams(window.location.search).has('id'));

  const shouldShowHero =
    currentPage === 'home' &&
    !isPendingProductDeepLink &&
    !searchQuery.trim() &&
    storeSettings?.showHeroSlider !== false;

  useLayoutEffect(() => {
    const heroSlot = document.getElementById('hero-slot');
    if (heroSlot) {
      heroSlot.style.display = shouldShowHero ? '' : 'none';
    }
  }, [shouldShowHero]);

  const navbarMount =
    typeof document !== 'undefined' ? document.getElementById('navbar-portal') : null;

  const navbarNode = (
    <Navbar
      cartCount={cartCount}
      onOpenCart={() => setIsCartOpen(true)}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      activeSection={activeSection}
      activePolicySection={policySection}
      currentPage={currentPage}
      onNavigate={handleNavigate}
      onForceLoadBelowFold={() => setForceLoadBelowFold(true)}
    />
  );

  return (
    <div className="flex-1 flex flex-col bg-[#080C0A] text-[#F3EFE6] font-['Tajawal',sans-serif] selection:bg-[#D97706] selection:text-white">
      {navbarMount ? createPortal(navbarNode, navbarMount) : navbarNode}

      <main className="flex-1">
        {sessionAlert && (
          <div className="bg-[#2D1208] border-b border-[#D97706]/50 px-4 py-3 text-center animate-in fade-in slide-in-from-top duration-300">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm font-bold text-[#FDE68A]">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#F59E0B] shrink-0 animate-pulse" />
                <span>{sessionAlert}</span>
              </div>
              <button
                type="button"
                onClick={() => setSessionAlert(null)}
                className="text-[#FDE68A]/70 hover:text-white p-1 rounded-lg transition-colors cursor-pointer"
                title="إغلاق التنبيه"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Search results view */}
        {searchQuery.trim() && currentPage === 'home' ? (
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-12">
            <div className="flex items-center justify-between gap-3 sm:gap-4 mb-6 sm:mb-8 pb-3 sm:pb-4 border-b border-[#212F28]">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#D97706] mb-1">
                  <Search className="w-3.5 h-3.5" />
                  <span>نتائج البحث المباشر</span>
                </div>
                <h2 className="text-xl sm:text-3xl font-black text-[#F3EFE6] font-['Cairo']">
                  نتائج البحث عن: &ldquo;{searchQuery}&rdquo;
                </h2>
                <p className="text-xs sm:text-sm text-[#A39683] mt-1">
                  تم العثور على {searchFilteredProducts.length} منتج متطابق
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleNavigate('products')}
                  className="hidden sm:inline-flex items-center gap-1.5 bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-bold px-4 py-2 rounded-full transition-colors"
                >
                  الانتقال لصفحة المنتجات
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </button>
              </div>
            </div>

            {searchFilteredProducts.length === 0 ? (
              <div className="text-center py-16 bg-[#111914] rounded-2xl border border-[#212E27]">
                <p className="text-base text-[#D4C8B5] font-bold">
                  لم يتم العثور على أي منتج يطابق بحثك &ldquo;{searchQuery}&rdquo;
                </p>
                <p className="text-xs text-[#8A7D6C] mt-2">
                  جرب البحث بكلمات أخرى مثل: عسل، سدر، زعفران، أركان، حبة سوداء، كمون...
                </p>
                <button
                  onClick={() => setSearchQuery('')}
                  className="mt-5 bg-[#D97706] text-white text-xs font-bold px-4 py-2 rounded-lg"
                >
                  إعادة ضبط البحث
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-4 sm:gap-6">
                {searchFilteredProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onAddToCart={handleAddToCart}
                    onViewDetails={handleViewProduct}
                    eager
                  />
                ))}
              </div>
            )}
          </div>
        ) : currentPage === 'products' ? (
          <Suspense fallback={<PageLoadingFallback />}>
            <ProductsPage
              products={products}
              onAddToCart={handleAddToCart}
              onViewProduct={handleViewProduct}
              initialCategory={productsPageCategory}
            />
          </Suspense>
        ) : currentPage === 'product-detail' && selectedProduct ? (
          <Suspense fallback={<PageLoadingFallback />}>
            <ProductDetailPage
              product={selectedProduct}
              relatedProducts={relatedProducts}
              onBack={handleBackFromDetail}
              onAddToCart={handleAddToCart}
              onViewProduct={handleViewProduct}
              onTrackOrder={handleTrackSpecificOrder}
            />
          </Suspense>
        ) : currentPage === 'cart' ? (
          <Suspense fallback={<PageLoadingFallback />}>
            <CartCheckoutPage
              items={cartItems}
              onUpdateQuantity={handleUpdateQuantity}
              onRemoveItem={handleRemoveFromCart}
              onClearCart={handleClearCart}
              onNavigateToProducts={() => handleNavigate('products')}
              onNavigateToHome={() => handleNavigate('home')}
              onTrackOrder={handleTrackSpecificOrder}
              onNavigateToAccount={() => handleNavigate('home')}
            />
          </Suspense>
        ) : currentPage === 'order-tracking' ? (
          <Suspense fallback={<PageLoadingFallback />}>
            <OrderTrackingPage
              initialOrderId={trackingOrderId}
              initialPhone={trackingPhone}
              onNavigateToProducts={() => handleNavigate('products')}
              onNavigateToHome={() => handleNavigate('home')}
            />
          </Suspense>
        ) : currentPage === 'policy' ? (
          <Suspense fallback={<PageLoadingFallback />}>
            <LegalPoliciesPage
              initialSection={policySection}
              onNavigate={(p) => handleNavigate(p)}
            />
          </Suspense>
        ) : currentPage === 'admin' ? (
          <Suspense fallback={<PageLoadingFallback />}>
            <AdminDashboard
              onNavigateToHome={() => handleNavigate('home')}
              onNavigateToProducts={() => handleNavigate('products')}
            />
          </Suspense>
        ) : (
          /* Home Page - 100% Synchronous, Zero Suspense fallback, Zero CLS */
          <>
            {storeSettings?.showHeroSlider !== false && (
              <HeroSlider slides={heroSlides} />
            )}

            <TrustHighlights />

            {selectedCategory && (
              <div className="bg-[#1C1608] border-b border-[#D97706]/40 py-3 px-4 text-center">
                <div className="max-w-7xl mx-auto flex items-center justify-center gap-3 text-xs sm:text-sm font-bold text-[#F3BA63]">
                  <Sparkles className="w-4 h-4 text-[#D97706]" />
                  <span>
                    يتم الآن عرض منتجات تصنيف:{' '}
                    <strong className="text-white">{categories.find((c) => c.slug === selectedCategory)?.name}</strong>
                  </span>
                  <button
                    onClick={() => setSelectedCategory(null)}
                    className="underline text-[#F59E0B] hover:text-[#FBBF24] ml-2 font-medium cursor-pointer"
                  >
                    (عرض كل المنتجات)
                  </button>
                </div>
              </div>
            )}

            <CategorySection
              categories={categories}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              onBrowseCategoryInProducts={(catName) => handleNavigate('products', catName)}
            />

            <BestSellersSection
              products={filteredBestSellers}
              isLoading={isLoadingProducts}
              onAddToCart={handleAddToCart}
              onViewDetails={handleViewProduct}
              onViewAllProducts={() => handleNavigate('products')}
            />

            <LazyBelowFold
              forceRender={forceLoadBelowFold}
              fallback={<div className="min-h-[420px] bg-[#0A0F0D] border-t border-[#1C2822]" aria-hidden="true" />}
              delayMs={4200}
            >
              <NewArrivalsSection
                products={filteredNewArrivals}
                isLoading={isLoadingProducts}
                onAddToCart={handleAddToCart}
                onViewDetails={handleViewProduct}
                onViewAllProducts={() => handleNavigate('products')}
              />
            </LazyBelowFold>

            <LazyBelowFold
              forceRender={forceLoadBelowFold}
              fallback={<div className="min-h-[600px] bg-[#080C0A]" aria-hidden="true" />}
              delayMs={4800}
            >
              <NaturalWellnessGuideSection
                onBrowseCategory={(catName) => handleNavigate('products', catName)}
                onExploreProducts={() => handleNavigate('products')}
              />
              <AboutSection />
              <PaymentMethodsSection />
            </LazyBelowFold>
          </>
        )}
      </main>

      {/* Cart Drawer - Only fetched and mounted when user opens the drawer */}
      {isCartOpen && (
        <Suspense fallback={null}>
          <CartDrawer
            isOpen={isCartOpen}
            onClose={() => setIsCartOpen(false)}
            items={cartItems}
            onUpdateQuantity={handleUpdateQuantity}
            onRemoveItem={handleRemoveFromCart}
            onClearCart={handleClearCart}
            onOpenFullCartPage={() => {
              setIsCartOpen(false);
              handleNavigate('cart');
            }}
          />
        </Suspense>
      )}

      <LazyBelowFold
        forceRender={forceLoadBelowFold}
        fallback={<footer className="min-h-[320px] bg-[#070B09]" aria-hidden="true" />}
        delayMs={5000}
      >
        <Footer
          onNavigate={handleNavigate}
          onForceLoadBelowFold={() => setForceLoadBelowFold(true)}
        />
      </LazyBelowFold>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreProvider>
        <MainAppContent />
      </StoreProvider>
    </ErrorBoundary>
  );
}
