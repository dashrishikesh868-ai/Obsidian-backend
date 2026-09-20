-- ==============================================================================
-- OBSIDIAN STOREFRONT PLATFORM - SUPABASE POSTGRESQL SCHEMA (IDEMPOTENT & SAFE)
-- ==============================================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Function to automatically manage updated_at timestamps
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------------------------
-- 1. USERS TABLE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth0_sub VARCHAR(255) UNIQUE,
    email VARCHAR(255) NOT NULL,
    full_name VARCHAR(255),
    avatar_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist in case the table was created previously with a different schema
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS auth0_sub VARCHAR(255);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS full_name VARCHAR(255);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Make auth0_sub nullable for Supabase Auth users
ALTER TABLE public.users ALTER COLUMN auth0_sub DROP NOT NULL;

-- Unique constraint on auth0_sub if present
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_auth0_sub_key'
    ) THEN
        BEGIN
            ALTER TABLE public.users ADD CONSTRAINT users_auth0_sub_key UNIQUE (auth0_sub);
        EXCEPTION
            WHEN duplicate_table OR duplicate_object THEN NULL;
        END;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_auth0_sub ON public.users(auth0_sub);
CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);

DROP TRIGGER IF EXISTS tr_users_updated_at ON public.users;
CREATE TRIGGER tr_users_updated_at
    BEFORE UPDATE ON public.users
    FOR EACH ROW
    EXECUTE PROCEDURE update_updated_at_column();

-- ------------------------------------------------------------------------------
-- 2. STORES TABLE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(255) UNIQUE NOT NULL,
    business_type VARCHAR(100) NOT NULL,
    custom_business_type VARCHAR(100),
    custom_options JSONB DEFAULT '[]'::jsonb,
    description TEXT,
    currency VARCHAR(10) DEFAULT '₹',
    logo_url TEXT,
    banner_url TEXT,
    contact_email VARCHAR(255),
    contact_phone VARCHAR(50),
    address TEXT,
    address_method VARCHAR(50) DEFAULT 'manual',
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    place_id TEXT,
    formatted_address TEXT,
    maps_url TEXT,
    location_source TEXT DEFAULT 'manual',
    social_links JSONB DEFAULT '{"instagram":"","facebook":"","twitter":"","whatsapp":""}'::jsonb,
    selected_template_id VARCHAR(100) DEFAULT 'obsidian-classic',
    live_url TEXT,
    vercel_project_id VARCHAR(255),
    is_default BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist in case table already existed
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS name VARCHAR(255);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS slug VARCHAR(255);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS business_type VARCHAR(100);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS custom_business_type VARCHAR(100);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS custom_options JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS currency VARCHAR(10) DEFAULT '₹';
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS logo_url TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS banner_url TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS contact_email VARCHAR(255);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(50);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS address_method VARCHAR(50) DEFAULT 'manual';
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS place_id TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS formatted_address TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS maps_url TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS location_source TEXT DEFAULT 'manual';
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS social_links JSONB DEFAULT '{"instagram":"","facebook":"","twitter":"","whatsapp":""}'::jsonb;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS selected_template_id VARCHAR(100) DEFAULT 'obsidian-classic';
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS live_url TEXT;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS vercel_project_id VARCHAR(255);
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS is_default BOOLEAN DEFAULT false;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_stores_user_id ON public.stores(user_id);
CREATE INDEX IF NOT EXISTS idx_stores_slug ON public.stores(slug);
CREATE INDEX IF NOT EXISTS idx_stores_is_default ON public.stores(user_id, is_default);

DROP TRIGGER IF EXISTS tr_stores_updated_at ON public.stores;
CREATE TRIGGER tr_stores_updated_at
    BEFORE UPDATE ON public.stores
    FOR EACH ROW
    EXECUTE PROCEDURE update_updated_at_column();

-- ------------------------------------------------------------------------------
-- 3. PRODUCTS TABLE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    client_id BIGINT,
    name VARCHAR(255) NOT NULL,
    price NUMERIC(12, 2) NOT NULL,
    discount_price NUMERIC(12, 2),
    stock INT DEFAULT 10,
    emoji VARCHAR(20) DEFAULT '📦',
    category VARCHAR(100) DEFAULT 'General',
    description TEXT,
    image_url TEXT,
    status VARCHAR(50) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS client_id BIGINT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS name VARCHAR(255);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS price NUMERIC(12, 2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS discount_price NUMERIC(12, 2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock INT DEFAULT 10;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS emoji VARCHAR(20) DEFAULT '📦';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category VARCHAR(100) DEFAULT 'General';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'active';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Ensure backwards compatibility if products table was created in older versions with user_id NOT NULL
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'user_id'
    ) THEN
        ALTER TABLE public.products ALTER COLUMN user_id DROP NOT NULL;
    END IF;
END $$;

-- Add unique constraint on (store_id, client_id) if not exists
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'uq_products_store_client'
    ) THEN
        BEGIN
            ALTER TABLE public.products ADD CONSTRAINT uq_products_store_client UNIQUE (store_id, client_id);
        EXCEPTION
            WHEN duplicate_table OR duplicate_object THEN NULL;
        END;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_store_id ON public.products(store_id);
CREATE INDEX IF NOT EXISTS idx_products_client_id ON public.products(client_id);
CREATE INDEX IF NOT EXISTS idx_products_store_client ON public.products(store_id, client_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category);
CREATE INDEX IF NOT EXISTS idx_products_status ON public.products(status);
CREATE INDEX IF NOT EXISTS idx_products_created_at ON public.products(created_at);

DROP TRIGGER IF EXISTS tr_products_updated_at ON public.products;
CREATE TRIGGER tr_products_updated_at
    BEFORE UPDATE ON public.products
    FOR EACH ROW
    EXECUTE PROCEDURE update_updated_at_column();

-- ------------------------------------------------------------------------------
-- 4. ORDERS TABLE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    client_id BIGINT,
    customer_name VARCHAR(255) NOT NULL,
    product_name VARCHAR(255) NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    total_price NUMERIC(12, 2) NOT NULL,
    status VARCHAR(50) DEFAULT 'pending',
    order_date TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES public.products(id) ON DELETE SET NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_id BIGINT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_name VARCHAR(255);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS product_name VARCHAR(255);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS quantity INT DEFAULT 1;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS total_price NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'pending';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_date TIMESTAMPTZ DEFAULT NOW();

-- Ensure backwards compatibility if orders table was created in older versions with user_id or date NOT NULL
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'user_id'
    ) THEN
        ALTER TABLE public.orders ALTER COLUMN user_id DROP NOT NULL;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'date'
    ) THEN
        ALTER TABLE public.orders ALTER COLUMN date DROP NOT NULL;
        ALTER TABLE public.orders ALTER COLUMN date SET DEFAULT NOW();
    END IF;
END $$;

-- Add unique constraint on (store_id, client_id) if not exists
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'uq_orders_store_client'
    ) THEN
        BEGIN
            ALTER TABLE public.orders ADD CONSTRAINT uq_orders_store_client UNIQUE (store_id, client_id);
        EXCEPTION
            WHEN duplicate_table OR duplicate_object THEN NULL;
        END;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_store_id ON public.orders(store_id);
CREATE INDEX IF NOT EXISTS idx_orders_client_id ON public.orders(client_id);
CREATE INDEX IF NOT EXISTS idx_orders_product_id ON public.orders(product_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_order_date ON public.orders(order_date);
CREATE INDEX IF NOT EXISTS idx_orders_store_client ON public.orders(store_id, client_id);
CREATE INDEX IF NOT EXISTS idx_orders_store_date ON public.orders(store_id, order_date);
CREATE INDEX IF NOT EXISTS idx_orders_store_status ON public.orders(store_id, status);

-- ------------------------------------------------------------------------------
-- 5. DEPLOYMENTS TABLE
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deployments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
    vercel_deployment_id VARCHAR(255) NOT NULL,
    deployment_url TEXT NOT NULL,
    status VARCHAR(50) DEFAULT 'BUILDING',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist
ALTER TABLE public.deployments ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE;
ALTER TABLE public.deployments ADD COLUMN IF NOT EXISTS vercel_deployment_id VARCHAR(255);
ALTER TABLE public.deployments ADD COLUMN IF NOT EXISTS deployment_url TEXT;
ALTER TABLE public.deployments ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'BUILDING';
ALTER TABLE public.deployments ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_deployments_store_id ON public.deployments(store_id);
CREATE INDEX IF NOT EXISTS idx_deployments_status ON public.deployments(status);

-- ------------------------------------------------------------------------------
-- 6. AUTOMATIC SUPABASE AUTH PROFILE SYNC TRIGGER
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.users (id, email, full_name, avatar_url)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name'),
        NEW.raw_user_meta_data->>'avatar_url'
    )
    ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        full_name = COALESCE(EXCLUDED.full_name, public.users.full_name),
        avatar_url = COALESCE(EXCLUDED.avatar_url, public.users.avatar_url),
        updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger execution whenever a user signs up via Supabase Auth
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT OR UPDATE ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------------------------
-- 7. ATOMIC ORDER CREATION & STOCK DEDUCTION FUNCTION (RPC)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.place_order_atomic(
    p_store_id UUID,
    p_product_id UUID,
    p_client_id BIGINT,
    p_customer_name TEXT,
    p_quantity INT,
    p_status TEXT DEFAULT 'pending'
)
RETURNS JSONB AS $$
DECLARE
    v_product RECORD;
    v_unit_price NUMERIC(12, 2);
    v_total_price NUMERIC(12, 2);
    v_order RECORD;
BEGIN
    -- 1. Validate quantity
    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'Quantity must be a positive integer';
    END IF;

    -- 2. Verify store exists
    IF NOT EXISTS (SELECT 1 FROM public.stores WHERE id = p_store_id) THEN
        RAISE EXCEPTION 'Store not found';
    END IF;

    -- 3. Lock product row and validate
    SELECT * INTO v_product
    FROM public.products
    WHERE id = p_product_id AND store_id = p_store_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Product not found in this store';
    END IF;

    IF v_product.status <> 'active' THEN
        RAISE EXCEPTION 'Product is not currently active';
    END IF;

    IF v_product.stock < p_quantity THEN
        RAISE EXCEPTION 'Insufficient stock. Available: %, requested: %', v_product.stock, p_quantity;
    END IF;

    -- 4. Calculate unit price & total price strictly from product row
    v_unit_price := COALESCE(v_product.discount_price, v_product.price);
    v_total_price := v_unit_price * p_quantity;

    -- 5. Deduct stock atomically
    UPDATE public.products
    SET stock = stock - p_quantity,
        updated_at = NOW()
    WHERE id = p_product_id;

    -- 6. Insert order
    INSERT INTO public.orders (
        store_id,
        product_id,
        client_id,
        customer_name,
        product_name,
        quantity,
        total_price,
        status,
        order_date
    )
    VALUES (
        p_store_id,
        p_product_id,
        p_client_id,
        p_customer_name,
        v_product.name,
        p_quantity,
        v_total_price,
        COALESCE(p_status, 'pending'),
        NOW()
    )
    RETURNING * INTO v_order;

    -- 7. Return created order and remaining inventory
    RETURN jsonb_build_object(
        'order', row_to_json(v_order),
        'remaining_stock', v_product.stock - p_quantity
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ------------------------------------------------------------------------------
-- 8. REALTIME DATABASE REPLICA IDENTITY & PUBLICATION
-- ------------------------------------------------------------------------------
ALTER TABLE public.stores REPLICA IDENTITY FULL;
ALTER TABLE public.products REPLICA IDENTITY FULL;
ALTER TABLE public.orders REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.stores;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.products;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 9. ROW LEVEL SECURITY (RLS) POLICIES
-- ------------------------------------------------------------------------------
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deployments ENABLE ROW LEVEL SECURITY;

-- 9.1 USERS POLICIES
DROP POLICY IF EXISTS "Service role full access on users" ON public.users;
CREATE POLICY "Service role full access on users" ON public.users FOR ALL USING (true);

DROP POLICY IF EXISTS "Users can view own profile" ON public.users;
CREATE POLICY "Users can view own profile" ON public.users
    FOR SELECT TO authenticated USING (id = auth.uid());

DROP POLICY IF EXISTS "Users can update own profile" ON public.users;
CREATE POLICY "Users can update own profile" ON public.users
    FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- 9.2 STORES POLICIES
DROP POLICY IF EXISTS "Service role full access on stores" ON public.stores;
CREATE POLICY "Service role full access on stores" ON public.stores FOR ALL USING (true);

DROP POLICY IF EXISTS "Users can view own stores" ON public.stores;
CREATE POLICY "Users can view own stores" ON public.stores
    FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert own stores" ON public.stores;
CREATE POLICY "Users can insert own stores" ON public.stores
    FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can update own stores" ON public.stores;
CREATE POLICY "Users can update own stores" ON public.stores
    FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can delete own stores" ON public.stores;
CREATE POLICY "Users can delete own stores" ON public.stores
    FOR DELETE TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Public can view stores" ON public.stores;
CREATE POLICY "Public can view stores" ON public.stores
    FOR SELECT TO anon USING (true);

-- 9.3 PRODUCTS POLICIES
DROP POLICY IF EXISTS "Service role full access on products" ON public.products;
CREATE POLICY "Service role full access on products" ON public.products FOR ALL USING (true);

DROP POLICY IF EXISTS "Store owners can manage products" ON public.products;
CREATE POLICY "Store owners can manage products" ON public.products
    FOR ALL TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.stores
        WHERE stores.id = products.store_id AND stores.user_id = auth.uid()
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM public.stores
        WHERE stores.id = products.store_id AND stores.user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Public can view active products" ON public.products;
CREATE POLICY "Public can view active products" ON public.products
    FOR SELECT TO anon USING (status = 'active');

-- 9.4 ORDERS POLICIES
DROP POLICY IF EXISTS "Service role full access on orders" ON public.orders;
CREATE POLICY "Service role full access on orders" ON public.orders FOR ALL USING (true);

DROP POLICY IF EXISTS "Store owners can manage orders" ON public.orders;
CREATE POLICY "Store owners can manage orders" ON public.orders
    FOR ALL TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.stores
        WHERE stores.id = orders.store_id AND stores.user_id = auth.uid()
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM public.stores
        WHERE stores.id = orders.store_id AND stores.user_id = auth.uid()
    ));

DROP POLICY IF EXISTS "Public can place orders" ON public.orders;
CREATE POLICY "Public can place orders" ON public.orders
    FOR INSERT TO anon, authenticated WITH CHECK (true);

-- 9.5 DEPLOYMENTS POLICIES
DROP POLICY IF EXISTS "Service role full access on deployments" ON public.deployments;
CREATE POLICY "Service role full access on deployments" ON public.deployments FOR ALL USING (true);

DROP POLICY IF EXISTS "Store owners can view deployments" ON public.deployments;
CREATE POLICY "Store owners can view deployments" ON public.deployments
    FOR SELECT TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.stores
        WHERE stores.id = deployments.store_id AND stores.user_id = auth.uid()
    ));
