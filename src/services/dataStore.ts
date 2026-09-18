import { randomUUID } from 'crypto';
import { getSupabaseClient, isLiveSupabaseConfigured } from './supabase.js';
import {
  UserRecord,
  StoreRecord,
  ProductRecord,
  OrderRecord,
  DeploymentRecord,
} from '../types/index.js';

// In-memory tables for local development/testing fallback
const memUsers: Map<string, UserRecord> = new Map();
const memStores: Map<string, StoreRecord> = new Map();
const memProducts: Map<string, ProductRecord> = new Map();
const memOrders: Map<string, OrderRecord> = new Map();
const memDeployments: Map<string, DeploymentRecord> = new Map();

function handleSupabaseError(action: string, error: any): boolean {
  const msg = String(error?.message || '').toLowerCase();
  if (
    msg.includes('schema cache') ||
    msg.includes('relation') ||
    msg.includes('does not exist') ||
    msg.includes('column') ||
    error?.code === '42P01' ||
    error?.code === 'PGRST204' ||
    error?.code === 'PGRST205'
  ) {
    console.warn(
      `⚠️  Supabase tables not initialized for ${action}. Falling back to in-memory store.\n   👉 Please execute database/schema.sql in your Supabase SQL Editor (https://supabase.com/dashboard/project/vrgendezcvpzjuhcuhfo/sql)!`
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
    id: string;
    email: string;
    auth0_sub?: string | null;
    full_name?: string | null;
    avatar_url?: string | null;
  }): Promise<UserRecord> {
    if (isLiveSupabaseConfigured()) {
      try {
        const client = getSupabaseClient();
        const upsertPayload: Record<string, any> = {
          id: user.id,
          email: user.email,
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

    // In-Memory Fallback
    for (const existing of memUsers.values()) {
      if (existing.id === user.id || (user.auth0_sub && existing.auth0_sub === user.auth0_sub)) {
        existing.email = user.email;
        if (user.full_name) existing.full_name = user.full_name;
        if (user.avatar_url) existing.avatar_url = user.avatar_url;
        existing.updated_at = new Date().toISOString();
        return existing;
      }
    }

    const newUser: UserRecord = {
      id: user.id,
      auth0_sub: user.auth0_sub || null,
      email: user.email,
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
      const client = getSupabaseClient();
      const { data, error } = await client.from('users').select('*').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return data as UserRecord | null;
    }
    return memUsers.get(id) || null;
  },

  // --------------------------------------------------------------------------
  // STORE OPERATIONS
  // --------------------------------------------------------------------------
  async getStoresByUserId(userId: string): Promise<StoreRecord[]> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from('stores')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []) as StoreRecord[];
    }
    return Array.from(memStores.values()).filter((s) => s.user_id === userId);
  },

  async getStoreById(storeId: string): Promise<StoreRecord | null> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('stores').select('*').eq('id', storeId).maybeSingle();
      if (error) throw new Error(error.message);
      return data as StoreRecord | null;
    }
    return memStores.get(storeId) || null;
  },

  async getStoreBySlug(slug: string): Promise<StoreRecord | null> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('stores').select('*').eq('slug', slug).maybeSingle();
      if (error) throw new Error(error.message);
      return data as StoreRecord | null;
    }
    for (const store of memStores.values()) {
      if (store.slug === slug) return store;
    }
    return null;
  },

  async createStore(store: Omit<StoreRecord, 'id' | 'created_at' | 'updated_at'>): Promise<StoreRecord> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('stores').insert(store).select().single();
      if (error) throw new Error(error.message);
      return data as StoreRecord;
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
      const client = getSupabaseClient();
      const { data, error } = await client
        .from('stores')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', storeId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data as StoreRecord;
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

  // --------------------------------------------------------------------------
  // PRODUCT OPERATIONS
  // --------------------------------------------------------------------------
  async getProductsByStoreId(
    storeId: string,
    filters?: { search?: string; category?: string }
  ): Promise<ProductRecord[]> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      let query = client.from('products').select('*').eq('store_id', storeId);
      if (filters?.category) {
        query = query.eq('category', filters.category);
      }
      if (filters?.search) {
        query = query.ilike('name', `%${filters.search}%`);
      }
      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []) as ProductRecord[];
    }

    let products = Array.from(memProducts.values()).filter((p) => p.store_id === storeId);
    if (filters?.category) {
      products = products.filter(
        (p) => p.category.toLowerCase() === filters.category?.toLowerCase()
      );
    }
    if (filters?.search) {
      const term = filters.search.toLowerCase();
      products = products.filter(
        (p) => p.name.toLowerCase().includes(term) || (p.description && p.description.toLowerCase().includes(term))
      );
    }
    return products;
  },

  async getProductById(productId: string): Promise<ProductRecord | null> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('products').select('*').eq('id', productId).maybeSingle();
      if (error) throw new Error(error.message);
      return data as ProductRecord | null;
    }
    return memProducts.get(productId) || null;
  },

  async createProduct(
    product: Omit<ProductRecord, 'id' | 'created_at' | 'updated_at'>
  ): Promise<ProductRecord> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('products').insert(product).select().single();
      if (error) throw new Error(error.message);
      return data as ProductRecord;
    }

    const newProduct: ProductRecord = {
      ...product,
      id: randomUUID(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    memProducts.set(newProduct.id, newProduct);
    return newProduct;
  },

  async updateProduct(productId: string, updates: Partial<ProductRecord>): Promise<ProductRecord> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from('products')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', productId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data as ProductRecord;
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

  async deleteProduct(productId: string): Promise<void> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { error } = await client.from('products').delete().eq('id', productId);
      if (error) throw new Error(error.message);
      return;
    }
    memProducts.delete(productId);
  },

  // --------------------------------------------------------------------------
  // ORDER OPERATIONS
  // --------------------------------------------------------------------------
  async getOrdersByStoreId(storeId: string): Promise<OrderRecord[]> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client
        .from('orders')
        .select('*')
        .eq('store_id', storeId)
        .order('order_date', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []) as OrderRecord[];
    }
    return Array.from(memOrders.values()).filter((o) => o.store_id === storeId);
  },

  async createOrder(order: Omit<OrderRecord, 'id' | 'order_date'>): Promise<OrderRecord> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('orders').insert(order).select().single();
      if (error) throw new Error(error.message);
      return data as OrderRecord;
    }

    const newOrder: OrderRecord = {
      ...order,
      id: randomUUID(),
      order_date: new Date().toISOString(),
    };
    memOrders.set(newOrder.id, newOrder);
    return newOrder;
  },

  // --------------------------------------------------------------------------
  // DEPLOYMENT OPERATIONS
  // --------------------------------------------------------------------------
  async createDeployment(
    deployment: Omit<DeploymentRecord, 'id' | 'created_at'>
  ): Promise<DeploymentRecord> {
    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const { data, error } = await client.from('deployments').insert(deployment).select().single();
      if (error) throw new Error(error.message);
      return data as DeploymentRecord;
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
      const client = getSupabaseClient();
      const { data, error } = await client
        .from('deployments')
        .select('*')
        .eq('store_id', storeId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as DeploymentRecord | null;
    }

    const deps = Array.from(memDeployments.values())
      .filter((d) => d.store_id === storeId)
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return deps[0] || null;
  },
};
