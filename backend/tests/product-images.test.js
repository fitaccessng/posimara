const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-product-images-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-product-images-secret';
const { app, db } = require('../server');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, { token, ...options } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  return { response, body: await response.json().catch(() => null) };
}

test('product images persist as an ordered array with a compatible primary image field', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Product Image Shop', name: 'Image Owner',
        email: `product-images-${randomUUID()}@posimara.test`, password: 'ProductImages123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    const businessId = registration.body.user.business_id;
    db.prepare(
      "UPDATE business_subscriptions SET status='active',assignment_source='paid' WHERE business_id=?"
    ).run(businessId);

    const first = 'https://images.example.test/product-front.png';
    const second = 'https://images.example.test/product-side.png';
    const inline = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pt0AAAAASUVORK5CYII=';
    const created = await request(server, '/api/products', {
      token: registration.body.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Multi-image Product', sellingPrice: 20, costPrice: 10, quantity: 3,
        image: first, images: [first, inline, second],
      }),
    });
    assert.equal(created.response.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.image, first);
    assert.deepEqual(created.body.images, [first, inline, second]);
    assert.equal(Object.hasOwn(created.body, 'images_json'), false);
    assert.deepEqual(
      JSON.parse(db.prepare('SELECT images_json FROM products WHERE id=?').get(created.body.id).images_json),
      [first, inline, second],
    );

    const listed = await request(server, '/api/products', { token: registration.body.token });
    assert.deepEqual(listed.body[0].images, [first, '', second]);

    const replacement = await request(server, `/api/products/${created.body.id}`, {
      token: registration.body.token,
      method: 'PATCH',
      body: JSON.stringify({ images: [second] }),
    });
    assert.equal(replacement.response.status, 200);
    assert.equal(replacement.body.image, second);
    assert.deepEqual(replacement.body.images, [second]);

    const legacyUpdate = await request(server, `/api/products/${created.body.id}`, {
      token: registration.body.token,
      method: 'PATCH',
      body: JSON.stringify({ image: first }),
    });
    assert.equal(legacyUpdate.response.status, 200);
    assert.equal(legacyUpdate.body.image, first);
    assert.deepEqual(legacyUpdate.body.images, [first]);

    const clear = await request(server, `/api/products/${created.body.id}`, {
      token: registration.body.token,
      method: 'PATCH',
      body: JSON.stringify({ images: [] }),
    });
    assert.equal(clear.response.status, 200);
    assert.equal(clear.body.image, '');
    assert.deepEqual(clear.body.images, []);

    const invalidScheme = await request(server, '/api/products', {
      token: registration.body.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Unsafe image', sellingPrice: 1, costPrice: 0, quantity: 0,
        images: ['javascript:alert(1)'],
      }),
    });
    assert.equal(invalidScheme.response.status, 400);

    const tooManyImages = await request(server, '/api/products', {
      token: registration.body.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Too many images', sellingPrice: 1, costPrice: 0, quantity: 0,
        images: Array.from({ length: 9 }, (_, index) => `https://images.example.test/${index}.png`),
      }),
    });
    assert.equal(tooManyImages.response.status, 400);
    const maxSizeImages = Array.from(
      { length: 5 },
      () => `data:image/png;base64,${Buffer.alloc(512 * 1024).toString('base64')}`,
    );
    const maxSizeImageSet = await request(server, '/api/products', {
      token: registration.body.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Maximum image payload', sellingPrice: 1, costPrice: 0, quantity: 0,
        image: maxSizeImages[0], images: maxSizeImages,
      }),
    });
    assert.equal(maxSizeImageSet.response.status, 201, JSON.stringify(maxSizeImageSet.body).slice(0, 1000));
    assert.equal(maxSizeImageSet.body.images.length, 5);
    assert.equal(maxSizeImageSet.body.image, maxSizeImages[0]);
    assert.deepEqual(
      JSON.parse(db.prepare('SELECT images_json FROM products WHERE id=?').get(maxSizeImageSet.body.id).images_json),
      maxSizeImages,
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM products WHERE business_id=?').get(businessId).count, 2);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
