/**
 * Put the clips the merchant sent into the shop.
 *
 *   node --env-file=thrift-shop/.env.local backend/scripts/publish-new-clips.js
 *
 * What it does:
 *   - "our outfits" (row 11) gets the real reel she sent: the model wearing
 *     one outfit after another, ending on the Mery Rose card. The row used to
 *     hold a stand-in clip of a single corset outfit, put there while the
 *     shop's own clip was missing.
 *   - "new drop" is a new row: the pink Mery Rose NEW DROP promo.
 *
 * Both clips were HEVC (H.265) inside an MP4/MOV file, which no browser on the
 * internet plays — that is why they have to be encoded before they are stored.
 * The encoded files are committed in supabase-backup/recovered_clips/ so they
 * cannot be lost again.
 *
 * The bytes go into the live database AND into the read-only copy, so the
 * backup backend serves the same clips if the primary ever fails.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.join(__dirname, '..', '..');
const CLIPS_DIR = path.join(ROOT, 'supabase-backup', 'recovered_clips');
const SOURCE_DB = process.env.CLONE_SOURCE_DB || 'neondb';
const TARGET_DB = process.env.CLONE_TARGET_DB || 'thrift_shop_backup';
const COMPANY_ID = 2;

const CLIPS = [
  {
    title: 'our outfits',
    rowId: 11,
    file: 'our-outfits-reel.mp4',
    poster: 'our-outfits-reel.jpg',
    displayOrder: 0,
  },
  {
    title: 'our mini skirt collection',
    rowId: 10,
    file: 'our-mini-skirt-collection-4k.mp4',
    poster: 'our-mini-skirt-collection-4k.jpg',
    displayOrder: 1,
  },
  {
    title: 'new drop',
    file: 'new-drop.mp4',
    poster: 'new-drop.jpg',
    displayOrder: null, // it goes to the end
  },
];

/**
 * The clips the merchant did not put in this set.
 *
 * They are hidden, not deleted: the bytes stay in the database and the files
 * stay in supabase-backup/recovered_clips/, so any of them can be brought
 * back with one UPDATE.
 */
const HIDE = [
  { id: 2, title: 'new Product' },
  { id: 12, title: 'our lace collection' },
  { id: 13, title: 'our dress collection' },
];

function splitUrl(url, db) {
  const u = new URL(url);
  const password = decodeURIComponent(u.password);
  u.pathname = '/' + db;
  u.password = '';
  return { url: u.toString(), password };
}

async function connect(baseUrl, db) {
  const { url, password } = splitUrl(baseUrl, db);
  const client = new Client({
    connectionString: url,
    password,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  return client;
}

/** The row id of the clip, so the same clip is not added twice. */
async function findRow(client, title) {
  const { rows } = await client.query(
    'SELECT id FROM product_videos WHERE company_id = $1 AND lower(title) = lower($2) LIMIT 1',
    [COMPANY_ID, title]
  );
  return rows[0]?.id ?? null;
}

async function publish(client, clip) {
  const bytes = fs.readFileSync(path.join(CLIPS_DIR, clip.file));
  const posterPath = path.join(CLIPS_DIR, clip.poster);
  const posterBytes = fs.existsSync(posterPath) ? fs.readFileSync(posterPath) : null;

  let rowId = clip.rowId;

  if (!rowId) {
    rowId = await findRow(client, clip.title);
  }

  if (rowId) {
    await client.query(
      `UPDATE product_videos
          SET video = $1::bytea, mime = 'video/mp4', size = $2,
              poster = COALESCE($3::bytea, poster),
              poster_mime = CASE WHEN $3::bytea IS NULL THEN poster_mime ELSE 'image/jpeg' END,
              title = $4, is_active = true,
              display_order = COALESCE($5, display_order),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $6`,
      [
        bytes,
        bytes.length,
        posterBytes,
        clip.title,
        clip.displayOrder === null ? null : clip.displayOrder,
        rowId,
      ]
    );
    console.log(`   row ${rowId} now holds "${clip.title}" (${(bytes.length / 1048576).toFixed(1)} MB)`);
  } else {
    const place = await client.query(
      'SELECT COALESCE(MAX(display_order), -1) + 1 AS next FROM product_videos WHERE company_id = $1',
      [COMPANY_ID]
    );
    const order =
      clip.displayOrder === null ? place.rows[0].next : clip.displayOrder;
    const inserted = await client.query(
      `INSERT INTO product_videos
         (company_id, product_id, title, video, mime, size, poster, poster_mime,
          is_active, display_order, created_at, updated_at)
       VALUES ($1, NULL, $2, $3::bytea, 'video/mp4', $4, $5::bytea, 'image/jpeg',
               true, $6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       RETURNING id`,
      [COMPANY_ID, clip.title, bytes, bytes.length, posterBytes, order]
    );
    rowId = inserted.rows[0].id;
    console.log(`   new row ${rowId} for "${clip.title}" (${(bytes.length / 1048576).toFixed(1)} MB)`);
  }

  return rowId;
}

async function main() {
  const baseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL / DATABASE_URL_UNPOOLED is not set');

  const live = await connect(baseUrl, SOURCE_DB);
  const copy = await connect(baseUrl, TARGET_DB);

  try {
    for (const clip of CLIPS) {
      console.log(`\n🎬 ${clip.title}`);
      const liveId = await publish(live, clip);
      await publish(copy, { ...clip, rowId: liveId });
    }

    /** The clips that are not part of this set are hidden, not thrown away. */
    for (const client of [live, copy]) {
      await client.query(
        `UPDATE product_videos SET is_active = false, updated_at = CURRENT_TIMESTAMP
          WHERE id = ANY($1::int[])`,
        [HIDE.map((clip) => clip.id)],
      );
    }
    console.log(
      `\n🙈 Hidden (the bytes and the files are kept): ${HIDE.map((c) => `${c.id} ${c.title}`).join(', ')}`,
    );

    for (const client of [live, copy]) {
      const rows = (
        await client.query(
          `SELECT id, title, mime, size, is_active, display_order,
                  CASE WHEN poster IS NULL THEN 0 ELSE 1 END AS has_poster,
                  CASE WHEN video IS NULL OR octet_length(video) = 0 THEN 0 ELSE 1 END AS held_here
             FROM product_videos WHERE company_id = $1 ORDER BY display_order ASC, id ASC`,
          [COMPANY_ID]
        )
      ).rows;
      console.log('\n🎬 the clips of the shop now:');
      for (const row of rows) {
        console.log(
          `   ${row.is_active ? 'shown ' : 'hidden'} · ${row.id} · ${row.title || 'untitled'} · ` +
            `${(row.size / 1048576).toFixed(1)} MB${row.has_poster ? ' · with a still' : ''} · ` +
            `${row.held_here ? 'held by the backend' : 'held elsewhere'}`,
        );
      }
    }
  } finally {
    await live.end();
    await copy.end();
  }
}

main().catch((err) => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
