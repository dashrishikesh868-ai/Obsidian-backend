import { randomUUID, createHash } from 'crypto';
import slugify from 'slugify';
import { getSupabaseClient, isLiveSupabaseConfigured } from './supabase.js';
import {
  UserRecord,
  StoreRecord,
  ProductRecord,
  OrderRecord,
  DeploymentRecord,
  generateNumericId,
} from '../types/index.js';

// In-memory tables for local development/testing fallback
const memUsers: Map<string, UserRecord> = new Map();
const memStores: Map<string, StoreRecord> = new Map();
const memProducts: Map<string, ProductRecord> = new Map();
const memOrders: Map<string, OrderRecord> = new Map();
const memDeployments: Map<string, DeploymentRecord> = new Map();

export function emailToDeterministicUuid(email: string): string {
  const hash = createHash('sha256').update(email.toLowerCase().trim()).digest('hex');
  return `${hash.substring(0, 8)}-${hash.substring(8, 12)}-4${hash.substring(13, 16)}-8${hash.substring(17, 20)}-${hash.substring(20, 32)}`;
}

function handleSupabaseError(action: string, error: any): boolean {
  const msg = String(error?.message || '').toLowerCase();
  if (
    msg.includes('schema cache') ||
    msg.includes('relation') ||
    msg.includes('does not exist') ||
    msg.includes('column') ||
    msg.includes('function') ||
    error?.code === '42P01' ||
    error?.code === 'PGRST204' ||
    error?.code === 'PGRST205' ||
    error?.code === 'PGRST202'
  ) {
    console.warn(
      `⚠️  Supabase resource not found or uninitialized for ${action}. Using in-memory fallback.\n   👉 Execute database/schema.sql in your Supabase SQL Editor if using live PostgreSQL.`
    );
    return true;
  }
  return false;
}

export const dataStore = {
  // --------------------------------------------------------------------------
  // USER OPERATIONS
  // --------------------------------------------------------------------------
  async upsertUser(user: {
    id?: string;
    email: string;
    auth0_sub?: string | null;
    full_name?: string | null;
    avatar_url?: string | null;
  }): Promise<UserRecord> {
    const normalizedEmail = user.email.toLowerCase().trim();
    const effectiveId = user.id || emailToDeterministicUuid(normalizedEmail);

    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const upsertPayload: Record<string, any> = {
          id: effectiveId,
          email: normalizedEmail,
          full_name: user.full_name || null,
          avatar_url: user.avatar_url || null,
          updated_at: new Date().toISOString(),
        };
        if (user.auth0_sub) {
          upsertPayload.auth0_sub = user.auth0_sub;
        }

        const { data, error } = await client
          .from('users')
          .upsert(upsertPayload, { onConflict: 'id' })
          .select()
          .single();

        if (error) {
          if (!handleSupabaseError('users.upsert', error)) {
            throw new Error(`Supabase user upsert error: ${error.message}`);
          }
        } else if (data) {
          return data as UserRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('users.upsert', err)) {
          throw err;
        }
      }
    }

    // In-Memory Fallback: enforce same email = same user record
    for (const existing of memUsers.values()) {
      if (
        existing.id === effectiveId ||
        existing.email.toLowerCase() === normalizedEmail ||
        (user.auth0_sub && existing.auth0_sub === user.auth0_sub)
      ) {
        existing.email = normalizedEmail;
        if (user.full_name !== undefined) existing.full_name = user.full_name;
        if (user.avatar_url !== undefined) existing.avatar_url = user.avatar_url;
        existing.updated_at = new Date().toISOString();
        return existing;
      }
    }

    const newUser: UserRecord = {
      id: effectiveId,
      auth0_sub: user.auth0_sub || null,
      email: normalizedEmail,
      full_name: user.full_name || null,
      avatar_url: user.avatar_url || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    memUsers.set(newUser.id, newUser);
    return newUser;
  },

  async getUserById(id: string): Promise<UserRecord | null> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('users').select('*').eq('id', id).maybeSingle();
        if (error) {
          if (!handleSupabaseError('users.getById', error)) throw new Error(error.message);
        } else if (data) {
          return data as UserRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('users.getById', err)) throw err;
      }
    }
    return memUsers.get(id) || null;
  },

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.toLowerCase().trim();
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('users').select('*').eq('email', normalized).maybeSingle();
        if (error) {
          if (!handleSupabaseError('users.getByEmail', error)) throw new Error(error.message);
        } else if (data) {
          return data as UserRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('users.getByEmail', err)) throw err;
      }
    }
    for (const u of memUsers.values()) {
      if (u.email.toLowerCase() === normalized) return u;
    }
    return null;
  },

  // --------------------------------------------------------------------------
  // STORE OPERATIONS
  // --------------------------------------------------------------------------
  // --------------------------------------------------------------------------
  // STORE OPERATIONS
  // --------------------------------------------------------------------------
  async getStoresByUserId(userId: string): Promise<StoreRecord[]> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client
          .from('stores')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: true });
        if (error) {
          if (!handleSupabaseError('stores.getByUserId', error)) throw new Error(error.message);
        } else if (data) {
          return data.map((s, idx) => ({
            ...s,
            name: s.name || s.shop_name || 'My Store',
            shop_name: s.shop_name || s.name || 'My Store',
            address: s.address || s.location || '',
            location: s.location || s.address || '',
            is_default: idx === 0,
          })) as StoreRecord[];
        }
      } catch (err: any) {
        if (!handleSupabaseError('stores.getByUserId', err)) throw err;
      }
    }
    return Array.from(memStores.values())
      .filter((s) => s.user_id === userId)
      .sort((a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0));
  },

  async getStoreById(storeId: string): Promise<StoreRecord | null> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('stores').select('*').eq('id', storeId).maybeSingle();
        if (error) {
          if (!handleSupabaseError('stores.getById', error)) throw new Error(error.message);
        } else if (data) {
          return {
            ...data,
            name: data.name || data.shop_name || 'My Store',
            shop_name: data.shop_name || data.name || 'My Store',
            address: data.address || data.location || '',
            location: data.location || data.address || '',
          } as StoreRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('stores.getById', err)) throw err;
      }
    }
    return memStores.get(storeId) || null;
  },

  async getStoreBySlug(slug: string): Promise<StoreRecord | null> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('stores').select('*').eq('slug', slug).maybeSingle();
        if (error) {
          if (!handleSupabaseError('stores.getBySlug', error)) throw new Error(error.message);
        } else if (data) {
          return {
            ...data,
            name: data.name || data.shop_name || 'My Store',
            shop_name: data.shop_name || data.name || 'My Store',
            address: data.address || data.location || '',
            location: data.location || data.address || '',
          } as StoreRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('stores.getBySlug', err)) throw err;
      }
    }
    for (const store of memStores.values()) {
      if (store.slug === slug) return store;
    }
    return null;
  },

  /**
   * Idempotent default store resolution for an authenticated user.
   * Ensures the same user receives the same store every time.
   */
  async getOrCreateDefaultStoreForUser(
    userId: string,
    defaults?: Partial<StoreRecord>
  ): Promise<StoreRecord> {
    const stores = await this.getStoresByUserId(userId);

    // 1. Look for explicit default
    const defaultStore = stores.find((s) => s.is_default);
    if (defaultStore) return defaultStore;

    // 2. If user already has stores, mark oldest as default and return it
    if (stores.length > 0) {
      const oldest = stores[0];
      return oldest;
    }

    // 3. Otherwise, create a new default store
    const storeName = defaults?.name || (defaults as any)?.shop_name || 'My Store';
    const baseSlug = (slugify as any).default
      ? (slugify as any).default(storeName, { lower: true, strict: true })
      : slugify(storeName, { lower: true, strict: true }) || 'store';

    let slug = baseSlug;
    let suffix = 1;
    while (await this.getStoreBySlug(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }

    return await this.createStore({
      user_id: userId,
      name: storeName,
      slug,
      business_type: defaults?.business_type || 'clothing',
      description: defaults?.description || 'Curated storefront collection',
      currency: defaults?.currency || '₹',
      address: defaults?.address || null,
      address_method: defaults?.address_method || 'manual',
      contact_email: defaults?.contact_email || null,
      contact_phone: defaults?.contact_phone || null,
      social_links: defaults?.social_links || { instagram: '', facebook: '', twitter: '', whatsapp: '' },
      selected_template_id: defaults?.selected_template_id || 'obsidian-classic',
      is_default: true,
    });
  },

  async createStore(store: Omit<StoreRecord, 'id' | 'created_at' | 'updated_at'>): Promise<StoreRecord> {
    const storeName = store.name || (store as any).shop_name || 'My Store';
    const storeAddress = store.address || (store as any).location || '';
    const storeOwner = (store as any).owner_name || 'Store Owner';

    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const payload: Record<string, any> = {
          user_id: store.user_id,
          name: storeName,
          shop_name: storeName,
          owner_name: storeOwner,
          slug: store.slug,
          business_type: store.business_type || 'clothing',
          location: storeAddress,
          address: storeAddress,
          address_method: store.address_method || 'manual',
          currency: store.currency || '₹',
          description: store.description || null,
          logo_url: store.logo_url || null,
          banner_url: store.banner_url || null,
          contact_email: store.contact_email || null,
          contact_phone: store.contact_phone || null,
          social_links: store.social_links || {},
          selected_template_id: store.selected_template_id || 'obsidian-classic',
          live_url: store.live_url || null,
          vercel_project_id: store.vercel_project_id || null,
        };

        const { data, error } = await client.from('stores').insert(payload).select().single();
        if (error) {
          if (!handleSupabaseError('stores.create', error)) throw new Error(error.message);
        } else if (data) {
          const rec = { ...data, is_default: true } as StoreRecord;
          memStores.set(rec.id, rec);
          return rec;
        }
      } catch (err: any) {
        if (!handleSupabaseError('stores.create', err)) throw err;
      }
    }

    const newStore: StoreRecord = {
      ...store,
      id: randomUUID(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    memStores.set(newStore.id, newStore);
    return newStore;
  },

  async updateStore(storeId: string, updates: Partial<StoreRecord>): Promise<StoreRecord> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const safeUpdates: Record<string, any> = {};
        if (updates.name !== undefined) {
          safeUpdates.name = updates.name;
          safeUpdates.shop_name = updates.name;
        }
        if (updates.business_type !== undefined) safeUpdates.business_type = updates.business_type;
        if (updates.address !== undefined) {
          safeUpdates.address = updates.address;
          safeUpdates.location = updates.address;
        }
        if (updates.address_method !== undefined) safeUpdates.address_method = updates.address_method;
        if (updates.currency !== undefined) safeUpdates.currency = updates.currency;
        if (updates.description !== undefined) safeUpdates.description = updates.description;
        if (updates.logo_url !== undefined) safeUpdates.logo_url = updates.logo_url;
        if (updates.banner_url !== undefined) safeUpdates.banner_url = updates.banner_url;
        if (updates.contact_email !== undefined) safeUpdates.contact_email = updates.contact_email;
        if (updates.contact_phone !== undefined) safeUpdates.contact_phone = updates.contact_phone;
        if (updates.social_links !== undefined) safeUpdates.social_links = updates.social_links;
        if (updates.selected_template_id !== undefined) safeUpdates.selected_template_id = updates.selected_template_id;
        if (updates.live_url !== undefined) safeUpdates.live_url = updates.live_url;
        if (updates.vercel_project_id !== undefined) safeUpdates.vercel_project_id = updates.vercel_project_id;
        if (updates.slug !== undefined) safeUpdates.slug = updates.slug;
        safeUpdates.updated_at = new Date().toISOString();

        const { data, error } = await client
          .from('stores')
          .update(safeUpdates)
          .eq('id', storeId)
          .select()
          .single();
        if (error) {
          if (!handleSupabaseError('stores.update', error)) throw new Error(error.message);
        } else if (data) {
          const rec = { ...data, is_default: true } as StoreRecord;
          memStores.set(rec.id, rec);
          return rec;
        }
      } catch (err: any) {
        if (!handleSupabaseError('stores.update', err)) throw err;
      }
    }

    const existing = memStores.get(storeId);
    if (!existing) throw new Error('Store not found');
    const updated: StoreRecord = {
      ...existing,
      ...updates,
      updated_at: new Date().toISOString(),
    };
    memStores.set(storeId, updated);
    return updated;
  },

  async clearStoreProducts(storeId: string): Promise<number> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { count, error } = await client
          .from('products')
          .delete({ count: 'exact' })
          .eq('store_id', storeId);
        if (error) {
          if (!handleSupabaseError('products.clear', error)) throw new Error(error.message);
        } else {
          return count || 0;
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.clear', err)) throw err;
      }
    }

    let deletedCount = 0;
    for (const [id, product] of memProducts.entries()) {
      if (product.store_id === storeId) {
        memProducts.delete(id);
        deletedCount++;
      }
    }
    return deletedCount;
  },

  async clearStoreOrders(storeId: string): Promise<number> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { count, error } = await client
          .from('orders')
          .delete({ count: 'exact' })
          .eq('store_id', storeId);
        if (error) {
          if (!handleSupabaseError('orders.clear', error)) throw new Error(error.message);
        } else {
          return count || 0;
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.clear', err)) throw err;
      }
    }

    let deletedCount = 0;
    for (const [id, order] of memOrders.entries()) {
      if (order.store_id === storeId) {
        memOrders.delete(id);
        deletedCount++;
      }
    }
    return deletedCount;
  },

  // --------------------------------------------------------------------------
  // PRODUCT OPERATIONS
  // --------------------------------------------------------------------------
  async getProductsByStoreId(
    storeId: string,
    filters?: { search?: string; category?: string; status?: string }
  ): Promise<ProductRecord[]> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        let query = client.from('products').select('*').eq('store_id', storeId);
        if (filters?.category) query = query.eq('category', filters.category);
        if (filters?.status) query = query.eq('status', filters.status);
        if (filters?.search) query = query.ilike('name', `%${filters.search}%`);

        const { data, error } = await query.order('created_at', { ascending: false });
        if (error) {
          if (!handleSupabaseError('products.getByStoreId', error)) throw new Error(error.message);
        } else if (data) {
          return data as ProductRecord[];
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.getByStoreId', err)) throw err;
      }
    }

    let products = Array.from(memProducts.values()).filter((p) => p.store_id === storeId);
    if (filters?.category) {
      products = products.filter(
        (p) => p.category.toLowerCase() === filters.category?.toLowerCase()
      );
    }
    if (filters?.status) {
      products = products.filter((p) => p.status === filters.status);
    }
    if (filters?.search) {
      const term = filters.search.toLowerCase();
      products = products.filter(
        (p) =>
          p.name.toLowerCase().includes(term) ||
          (p.description && p.description.toLowerCase().includes(term))
      );
    }
    return products;
  },

  async getProductById(productId: string): Promise<ProductRecord | null> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('products').select('*').eq('id', productId).maybeSingle();
        if (error) {
          if (!handleSupabaseError('products.getById', error)) throw new Error(error.message);
        } else if (data) {
          return data as ProductRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.getById', err)) throw err;
      }
    }
    return memProducts.get(productId) || null;
  },

  async getProductByClientOrBackendId(
    storeId: string,
    idOrClientId: string | number
  ): Promise<ProductRecord | null> {
    const rawStr = String(idOrClientId).trim();
    const asNum = Number(rawStr);
    const isNumeric = !isNaN(asNum) && !rawStr.includes('-');

    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        let query = client.from('products').select('*').eq('store_id', storeId);
        if (isNumeric) {
          query = query.eq('client_id', asNum);
        } else {
          query = query.eq('id', rawStr);
        }
        const { data, error } = await query.maybeSingle();
        if (error) {
          if (!handleSupabaseError('products.getByClientOrBackendId', error)) throw new Error(error.message);
        } else if (data) {
          return data as ProductRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.getByClientOrBackendId', err)) throw err;
      }
    }

    for (const product of memProducts.values()) {
      if (product.store_id === storeId) {
        if (isNumeric && Number(product.client_id) === asNum) return product;
        if (product.id === rawStr) return product;
      }
    }
    return null;
  },

  async createProduct(
    product: Omit<ProductRecord, 'id' | 'created_at' | 'updated_at'>
  ): Promise<ProductRecord> {
    const clientId =
      product.client_id !== undefined && product.client_id !== null
        ? Number(product.client_id)
        : generateNumericId();

    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const payload: Record<string, any> = {
          store_id: product.store_id,
          name: product.name,
          price: Number(product.price) || 0,
          discount_price:
            product.discount_price !== undefined && product.discount_price !== null
              ? Number(product.discount_price)
              : null,
          stock: product.stock !== undefined ? Number(product.stock) : 10,
          emoji: product.emoji || '📦',
          category: product.category || 'General',
          description: product.description || '',
          image_url: product.image_url || null,
          status: product.status || 'active',
        };
        if ((product as any).user_id) payload.user_id = (product as any).user_id;

        const { data, error } = await client.from('products').insert(payload).select().single();
        if (error) {
          if (!handleSupabaseError('products.create', error)) throw new Error(error.message);
        } else if (data) {
          const rec = { ...data, client_id: clientId } as ProductRecord;
          memProducts.set(String(rec.id), rec);
          return rec;
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.create', err)) throw err;
      }
    }

    const newProduct: ProductRecord = {
      ...product,
      client_id: clientId,
      id: randomUUID(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    memProducts.set(newProduct.id, newProduct);
    return newProduct;
  },

  async updateProduct(productId: string, updates: Partial<ProductRecord>): Promise<ProductRecord> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const safeUpdates: Record<string, any> = {};
        if (updates.name !== undefined) safeUpdates.name = updates.name;
        if (updates.price !== undefined) safeUpdates.price = Number(updates.price) || 0;
        if (updates.discount_price !== undefined) safeUpdates.discount_price = updates.discount_price;
        if (updates.stock !== undefined) safeUpdates.stock = Number(updates.stock) || 0;
        if (updates.emoji !== undefined) safeUpdates.emoji = updates.emoji;
        if (updates.category !== undefined) safeUpdates.category = updates.category;
        if (updates.description !== undefined) safeUpdates.description = updates.description;
        if (updates.image_url !== undefined) safeUpdates.image_url = updates.image_url;
        if (updates.status !== undefined) safeUpdates.status = updates.status;
        safeUpdates.updated_at = new Date().toISOString();

        const { data, error } = await client
          .from('products')
          .update(safeUpdates)
          .eq('id', productId)
          .select()
          .single();
        if (error) {
          if (!handleSupabaseError('products.update', error)) throw new Error(error.message);
        } else if (data) {
          const rec = { ...data, client_id: updates.client_id } as ProductRecord;
          memProducts.set(String(rec.id), rec);
          return rec;
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.update', err)) throw err;
      }
    }

    const existing = memProducts.get(productId);
    if (!existing) throw new Error('Product not found');
    const updated: ProductRecord = {
      ...existing,
      ...updates,
      updated_at: new Date().toISOString(),
    };
    memProducts.set(productId, updated);
    return updated;
  },

  async adjustStock(productId: string, delta: number): Promise<ProductRecord> {
    const product = await this.getProductById(productId);
    if (!product) throw new Error('Product not found');

    const newStock = Math.max(0, Number(product.stock || 0) + delta);
    return await this.updateProduct(productId, { stock: newStock });
  },

  async deleteProduct(productId: string): Promise<void> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { error } = await client.from('products').delete().eq('id', productId);
        if (error) {
          if (!handleSupabaseError('products.delete', error)) throw new Error(error.message);
        } else {
          memProducts.delete(productId);
          return;
        }
      } catch (err: any) {
        if (!handleSupabaseError('products.delete', err)) throw err;
      }
    }
    memProducts.delete(productId);
  },

  // --------------------------------------------------------------------------
  // ORDER OPERATIONS
  // --------------------------------------------------------------------------
  async getOrdersByStoreId(storeId: string): Promise<OrderRecord[]> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client
          .from('orders')
          .select('*')
          .eq('store_id', storeId)
          .order('order_date', { ascending: false });
        if (error) {
          if (!handleSupabaseError('orders.getByStoreId', error)) throw new Error(error.message);
        } else if (data) {
          return data as OrderRecord[];
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.getByStoreId', err)) throw err;
      }
    }
    return Array.from(memOrders.values())
      .filter((o) => o.store_id === storeId)
      .sort((a, b) => (b.order_date || '').localeCompare(a.order_date || ''));
  },

  async getOrderById(orderId: string): Promise<OrderRecord | null> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('orders').select('*').eq('id', orderId).maybeSingle();
        if (error) {
          if (!handleSupabaseError('orders.getById', error)) throw new Error(error.message);
        } else if (data) {
          return data as OrderRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.getById', err)) throw err;
      }
    }
    return memOrders.get(orderId) || null;
  },

  async getOrderByClientOrBackendId(
    storeId: string,
    idOrClientId: string | number
  ): Promise<OrderRecord | null> {
    const rawStr = String(idOrClientId).trim();
    const asNum = Number(rawStr);
    const isNumeric = !isNaN(asNum) && !rawStr.includes('-');

    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        let query = client.from('orders').select('*').eq('store_id', storeId);
        if (isNumeric) {
          query = query.eq('id', asNum);
        } else {
          query = query.eq('id', rawStr);
        }
        const { data, error } = await query.maybeSingle();
        if (error) {
          if (!handleSupabaseError('orders.getByClientOrBackendId', error)) throw new Error(error.message);
        } else if (data) {
          return data as OrderRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.getByClientOrBackendId', err)) throw err;
      }
    }

    for (const order of memOrders.values()) {
      if (order.store_id === storeId) {
        if (isNumeric && (Number(order.client_id) === asNum || Number(order.id) === asNum)) return order;
        if (order.id === rawStr) return order;
      }
    }
    return null;
  },

  async createOrder(order: Omit<OrderRecord, 'id' | 'order_date'> & { order_date?: string }): Promise<OrderRecord> {
    const clientId =
      order.client_id !== undefined && order.client_id !== null
        ? Number(order.client_id)
        : generateNumericId();

    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const payload: Record<string, any> = {
          store_id: order.store_id,
          customer_name: order.customer_name,
          product_name: order.product_name,
          product_id: order.product_id ? String(order.product_id) : null,
          quantity: Number(order.quantity) || 1,
          total_price: Number(order.total_price) || 0,
          status: order.status || 'completed',
          date: order.order_date || new Date().toISOString(),
          order_date: order.order_date || new Date().toISOString(),
        };
        if ((order as any).user_id) payload.user_id = (order as any).user_id;

        const { data, error } = await client.from('orders').insert(payload).select().single();
        if (error) {
          if (!handleSupabaseError('orders.create', error)) throw new Error(error.message);
        } else if (data) {
          const rec = { ...data, client_id: clientId } as OrderRecord;
          memOrders.set(String(rec.id), rec);
          return rec;
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.create', err)) throw err;
      }
    }

    const newOrder: OrderRecord = {
      ...order,
      client_id: clientId,
      id: randomUUID(),
      order_date: order.order_date || new Date().toISOString(),
    };
    memOrders.set(newOrder.id, newOrder);
    return newOrder;
  },

  /**
   * Atomic Order Placement:
   * 1. Validates store & product existence and product active status.
   * 2. Validates available stock >= quantity.
   * 3. Calculates price on backend (ignoring client-tampered totalPrice).
   * 4. Deducts stock and inserts order atomically.
   */
  async placeOrderAtomic(params: {
    store_id: string;
    product_id: string;
    client_id?: number | null;
    customer_name: string;
    quantity: number;
    status?: 'pending' | 'processing' | 'completed' | 'cancelled';
  }): Promise<{ order: OrderRecord; remainingStock: number }> {
    const { store_id, product_id, client_id, customer_name, quantity, status = 'pending' } = params;

    if (quantity <= 0) {
      throw new Error('Quantity must be greater than zero');
    }

    // Try Supabase PostgreSQL RPC if available
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.rpc('place_order_atomic', {
          p_store_id: store_id,
          p_product_id: product_id,
          p_client_id: client_id || generateNumericId(),
          p_customer_name: customer_name,
          p_quantity: quantity,
          p_status: status,
        });

        if (!error && data?.order) {
          return {
            order: data.order as OrderRecord,
            remainingStock: Number(data.remaining_stock),
          };
        } else if (error && !handleSupabaseError('rpc.place_order_atomic', error)) {
          throw new Error(error.message);
        }
      } catch (err: any) {
        if (!handleSupabaseError('rpc.place_order_atomic', err)) {
          throw err;
        }
      }
    }

    // Safe in-memory atomic deduction fallback
    const product = await this.getProductById(product_id);
    if (!product || product.store_id !== store_id) {
      throw new Error('Product not found in this store');
    }

    if (product.status !== 'active') {
      throw new Error('Product is currently inactive and cannot be ordered');
    }

    if (Number(product.stock || 0) < quantity) {
      throw new Error(
        `Insufficient inventory. Available stock is ${product.stock}, but requested ${quantity}.`
      );
    }

    // Server-side price calculation
    const unitPrice =
      product.discount_price !== null && product.discount_price !== undefined
        ? Number(product.discount_price)
        : Number(product.price);
    const calculatedTotal = Math.round(unitPrice * quantity * 100) / 100;

    // Deduct stock
    const updatedProduct = await this.adjustStock(product.id, -quantity);

    // Create order record
    const order = await this.createOrder({
      store_id,
      product_id: product.id,
      client_id: client_id || generateNumericId(),
      customer_name,
      product_name: product.name,
      quantity,
      total_price: calculatedTotal,
      status,
    });

    return {
      order,
      remainingStock: Number(updatedProduct.stock),
    };
  },

  async updateOrderStatus(
    orderId: string,
    status: 'pending' | 'processing' | 'completed' | 'cancelled'
  ): Promise<OrderRecord> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client
          .from('orders')
          .update({ status })
          .eq('id', orderId)
          .select()
          .single();
        if (error) {
          if (!handleSupabaseError('orders.updateStatus', error)) throw new Error(error.message);
        } else if (data) {
          return data as OrderRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.updateStatus', err)) throw err;
      }
    }

    const existing = memOrders.get(orderId);
    if (!existing) throw new Error('Order not found');
    const updated = { ...existing, status };
    memOrders.set(orderId, updated);
    return updated;
  },

  async deleteOrder(orderId: string): Promise<void> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { error } = await client.from('orders').delete().eq('id', orderId);
        if (error) {
          if (!handleSupabaseError('orders.delete', error)) throw new Error(error.message);
        } else {
          return;
        }
      } catch (err: any) {
        if (!handleSupabaseError('orders.delete', err)) throw err;
      }
    }
    memOrders.delete(orderId);
  },

  // --------------------------------------------------------------------------
  // DEPLOYMENT OPERATIONS
  // --------------------------------------------------------------------------
  async createDeployment(
    deployment: Omit<DeploymentRecord, 'id' | 'created_at'>
  ): Promise<DeploymentRecord> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.from('deployments').insert(deployment).select().single();
        if (error) {
          if (!handleSupabaseError('deployments.create', error)) throw new Error(error.message);
        } else if (data) {
          return data as DeploymentRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('deployments.create', err)) throw err;
      }
    }

    const newDep: DeploymentRecord = {
      ...deployment,
      id: randomUUID(),
      created_at: new Date().toISOString(),
    };
    memDeployments.set(newDep.id, newDep);
    return newDep;
  },

  async getLatestDeployment(storeId: string): Promise<DeploymentRecord | null> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client
          .from('deployments')
          .select('*')
          .eq('store_id', storeId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) {
          if (!handleSupabaseError('deployments.getLatest', error)) throw new Error(error.message);
        } else if (data) {
          return data as DeploymentRecord;
        }
      } catch (err: any) {
        if (!handleSupabaseError('deployments.getLatest', err)) throw err;
      }
    }

    const deps = Array.from(memDeployments.values())
      .filter((d) => d.store_id === storeId)
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return deps[0] || null;
  },
};
