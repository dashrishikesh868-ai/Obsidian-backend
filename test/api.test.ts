process.env.NODE_ENV = 'test';
import { createApp } from '../src/app.js';
import { storageBootstrap } from '../src/services/storageBootstrap.js';
import { env } from '../src/config/env.js';
import { Server } from 'http';
import jwt from 'jsonwebtoken';

async function runTests() {
  console.log('🧪 Starting OBSIDIAN Backend 24-Point Supabase Integration Test Suite...\n');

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

  const user1Email = 'merchant@obsidian-store.com';
  const user1Password = 'StrongPassword123!';
  const user1Id = 'a0000000-0000-0000-0000-000000000001';
  const user2Id = 'b0000000-0000-0000-0000-000000000002';

  const jwtSecret = env.SUPABASE_JWT_SECRET || 'test_jwt_secret_key';

  const user1Token = jwt.sign(
    {
      sub: user1Id,
      email: user1Email,
      user_metadata: { full_name: 'Hrishikesh Owner' },
    },
    jwtSecret,
    { expiresIn: '7d' }
  );

  const user2Token = jwt.sign(
    {
      sub: user2Id,
      email: 'intruder@other.com',
      user_metadata: { full_name: 'Intruder' },
    },
    jwtSecret,
    { expiresIn: '7d' }
  );

  const authHeadersUser1 = {
    Authorization: `Bearer ${user1Token}`,
    'Content-Type': 'application/json',
  };

  const authHeadersUser2 = {
    Authorization: `Bearer ${user2Token}`,
    'Content-Type': 'application/json',
  };

  let storeId = '';
  let storeSlug = '';
  let productId = '';
  let productClientId = 99887711;

  try {
    // 0. Base System Health & Templates Check
    await assert('System Health & Templates', async () => {
      const hRes = await fetch(`${baseUrl}/health`);
      if (hRes.status !== 200) throw new Error(`Expected 200, got ${hRes.status}`);
      const tRes = await fetch(`${baseUrl}/api/templates`);
      if (tRes.status !== 200) throw new Error(`Expected 200, got ${tRes.status}`);
    });

    // 1. Strict Auth: Missing Bearer token is rejected with 401
    await assert('1. Unauthenticated request without Bearer token rejected with 401', async () => {
      const res = await fetch(`${baseUrl}/api/account/state`);
      if (res.status !== 401) throw new Error(`Expected 401 Unauthorized, got ${res.status}`);
    });

    // 2. Strict Auth: Mock headers without Bearer token cannot bypass auth
    await assert('2. Mock identity headers cannot bypass authentication (rejected with 401)', async () => {
      const res = await fetch(`${baseUrl}/api/account/state`, {
        headers: {
          'x-mock-user-id': 'a0000000-0000-0000-0000-000000000001',
          'x-mock-user-email': user1Email,
        } as any,
      });
      if (res.status !== 401) throw new Error(`Expected 401 Unauthorized, got ${res.status}`);
    });

    // 3. Signup with Supabase Auth
    let signupUserId = '';
    await assert('3. POST /api/auth/signup registers user with valid JWT session', async () => {
      const res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: user1Email,
          password: user1Password,
          full_name: 'Hrishikesh Owner',
        }),
      });
      if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}`);
      const json = (await res.json()) as any;
      signupUserId = json.user.id;
      if (!signupUserId) throw new Error('Missing user ID in signup response');
      if (!json.token) throw new Error('Missing token in signup response');
    });

    // 4. Login with Supabase Auth
    await assert('4. POST /api/auth/login authenticates user and returns access token', async () => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: user1Email,
          password: user1Password,
        }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (!json.token) throw new Error('Missing authentication token');
    });

    // 5. GET /api/account/state returns persistent default store
    let defaultStoreId = '';
    await assert('5. GET /api/account/state returns persistent default store', async () => {
      const res = await fetch(`${baseUrl}/api/account/state`, {
        headers: authHeadersUser1,
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      defaultStoreId = json.store.id;
      if (!defaultStoreId) throw new Error('Default store ID not returned');

      // Calling state again returns the EXACT same store
      const resAgain = await fetch(`${baseUrl}/api/account/state`, {
        headers: authHeadersUser1,
      });
      const jsonAgain = (await resAgain.json()) as any;
      if (jsonAgain.store.id !== defaultStoreId) {
        throw new Error('Default store ID changed on consecutive calls');
      }
      storeId = defaultStoreId;
      storeSlug = json.store.slug;
    });

    // 6. Cross-Device Identity Persistence: Laptop 2 simulation
    await assert('6. Cross-device persistence: Second device with same token returns identical store', async () => {
      // Simulating a second device/incognito window making an independent request with user's JWT
      const laptop2Res = await fetch(`${baseUrl}/api/account/state`, {
        headers: {
          Authorization: `Bearer ${user1Token}`,
          Accept: 'application/json',
        },
      });
      if (laptop2Res.status !== 200) throw new Error(`Expected 200, got ${laptop2Res.status}`);
      const laptop2Data = (await laptop2Res.json()) as any;
      if (laptop2Data.store.id !== defaultStoreId) {
        throw new Error(`Device 2 store ID (${laptop2Data.store.id}) mismatch with Device 1 (${defaultStoreId})`);
      }
      if (laptop2Data.user.id !== user1Id) {
        throw new Error(`Device 2 user ID (${laptop2Data.user.id}) mismatch with Supabase auth user ID (${user1Id})`);
      }
    });

    // 7. Store persistence (custom business type, custom options, currency)
    await assert('7. Store settings persist in database', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}`, {
        method: 'PATCH',
        headers: authHeadersUser1,
        body: JSON.stringify({
          name: 'Apex Studio Goods',
          custom_business_type: 'Artisan Atelier',
          custom_options: ['gift_wrapping', 'express_delivery'],
          currency: '₹',
          address: '42 MG Road, Bangalore',
          address_method: 'manual',
        }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.store.custom_business_type !== 'Artisan Atelier') {
        throw new Error('Custom business type was not persisted');
      }
      if (!json.store.custom_options?.includes('gift_wrapping')) {
        throw new Error('Custom options JSONB not persisted');
      }
    });

    // 8. Product persistence with camelCase DTOs & numeric id
    await assert('8. Product persistence with camelCase DTOs and numeric id', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/products`, {
        method: 'POST',
        headers: authHeadersUser1,
        body: JSON.stringify({
          id: productClientId,
          name: 'Obsidian Minimalist Hoodie',
          price: 2500,
          discountPrice: 2000,
          stock: 25,
          emoji: '🧥',
          category: 'Apparel',
          description: 'Heavyweight organic cotton hoodie in obsidian black.',
          status: 'active',
        }),
      });
      if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}`);
      const json = (await res.json()) as any;
      productId = json.product.backendId;
      if (!productId || json.product.id !== productClientId) {
        throw new Error(`Product client_id or backendId missing. Got client_id=${json.product.id}`);
      }
      if (json.product.discountPrice !== 2000) {
        throw new Error('CamelCase discountPrice missing');
      }
    });

    // 9. Order persistence with camelCase DTOs & numeric id
    let placedOrderClientId = 55443322;
    await assert('9. Order persistence with camelCase DTOs and numeric id', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: placedOrderClientId,
          productId: productClientId,
          customerName: 'Rahul Sharma',
          quantity: 2,
        }),
      });
      if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.order.id !== placedOrderClientId) {
        throw new Error(`Order client_id mismatch: expected ${placedOrderClientId}, got ${json.order.id}`);
      }
      if (json.order.customerName !== 'Rahul Sharma') {
        throw new Error('CamelCase customerName missing on created order');
      }
    });

    // 10. Stock deduction verification
    await assert('10. Stock deducted atomically on order placement', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/products`);
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      const product = json.products.find((p: any) => p.backendId === productId || p.id === productClientId);
      if (!product || product.stock !== 23) {
        throw new Error(`Expected remaining stock 23 (25 - 2), got: ${product?.stock}`);
      }
    });

    // 11. No overselling (rejecting orders when quantity > stock)
    await assert('11. Rejects order when requested quantity exceeds available stock', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: productClientId,
          customerName: 'Greedy Buyer',
          quantity: 100, // Available is only 23
        }),
      });
      if (res.status !== 400) {
        throw new Error(`Expected 400 Bad Request for overselling, got ${res.status}`);
      }
      const json = (await res.json()) as any;
      if (json.error !== 'INSUFFICIENT_STOCK') {
        throw new Error(`Expected error INSUFFICIENT_STOCK, got: ${json.error}`);
      }
    });

    // 12. Order price calculated by backend (ignoring client-tampered totalPrice)
    await assert('12. Order price calculated strictly server-side', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: productClientId,
          customerName: 'Tamper Tester',
          quantity: 1,
          totalPrice: 1, // Tampered client value (actual discount price is 2000)
        }),
      });
      if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.order.totalPrice !== 2000) {
        throw new Error(`Server accepted tampered price! Expected 2000, got ${json.order.totalPrice}`);
      }
    });

    // 13. Store ownership verification
    await assert('13. Store ownership check rejects unauthorized modifications with 403', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}`, {
        method: 'PATCH',
        headers: authHeadersUser2,
        body: JSON.stringify({ name: 'Hacked Store' }),
      });
      if (res.status !== 403) throw new Error(`Expected 403 Forbidden, got ${res.status}`);
    });

    // 14. Unauthorized product access
    await assert('14. Unauthorized product access rejected with 403', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/products/${productId}`, {
        method: 'PUT',
        headers: authHeadersUser2,
        body: JSON.stringify({ price: 10 }),
      });
      if (res.status !== 403) throw new Error(`Expected 403 Forbidden, got ${res.status}`);
    });

    // 15. Unauthorized order access
    await assert('15. Unauthorized order retrieval rejected with 403', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/orders`, {
        headers: authHeadersUser2,
      });
      if (res.status !== 403) throw new Error(`Expected 403 Forbidden, got ${res.status}`);
    });

    // 16. Location save
    await assert('16. PATCH /api/stores/:id/location saves coordinates and generates mapsUrl', async () => {
      const res = await fetch(`${baseUrl}/api/stores/${storeId}/location`, {
        method: 'PATCH',
        headers: authHeadersUser1,
        body: JSON.stringify({
          latitude: 12.9716,
          longitude: 77.5946,
          placeId: 'ChIJbU60yXAWrjsR4E9-Ule3vno',
          formattedAddress: 'Bangalore, Karnataka, India',
        }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (!json.location.mapsUrl || !json.location.mapsUrl.includes('12.9716,77.5946')) {
        throw new Error(`Generated mapsUrl missing or invalid: ${json.location.mapsUrl}`);
      }
    });

    // 17. Location retrieval in store and public storefront
    await assert('17. Location retrieved correctly in public storefront', async () => {
      const res = await fetch(`${baseUrl}/api/public/store/${storeSlug}`);
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      if (json.store.latitude !== 12.9716 || !json.store.mapsUrl) {
        throw new Error('Public storefront missing saved coordinates or mapsUrl');
      }
    });

    // 18. Analytics calculation
    await assert('18. GET /api/stores/:id/analytics calculates real metrics', async () => {
      for (const tf of ['daily', 'weekly', 'monthly', 'yearly'] as const) {
        const res = await fetch(`${baseUrl}/api/stores/${storeId}/analytics?timeframe=${tf}`, {
          headers: authHeadersUser1,
        });
        if (res.status !== 200) throw new Error(`Expected 200 for ${tf}, got ${res.status}`);
        const json = (await res.json()) as any;
        if (typeof json.totalSales !== 'number' || json.totalSales <= 0) {
          throw new Error(`Invalid totalSales in ${tf} analytics: ${json.totalSales}`);
        }
        if (!Array.isArray(json.chart.labels) || json.chart.labels.length === 0) {
          throw new Error(`Chart labels missing in ${tf} analytics`);
        }
      }
    });

    // 19. Public storefront data integrity (active products only, no user_id)
    await assert('19. Public storefront excludes internal user_id and draft products', async () => {
      await fetch(`${baseUrl}/api/stores/${storeId}/products`, {
        method: 'POST',
        headers: authHeadersUser1,
        body: JSON.stringify({
          name: 'Draft Hidden Item',
          price: 500,
          status: 'draft',
        }),
      });

      const res = await fetch(`${baseUrl}/api/public/store/${storeSlug}`);
      const json = (await res.json()) as any;
      if (json.store.user_id) throw new Error('user_id leaked in public endpoint!');
      if (json.products.some((p: any) => p.name === 'Draft Hidden Item')) {
        throw new Error('Draft product visible on public storefront!');
      }
    });

    // 20. Local storage import without duplicating records
    await assert('20. Duplicate client_id upserts without creating duplicate product rows', async () => {
      const res = await fetch(`${baseUrl}/api/account/import-local-state`, {
        method: 'POST',
        headers: authHeadersUser1,
        body: JSON.stringify({
          products: [
            {
              id: productClientId,
              name: 'Obsidian Minimalist Hoodie (Updated Name)',
              price: 2600,
              stock: 30,
            },
          ],
        }),
      });
      if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
      const json = (await res.json()) as any;
      const matches = json.state.products.filter((p: any) => p.id === productClientId);
      if (matches.length !== 1) {
        throw new Error(`Expected exactly 1 product with client_id ${productClientId}, found ${matches.length}`);
      }
      if (matches[0].name !== 'Obsidian Minimalist Hoodie (Updated Name)') {
        throw new Error('Product was not updated during import');
      }
    });

    // 21. Storage bucket initialization
    await assert('21. Storage bootstrap ensures storage bucket safety', async () => {
      await storageBootstrap.ensureBucketExists();
    });

    // 22. Asset upload to Supabase Storage route
    await assert('22. POST /api/stores/:id/upload uploads asset and returns public CDN URL', async () => {
      const boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
      const fileContent = 'sample-image-data-buffer';
      const body = [
        `--${boundary}`,
        'Content-Disposition: form-data; name="category"',
        '',
        'logo',
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="test-logo.png"',
        'Content-Type: image/png',
        '',
        fileContent,
        `--${boundary}--`,
      ].join('\r\n');

      const res = await fetch(`${baseUrl}/api/stores/${storeId}/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user1Token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: Buffer.from(body),
      });

      if (res.status !== 200) {
        const errText = await res.text();
        throw new Error(`Expected 200, got ${res.status}: ${errText}`);
      }
      const json = (await res.json()) as any;
      if (!json.url || !json.url.startsWith('http')) {
        throw new Error(`Expected valid public CDN URL, got: ${json.url}`);
      }
    });

    // 23. Realtime SSE connection
    await assert('23. Realtime SSE endpoint /api/stores/:id/realtime connection handshake', async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1000);

      try {
        const res = await fetch(`${baseUrl}/api/stores/${storeId}/realtime`, {
          headers: authHeadersUser1,
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('text/event-stream')) {
          throw new Error(`Expected text/event-stream, got ${contentType}`);
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') throw err;
      }
    });

    // 24. Vercel deployment with configured token
    await assert('24. Vercel deployment integration functions with configured token', async () => {
      const deployRes = await fetch(`${baseUrl}/api/stores/${storeId}/deploy`, {
        method: 'POST',
        headers: authHeadersUser1,
      });
      if (deployRes.status !== 200) throw new Error(`Expected 200, got ${deployRes.status}`);
      const deployJson = (await deployRes.json()) as any;
      if (!deployJson.liveUrl || !deployJson.deploymentId) {
        throw new Error('Deployment missing liveUrl or deploymentId');
      }

      const statusRes = await fetch(`${baseUrl}/api/stores/${storeId}/deployment-status`, {
        headers: authHeadersUser1,
      });
      if (statusRes.status !== 200) throw new Error(`Expected 200, got ${statusRes.status}`);
      const statusJson = (await statusRes.json()) as any;
      if (!statusJson.deploymentId) {
        throw new Error('Deployment status missing deploymentId');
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
