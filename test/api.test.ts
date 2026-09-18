process.env.NODE_ENV = 'test';
import { createApp } from '../src/app.js';
import { Server } from 'http';

async function runTests() {
  console.log('🧪 Starting OBSIDIAN Backend Integration Test Suite...\n');

  const app = createApp();
  let server: Server;
  const testPort = 4999;
  const baseUrl = `http://localhost:${testPort}`;

  await new Promise<void>((resolve) => {
    server = app.listen(testPort, () => {
      resolve();
    });
  });

  let passCount = 0;
  let failCount = 0;

  async function assert(desc: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`  ✅ PASS: ${desc}`);
      passCount++;
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     Error: ${err.message}`);
      failCount++;
    }
  }

  const authHeadersUser1 = {
    'x-mock-user-id': 'a0000000-0000-0000-0000-000000000001',
    'x-mock-user-email': 'owner@obsidian-store.com',
    'x-mock-user-name': 'Hrishikesh Owner',
    'Content-Type': 'application/json',
  };

  const authHeadersUser2 = {
    'x-mock-user-id': 'b0000000-0000-0000-0000-000000000002',
    'x-mock-user-email': 'intruder@other.com',
    'x-mock-user-name': 'Intruder',
    'Content-Type': 'application/json',
  };

  let storeId = '';
  let storeSlug = '';
  let productId = '';

  try {
    // 1. Health Check
    await assert('GET /health returns healthy status', async () => {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.status !== 'healthy') throw new Error(`Expected healthy, got ${json.status}`);
    });

    // 2. Templates Catalog
    await assert('GET /api/templates returns templates catalog', async () => {
      const res = await fetch(`${baseUrl}/api/templates`);
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (!Array.isArray(json.templates) || json.templates.length < 4) {
        throw new Error('Expected at least 4 templates');
      }
    });

    // 3a. Auth Protection: Missing Token
    await assert('POST /api/auth/sync rejects unauthenticated requests with 401', async () => {
      const res = await fetch(`${baseUrl}/api/auth/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.status !== 401) throw new Error(`Expected 401, got ${res.status}`);
    });

    // 3b. Auth Profile Sync
    await assert('POST /api/auth/sync synchronizes user profile', async () => {
      const res = await fetch(`${baseUrl}/api/auth/sync`, {
        method: 'POST',
        headers: authHeadersUser1,
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.user.email !== 'owner@obsidian-store.com') {
        throw new Error(`Unexpected user email: ${json.user.email}`);
      }
    });

    // 4. Create Store
    await assert('POST /api/stores creates new store with unique slug', async () => {
      const res = await fetch(`${baseUrl}/api/stores`, {
        method: 'POST',
        headers: authHeadersUser1,
        body: JSON.stringify({
          name: 'Apex Studio Goods',
          business_type: 'clothing',
          description: 'Premium curated everyday essentials',
          currency: '₹',
          address: '123 Fashion District',
          social_links: {
            instagram: 'https://instagram.com/apexstudio',
          },
        }),
      });
      if (res.status !== 201) {
        const text = await res.text();
        throw new Error(`Expected 201, got ${res.status}: ${text}`);
      }
      const json = (await res.json()) as any;
      storeId = json.store.id;
      storeSlug = json.store.slug;
      if (!storeId || !storeSlug.startsWith('apex-studio-goods')) {
        throw new Error('Invalid store ID or slug');
      }
    });

    // 5. Get User Stores
    await assert('GET /api/stores/me retrieves user stores', async () => {
      const res = await fetch(`${baseUrl}/api/stores/me`, {
        headers: authHeadersUser1,
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (!json.stores.some((s: any) => s.id === storeId)) {
        throw new Error('Created store not listed');
      }
    });

    // 6. Update Store
    await assert('PATCH /api/stores/:id updates store attributes', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}`, {
        method: 'PATCH',
        headers: authHeadersUser1,
        body: JSON.stringify({
          description: 'Updated store description for testing',
        }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.store.description !== 'Updated store description for testing') {
        throw new Error('Description was not updated');
      }
    });

    // 7. Store Ownership Security Check (403 Forbidden)
    await assert('PATCH /api/stores/:id rejects unauthorized users with 403 Forbidden', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}`, {
        method: 'PATCH',
        headers: authHeadersUser2,
        body: JSON.stringify({
          description: 'Hacked description',
        }),
      });
      if (res.status !== 403) throw new Error(`Expected 403, got ${res.status}`);
    });

    // 8. Select Template
    await assert('POST /api/stores/:id/select-template updates template', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/select-template`, {
        method: 'POST',
        headers: authHeadersUser1,
        body: JSON.stringify({ templateId: 'obsidian-luxury' }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.store.selected_template_id !== 'obsidian-luxury') {
        throw new Error('Template was not updated');
      }
    });

    // 9. Create Product
    await assert('POST /api/stores/:id/products creates product', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/products`, {
        method: 'POST',
        headers: authHeadersUser1,
        body: JSON.stringify({
          name: 'Obsidian Minimalist Hoodie',
          price: 2499,
          discount_price: 1999,
          stock: 25,
          emoji: '🧥',
          category: 'Apparel',
          description: 'Heavyweight organic cotton hoodie in obsidian black.',
        }),
      });
      if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}`);
      const json = (await res.json()) as any;
      productId = json.product.id;
      if (!productId || json.product.price !== 2499) {
        throw new Error('Product not created properly');
      }
    });

    // 10. List Store Products
    await assert('GET /api/stores/:id/products lists catalog products', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/products?category=Apparel`);
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (!json.products.some((p: any) => p.id === productId)) {
        throw new Error('Product not returned in catalog list');
      }
    });

    // 11. Customer Order Placement & Store Orders Retrieval
    await assert('POST /api/stores/:id/orders & GET /orders works end-to-end', async () => {
      const orderRes = await fetch(`${baseUrl}/api/stores/${storeId}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_id: productId,
          customer_name: 'Rahul Sharma',
          product_name: 'Obsidian Minimalist Hoodie',
          quantity: 2,
          total_price: 3998,
        }),
      });
      if (orderRes.status !== 201) throw new Error(`Expected 201, got ${orderRes.status}`);

      const listRes = await fetch(`${baseUrl}/api/stores/${storeId}/orders`, {
        headers: authHeadersUser1,
      });
      if (listRes.status !== 200) throw new Error(`Expected 200, got ${listRes.status}`);
      const listJson = (await listRes.json()) as any;
      if (!listJson.orders.some((o: any) => o.customer_name === 'Rahul Sharma')) {
        throw new Error('Placed order not found in store owner orders');
      }
    });

    // 12. Public Storefront Endpoint
    await assert('GET /api/public/store/:slug returns public storefront data', async () => {
      const res = await fetch(`${baseUrl}/api/public/store/${storeSlug}`);
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.store.name !== 'Apex Studio Goods') {
        throw new Error('Store details mismatch');
      }
      if (json.store.user_id) {
        throw new Error('Security leak: user_id exposed on public endpoint');
      }
      if (json.products.length < 1) {
        throw new Error('Catalog products missing in public payload');
      }
    });

    // 13. Storefront Compilation & Vercel Deployment
    await assert('POST /api/stores/:id/deploy compiles storefront and triggers deployment', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/deploy`, {
        method: 'POST',
        headers: authHeadersUser1,
      });
      if (res.status !== 200) {
        const text = await res.text();
        throw new Error(`Expected 200, got ${res.status}: ${text}`);
      }
      const json = (await res.json()) as any;
      if (!json.liveUrl || !json.deploymentId) {
        throw new Error('Deployment response missing liveUrl or deploymentId');
      }
      if (json.status !== 'READY' && json.status !== 'BUILDING') {
        throw new Error(`Unexpected deployment status: ${json.status}`);
      }
    });

    // 14. Deployment Status Check
    await assert('GET /api/stores/:id/deployment-status returns deployment info', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/deployment-status`, {
        headers: authHeadersUser1,
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (!json.deploymentId || !json.liveUrl) {
        throw new Error('Invalid deployment status payload');
      }
    });
  } finally {
    server!.close();
  }

  console.log(`\n=============================================================`);
  console.log(`Test Results: ${passCount} Passed, ${failCount} Failed`);
  console.log(`=============================================================\n`);

  if (failCount > 0) {
    process.exit(1);
  }
}

runTests();
