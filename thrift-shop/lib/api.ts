// API configuration for connecting to separate backend
import {
  useSupabaseProducts,
  getCompanyProductsFromSupabase,
  getProductFromSupabase,
} from './supabaseProducts';
import { getVisitorKey } from './visitor';
import { BACKUP_API_URL, canFailOver, isReadOnly } from './backupApi';

// The Railway app this used to point at has been deleted (every route now
// answers "Application not found"), and the Fly.io account that answered next
// was suspended for non-payment. The API now lives on Vercel, beside its
// database, so the shop and its catalogue are never far apart.
const BACKEND_URL = 'https://thrift-shop-api.vercel.app/api';

// Ensure the URL is absolute and properly formatted
const getApiBaseUrl = () => {
  const envUrl = process.env.NEXT_PUBLIC_API_URL;
  
  // If in production (Render, Railway, Vercel), use env var or fallback to Render backend
  if (typeof window !== 'undefined' && 
      (window.location.hostname.includes('onrender.com') || 
       window.location.hostname.includes('railway.app') || 
       window.location.hostname.includes('vercel.app'))) {
    const productionUrl = envUrl || BACKEND_URL;
    return productionUrl;
  }
  
  // Use env var if set
  if (envUrl) {
    return envUrl;
  }
  
  // Default to the live backend
  return BACKEND_URL;
};

const API_BASE_URL = getApiBaseUrl();

class ApiClient {
  private baseURL: string;

  constructor(baseURL: string = API_BASE_URL) {
    this.baseURL = baseURL;
  }

  private async request(endpoint: string, options: RequestInit = {}) {
    try {
      return await this.fetchFrom(this.baseURL, endpoint, options);
    } catch (error) {
      // The second backend answers reads that never reached the shop.
      // Writes are not retried: its database is a copy, and anything written
      // there would never reach the live one.
      const canTryBackup =
        isReadOnly(options.method) &&
        canFailOver(error) &&
        !!BACKUP_API_URL &&
        BACKUP_API_URL !== this.baseURL;

      if (!canTryBackup) {
        this.logFailure(error);
        throw error;
      }

      console.warn('Primary backend unreachable, using the second backend for', endpoint);
      try {
        return await this.fetchFrom(BACKUP_API_URL, endpoint, options);
      } catch (backupError) {
        // Both are down — this is the failure worth reporting.
        this.logFailure(backupError);
        throw backupError;
      }
    }
  }

  /**
   * A request that failed for good is worth an error in the console.
   *
   * A 404 is not: the API says "there is nothing here", and the shop asks for
   * things that do not exist on purpose.
   */
  private logFailure(error: unknown) {
    if ((error as { status?: number })?.status !== 404) {
      console.error('API request failed:', error);
    }
  }

  private async fetchFrom(baseURL: string, endpoint: string, options: RequestInit = {}) {
    const url = `${baseURL}${endpoint}`;
    
    // Get token from localStorage
    const token = typeof window !== 'undefined' ? localStorage.getItem('auth-token') : null;

    // The visitor key tells the API which votes are this browser's, so a piece
    // the visitor already loved comes back with its heart already pressed.
    const visitorKey = typeof window !== 'undefined' ? getVisitorKey() : '';
    
    // Add timeout to prevent hanging requests
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout
    
    const config: RequestInit = {
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(visitorKey && { 'x-visitor-key': visitorKey }),
        ...options.headers,
      },
      signal: controller.signal,
      ...options,
    };

    try {
      const response = await fetch(url, config);
      clearTimeout(timeoutId);
      
      if (!response.ok) {
        // Handle authentication errors
        if (response.status === 401) {
          // Clear invalid token
          if (typeof window !== 'undefined') {
            localStorage.removeItem('auth-token');
            localStorage.removeItem('user');
          }
          
          const errorData = await response.json().catch(() => ({ error: 'Session expired. Please sign in again.' }));
          const error = new Error(errorData.error || 'Session expired. Please sign in again.');
          (error as any).status = 401;
          throw error;
        }
        
        const errorData = await response.json().catch(() => ({ error: 'Network error' }));
        const error = new Error(errorData.error || `HTTP error! status: ${response.status}`);
        (error as any).status = response.status;
        throw error;
      }

      return await response.json();
    } catch (error) {
      clearTimeout(timeoutId);

      // Handle timeout errors
      if (error instanceof Error && error.name === 'AbortError') {
        const timeoutError = new Error('Request timeout - server not responding');
        (timeoutError as any).status = 408;
        // The server never answered, so the second backend may answer instead.
        (timeoutError as any).unreachable = true;
        throw timeoutError;
      }

      throw error;
    }
  }

  // Auth endpoints
  async register(userData: { 
    email: string; 
    password: string; 
    name?: string;
    companyId?: number;
    verificationCode?: string;
    userInfo?: {
      fullName: string;
      email: string;
      phone: string;
      optionalPhone: string;
      address: string;
      city: string;
      state: string;
      zipCode: string;
      country: string;
    }
  }) {
    return this.request('/auth/register', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  }

  async login(credentials: { email: string; password: string }) {
    return this.request('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
  }

  async logout() {
    return this.request('/auth/logout', { method: 'POST' });
  }

  async getCurrentUser() {
    return this.request('/auth/me');
  }

  // Products endpoints
  async getProducts(params: {
    page?: number;
    limit?: number;
    category?: string;
    brand?: string;
    search?: string;
    sortBy?: string;
    minPrice?: number;
    maxPrice?: number;
    companyId?: number;
  } = {}) {
    if (useSupabaseProducts()) {
      return getCompanyProductsFromSupabase(params.companyId || 2, params);
    }

    const queryString = new URLSearchParams(
      Object.entries(params).reduce((acc, [key, value]) => {
        if (value !== undefined && value !== null && (typeof value === 'number' || value !== '')) {
          acc[key] = value.toString();
        }
        return acc;
      }, {} as Record<string, string>)
    ).toString();

    return this.request(`/products${queryString ? `?${queryString}` : ''}`);
  }

  /**
   * Virtual try-on.
   *
   * The free provider is a shared GPU: a generation can take 10-90s while
   * the Space wakes up, so this uses its own generous timeout instead of
   * the short one the rest of the API uses.
   */
  async tryOn(
    payload: {
      model_image: string;
      garment_image: string;
      garment_type?: 'upper' | 'lower' | 'overall' | 'accessory';
      garment_description?: string;
    },
    timeoutMs = 150000,
  ): Promise<{ image: string; attempts?: number; space?: string; garment_type?: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${this.baseURL}/tryon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const message = (data as { error?: string })?.error || `Try-on failed (HTTP ${response.status}).`;
        const error = new Error(message) as Error & { status?: number };
        error.status = response.status;
        throw error;
      }

      return data as { image: string; attempts?: number; space?: string };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(
          'The try-on took too long. The free GPU is busy right now — please try again in a minute.',
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async getCompanyProducts(companyId: number, params: {
    page?: number;
    limit?: number;
    category?: string;
    brand?: string;
    search?: string;
    sortBy?: string;
    minPrice?: number;
    maxPrice?: number;
  } = {}) {
    // Validate companyId - use fallback if invalid
    let validCompanyId = companyId;
    if (!companyId || isNaN(companyId) || companyId <= 0) {
      console.warn(`Invalid company ID: ${companyId}, using fallback company ID: 2`);
      validCompanyId = 2; // Fallback to Mery Rose
    }

    if (useSupabaseProducts()) {
      return getCompanyProductsFromSupabase(validCompanyId, params);
    }

    const queryString = new URLSearchParams(
      Object.entries({ sortBy: 'custom', ...params }).reduce((acc, [key, value]) => {
        if (value !== undefined && value !== null && (typeof value === 'number' || value !== '')) {
          acc[key] = value.toString();
        }
        return acc;
      }, {} as Record<string, string>)
    ).toString();

    return this.request(`/products/company/${validCompanyId}${queryString ? `?${queryString}` : ''}`);
  }

  async getProduct(id: string) {
    if (useSupabaseProducts()) {
      return getProductFromSupabase(id);
    }
    return this.request(`/products/${id}`);
  }

  async createProduct(productData: any) {
    return this.request('/products', {
      method: 'POST',
      body: JSON.stringify(productData),
    });
  }

  async updateProduct(id: string, productData: any) {
    return this.request(`/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(productData),
    });
  }

  async deleteProduct(id: string) {
    return this.request(`/products/${id}`, { method: 'DELETE' });
  }

  async getCategories() {
    return this.request('/products/meta/categories');
  }

  async getBrands() {
    return this.request('/products/meta/brands');
  }

  // Orders endpoints
  async getOrders() {
    return this.request('/orders');
  }

  async createOrder(orderData: {
    items: Array<{ product_id: number; quantity: number }>;
    shipping_address: any;
    billing_address?: any;
    payment_method: string;
    contact_info?: any;
  }) {
    return this.request('/orders', {
      method: 'POST',
      body: JSON.stringify(orderData),
    });
  }

  /**
   * The price of a bag, checked by the server.
   *
   * The storefront asks for this before the order is placed, so the total
   * it shows the customer is the total the shop will charge. It works for
   * a bag that belongs to a guest as well as one that belongs to a
   * customer — no account needed.
   */
  async quoteOrder(items: Array<{ product_id: number; quantity: number }>) {
    return this.request('/orders/quote', {
      method: 'POST',
      body: JSON.stringify({ items }),
    });
  }

  async getOrder(id: string) {
    return this.request(`/orders/${id}`);
  }

  async updateOrderStatus(id: string, status: string) {
    return this.request(`/orders/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  async markOrderDelivered(id: number) {
    return this.request(`/orders/${id}/deliver`, {
      method: 'POST',
    });
  }

  // User endpoints
  async getUserProfile() {
    return this.request('/users/profile');
  }

  async updateUserProfile(profileData: { name?: string; profile_picture?: string | null }) {
    return this.request('/users/profile', {
      method: 'PUT',
      body: JSON.stringify(profileData),
    });
  }

  // Wishlist endpoints
  async getWishlist() {
    return this.request('/wishlist');
  }

  async addToWishlist(productId: number) {
    return this.request('/wishlist', {
      method: 'POST',
      body: JSON.stringify({ productId }),
    });
  }

  async removeFromWishlist(productId: number) {
    return this.request(`/wishlist/${productId}`, { method: 'DELETE' });
  }

  async getWishlistIds() {
    return this.request('/wishlist/ids');
  }

  async clearWishlist() {
    return this.request('/wishlist', { method: 'DELETE' });
  }

  async addReview(reviewData: { product_id: number; rating: number; comment?: string }) {
    return this.request('/users/reviews', {
      method: 'POST',
      body: JSON.stringify(reviewData),
    });
  }

  async getUserReviews() {
    return this.request('/users/reviews');
  }

  // User Information endpoints
  async getUserInfo() {
    try {
      return await this.request('/users/info');
    } catch (error: any) {
      // 404 is expected when user hasn't saved info yet - don't log as error
      if (error?.status === 404) {
        throw error; // Re-throw but without logging
      }
      throw error;
    }
  }

  async saveUserInfo(userInfo: {
    fullName: string;
    email: string;
    phone: string;
    optionalPhone?: string;
    address: string;
    city: string;
    state: string;
    zipCode: string;
    country?: string;
    profile_picture?: string;
  }) {
    return this.request('/users/info', {
      method: 'POST',
      body: JSON.stringify(userInfo),
    });
  }

  async updateUserInfo(userInfo: {
    fullName: string;
    email: string;
    phone: string;
    optionalPhone?: string;
    address: string;
    city: string;
    state: string;
    zipCode: string;
    country?: string;
    profile_picture?: string;
  }) {
    return this.request('/users/info', {
      method: 'PUT',
      body: JSON.stringify(userInfo),
    });
  }

  async deleteUserInfo() {
    return this.request('/users/info', { method: 'DELETE' });
  }

  // Cart endpoints
  async getCart() {
    return this.request('/cart');
  }

  async addToCart(productId: number, quantity: number = 1) {
    return this.request('/cart/add', {
      method: 'POST',
      body: JSON.stringify({ product_id: productId, quantity }),
    });
  }

  async updateCartItem(cartId: number, quantity: number) {
    return this.request(`/cart/update/${cartId}`, {
      method: 'PUT',
      body: JSON.stringify({ quantity }),
    });
  }

  async removeFromCart(cartId: number) {
    return this.request(`/cart/remove/${cartId}`, { method: 'DELETE' });
  }

  async removeProductFromCart(productId: number) {
    return this.request(`/cart/remove-product/${productId}`, { method: 'DELETE' });
  }

  async clearCart() {
    return this.request('/cart/clear', { method: 'DELETE' });
  }

  async getCartCount() {
    return this.request('/cart/count');
  }

  // Admin endpoints
  async getDashboardData() {
    return this.request('/admin/dashboard');
  }

  async getAllOrders(params: { page?: number; limit?: number; status?: string } = {}) {
    const queryString = new URLSearchParams(
      Object.entries(params).reduce((acc, [key, value]) => {
        if (value !== undefined && value !== null && (typeof value === 'number' || value !== '')) {
          acc[key] = value.toString();
        }
        return acc;
      }, {} as Record<string, string>)
    ).toString();

    return this.request(`/admin/orders${queryString ? `?${queryString}` : ''}`);
  }

  async updateOrderStatusAdmin(id: string, status: string) {
    return this.request(`/admin/orders/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  async getAllUsers(params: { page?: number; limit?: number } = {}) {
    const queryString = new URLSearchParams(
      Object.entries(params).reduce((acc, [key, value]) => {
        if (value !== undefined && value !== null && (typeof value === 'number' || value !== '')) {
          acc[key] = value.toString();
        }
        return acc;
      }, {} as Record<string, string>)
    ).toString();

    return this.request(`/admin/users${queryString ? `?${queryString}` : ''}`);
  }

  // Health check
  async healthCheck() {
    return this.request('/health');
  }

  // Settings endpoints
  async getSettings() {
    return this.request('/settings');
  }

  async getSetting(key: string) {
    return this.request(`/settings/${key}`);
  }

  async updateSetting(key: string, value: any) {
    return this.request(`/settings/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    });
  }

  async initializeSettings() {
    return this.request('/settings/init', { method: 'POST' });
  }
}

export const api = new ApiClient();
export default api;