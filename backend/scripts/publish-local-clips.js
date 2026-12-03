#!/usr/bin/env node

/**
 * ============================================================
 *  PUT THE SHOP'S CLIPS INTO THE BACKEND
 * ============================================================
 *
 *  The clips of the shop are held by the backend itself: the bytes go into
 *  the database, the backend hands them out with range support, and the
 *  storefront plays them through the backend's own address — the way the
 *  shop worked before.
 *
 *  The clips themselves were lost with the old backend (its database is
 *  unreachable until its invoice is paid) and with the files that had
 *  been uploaded from the phone and never kept. What was found on this
 *  machine, and what the merchant sent, is written down in
 *  supabase-backup/recovered/local-clips.json — which clip belongs to
 *  which row, where it came from, and how it was encoded.
 *
 *  Every clip is encoded for the web before it is stored: a phone clip is
 *  H.265 (HEVC) inside a QuickTime file, and no browser on the internet
 *  plays that — which is why the clips never moved, even when the
 *  backend that held them was running.
 *
 *  Run it from the backend folder:
 *    node --env-file=../thrift-shop/.env.local scripts/publish-local-clips.js
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { put, del } = require('@vercel/blob');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const MANIFEST_PATH = path.join(ROOT, 'supabase-backup', 'recovered', 'local-clips.json');

/**
 * Put a file in Blob.
 *
 * Only used for the clips that are kept outside the database. The file
 * keeps its name — no random suffix — so publishing the same clip again
 * replaces it instead of leaving an older copy behind.
 */
async function uploadFile(token, filePath, fileName, contentType) {
  const bytes = fs.readFileSync(filePath);

  const { url } = await put(fileName, bytes, {
    access: 'public',
    contentType,
    token,
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  return url;
}

/**
 * Take a file out of Blob.
 *
 * Only the shop's own store is touched — an address on the old backend is
 * left alone, because that clip is still there and still needed.
 */
async function removeFile(token, url) {
  if (!url || !url.includes('blob.vercel-storage.com')) return false;
  try {
    await del(url, { token });
    return true;
  } catch (error) {
    console.warn(`   (could not remove the old file: ${error.message})`);
    return false;
  }
}

async function main() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const clips = manifest.clips || [];
  const hide = manifest.hide || [];

  if (!clips.length) {
    console.error('The manifest names no clip to publish.');
    process.exit(1);
  }

  const client = new Client({
    connectionString,
    ssl: connectionString.includes('supabase') || connectionString.includes('pooler')
      ? { rejectUnauthorized: false }
      : false,
  });

  await client.connect();
  console.log('🐘 Connected to the database\n');

  for (const clip of clips) {
    const clipPath = path.join(ROOT, clip.file);
    const posterPath = clip.poster ? path.join(ROOT, clip.poster) : null;

    if (!fs.existsSync(clipPath)) {
      console.error(`❌ ${clip.file} is not on disk.`);
      process.exit(1);
    }

    const bytes = fs.readFileSync(clipPath);
    const slug = clip.slug || path.basename(clip.file, path.extname(clip.file));
    /** Where the clip is kept: in the backend's own database, or in Blob. */
    const storage = clip.storage === 'blob' ? 'blob' : 'database';

    console.log(`🎬 ${clip.title || slug}`);
    console.log(`   ${(bytes.length / 1048576).toFixed(1)} MB · ${clip.file}`);
    console.log(`   kept in: ${storage === 'blob' ? 'Blob' : 'the backend'}`);

    /** Where this row points now — the file it used, if it was one of ours. */
    const previous = await client.query(`SELECT source_url FROM product_videos WHERE id = $1`, [
      Number(clip.row_id) || -1,
    ]);
    const previousUrl = previous.rows[0]?.source_url || null;

    let clipUrl = null;
    if (storage === 'blob') {
      if (!token) {
        console.error('BLOB_READ_WRITE_TOKEN is missing.');
        process.exit(1);
      }
      clipUrl = await uploadFile(token, clipPath, `clips/${slug}.mp4`, 'video/mp4');
      console.log(`   → ${clipUrl}`);
    }

    let posterBytes = null;
    if (posterPath && fs.existsSync(posterPath)) {
      posterBytes = fs.readFileSync(posterPath);
      if (storage === 'blob' && token) {
        const isPng = posterPath.toLowerCase().endsWith('.png');
        const posterUrl = await uploadFile(
          token,
          posterPath,
          `clips/${slug}-poster.${isPng ? 'png' : 'jpg'}`,
          isPng ? 'image/png' : 'image/jpeg'
        );
        console.log(`   poster → ${posterUrl}`);
      }
    }

    const posterMime =
      posterPath && posterPath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';

    /**
     * The row this clip belongs to.
     *
     * A row that is already there is pointed at the new clip. A row that
     * does not exist yet — a clip the shop had no row for — is created.
     */
    if (clip.row_id) {
      await client.query(
        `UPDATE product_videos
            SET video = CASE WHEN $1::bytea IS NULL THEN video ELSE $1::bytea END,
                source_url = CASE WHEN $1::bytea IS NULL THEN $2 ELSE NULL END,
                mime = 'video/mp4',
                size = $3,
                poster = COALESCE($4, poster),
                poster_mime = CASE WHEN $4::bytea IS NULL THEN poster_mime ELSE $5 END,
                title = COALESCE($6, title),
                display_order = COALESCE($7, display_order),
                is_active = true,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $8`,
        [
          storage === 'database' ? bytes : null,
          clipUrl,
          bytes.length,
          posterBytes,
          posterMime,
          clip.title || null,
          clip.display_order === undefined ? null : Number(clip.display_order),
          Number(clip.row_id),
        ]
      );
    } else {
      const inserted = await client.query(
        `INSERT INTO product_videos
           (company_id, product_id, title, video, mime, size, poster, poster_mime,
            is_active, display_order, created_at, updated_at, source_url)
         VALUES ($1, $2, $3, $4, 'video/mp4', $5, $6, $7, true, $8,
                 CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $9)
         RETURNING id`,
        [
          manifest.company_id || 2,
          clip.product_id ?? null,
          clip.title || slug,
          storage === 'database' ? bytes : Buffer.alloc(0),
          bytes.length,
          posterBytes,
          posterMime,
          Number(clip.display_order) || 0,
          clipUrl,
        ]
      );
      clip.row_id = inserted.rows[0].id;
      console.log(`   🆕 a new row for it: ${clip.row_id}`);
    }

    console.log(`   ✅ row ${clip.row_id} now holds this clip\n`);

    /** The file this clip replaces is taken out, so it costs nothing. */
    if (previousUrl && previousUrl !== clipUrl && token) {
      const removed = await removeFile(token, previousUrl);
      if (removed) console.log(`   🧹 the file this clip replaced is gone\n`);
    }
  }

  /** The next row the shop adds must not land on top of an existing one. */
  try {
    await client.query(
      `SELECT setval(pg_get_serial_sequence('product_videos', 'id'),
                    COALESCE((SELECT MAX(id) FROM product_videos), 1), true)`
    );
  } catch {
    // A table without a sequence of its own is simply left alone.
  }

  /**
   * The rows whose bytes are still on the old backend are hidden from the
   * shop — but they are kept, with the address of their real clip, so the
   * day that backend runs again they can be turned on with one UPDATE.
   */
  if (hide.length) {
    await client.query(
      `UPDATE product_videos SET is_active = false, updated_at = CURRENT_TIMESTAMP
        WHERE id = ANY($1::int[])`,
      [hide.map(Number)]
    );
    console.log(`🙈 Hidden (their bytes are still on the old backend): ${hide.join(', ')}`);
  }

  const rows = (
    await client.query(
      `SELECT id, title, mime, size, is_active, display_order, source_url,
              CASE WHEN poster IS NULL THEN 0 ELSE 1 END AS has_poster,
              CASE WHEN video IS NULL OR octet_length(video) = 0 THEN 0 ELSE 1 END AS held_here
         FROM product_videos
        WHERE company_id = $1
        ORDER BY display_order ASC`,
      [manifest.company_id || 2]
    )
  ).rows;

  console.log('\n🎬 The clips of the shop now:');
  for (const row of rows) {
    const state = row.is_active ? 'shown ' : 'hidden';
    const home = row.held_here ? 'held by the backend' : 'held elsewhere';
    console.log(
      `   ${state} · ${row.id} · ${row.title || 'untitled'} · ${(row.size / 1048576).toFixed(1)} MB` +
        `${row.has_poster ? ' · with a still' : ''} · ${home}`
    );
  }

  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
