#!/usr/bin/env node

/**
 * ============================================================
 *  FILL THE CATALOGUE OF COMPANY 2
 * ============================================================
 *
 *  The shop's pictures are in Blob and their names are in the
 *  catalogue export. The database holds the names, so the two are
 *  joined here: every product gets the address of each of its
 *  pictures, and the shop can show a piece again.
 *
 *  The export holds what the company sells. This script writes it
 *  into the database, and it can be run again — a product that is
 *  already there is updated rather than added twice.
 *
 *  The order the pieces were dragged into is kept, because that is
 *  the order the shop shows them in.
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const IMAGE_DIR = path.join(ROOT, 'supabase-backup', 'product_images');
const CSV_PATH = path.join(ROOT, 'supabase-backup', 'products_clean.csv');
const MAP_PATH = path.join(ROOT, 'supabase-backup', 'blob-image-map.json');

const COMPANY_ID = 2;

/**
 * Parse the catalogue export.
 *
 * The descriptions hold commas and newlines inside quotes, so the
 * file is walked properly rather than split on every comma.
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (char !== '\r') {
      field += char;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  const header = rows.shift();
  return rows
    .filter((cells) => cells.length > 1)
    .map((cells) => {
      const record = {};
      header.forEach((name, index) => {
        record[name] = cells[index] ?? '';
      });
      return record;
    });
}

/** True / false / empty, the way the column is written. */
function toBool(value, fallback = true) {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return fallback;
  return text === 'true' || text === '1' || text === 't' || text === 'yes';
}

/** A number, or null when the field is empty. */
function toNumber(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

/**
 * The names of the pictures one product carries.
 */
function imageNames(product) {
  return (product.images || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * The fields that hold a list, as the database expects them: a
 * JSON string that reads back as an array.
 */
function toJsonList(value) {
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
  const text = String(value ?? '').trim();
  if (!text) return null;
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

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
  }

  const blobMap = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
  const products = parseCsv(fs.readFileSync(CSV_PATH, 'utf8'));

  const client = new Client({
    connectionString,
    ssl: connectionString.includes('supabase') || connectionString.includes('pooler')
      ? { rejectUnauthorized: false }
      : false,
  });

  await client.connect();
  console.log(`🐘 Connected to the database`);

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
      'Mery Rose',
      'Elegant vintage fashion and timeless pieces',
      'contact@meryrose.com',
      'active',
      '/images/mery-rose-logo.png',
      true,
      'US',
      'https://meryrose.com',
    ]
  );
  console.log(`🏪 Company ${COMPANY_ID} ready`);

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

  for (const product of products) {
    const id = toNumber(product.id);
    if (!id) continue;

    // Each picture is now addressed by its own link.
    const pictures = imageNames(product)
      .map((name) => blobMap[name])
      .filter(Boolean);

    if (pictures.length !== imageNames(product).length) {
      withoutPictures++;
    }

    const createdAt = (product.created_at || '').trim() || null;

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
        createdAt,
      ]
    );

    written++;
    if (written % 20 === 0) console.log(`   ${written}/${products.length} pieces written`);
  }

  console.log(`👗 ${written} pieces written`);

  if (withoutPictures) {
    console.log(`⚠️  ${withoutPictures} piece(s) are missing at least one picture`);
  }

  // ---- The colour of the shop -----------------------------------------
  await client.query(
    `INSERT INTO settings (key, value)
     VALUES ('theme', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [
      JSON.stringify({
        primary: '#731528',
        primaryHover: '#5A1020',
        primaryLight: '#F6E8EB',
        secondary: '#9B3550',
        accent: '#C98C9C',
        background: '#ffffff',
        text: '#3f2a30',
        textLight: '#8B6B6B',
        success: '#10b981',
        error: '#ef4444',
        warning: '#f59e0b',
        info: '#3b2566',
      }),
    ]
  );
  console.log('🎨 Theme ready');

  // ---- The pieces the shop added after this catalogue was exported -----
  await client.query(
    `INSERT INTO products (id, name, description, price, images, brand, size, category, condition, color, in_stock, visible, company_id)
     SELECT 2, 'Vintage Chanel Tweed Jacket', 'Authentic vintage Chanel tweed jacket in classic black and white. Timeless elegance with gold-tone buttons.',
            1299.99, '[]', 'Chanel', 'S', 'Jackets', 'Excellent', 'Black', TRUE, TRUE, $1
     WHERE NOT EXISTS (SELECT 1 FROM products WHERE id = 2)`,
    [COMPANY_ID]
  );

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
    `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE company_id = $1)::int AS for_company FROM products`,
    [COMPANY_ID]
  );
  console.log(`\n✅ Database holds ${count.rows[0].total} pieces, ${count.rows[0].for_company} of them for this shop`);

  const sample = await client.query(
    `SELECT id, name, price, display_order, images FROM products WHERE company_id = $1 ORDER BY display_order NULLS LAST, id LIMIT 3`,
    [COMPANY_ID]
  );
  for (const row of sample.rows) {
    console.log(`   ${row.id} · ${row.name} · ${row.price} · order ${row.display_order}`);
    console.log(`      ${JSON.parse(row.images)[0]}`);
  }

  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
