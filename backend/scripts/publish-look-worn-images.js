/**
 * Publish the "model wearing the outfit" photographs of a look to the shop's
 * Blob store and point `looks.worn_image` at them.
 *
 *   node --env-file=thrift-shop/.env.local backend/scripts/publish-look-worn-images.js
 *
 * Why this exists: the merchant's look photos used to live on a Fly host that
 * was suspended for non-payment. The bytes were recovered from a browser cache
 * on this machine (see `supabase-backup/recovered/look-photos/`), and the only
 * place they can live from now on is the shop's own Blob store, with the
 * database pointing at them.
 *
 * The script writes to the live database AND to the read-only copy, so the
 * backup backend serves the same photographs if the primary ever fails.
 *
 * Every file is matched to a look by the `look<id>_<...>` prefix of its name;
 * a file whose look already has a photograph is left alone.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { put } = require('@vercel/blob');

const SOURCE_DIR = path.join(
  __dirname,
  '..',
  '..',
  'supabase-backup',
  'recovered',
  'look-photos',
);
const SOURCE_DB = process.env.CLONE_SOURCE_DB || 'neondb';
const TARGET_DB = process.env.CLONE_TARGET_DB || 'thrift_shop_backup';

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

/** `look54_...png` -> 54 */
function lookIdFromFile(file) {
  const m = /^look(\d+)[_-]/.exec(path.basename(file));
  return m ? Number(m[1]) : null;
}

async function main() {
  const baseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL / DATABASE_URL_UNPOOLED is not set');
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN is not set');
  if (!fs.existsSync(SOURCE_DIR)) throw new Error(`No photo folder at ${SOURCE_DIR}`);

  const files = fs
    .readdirSync(SOURCE_DIR)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    .map((f) => path.join(SOURCE_DIR, f));

  if (!files.length) throw new Error(`No photos in ${SOURCE_DIR}`);

  const live = await connect(baseUrl, SOURCE_DB);
  const copy = await connect(baseUrl, TARGET_DB);

  try {
    for (const file of files) {
      const lookId = lookIdFromFile(file);
      if (!lookId) {
        console.log(`skip (no look id in the name): ${path.basename(file)}`);
        continue;
      }

      const { rows } = await live.query(
        'select id, worn_image from looks where id = $1',
        [lookId],
      );
      if (!rows.length) {
        console.log(`skip (no such look): ${lookId}`);
        continue;
      }
      if (rows[0].worn_image && !/fly\.dev/.test(rows[0].worn_image)) {
        console.log(`skip (look ${lookId} already has a photograph)`);
        continue;
      }

      const body = fs.readFileSync(file);
      const uploaded = await put(
        `look${lookId}_worn-image.${path.extname(file).slice(1).toLowerCase()}`,
        body,
        { access: 'public', addRandomSuffix: true, token: process.env.BLOB_READ_WRITE_TOKEN },
      );

      await live.query('update looks set worn_image = $1, updated_at = now() where id = $2', [
        uploaded.url,
        lookId,
      ]);
      await copy.query('update looks set worn_image = $1, updated_at = now() where id = $2', [
        uploaded.url,
        lookId,
      ]);

      console.log(`look ${lookId} -> ${uploaded.url} (${body.length} bytes)`);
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
