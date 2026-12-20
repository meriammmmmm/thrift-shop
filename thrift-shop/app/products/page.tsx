'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ProductCard from '../components/ProductCard';
import Cart from '../components/Cart';
import Wishlist from '../components/Wishlist';
import Notification from '../components/Notification';
import ProductDetails from '../components/ProductDetails';
import UserOrders from '../components/UserOrders';
import SizeSelector from '../components/SizeSelector';
import { Product, User } from '../types';
import { api } from '../../lib/api';
import { useTheme } from '../../lib/theme';
import { useCinematicScroll } from '../../lib/motion/useCinematicMotion';
import {
  addToGuestCart,
  guestCartAsProducts,
  guestCartTotal,
  readGuestCart,
  removeFromGuestCart,
} from '../../lib/guestCart';
import {
  addToGuestWishlist,
  readGuestWishlist,
  removeFromGuestWishlist,
} from '../../lib/guestWishlist';
import { compareByShopOrder } from '../../lib/productOrder';
import { CATEGORY_FILTERS, matchesCategoryFilter } from '../../lib/categories';
import ScrollProgress from '../components/ScrollProgress';
import ReviewDialog from '../components/ReviewDialog';
import { useReviewDeepLink } from '../../lib/reviewDeepLink';

// --- Session-level product cache for the /products page ---
const PRODUCTS_CACHE_KEY = 'shop-products-cache';
const PRODUCTS_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getCachedProducts(): { products: Product[]; company: any; currency: any } | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = sessionStorage.getItem(PRODUCTS_CACHE_KEY);
    if (!raw) return null;
    const { data, ts } = JSON.parse(raw);
    if (Date.now() - ts < PRODUCTS_CACHE_TTL) return data;
    return null;
  } catch { return null; }
}

function setCachedProducts(data: { products: Product[]; company: any; currency: any }) {
  try {
    if (typeof window === 'undefined') return;
    sessionStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify({ data, ts: Date.now() }));
  } catch { /* ignore */ }
}



export default function ProductsPage() {
  const { theme, isLoading: themeLoading } = useTheme();
  
  const [cart, setCart] = useState<Product[]>([]);
  const [cartTotal, setCartTotal] = useState<number>(0);
  const [cartItemIds, setCartItemIds] = useState<Set<number>>(new Set());
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isWishlistOpen, setIsWishlistOpen] = useState(false);
  const [isOrdersOpen, setIsOrdersOpen] = useState(false);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  // A link like `/products?review` opens the review form straight away.
  useReviewDeepLink(isReviewOpen, () => setIsReviewOpen(true));
  const [user, setUser] = useState<User | null>(null);
  const [wishlist, setWishlist] = useState<number[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedBrand, setSelectedBrand] = useState('All');
  const [selectedOccasion, setSelectedOccasion] = useState('All');
  const [selectedCondition, setSelectedCondition] = useState('All');
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [isSizeSelectorOpen, setIsSizeSelectorOpen] = useState(false);
  const [priceRange, setPriceRange] = useState('All');
  const [isPriceDropdownOpen, setIsPriceDropdownOpen] = useState(false);
  const [isConditionDropdownOpen, setIsConditionDropdownOpen] = useState(false);
  const [isOccasionDropdownOpen, setIsOccasionDropdownOpen] = useState(false);
  const [isSortDropdownOpen, setIsSortDropdownOpen] = useState(false);
  const [companyCurrency, setCompanyCurrency] = useState({ currency: 'USD', symbol: '$' });
  const [customPriceMin, setCustomPriceMin] = useState('');
  const [customPriceMax, setCustomPriceMax] = useState('');
  const [sortBy, setSortBy] = useState('custom');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isProductDetailsOpen, setIsProductDetailsOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [notification, setNotification] = useState<{message: string, type: 'success' | 'error' | 'info', isVisible: boolean}>({
    message: '',
    type: 'success',
    isVisible: false
  });
  const [profilePicture, setProfilePicture] = useState<string | null>(null);

  // Real products from API
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Company info for current store
  const [company, setCompany] = useState<{id: number, name: string, description: string} | null>(null);

  // Memoized currency configuration
  const currencyConfig = useMemo(() => ({
    'US': { currency: 'USD', symbol: '$' },
    'CA': { currency: 'CAD', symbol: 'C$' },
    'GB': { currency: 'GBP', symbol: '£' },
    'EU': { currency: 'EUR', symbol: '€' },
    'DE': { currency: 'EUR', symbol: '€' },
    'FR': { currency: 'EUR', symbol: '€' },
    'IT': { currency: 'EUR', symbol: '€' },
    'ES': { currency: 'EUR', symbol: '€' },
    'NL': { currency: 'EUR', symbol: '€' },
    'JP': { currency: 'JPY', symbol: '¥' },
    'AU': { currency: 'AUD', symbol: 'A$' },
    'NZ': { currency: 'NZD', symbol: 'NZ$' },
    'CH': { currency: 'CHF', symbol: 'CHF' },
    'SE': { currency: 'SEK', symbol: 'kr' },
    'NO': { currency: 'NOK', symbol: 'kr' },
    'DK': { currency: 'DKK', symbol: 'kr' },
    'PL': { currency: 'PLN', symbol: 'zł' },
    'CZ': { currency: 'CZK', symbol: 'Kč' },
    'TN': { currency: 'TND', symbol: 'DT ' },
    'AE': { currency: 'AED', symbol: 'د.إ' },
    'SA': { currency: 'SAR', symbol: 'ر.س' },
    'EG': { currency: 'EGP', symbol: 'E£' },
    'MA': { currency: 'MAD', symbol: 'DH' },
    'BR': { currency: 'BRL', symbol: 'R$' },
    'MX': { currency: 'MXN', symbol: '$' },
    'IN': { currency: 'INR', symbol: '₹' },
    'CN': { currency: 'CNY', symbol: '¥' },
    'KR': { currency: 'KRW', symbol: '₩' },
    'TR': { currency: 'TRY', symbol: '₺' }
  }), []);

  const showNotification = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setNotification({ message, type, isVisible: true });
    setTimeout(() => {
      setNotification(prev => ({ ...prev, isVisible: false }));
    }, 3000);
  };

  // Optimized load products function — shows cache instantly, refreshes in background
  const loadProducts = useCallback(async () => {
    // 1. Hit cache first — zero wait time, page appears instantly
    const cached = getCachedProducts();
    if (cached) {
      setProducts(cached.products);
      if (cached.company) setCompany(cached.company);
      if (cached.currency) setCompanyCurrency(cached.currency);
      setLoading(false);
    }

    try {
      if (!cached) setLoading(true);
      setError(null);

      const companyId = process.env.NEXT_PUBLIC_COMPANY_ID || '1';
      const response = await api.getCompanyProducts(parseInt(companyId), { limit: 500 });

      let currency = { currency: 'USD', symbol: '$' };
      if (response.company) {
        setCompany(response.company);
        if (response.company.country) {
          const currencyInfo = currencyConfig[response.company.country as keyof typeof currencyConfig] || { currency: 'USD', symbol: '$' };
          setCompanyCurrency(currencyInfo);
          currency = currencyInfo;
        }
      }

      if (response.products) {
        // Filter out hidden products (visible = 0 or visible = false)
        const visibleProducts = response.products.filter((product: any) => {
          return product.visible === true || product.visible === 1 || product.visible === '1' || product.visible === null || product.visible === undefined;
        });
        
        const transformedProducts = visibleProducts.map((product: any) => {
          const inStockValue = product.in_stock === true || product.in_stock === 1 || product.in_stock === '1';
          
          return {
            id: product.id,
            name: product.name,
            description: product.description,
            price: parseFloat(product.price),
            originalPrice: product.original_price ? parseFloat(product.original_price) : undefined,
            images: Array.isArray(product.images) 
              ? product.images 
              : (typeof product.images === 'string' && product.images.startsWith('['))
                ? JSON.parse(product.images)
                : (product.images ? [product.images] : []),
            brand: product.brand,
            size: product.size,
            category: product.category,
            condition: product.condition,
            color: product.color,
            inStock: inStockValue,
            reservation_status: product.reservation_status || 'available',
            reserved_by_order_id: product.reserved_by_order_id || null,
            material: product.material,
            measurements: product.measurements || {},
            careInstructions: Array.isArray(product.care_instructions) ? product.care_instructions : [],
            tags: Array.isArray(product.tags) ? product.tags : [],
            seller: {
              name: product.seller_name || 'Unknown',
              rating: product.seller_rating || 4.5,
              location: product.seller_location || 'Unknown'
            },
            dateAdded: product.created_at,
            displayOrder: product.display_order ?? null,
            views: product.views || 0,
            likes: product.likes || 0,
            liked_by_me: product.liked_by_me ?? false
          };
        });
        
        setProducts(transformedProducts);
        // Cache for fast repeat visits
        setCachedProducts({ products: transformedProducts, company: response.company, currency });
      }
    } catch (error) {
      console.error('Failed to load products:', error);
      if (!cached) setError('Failed to load products. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [currencyConfig]);



  // Memoized price range parser
  const priceRangeMap = useMemo(() => {
    const { currency } = companyCurrency;
    
    const maps = {
      TND: {
        'Under 30': { min: 0, max: 30 },
        '30 - 75': { min: 30, max: 75 },
        '75 - 150': { min: 75, max: 150 },
        '150 - 300': { min: 150, max: 300 },
        '300+': { min: 300, max: Infinity }
      },
      JPY: {
        'Under 1000': { min: 0, max: 1000 },
        '1000 - 2500': { min: 1000, max: 2500 },
        '2500 - 5000': { min: 2500, max: 5000 },
        '5000 - 10000': { min: 5000, max: 10000 },
        '10000+': { min: 10000, max: Infinity }
      },
      INR: {
        'Under 500': { min: 0, max: 500 },
        '500 - 1500': { min: 500, max: 1500 },
        '1500 - 3000': { min: 1500, max: 3000 },
        '3000 - 6000': { min: 3000, max: 6000 },
        '6000+': { min: 6000, max: Infinity }
      },
      AED: {
        'Under 40': { min: 0, max: 40 },
        '40 - 100': { min: 40, max: 100 },
        '100 - 200': { min: 100, max: 200 },
        '200 - 400': { min: 200, max: 400 },
        '400+': { min: 400, max: Infinity }
      },
      GBP: {
        'Under 8': { min: 0, max: 8 },
        '8 - 20': { min: 8, max: 20 },
        '20 - 40': { min: 20, max: 40 },
        '40 - 80': { min: 40, max: 80 },
        '80+': { min: 80, max: Infinity }
      }
    } as const;

    return maps[currency as keyof typeof maps] || {
      'Under 10': { min: 0, max: 10 },
      '10 - 25': { min: 10, max: 25 },
      '25 - 50': { min: 25, max: 50 },
      '50 - 100': { min: 50, max: 100 },
      '100+': { min: 100, max: Infinity }
    };
  }, [companyCurrency]);

  // Optimized filtering logic with memoization
  const filteredProducts = useMemo(() => {
    return products.filter(product => {
      const matchesSearch = product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                           product.brand.toLowerCase().includes(searchQuery.toLowerCase());
      
      // Category matching. The raw categories in the database are free text
      // ("Mini Skirts", "Crop Tops", "Corsets & Bustiers"), so the chip and
      // the product are compared as groups instead of raw strings.
      const matchesCategory = matchesCategoryFilter(product.category, selectedCategory);
      
      // Occasion matching - map occasions to product tags or categories
      let matchesOccasion = selectedOccasion === 'All';
      if (!matchesOccasion) {
        const productTags = product.tags ? product.tags.map(tag => tag.toLowerCase()) : [];
        const occasionLower = selectedOccasion.toLowerCase();
        
        if (occasionLower === 'night out') {
          matchesOccasion = productTags.some(tag => ['party', 'night', 'club', 'evening', 'cocktail'].includes(tag)) ||
                           ['dresses', 'heels', 'jewelry'].includes(product.category.toLowerCase());
        } else if (occasionLower === 'casual') {
          matchesOccasion = productTags.some(tag => ['casual', 'everyday', 'comfort', 'relaxed'].includes(tag)) ||
                           ['jeans', 'sneakers', 'tops', 't-shirts'].includes(product.category.toLowerCase());
        } else if (occasionLower === 'work & office') {
          matchesOccasion = productTags.some(tag => ['work', 'office', 'professional', 'business'].includes(tag)) ||
                           ['blazers', 'dress pants', 'button-down'].includes(product.category.toLowerCase());
        } else if (occasionLower === 'date night') {
          matchesOccasion = productTags.some(tag => ['date', 'romantic', 'elegant', 'chic'].includes(tag)) ||
                           ['dresses', 'heels', 'jewelry'].includes(product.category.toLowerCase());
        } else if (occasionLower === 'weekend vibes') {
          matchesOccasion = productTags.some(tag => ['weekend', 'relaxed', 'fun', 'leisure'].includes(tag)) ||
                           ['jeans', 'sneakers', 'casual tops'].includes(product.category.toLowerCase());
        } else if (occasionLower === 'special events') {
          matchesOccasion = productTags.some(tag => ['formal', 'special', 'event', 'gala', 'wedding'].includes(tag)) ||
                           ['formal dresses', 'suits', 'heels'].includes(product.category.toLowerCase());
        }
      }
      
      const matchesCondition = selectedCondition === 'All' || product.condition === selectedCondition;
      // Brands are stored with whatever casing the uploader typed, so
      // `Bershka` and `bershka` are the same brand. Match case-insensitively
      // or the storefront tiles would split one brand across two filters.
      const matchesBrand = selectedBrand === 'All' || (product.brand || '').toLowerCase() === selectedBrand.toLowerCase();
      const matchesSize = selectedSizes.length === 0 || selectedSizes.includes(product.size);
      
      // Price range filter
      let matchesPrice = true;
      if (priceRange === 'Custom' && (customPriceMin || customPriceMax)) {
        const minPrice = customPriceMin ? parseFloat(customPriceMin) : 0;
        const maxPrice = customPriceMax ? parseFloat(customPriceMax) : Infinity;
        matchesPrice = product.price >= minPrice && product.price <= maxPrice;
      } else if (priceRange !== 'All' && priceRange !== 'Custom') {
        const range = priceRangeMap[priceRange as keyof typeof priceRangeMap] as { min: number; max: number } | undefined;
        if (range) {
          matchesPrice = product.price >= range.min && product.price <= range.max;
        }
      }
      
      return matchesSearch && matchesCategory && matchesBrand && matchesOccasion && matchesCondition && matchesSize && matchesPrice;
    });
  }, [products, searchQuery, selectedCategory, selectedBrand, selectedOccasion, selectedCondition, selectedSizes, priceRange, customPriceMin, customPriceMax, priceRangeMap]);

  // Optimized sorting with memoization
  const sortedProducts = useMemo(() => {
    return [...filteredProducts].sort((a, b) => {
      switch (sortBy) {
        case 'price-low':
          return a.price - b.price;
        case 'price-high':
          return b.price - a.price;
        case 'brand':
          return a.brand.localeCompare(b.brand);
        case 'popular':
          return b.likes - a.likes;
        case 'custom':
          // The order the admin panel dragged the pieces into.
          return compareByShopOrder(a, b);
        default:
          return new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime();
      }
    });
  }, [filteredProducts, sortBy]);

  // Memoized categories and sizes
  const categories = useMemo(() => ['All', ...Array.from(new Set(products.map(p => p.category)))], [products]);
  const sizes = useMemo(() => ['All', ...Array.from(new Set(products.map(p => p.size))).sort()], [products]);

  /**
   * The collection is given out a row at a time.
   *
   * A shop with a hundred and forty pieces should not put a hundred and
   * forty tiles on the page at once: the browser has to draw them all,
   * the pictures all arrive at the same moment, and the visitor is left
   * scrolling past a wall. Instead the grid hands out the first rows and
   * asks for the next one when the visitor comes close to the end — so
   * the shop keeps giving, and every new row arrives with its own
   * entrance.
   */
  const ROW_BATCH = 16;
  const [visibleCount, setVisibleCount] = useState(ROW_BATCH);
  const moreSentinelRef = useRef<HTMLDivElement | null>(null);

  const visibleProducts = useMemo(
    () => sortedProducts.slice(0, visibleCount),
    [sortedProducts, visibleCount],
  );

  const hasMore = visibleCount < sortedProducts.length;

  /* A new filter starts the collection again from the beginning. */
  useEffect(() => {
    setVisibleCount(ROW_BATCH);
  }, [sortedProducts]);

  /* The next rows are asked for as the visitor nears the end of the grid. */
  useEffect(() => {
    const sentinel = moreSentinelRef.current;
    if (!sentinel || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        setVisibleCount((current) => Math.min(current + ROW_BATCH, sortedProducts.length));
      },
      { rootMargin: '700px 0px' },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, sortedProducts.length]);

  // Check if user is logged in on component mount — kick off all loads in parallel
  useEffect(() => {
    const token = localStorage.getItem('auth-token');
    const userData = localStorage.getItem('user');
    const savedPicture = localStorage.getItem('profile-picture');
    if (savedPicture) setProfilePicture(savedPicture);
    if (token && userData) {
      setUser(JSON.parse(userData));
      // Cart + wishlist in parallel — don't await either
      loadUserCart();
      loadUserWishlist();
    } else {
      // No account — the bag and the saved pieces live in the browser
      // until they sign in.
      loadGuestCart();
      loadGuestWishlist();
    }
    
    // Check URL parameters for filters
    const urlParams = new URLSearchParams(window.location.search);
    const occasionParam = urlParams.get('occasion');
    if (occasionParam) setSelectedOccasion(occasionParam);
    const brandParam = urlParams.get('brand');
    if (brandParam) setSelectedBrand(brandParam);
    
    // Load products — shows cache immediately, refreshes in background
    loadProducts();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const loadProfilePicture = () => {
    const savedPicture = localStorage.getItem('profile-picture');
    if (savedPicture) {
      setProfilePicture(savedPicture);
    }
  };

  // Load user's cart from API
  /**
   * The bag of a visitor who has not signed up.
   *
   * It is kept in the browser, and it is handed over to their account
   * the moment they sign in.
   */
  const loadGuestCart = () => {
    const items = readGuestCart();
    setCart(guestCartAsProducts(items));
    setCartTotal(guestCartTotal(items));
    setCartItemIds(new Set<number>(items.map((item) => item.id)));
  };

  /**
   * The saved pieces of a visitor who has not signed up.
   *
   * They are kept in the browser, and they are handed over to their
   * account the moment they sign in.
   */
  const loadGuestWishlist = () => {
    setWishlist(readGuestWishlist());
  };

  const loadUserCart = async () => {
    try {
      const cartData = await api.getCart();
      const items = cartData.items || [];
      setCart(items);
      setCartTotal(cartData.total || 0);
      // Track which product IDs are in cart
      const itemIds = new Set<number>(items.map((item: any) => item.id));
      setCartItemIds(itemIds);
    } catch (error) {
      console.error('Load cart error:', error);
      // If cart loading fails, keep local cart
    }
  };

  // Load user's wishlist from API
  const loadUserWishlist = async () => {
    try {
      const response = await api.getWishlistIds();
      if (response.success) {
        setWishlist(response.wishlistIds);
      }
    } catch (error) {
      console.error('Failed to load wishlist:', error);
    }
  };

  // Scroll effect for header
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Cinematic scroll choreography (GSAP + ScrollTrigger).
  // Rebuilt whenever the filtered grid changes — and whenever another row
  // of pieces is added — so the reveals are measured against the layout
  // that is actually on screen.
  useCinematicScroll([sortedProducts, visibleCount]);

  // Optimized dropdown handlers
  const closeAllDropdowns = useCallback(() => {
    setIsPriceDropdownOpen(false);
    setIsConditionDropdownOpen(false);
    setIsOccasionDropdownOpen(false);
    setIsSortDropdownOpen(false);
  }, []);

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.dropdown-container')) {
        closeAllDropdowns();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [closeAllDropdowns]);

  const handleLogout = () => {
    localStorage.removeItem('auth-token');
    localStorage.removeItem('user');
    setUser(null);
    showNotification('Logged out successfully', 'info');
  };

  const addToCart = async (product: Product) => {
    if (!user) {
      // No account needed — the bag waits in the browser.
      if (!product.inStock) {
        showNotification('This item is no longer available', 'error');
        return;
      }

      if (cartItemIds.has(product.id)) {
        showNotification('This item is already in your bag', 'info');
        return;
      }

      addToGuestCart(product);
      loadGuestCart();
      showNotification(`${product.name} added to bag!`, 'success');
      return;
    }
    
    if (!product.inStock) {
      showNotification('This item is no longer available', 'error');
      return;
    }

    // Check if item is already in cart
    if (cartItemIds.has(product.id)) {
      showNotification('This item is already in your cart', 'info');
      return;
    }

    try {
      await api.addToCart(product.id);
      // Reload cart from API to get accurate state
      await loadUserCart();
      showNotification(`${product.name} added to bag!`, 'success');
    } catch (error: any) {
      console.error('Add to cart error:', error);
      if (error.message?.includes('already in cart')) {
        showNotification('This item is already in your cart', 'info');
        // Reload cart to sync state
        await loadUserCart();
      } else {
        showNotification('Failed to add item to bag', 'error');
      }
    }
  };

  const removeFromCart = async (productId: number) => {
    if (!user) {
      removeFromGuestCart(productId);
      loadGuestCart();
      showNotification('Item removed from bag', 'info');
      return;
    }

    try {
      await api.removeProductFromCart(productId);
      // Reload cart from API to get accurate state
      await loadUserCart();
      showNotification('Item removed from bag', 'info');
    } catch (error) {
      console.error('Remove from cart error:', error);
      showNotification('Failed to remove item from bag', 'error');
    }
  };

  const toggleWishlist = async (productId: number) => {
    /**
     * A visitor without an account saves the piece in their browser.
     *
     * The shop does not ask them to sign up before they can say "I want
     * this one" — the list is handed over to their account when they do.
     */
    if (!user) {
      if (wishlist.includes(productId)) {
        setWishlist(removeFromGuestWishlist(productId));
        showNotification('Removed from wishlist', 'info');
      } else {
        setWishlist(addToGuestWishlist(productId));
        showNotification('Saved to your wishlist', 'success');
      }
      return;
    }
    
    try {
      const product = products.find(p => p.id === productId);
      
      if (wishlist.includes(productId)) {
        // Remove from wishlist
        await api.removeFromWishlist(productId);
        setWishlist(wishlist.filter(id => id !== productId));
        showNotification(`Removed from wishlist`, 'info');
      } else {
        // Add to wishlist
        await api.addToWishlist(productId);
        setWishlist([...wishlist, productId]);
        showNotification(`${product?.name} added to wishlist!`, 'success');
      }
    } catch (error) {
      console.error('Wishlist toggle error:', error);
      showNotification('Failed to update wishlist. Please try again.', 'error');
    }
  };

  const handleViewDetails = (product: Product) => {
    setSelectedProduct(product);
    setIsProductDetailsOpen(true);
    // Simulate view tracking
    product.views += 1;
  };

  /**
   * The bag's checkout button.
   *
   * The order is placed on the checkout page, where the customer gives
   * their delivery details and the server checks the total.
   */
  const handleCheckout = async () => {
    if (cart.length === 0) {
      showNotification('Your bag is empty', 'error');
      return;
    }

    window.location.href = '/checkout';
  };
  const cartCount = cart.length;

  const handleDropdownToggle = useCallback((dropdown: string) => {
    closeAllDropdowns();
    switch (dropdown) {
      case 'price':
        setIsPriceDropdownOpen(prev => !prev);
        break;
      case 'condition':
        setIsConditionDropdownOpen(prev => !prev);
        break;
      case 'occasion':
        setIsOccasionDropdownOpen(prev => !prev);
        break;
      case 'sort':
        setIsSortDropdownOpen(prev => !prev);
        break;
    }
  }, [closeAllDropdowns]);

  // Memoized price ranges based on currency
  const priceRanges = useMemo(() => {
    const { symbol, currency } = companyCurrency;
    
    const ranges = {
      TND: [
        { value: 'All', label: 'All Prices' },
        { value: 'Under 30', label: `Under ${symbol}30` },
        { value: '30 - 75', label: `${symbol}30 - ${symbol}75` },
        { value: '75 - 150', label: `${symbol}75 - ${symbol}150` },
        { value: '150 - 300', label: `${symbol}150 - ${symbol}300` },
        { value: '300+', label: `${symbol}300+` },
        { value: 'Custom', label: 'Custom Range' }
      ],
      EUR: [
        { value: 'All', label: 'All Prices' },
        { value: 'Under 10', label: `Under ${symbol}10` },
        { value: '10 - 25', label: `${symbol}10 - ${symbol}25` },
        { value: '25 - 50', label: `${symbol}25 - ${symbol}50` },
        { value: '50 - 100', label: `${symbol}50 - ${symbol}100` },
        { value: '100+', label: `${symbol}100+` },
        { value: 'Custom', label: 'Custom Range' }
      ],
      GBP: [
        { value: 'All', label: 'All Prices' },
        { value: 'Under 8', label: `Under ${symbol}8` },
        { value: '8 - 20', label: `${symbol}8 - ${symbol}20` },
        { value: '20 - 40', label: `${symbol}20 - ${symbol}40` },
        { value: '40 - 80', label: `${symbol}40 - ${symbol}80` },
        { value: '80+', label: `${symbol}80+` },
        { value: 'Custom', label: 'Custom Range' }
      ],
      JPY: [
        { value: 'All', label: 'All Prices' },
        { value: 'Under 1000', label: `Under ${symbol}1,000` },
        { value: '1000 - 2500', label: `${symbol}1,000 - ${symbol}2,500` },
        { value: '2500 - 5000', label: `${symbol}2,500 - ${symbol}5,000` },
        { value: '5000 - 10000', label: `${symbol}5,000 - ${symbol}10,000` },
        { value: '10000+', label: `${symbol}10,000+` },
        { value: 'Custom', label: 'Custom Range' }
      ],
      INR: [
        { value: 'All', label: 'All Prices' },
        { value: 'Under 500', label: `Under ${symbol}500` },
        { value: '500 - 1500', label: `${symbol}500 - ${symbol}1,500` },
        { value: '1500 - 3000', label: `${symbol}1,500 - ${symbol}3,000` },
        { value: '3000 - 6000', label: `${symbol}3,000 - ${symbol}6,000` },
        { value: '6000+', label: `${symbol}6,000+` },
        { value: 'Custom', label: 'Custom Range' }
      ],
      AED: [
        { value: 'All', label: 'All Prices' },
        { value: 'Under 40', label: `Under ${symbol}40` },
        { value: '40 - 100', label: `${symbol}40 - ${symbol}100` },
        { value: '100 - 200', label: `${symbol}100 - ${symbol}200` },
        { value: '200 - 400', label: `${symbol}200 - ${symbol}400` },
        { value: '400+', label: `${symbol}400+` },
        { value: 'Custom', label: 'Custom Range' }
      ]
    };

    return ranges[currency as keyof typeof ranges] || [
      { value: 'All', label: 'All Prices' },
      { value: 'Under 10', label: `Under ${symbol}10` },
      { value: '10 - 25', label: `${symbol}10 - ${symbol}25` },
      { value: '25 - 50', label: `${symbol}25 - ${symbol}50` },
      { value: '50 - 100', label: `${symbol}50 - ${symbol}100` },
      { value: '100+', label: `${symbol}100+` },
      { value: 'Custom', label: 'Custom Range' }
    ];
  }, [companyCurrency]);

  // Skeleton card for loading state — shown inline (not a full-page blocker)
  const SkeletonCard = () => (
    <div className="bg-white rounded-xl sm:rounded-2xl overflow-hidden shadow-sm border border-gray-100">
      <div className="aspect-[3/4] bg-gray-200 animate-pulse" />
      <div className="p-2.5 sm:p-4 space-y-2 sm:space-y-2.5">
        <div className="flex justify-between gap-2">
          <div className="h-3 w-16 bg-gray-200 rounded animate-pulse" />
          <div className="h-4 w-8 bg-gray-200 rounded-full animate-pulse" />
        </div>
        <div className="h-4 w-full bg-gray-200 rounded animate-pulse" />
        <div className="h-4 w-3/4 bg-gray-200 rounded animate-pulse" />
        <div className="h-5 w-14 bg-gray-200 rounded animate-pulse" />
        <div className="flex gap-2 pt-1">
          <div className="h-9 flex-1 bg-gray-200 rounded-xl animate-pulse" />
          <div className="h-9 w-14 bg-gray-200 rounded-xl animate-pulse" />
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-white">
      <ScrollProgress />
      {/* Header */}
      <header className={`sticky top-0 z-50 transition-all duration-300 ${isScrolled ? 'shadow-lg' : 'shadow-sm'}`} style={{ backgroundColor: theme.background }}>
        {/* Top Promo Banner */}
        <div className="text-center py-1.5 sm:py-2 px-4 text-[11px] sm:text-sm font-medium luxury-shimmer text-white overflow-hidden" style={{ backgroundColor: theme.primary }}>
          <span className="inline-block">✨ Next Drop: Friday at 21:00 Tunis Time ✨</span>
        </div>

        {/* Main Header */}
        <div className="bg-white border-b border-gray-200">
          <div className="w-full px-2 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between gap-1 sm:gap-3 md:gap-6 h-16 sm:h-24 md:h-28 lg:h-32">
              {/* Left - Navigation */}
              <div className="flex items-center space-x-1.5 sm:space-x-3 md:space-x-6">
                <button
                  onClick={() => window.location.href = '/products'}
                  className="text-[11px] sm:text-xs md:text-sm font-semibold text-gray-900 hover:text-gray-600 transition-colors whitespace-nowrap tracking-wide py-3.5 sm:py-0"
                >
                  SHOP
                </button>
                {/* <button
                  onClick={() => window.location.href = '/try-on'}
                  className="text-[9px] sm:text-xs md:text-sm font-semibold text-gray-900 hover:text-gray-600 transition-colors whitespace-nowrap tracking-wide"
                >
                  TRY-ON
                </button> */}
              </div>

              {/* Center - Logo */}
              <div
                onClick={() => window.location.href = '/'}
                className="flex items-center justify-center hover:opacity-90 transition-opacity duration-300 cursor-pointer flex-1 min-w-0"
              >
                <img
                  src="/images/mery-rose-logo.webp"
                  alt="Mery Rose"
                  className="w-32 sm:w-44 md:w-56 lg:w-72 h-auto max-w-full object-contain"
                />
              </div>

              {/* Right - Icons */}
              <div className="flex items-center space-x-0.5 sm:space-x-2 md:space-x-4">
                {/* Wishlist */}
                <button
                  onClick={() => setIsWishlistOpen(true)}
                  className="relative p-3 sm:p-1.5 text-gray-700 hover:text-[var(--color-primary)] transition-colors"
                  aria-label="Wishlist"
                >
                  <svg className="w-5 h-5 sm:w-5 sm:h-5 md:w-6 md:h-6" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                    <path d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z" />
                  </svg>
                  {wishlist.length > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 text-white text-[9px] sm:text-[10px] rounded-full h-3.5 w-3.5 sm:h-4 sm:w-4 flex items-center justify-center font-bold" style={{ backgroundColor: theme.primary }}>
                      {wishlist.length}
                    </span>
                  )}
                </button>

                {/* Cart */}
                <button
                  onClick={() => setIsCartOpen(true)}
                  className="relative p-3 sm:p-1.5 text-gray-700 hover:text-[var(--color-primary)] transition-colors"
                  aria-label="Shopping bag"
                >
                  <svg className="w-5 h-5 sm:w-5 sm:h-5 md:w-6 md:h-6" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                    <path d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007Z" />
                  </svg>
                  {cartCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 text-white text-[9px] sm:text-[10px] rounded-full h-3.5 w-3.5 sm:h-4 sm:w-4 flex items-center justify-center font-bold" style={{ backgroundColor: theme.primary }}>
                      {cartCount}
                    </span>
                  )}
                </button>

                {/* User Menu */}
                {user ? (
                  <div className="relative group">
                    <button className="flex items-center p-0.5 sm:p-1 hover:bg-gray-100 rounded-lg transition-colors">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white text-sm font-bold" style={{ backgroundColor: theme.primary }}>
                        {profilePicture ? (
                          <img src={profilePicture} alt="Profile" className="w-full h-full object-cover rounded-full" />
                        ) : (
                          <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                          </svg>
                        )}
                      </div>
                    </button>

                    <div className="absolute right-0 mt-2 w-48 bg-white rounded-lg shadow-xl border border-gray-200 py-2 z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                      <button
                        onClick={() => window.location.href = '/profile'}
                        className="flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                      >
                        My Profile
                      </button>
                      <button
                        onClick={() => window.location.href = '/orders'}
                        className="flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                      >
                        My Orders
                      </button>
                      <button
                        onClick={handleLogout}
                        className="flex items-center w-full px-4 py-2 text-sm text-red-600 hover:bg-gray-50"
                      >
                        Sign Out
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => window.location.href = '/login'}
                    className="px-2.5 sm:px-3 md:px-4 py-3.5 sm:py-1.5 rounded-lg text-[11px] sm:text-xs md:text-sm font-semibold text-white transition-all hover:opacity-90 whitespace-nowrap"
                    style={{ backgroundColor: theme.primary }}
                  >
                    Sign In
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>
      {/* Hero Section with Background Image */}
      <section
        data-cinematic="catalogue-hero"
        className="relative py-12 sm:py-20 text-white overflow-hidden"
        style={{
          background: `linear-gradient(to right, ${theme.primary}dd, ${theme.primaryHover}dd)`
        }}
      >
        <div className="absolute inset-0">
          <img
            data-cinematic="catalogue-hero-media"
            src="/images/premium-7ba67846.webp"
            alt="Products background"
            className="w-full h-full object-cover opacity-30"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent"></div>
        </div>

        <div
          data-cinematic="catalogue-hero-copy"
          className="relative z-10 max-w-7xl mx-auto px-4 text-center flex flex-col items-center"
        >
          <h1
            data-cinematic="catalogue-hero-title"
            className="text-3xl sm:text-5xl md:text-6xl font-bold mb-3 sm:mb-4 break-words"
          >
            {company?.name ? `${company.name} Products` : 'Mery Rose Products'}
          </h1>
          <p
            data-cinematic="catalogue-hero-lede"
            className="text-base sm:text-2xl mb-4 sm:mb-8 opacity-90 text-center"
          >
            Discover our complete collection of premium secondhand items
          </p>
          <p
            data-cinematic="catalogue-hero-note"
            className="text-sm sm:text-lg opacity-80 max-w-2xl mx-auto"
          >
            {company?.description || 'Discover the latest arrivals from the past 7 days. Curated finds that just hit our virtual shelves.'}
          </p>
        </div>
      </section>

      {/* Filters Section - Optimized & Clean */}
      <section
        data-cinematic="catalogue-filters"
        className="py-5 sm:py-8 bg-gradient-to-b from-gray-50 to-white border-b border-gray-100"
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-4">
          {/* The categories — tabs with a hairline under the chosen one */}
          <div className="-mx-3 px-3 mb-6 sm:mx-0 sm:px-0 sm:mb-10">
            <div className="flex gap-4 sm:gap-7 overflow-x-auto snap-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:justify-center sm:overflow-x-visible">
              {CATEGORY_FILTERS.map((category) => (
                <button
                  key={category}
                  onClick={() => setSelectedCategory(category)}
                  data-cinematic="catalogue-pill"
                  className={`catalogue-tab shrink-0 snap-start px-1 py-2 text-xs sm:text-sm transition-colors duration-300 ${
                    selectedCategory === category ? 'is-active' : ''
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          {/* The drop-downs — quiet lines of text, no boxes */}
          <div
            data-cinematic="catalogue-filter-row"
            className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-5 sm:gap-x-12 max-w-4xl mx-auto"
          >
            {/* Price Filter */}
            <div className="relative dropdown-container">
              <button
                onClick={() => handleDropdownToggle('price')}
                className="catalogue-trigger"
              >
                <span className="text-left">
                  {priceRange === 'All' ? 'All Prices' : 
                   priceRanges.find(range => range.value === priceRange)?.label || priceRange}
                </span>
                <svg className={`w-4 h-4 transition-transform duration-200 ${isPriceDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {isPriceDropdownOpen && (
                <div className="catalogue-panel absolute top-full left-0 right-0 mt-1.5 z-50">
                  {priceRanges.map((option) => (
                    <button
                      key={option.value}
                      onClick={() => {
                        setPriceRange(option.value === 'All' ? 'All' : option.value);
                        setIsPriceDropdownOpen(false);
                      }}
                      className={`w-full px-3 sm:px-4 py-3 sm:py-2 text-left text-xs sm:text-sm text-black hover:bg-gray-50 transition-colors ${
                        priceRange === option.value ? 'font-medium' : ''
                      }`}
                      style={{ color: priceRange === option.value ? theme.primary : 'black' }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Size Filter */}
            <button
              onClick={() => setIsSizeSelectorOpen(true)}
              className="catalogue-trigger"
            >
              <span className="text-left">
                {selectedSizes.length === 0 
                  ? 'All Sizes' 
                  : selectedSizes.length === 1 
                    ? selectedSizes[0]
                    : `${selectedSizes.length} sizes`
                }
              </span>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {/* Condition Filter */}
            <div className="relative dropdown-container">
              <button
                onClick={() => handleDropdownToggle('condition')}
                className="catalogue-trigger"
              >
                <span className="text-left">{selectedCondition === 'All' ? 'All Conditions' : selectedCondition}</span>
                <svg className={`w-4 h-4 transition-transform duration-200 ${isConditionDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {isConditionDropdownOpen && (
                <div className="catalogue-panel absolute top-full left-0 right-0 mt-1.5 z-50">
                  {['All', 'New with tags', 'Excellent', 'Very Good', 'Good', 'Fair'].map((option) => (
                    <button
                      key={option}
                      onClick={() => {
                        setSelectedCondition(option === 'All' ? 'All' : option);
                        setIsConditionDropdownOpen(false);
                      }}
                      className={`w-full px-3 sm:px-4 py-3 sm:py-2 text-left text-xs sm:text-sm text-black hover:bg-gray-50 transition-colors ${
                        selectedCondition === option ? 'font-medium' : ''
                      }`}
                      style={{ color: selectedCondition === option ? theme.primary : 'black' }}
                    >
                      {option === 'All' ? 'All Conditions' : option}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Occasion Filter */}
            <div className="relative dropdown-container">
              <button
                onClick={() => handleDropdownToggle('occasion')}
                className="catalogue-trigger"
              >
                <span className="text-left">{selectedOccasion === 'All' ? 'All Occasions' : selectedOccasion}</span>
                <svg className={`w-4 h-4 transition-transform duration-200 ${isOccasionDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {isOccasionDropdownOpen && (
                <div className="catalogue-panel absolute top-full left-0 right-0 mt-1.5 z-50">
                  {['All', 'Party & Night Out', 'Casual Everyday', 'Work & Office', 'Date Night', 'Weekend Vibes', 'Special Events'].map((option) => (
                    <button
                      key={option}
                      onClick={() => {
                        setSelectedOccasion(option === 'All' ? 'All' : option);
                        setIsOccasionDropdownOpen(false);
                      }}
                      className={`w-full px-3 sm:px-4 py-3 sm:py-2 text-left text-xs sm:text-sm text-black hover:bg-gray-50 transition-colors ${
                        selectedOccasion === option ? 'font-medium' : ''
                      }`}
                      style={{ color: selectedOccasion === option ? theme.primary : 'black' }}
                    >
                      {option === 'All' ? 'All Occasions' : option}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Sort Filter */}
            <div className="relative dropdown-container">
              <button
                onClick={() => handleDropdownToggle('sort')}
                className="catalogue-trigger"
              >
                <span className="text-left">
                  {sortBy === 'newest' ? 'Newest First' :
                   sortBy === 'price-low' ? 'Price: Low to High' :
                   sortBy === 'price-high' ? 'Price: High to Low' :
                   sortBy === 'brand' ? 'Brand A-Z' :
                   sortBy === 'popular' ? 'Most Popular' :
                   sortBy === 'custom' ? 'Featured' : 'Featured'}
                </span>
                <svg className={`w-4 h-4 transition-transform duration-200 ${isSortDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {isSortDropdownOpen && (
                <div className="catalogue-panel absolute top-full left-0 right-0 mt-1.5 z-50">
                  {[
                    { value: 'custom', label: 'Featured' },
                    { value: 'newest', label: 'Newest First' },
                    { value: 'price-low', label: 'Price: Low to High' },
                    { value: 'price-high', label: 'Price: High to Low' },
                    { value: 'brand', label: 'Brand A-Z' },
                    { value: 'popular', label: 'Most Popular' }
                  ].map((option) => (
                    <button
                      key={option.value}
                      onClick={() => {
                        setSortBy(option.value);
                        setIsSortDropdownOpen(false);
                      }}
                      className={`w-full px-3 sm:px-4 py-3 sm:py-2 text-left text-xs sm:text-sm text-black hover:bg-gray-50 transition-colors ${
                        sortBy === option.value ? 'font-medium' : ''
                      }`}
                      style={{ color: sortBy === option.value ? theme.primary : 'black' }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Custom Price Range - Improved */}
          {priceRange === 'Custom' && (
            <div className="flex items-center justify-center space-x-4 mt-5 sm:mt-6 p-3 sm:p-4 bg-white rounded-xl shadow-sm border border-gray-200 max-w-md mx-auto">
              <span className="text-xs sm:text-sm font-medium text-gray-600">Price Range:</span>
              <div className="flex items-center space-x-2">
                <span className="text-xs sm:text-sm text-gray-500">{companyCurrency.symbol}</span>
                <input
                  type="number"
                  placeholder="0"
                  value={customPriceMin}
                  onChange={(e) => setCustomPriceMin(e.target.value)}
                  className="w-16 sm:w-20 px-2 sm:px-3 py-2 border border-gray-200 rounded-lg text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-opacity-30 text-center"
                />
                <span className="text-xs sm:text-sm text-gray-400">to</span>
                <span className="text-xs sm:text-sm text-gray-500">{companyCurrency.symbol}</span>
                <input
                  type="number"
                  placeholder="∞"
                  value={customPriceMax}
                  onChange={(e) => setCustomPriceMax(e.target.value)}
                  className="w-16 sm:w-20 px-2 sm:px-3 py-2 border border-gray-200 rounded-lg text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-opacity-30 text-center"
                />
              </div>
              <div className="text-[10px] sm:text-xs text-gray-500">
                {companyCurrency.currency}
              </div>
            </div>
          )}

          {/* Active Filters & Clear Button */}
          {(selectedCategory !== 'All' || selectedCondition !== 'All' || selectedOccasion !== 'All' || selectedBrand !== 'All' || selectedSizes.length > 0 || priceRange !== 'All' || customPriceMin || customPriceMax || searchQuery) && (
            <div className="text-center mt-6">
              <div className="inline-flex items-center gap-2 sm:gap-3 max-w-full px-4 sm:px-6 py-2.5 sm:py-3 bg-white rounded-full shadow-md border border-gray-200">
                <span className="text-xs sm:text-sm text-gray-600 text-left break-words">
                  {[
                    selectedCategory !== 'All' && selectedCategory,
                    selectedOccasion !== 'All' && selectedOccasion,
                    selectedCondition !== 'All' && selectedCondition,
                    selectedBrand !== 'All' && selectedBrand,
                    selectedSizes.length > 0 && `Size: ${selectedSizes.join(', ')}`,
                    priceRange !== 'All' && priceRange !== 'Custom' && 
                      priceRanges.find(range => range.value === priceRange)?.label,
                    priceRange === 'Custom' && (customPriceMin || customPriceMax) && 
                      `${companyCurrency.symbol}${customPriceMin || '0'} - ${companyCurrency.symbol}${customPriceMax || '∞'}`,
                    searchQuery && `"${searchQuery}"`
                  ].filter(Boolean).join(' • ')}
                </span>
                <button
                  onClick={() => {
                    setSelectedCategory('All');
                    setSelectedCondition('All');
                    setSelectedOccasion('All');
                    setSelectedBrand('All');
                    setSelectedSizes([]);
                    setPriceRange('All');
                    setCustomPriceMin('');
                    setCustomPriceMax('');
                    setSearchQuery('');
                  }}
                  className="inline-flex items-center space-x-1 px-3 py-1 text-xs font-medium text-white rounded-full hover:scale-105 transition-all duration-200"
                  style={{ backgroundColor: theme.primary }}
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                  <span>Clear</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Products Grid */}
      <section className="py-8 sm:py-12 bg-white">
        <div className="max-w-7xl mx-auto px-3 sm:px-4">
          {/* Results Header */}
          <div
            data-cinematic="catalogue-head"
            className="flex justify-between items-center mb-5 sm:mb-8"
          >
            <div className="min-w-0">
              <h2
                data-cinematic="catalogue-head-title"
                className="text-xl sm:text-3xl font-bold text-gray-900"
              >
                {/*
                 * The number is counted up to whatever the collection holds
                 * at that moment, so a filter that narrows the shop is seen
                 * as well as read.
                 */}
                <span data-cinematic="catalogue-head-count" data-count={sortedProducts.length}>
                  {sortedProducts.length}
                </span>{' '}
                Products
              </h2>
              <p
                data-cinematic="catalogue-head-note"
                className="text-xs sm:text-sm text-gray-600 mt-1 line-clamp-2"
              >
                {selectedCategory !== 'All' && `${selectedCategory} • `}
                {selectedOccasion !== 'All' && `${selectedOccasion} • `}
                {selectedBrand !== 'All' && `${selectedBrand} • `}
                {selectedSizes.length > 0 && `Size${selectedSizes.length > 1 ? 's' : ''} ${selectedSizes.join(', ')} • `}
                {selectedCondition !== 'All' && `${selectedCondition} condition • `}
                {priceRange !== 'All' && priceRange !== 'Custom' && `${priceRange} • `}
                {priceRange === 'Custom' && (customPriceMin || customPriceMax) && 
                  `$${customPriceMin || '0'} - $${customPriceMax || '∞'} • `}
                {selectedCategory === 'All' && selectedCondition === 'All' && selectedOccasion === 'All' && selectedBrand === 'All' && selectedSizes.length === 0 && priceRange === 'All' && !customPriceMin && !customPriceMax ? 'All products' : 'Filtered results'}
              </p>
            </div>
          </div>

          {/* Products Grid */}
          {loading ? (
            // Skeleton grid while products are loading
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4 lg:gap-5 xl:gap-6">
              {Array.from({ length: 8 }).map((_, i) => <SkeletonCard key={i} />)}
            </div>
          ) : sortedProducts.length === 0 ? (
            <div className="text-center py-16">
              <div className="text-6xl mb-4">🔍</div>
              <h3 className="text-2xl font-bold text-gray-900 mb-2">No Items Found</h3>
              <p className="text-gray-600 mb-6">
                {searchQuery || selectedCategory !== 'All' || selectedCondition !== 'All' || priceRange !== 'All'
                  ? 'Try adjusting your filters or search terms'
                  : 'No products available at the moment. Check back soon!'
                }
              </p>
              {(searchQuery || selectedCategory !== 'All' || selectedCondition !== 'All' || priceRange !== 'All') && (
                <button 
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('All');
                    setSelectedCondition('All');
                    setPriceRange('All');
                  }}
                  className="px-6 py-3 rounded-lg font-medium text-white hover:opacity-90 transition-opacity"
                  style={{ backgroundColor: theme.primary }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4 lg:gap-5 xl:gap-6">
              {visibleProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onAddToCart={addToCart}
                  onToggleWishlist={toggleWishlist}
                  onViewDetails={handleViewDetails}
                  isWishlisted={wishlist.includes(product.id)}
                  isInCart={cartItemIds.has(product.id)}
                  currencySymbol={companyCurrency.symbol}
                />
              ))}
            </div>
          )}


          {/* Load More / Pagination */}
          {sortedProducts.length > 0 && (
            <div className="text-center mt-8 sm:mt-12">
              {/* The marker that asks for the next row of pieces. */}
              <div ref={moreSentinelRef} aria-hidden="true" className="h-px" />

              <p className="text-gray-600 mb-4 text-sm">
                {hasMore
                  ? `Showing ${visibleProducts.length} of ${sortedProducts.length} — more is on its way`
                  : `Showing all ${sortedProducts.length} items`}
              </p>

              {hasMore && (
                <div className="flex justify-center mb-6">
                  <span className="inline-flex items-center gap-2 text-xs text-gray-500">
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-gray-300 border-t-[color-mix(in_srgb,var(--color-primary,#8b1538)_70%,white)]" />
                    Fetching more pieces
                  </span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row justify-center gap-3 sm:gap-0 sm:space-x-4">
                <button
                  onClick={() => window.location.href = '/daily-edit'}
                  className="w-full sm:w-auto px-6 py-3 rounded-lg font-medium border border-gray-300 text-gray-700 hover:bg-gray-50 transition-colors"
                >
                  View {company?.name || 'Daily'} Edit
                </button>
                <button
                  onClick={() => window.location.href = '/'}
                  className="w-full sm:w-auto px-6 py-3 rounded-lg font-semibold transition-all duration-300 hover:scale-105 shadow-lg hover:shadow-xl text-white"
                  style={{ backgroundColor: theme.primary }}
                  onMouseEnter={(e) => e.currentTarget.style.backgroundColor = theme.primaryHover}
                  onMouseLeave={(e) => e.currentTarget.style.backgroundColor = theme.primary}
                >
                  Back to Home
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Product Details Modal */}
      <ProductDetails
        product={selectedProduct}
        isOpen={isProductDetailsOpen}
        onClose={() => setIsProductDetailsOpen(false)}
        onAddToCart={addToCart}
        onToggleWishlist={toggleWishlist}
        isWishlisted={selectedProduct ? wishlist.includes(selectedProduct.id) : false}
        isInCart={selectedProduct ? cartItemIds.has(selectedProduct.id) : false}
        currencySymbol={companyCurrency.symbol}
      />

      {/* Notification */}
      <Notification 
        message={notification.message}
        type={notification.type}
        isVisible={notification.isVisible}
        onClose={() => setNotification(prev => ({ ...prev, isVisible: false }))}
      />

      {/* Cart Modal */}
      <Cart 
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        cart={cart}
        onRemove={removeFromCart}
        total={cartTotal}
        onCheckout={handleCheckout}
        user={user}
        currencySymbol={companyCurrency.symbol}
      />

      {/* Wishlist Modal */}
      <Wishlist
        isOpen={isWishlistOpen}
        onClose={() => setIsWishlistOpen(false)}
        wishlist={products.filter(p => wishlist.includes(p.id))}
        onAddToCart={addToCart}
        onRemove={toggleWishlist}
        isGuest={!user}
        onViewDetails={(product) => {
          setSelectedProduct(product);
          setIsProductDetailsOpen(true);
          setIsWishlistOpen(false);
        }}
        currencySymbol={companyCurrency.symbol}
      />

      {/* User Orders Modal */}
      <UserOrders 
        isOpen={isOrdersOpen}
        onClose={() => setIsOrdersOpen(false)}
        user={user}
      />

      {/* Size Selector Modal */}
      <SizeSelector
        isOpen={isSizeSelectorOpen}
        onClose={() => setIsSizeSelectorOpen(false)}
        selectedSizes={selectedSizes}
        onSizeChange={setSelectedSizes}
        availableSizes={sizes}
      />

      {/* Customer review form — opened from a `?review` link */}
      <ReviewDialog
        open={isReviewOpen}
        onClose={() => setIsReviewOpen(false)}
        companyId={company?.id}
      />
    </div>
  );
}