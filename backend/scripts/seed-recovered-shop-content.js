#!/usr/bin/env node

/**
 * ============================================================
 *  PUT THE SHOP'S OWN SETTINGS BACK
 * ============================================================
 *
 *  The colour of the shop, the reviews the visitors wrote and the
 *  outfits the shop put together were read out of the browser's cache
 *  after the backend stopped running. They are kept in
 *  supabase-backup/recovered.
 *
 *  The worn photo of an outfit is a link. Most of them point at the
 *  old backend and will work again once it is running; the ones that
 *  were salvaged into Blob are listed in
 *  supabase-backup/recovered-look-images.json.
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const RECOVERED_DIR = path.join(ROOT, 'supabase-backup', 'recovered');
const LOOK_IMAGE_PATH = path.join(ROOT, 'supabase-backup', 'recovered-look-images.json');

const COMPANY_ID = 2;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
  }

  const theme = JSON.parse(fs.readFileSync(path.join(RECOVERED_DIR, 'theme.json'), 'utf8'));
  const testimonialsFile = JSON.parse(
    fs.readFileSync(path.join(RECOVERED_DIR, 'testimonials.json'), 'utf8')
  );
  const looksFile = JSON.parse(fs.readFileSync(path.join(RECOVERED_DIR, 'looks.json'), 'utf8'));
  const looks = Array.isArray(looksFile) ? looksFile : looksFile.looks || [];
  const lookImages = fs.existsSync(LOOK_IMAGE_PATH)
    ? JSON.parse(fs.readFileSync(LOOK_IMAGE_PATH, 'utf8'))
    : {};

  const testimonials = Array.isArray(testimonialsFile)
    ? testimonialsFile
    : testimonialsFile.testimonials || [];

  const client = new Client({
    connectionString,
    ssl: connectionString.includes('supabase') || connectionString.includes('pooler')
      ? { rejectUnauthorized: false }
      : false,
  });

  await client.connect();
  console.log('🐘 Connected to the database');

  // ---- The colour of the shop -----------------------------------------
  await client.query(
    `INSERT INTO settings (key, value)
     VALUES ('theme', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(theme.theme)]
  );
  console.log(`🎨 Theme set to ${theme.theme.primary}`);

  // ---- The reviews the visitors wrote ----------------------------------
  for (const row of testimonials) {
    await client.query(
      `INSERT INTO testimonials (
         id, company_id, title, name, description, image, is_active, status,
         source, user_id, submitter_email, display_order, rating, review_image,
         created_at, updated_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
         COALESCE($15::timestamp, CURRENT_TIMESTAMP),
         COALESCE($16::timestamp, CURRENT_TIMESTAMP)
       )
       ON CONFLICT (id) DO UPDATE SET
         company_id = EXCLUDED.company_id,
         title = EXCLUDED.title,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         image = EXCLUDED.image,
         is_active = EXCLUDED.is_active,
         status = EXCLUDED.status,
         source = EXCLUDED.source,
         display_order = EXCLUDED.display_order,
         rating = EXCLUDED.rating,
         review_image = EXCLUDED.review_image,
         updated_at = CURRENT_TIMESTAMP`,
      [
        row.id,
        row.company_id ?? COMPANY_ID,
        row.title || '',
        row.name || null,
        row.description || '',
        row.image || null,
        row.is_active !== false,
        row.status || 'approved',
        row.source || 'customer',
        row.user_id ?? null,
        row.submitter_email || null,
        row.display_order ?? 0,
        row.rating ?? 5,
        row.review_image || null,
        row.created_at || null,
        row.updated_at || null,
      ]
    );
  }
  console.log(`⭐ ${testimonials.length} reviews restored`);

  // ---- The outfits the shop put together -------------------------------
  let looksWritten = 0;
  let itemsWritten = 0;
  let skippedItems = 0;

  const known = await client.query(`SELECT id FROM products WHERE company_id = $1`, [COMPANY_ID]);
  const knownIds = new Set(known.rows.map((row) => row.id));

  for (const look of looks) {
    // A photo that was salvaged into Blob is used; the others still point
    // at the backend that holds them.
    const wornImage = lookImages[String(look.id)] || look.worn_image || null;

    await client.query(
      `INSERT INTO looks (
         id, company_id, name, occasion, tagline, worn_image, is_active,
         display_order, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,
         COALESCE($9::timestamp, CURRENT_TIMESTAMP),
         COALESCE($10::timestamp, CURRENT_TIMESTAMP))
       ON CONFLICT (id) DO UPDATE SET
         company_id = EXCLUDED.company_id,
         name = EXCLUDED.name,
         occasion = EXCLUDED.occasion,
         tagline = EXCLUDED.tagline,
         worn_image = EXCLUDED.worn_image,
         is_active = EXCLUDED.is_active,
         display_order = EXCLUDED.display_order,
         updated_at = CURRENT_TIMESTAMP`,
      [
        look.id,
        COMPANY_ID,
        look.name || '',
        look.occasion || null,
        look.tagline || null,
        wornImage,
        look.is_active !== false,
        look.display_order ?? 0,
        look.created_at || null,
        look.updated_at || null,
      ]
    );
    looksWritten++;

    await client.query(`DELETE FROM look_items WHERE look_id = $1`, [look.id]);

    const items = look.items || [];
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const productId = Number(item.product_id ?? item.productId ?? item);
      if (!Number.isInteger(productId) || !knownIds.has(productId)) {
        skippedItems++;
        continue;
      }
      await client.query(
        `INSERT INTO look_items (look_id, product_id, sort_order)
         VALUES ($1, $2, $3)
         ON CONFLICT (look_id, product_id) DO UPDATE SET sort_order = EXCLUDED.sort_order`,
        [look.id, productId, index]
      );
      itemsWritten++;
    }
  }
  console.log(`👗 ${looksWritten} outfits restored, ${itemsWritten} pieces in them`);
  if (skippedItems) {
    console.log(`⚠️  ${skippedItems} piece(s) in an outfit are not in the catalogue and were left out`);
  }

  // ---- Make sure the next review and outfit get a free number ---------
  for (const table of ['testimonials', 'looks', 'look_items', 'testimonial_likes']) {
    try {
      await client.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1), true)`
      );
    } catch {
      // A table without a sequence of its own is simply left alone.
    }
  }

  const counts = await client.query(
    `SELECT (SELECT COUNT(*)::int FROM testimonials) AS reviews,
            (SELECT COUNT(*)::int FROM looks) AS looks,
            (SELECT COUNT(*)::int FROM look_items) AS look_items`
  );
  console.log(`\n✅ ${counts.rows[0].reviews} reviews, ${counts.rows[0].looks} outfits, ${counts.rows[0].look_items} pieces in them`);

  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
