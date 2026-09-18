import { Request } from 'express';

export interface UserRecord {
  id: string;
  email: string;
  auth0_sub?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SocialLinks {
  instagram?: string;
  facebook?: string;
  twitter?: string;
  whatsapp?: string;
}

export interface StoreRecord {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  business_type: string;
  description?: string | null;
  currency: string;
  logo_url?: string | null;
  banner_url?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  address?: string | null;
  address_method: string;
  social_links: SocialLinks;
  selected_template_id: string;
  live_url?: string | null;
  vercel_project_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ProductRecord {
  id: string;
  store_id: string;
  name: string;
  price: number;
  discount_price?: number | null;
  stock: number;
  emoji: string;
  category: string;
  description?: string | null;
  image_url?: string | null;
  status: string;
  created_at?: string;
  updated_at?: string;
}

export interface OrderRecord {
  id: string;
  store_id: string;
  product_id?: string | null;
  customer_name: string;
  product_name: string;
  quantity: number;
  total_price: number;
  status: 'pending' | 'processing' | 'completed' | 'cancelled';
  order_date?: string;
}

export interface DeploymentRecord {
  id: string;
  store_id: string;
  vercel_deployment_id: string;
  deployment_url: string;
  status: 'BUILDING' | 'READY' | 'ERROR';
  created_at?: string;
}

export interface StoreTemplate {
  id: string;
  name: string;
  description: string;
  thumbnail_url: string;
  category: string;
  theme: {
    fontFamily: string;
    primaryColor: string;
    accentColor: string;
    backgroundColor: string;
    cardBackground: string;
    textColor: string;
    radius: string;
  };
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  auth0_sub?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
}

export interface AuthenticatedRequest extends Request {
  currentUser?: AuthenticatedUser;
  auth?: {
    payload: {
      sub: string;
      email?: string;
      name?: string;
      picture?: string;
      [key: string]: any;
    };
  };
  validatedStore?: StoreRecord;
}
