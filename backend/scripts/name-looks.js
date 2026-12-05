/**
 * Give every look a name, taken from the pieces it is made of.
 *
 *   node --env-file=thrift-shop/.env.local backend/scripts/name-looks.js
 *
 * Why: the looks were created without a name, so the admin panel showed
 * fourteen rows reading "Untitled look" and the merchant could not tell
 * which row was the outfit she was looking for. The name is optional for
 * the runway (an unnamed look is labelled "Look 01" there), but in the
 * panel it is the only thing that identifies a row.
 *
 * The names are written to the live database AND to the read-only copy.
 */
const { Client } = require('pg');

const SOURCE_DB = process.env.CLONE_SOURCE_DB || 'neondb';
const TARGET_DB = process.env.CLONE_TARGET_DB || 'thrift_shop_backup';

const NAMES = {
  47: 'Patent leather bustier & studded skirt',
  48: 'Crinkled cowl neck slip dress',
  49: 'Corset top & plaid pleated skirt',
  50: 'Fuchsia bustier & studded skirt',
  51: 'Corset top & dusty blue suede skirt',
  52: 'Mesh corset, biker shorts & boots',
  53: 'Orange corset bustier & biker skirt',
  54: 'Lace corset, leather skirt & boots',
  90: 'Denim halter dress & ballet flats',
  91: 'Ruched crop top & flag shorts',
  92: 'Peach floral ruffle dress & tiara',
  93: 'Navy patent dress, horns & cross',
  94: 'Floral mesh corset & green maxi skirt',
  95: 'Black leather dress, jacket & boots',
};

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

async function main() {
  const baseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL / DATABASE_URL_UNPOOLED is not set');

  const live = await connect(baseUrl, SOURCE_DB);
  const copy = await connect(baseUrl, TARGET_DB);

  try {
    for (const [id, name] of Object.entries(NAMES)) {
      const res = await live.query(
        'update looks set name = $1, updated_at = now() where id = $2 returning id, name',
        [name, Number(id)],
      );
      if (!res.rowCount) {
        console.log(`look ${id}: no such look, skipped`);
        continue;
      }
      await copy.query('update looks set name = $1, updated_at = now() where id = $2', [
        name,
        Number(id),
      ]);
      console.log(`look ${id} -> ${name}`);
    }

    const { rows } = await live.query(
      'select id, name, (worn_image is not null) as has_photo from looks order by id',
    );
    console.log('\nlooks in the live database:');
    for (const r of rows) {
      console.log(`  ${r.id}  ${r.has_photo ? 'photo' : '  -  '}  ${r.name}`);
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
