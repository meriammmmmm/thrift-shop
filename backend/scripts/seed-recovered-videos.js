#!/usr/bin/env node

/**
 * ============================================================
 *  PUT THE SHOP'S CLIPS BACK
 * ============================================================
 *
 *  The shop had four clips: three collections and one clip of a
 *  single piece. They were read out of the browser's cache after the
 *  backend that held them stopped running, and they are kept in
 *  supabase-backup/recovered/videos.json.
 *
 *  The clips themselves were never on disk — they were kept as bytes
 *  in the database of that backend, and they are still there. So the
 *  rows are put back with everything that is known about them (the
 *  title, the piece a clip belongs to, its order, its size) and with
 *  the address of the clip where it really lives.
 *
 *  The shop then hands the clip out from there, and the clips play
 *  again as soon as that backend is running.
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const VIDEOS_PATH = path.join(ROOT, 'supabase-backup', 'recovered', 'videos.json');

const COMPANY_ID = 2;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
  }

  const file = JSON.parse(fs.readFileSync(VIDEOS_PATH, 'utf8'));
  const videos = Array.isArray(file) ? file : file.videos || [];

  const client = new Client({
    connectionString,
    ssl: connectionString.includes('supabase') || connectionString.includes('pooler')
      ? { rejectUnauthorized: false }
      : false,
  });

  await client.connect();
  console.log('🐘 Connected to the database');

  // The column that says where a clip lives when it is not held here.
  await client.query(
    'ALTER TABLE product_videos ADD COLUMN IF NOT EXISTS source_url TEXT'
  );
  console.log('✅ product_videos.source_url ready');

  for (const video of videos) {
    const id = Number(video.id);
    if (!id) continue;

    const sourceUrl = video.video_url || null;
    const productId = video.product_id ?? null;

    await client.query(
      `INSERT INTO product_videos (
         id, company_id, product_id, title, video, mime, size, poster,
         poster_mime, is_active, display_order, created_at, updated_at, source_url
       ) VALUES (
         $1, $2, $3, $4, ''::bytea, $5, $6, NULL, NULL, $7, $8,
         COALESCE($9::timestamp, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP, $10
       )
       ON CONFLICT (id) DO UPDATE SET
         company_id = EXCLUDED.company_id,
         product_id = EXCLUDED.product_id,
         title = EXCLUDED.title,
         mime = EXCLUDED.mime,
         size = EXCLUDED.size,
         is_active = EXCLUDED.is_active,
         display_order = EXCLUDED.display_order,
         source_url = EXCLUDED.source_url,
         updated_at = CURRENT_TIMESTAMP`,
      [
        id,
        COMPANY_ID,
        productId,
        video.title || null,
        video.mime || 'video/mp4',
        Number(video.size) || 0,
        video.is_active !== false,
        Number(video.display_order) || 0,
        video.created_at || null,
        sourceUrl,
      ]
    );

    console.log(
      `🎬 ${id} · ${video.title || 'untitled'} · ${((Number(video.size) || 0) / 1048576).toFixed(1)} MB`
    );
  }

  try {
    await client.query(
      `SELECT setval(pg_get_serial_sequence('product_videos', 'id'),
                    COALESCE((SELECT MAX(id) FROM product_videos), 1), true)`
    );
  } catch {
    // A table without a sequence of its own is simply left alone.
  }

  const rows = (
    await client.query(
      `SELECT id, title, mime, size, source_url FROM product_videos
       WHERE company_id = $1 ORDER BY display_order ASC`,
      [COMPANY_ID]
    )
  ).rows;

  console.log(`\n✅ ${rows.length} clip(s) in the shop`);
  for (const row of rows) {
    console.log(`   ${row.id} · ${row.title} · ${row.source_url ? 'held elsewhere' : 'held here'}`);
  }

  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
