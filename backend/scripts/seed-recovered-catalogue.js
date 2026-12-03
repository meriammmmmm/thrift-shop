#!/usr/bin/env node

/**
 * ============================================================
 *  PUT THE RECOVERED CATALOGUE BACK INTO THE DATABASE
 * ============================================================
 *
 *  This is the catalogue the shop was actually selling: 170 pieces,
 *  the order they were arranged in, the categories they belong to.
 *  It was read out of the browser's cache after the backend that
 *  held it stopped running, and it is kept in
 *  supabase-backup/recovered-catalogue.json.
 *
 *  The pictures are addressed by two maps:
 *    - supabase-backup/blob-image-map.json       the older pieces
 *    - supabase-backup/recovered-image-slots.json the pieces that
 *      were salvaged out of the browser caches
 *
 *  A piece that is already in the database is updated, not added
 *  twice, and a piece that the recovered catalogue no longer holds
 *  is removed — the shop then shows exactly what it showed before.
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const CATALOGUE_PATH = path.join(ROOT, 'supabase-backup', 'recovered-catalogue.json');
const BLOB_MAP_PATH = path.join(ROOT, 'supabase-backup', 'blob-image-map.json');
const SLOT_MAP_PATH = path.join(ROOT, 'supabase-backup', 'recovered-image-slots.json');

const COMPANY_ID = 2;

/** A number, or null when the field is empty. */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** True / false, the way the column is written. */
function toBool(value, fallback = true) {
  if (value === null || value === undefined || value === '') return fallback;
  return Boolean(value);
}

/**
 * The fields that hold a list, as the database expects them: a JSON
 * string that reads back as an array.
 */
function toJsonList(value) {
  if (Array.isArray(value)) return JSON.stringify(value);
  const text = String(value ?? '').trim();
  if (!text) return JSON.stringify([]);
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      return JSON.stringify(Array.isArray(parsed) ? parsed : [parsed]);
    } catch {
      return JSON.stringify([text]);
    }
  }
  return JSON.stringify(text.split(',').map((part) => part.trim()).filter(Boolean));
}

/** The measurements, as the database expects them: a JSON object. */
function toJsonObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return JSON.stringify(value);
  }
  const text = String(value ?? '').trim();
  if (text.startsWith('{')) {
    try {
      JSON.parse(text);
      return text;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The address of every picture of one piece, in the order the piece
 * shows them.
 *
 * The older pictures are found by their file name; the salvaged ones
 * by the piece they belong to and the place they hold in its list.
 */
function pictureUrls(product, blobMap, slotMap) {
  const urls = (product.images || []).map((source, index) => {
    if (typeof source === 'string' && source.includes('raw.githubusercontent.com')) {
      const name = source.split('/').pop();
      return blobMap[name] || null;
    }
    return slotMap[`${product.id}_${index}`] || null;
  });

  return urls.filter(Boolean);
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
  }

  const catalogue = JSON.parse(fs.readFileSync(CATALOGUE_PATH, 'utf8'));
  const blobMap = JSON.parse(fs.readFileSync(BLOB_MAP_PATH, 'utf8'));
  const slotMap = fs.existsSync(SLOT_MAP_PATH)
    ? JSON.parse(fs.readFileSync(SLOT_MAP_PATH, 'utf8'))
    : {};

  const products = catalogue.products || [];
  const company = catalogue.company || {};

  const client = new Client({
    connectionString,
    ssl: connectionString.includes('supabase') || connectionString.includes('pooler')
      ? { rejectUnauthorized: false }
      : false,
  });

  await client.connect();
  console.log('🐘 Connected to the database');
  console.log(`📦 Recovered catalogue holds ${products.length} pieces`);

  // ---- The shop itself -------------------------------------------------
  await client.query(
    `INSERT INTO companies (id, name, description, email, status, logo, show_testimonials, country, website)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       email = EXCLUDED.email,
       status = EXCLUDED.status,
       logo = EXCLUDED.logo,
       show_testimonials = EXCLUDED.show_testimonials,
       country = EXCLUDED.country,
       website = EXCLUDED.website`,
    [
      COMPANY_ID,
      company.name || 'Mery Rose',
      company.description || '',
      company.email || 'contact@meryrose.com',
      'active',
      company.logo || '/images/mery-rose-logo.png',
      company.show_testimonials !== false,
      company.country || 'TN',
      company.website || 'https://meryrose.com',
    ]
  );
  console.log(`🏪 Company ${COMPANY_ID} ready (country ${company.country || 'TN'})`);

  // ---- The categories the pieces sit in --------------------------------
  const categories = [...new Set(products.map((p) => (p.category || '').trim()).filter(Boolean))].sort();
  for (const name of categories) {
    await client.query(
      `INSERT INTO categories (name, description, company_id)
       SELECT $1, $2, $3
       WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = $1 AND company_id = $3)`,
      [name, `${name} — part of the Mery Rose collection`, COMPANY_ID]
    );
  }
  console.log(`🏷️  ${categories.length} categories ready`);

  // ---- The pieces themselves -------------------------------------------
  let written = 0;
  let withoutPictures = 0;
  const kept = new Set();

  for (const product of products) {
    const id = toNumber(product.id);
    if (!id) continue;
    kept.add(id);

    const pictures = pictureUrls(product, blobMap, slotMap);
    const expected = (product.images || []).length;
    if (pictures.length < expected) withoutPictures++;

    await client.query(
      `INSERT INTO products (
         id, name, description, price, original_price, images, brand, size,
         category, condition, color, in_stock, visible, material, measurements,
         care_instructions, tags, seller_name, seller_rating, seller_location,
         views, likes, company_id, display_order, reservation_status,
         reserved_by_order_id, created_at, updated_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,
         COALESCE($27::timestamp, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
       )
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         price = EXCLUDED.price,
         original_price = EXCLUDED.original_price,
         images = EXCLUDED.images,
         brand = EXCLUDED.brand,
         size = EXCLUDED.size,
         category = EXCLUDED.category,
         condition = EXCLUDED.condition,
         color = EXCLUDED.color,
         in_stock = EXCLUDED.in_stock,
         visible = EXCLUDED.visible,
         material = EXCLUDED.material,
         measurements = EXCLUDED.measurements,
         care_instructions = EXCLUDED.care_instructions,
         tags = EXCLUDED.tags,
         seller_name = EXCLUDED.seller_name,
         seller_rating = EXCLUDED.seller_rating,
         seller_location = EXCLUDED.seller_location,
         views = EXCLUDED.views,
         likes = EXCLUDED.likes,
         company_id = EXCLUDED.company_id,
         display_order = EXCLUDED.display_order,
         reservation_status = EXCLUDED.reservation_status,
         reserved_by_order_id = EXCLUDED.reserved_by_order_id,
         created_at = EXCLUDED.created_at,
         updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        product.name || '',
        product.description || '',
        toNumber(product.price) ?? 0,
        toNumber(product.original_price),
        JSON.stringify(pictures),
        product.brand || '',
        product.size || '',
        product.category || '',
        product.condition || '',
        product.color || '',
        toBool(product.in_stock, true),
        toBool(product.visible, true),
        product.material || null,
        toJsonObject(product.measurements),
        toJsonList(product.care_instructions),
        toJsonList(product.tags),
        product.seller_name || null,
        toNumber(product.seller_rating),
        product.seller_location || null,
        toNumber(product.views) ?? 0,
        toNumber(product.likes) ?? 0,
        COMPANY_ID,
        toNumber(product.display_order),
        (product.reservation_status || 'available').trim(),
        toNumber(product.reserved_by_order_id),
        product.created_at || null,
      ]
    );

    written++;
    if (written % 25 === 0) console.log(`   ${written}/${products.length} pieces written`);
  }

  console.log(`👗 ${written} pieces written`);

  // ---- Which piece sits in which category -------------------------------
  // The join table is what the category pages read, so a category that is
  // not linked here shows nothing even though its pieces are there.
  await client.query(
    `DELETE FROM category_products WHERE category_id IN (SELECT id FROM categories WHERE company_id = $1)`,
    [COMPANY_ID]
  );

  let linked = 0;
  for (const product of products) {
    const name = (product.category || '').trim();
    if (!name) continue;

    const result = await client.query(
      `INSERT INTO category_products (category_id, product_id)
       SELECT c.id, $2 FROM categories c
       WHERE c.name = $1 AND c.company_id = $3
       ON CONFLICT (category_id, product_id) DO NOTHING
       RETURNING category_id`,
      [name, toNumber(product.id), COMPANY_ID]
    );
    linked += result.rowCount || 0;
  }
  console.log(`🏷️  ${linked} pieces linked to their category`);

  // ---- The pieces the recovered catalogue no longer holds ---------------
  const stale = await client.query(
    `SELECT id, name FROM products
     WHERE company_id = $1 AND NOT (id = ANY($2::int[]))`,
    [COMPANY_ID, [...kept]]
  );
  if (stale.rows.length) {
    for (const row of stale.rows) {
      console.log(`🗑️  removing ${row.id} · ${row.name} (not in the recovered catalogue)`);
    }
    await client.query(
      `DELETE FROM products WHERE company_id = $1 AND NOT (id = ANY($2::int[]))`,
      [COMPANY_ID, [...kept]]
    );
  }
  console.log(`🗑️  ${stale.rows.length} stale piece(s) removed`);

  if (withoutPictures) {
    console.log(`⚠️  ${withoutPictures} piece(s) are missing at least one picture`);
  }

  // ---- Make sure the next piece gets a free number ---------------------
  for (const table of ['products', 'categories', 'orders', 'order_items', 'users', 'wishlist', 'cart', 'settings', 'companies', 'reviews', 'testimonials']) {
    try {
      await client.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1), true)`
      );
    } catch {
      // A table without a sequence of its own is simply left alone.
    }
  }
  console.log('🔢 Numbering ready');

  // ---- Show what the shop now holds ------------------------------------
  const count = await client.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE images <> '[]')::int AS with_pictures,
            COUNT(*) FILTER (WHERE images = '[]')::int AS without_pictures
     FROM products WHERE company_id = $1`,
    [COMPANY_ID]
  );
  const row = count.rows[0];
  console.log(`\n✅ ${row.total} pieces for this shop — ${row.with_pictures} with pictures, ${row.without_pictures} without`);

  const sample = await client.query(
    `SELECT id, name, price, display_order, images FROM products
     WHERE company_id = $1 ORDER BY display_order NULLS LAST, id LIMIT 4`,
    [COMPANY_ID]
  );
  for (const row of sample.rows) {
    console.log(`   ${row.id} · ${row.name} · ${row.price} · order ${row.display_order}`);
    console.log(`      ${JSON.parse(row.images)[0] || '(no picture)'}`);
  }

  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
