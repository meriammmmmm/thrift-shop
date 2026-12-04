/**
 * The photographs of the looks being worn are gone: they lived in the old
 * database and only a link to the suspended Fly host was left behind. The
 * link is cleared so nothing asks a dead host for a picture that is not
 * there any more — the storefront shows the look from its own pieces.
 */
const { Client } = require('/Users/macmini/Desktop/thriftShop/backend/node_modules/pg');

const BASE = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

function withDb(url, db) {
  const u = new URL(url);
  u.pathname = '/' + db;
  return u.toString();
}

(async () => {
  for (const db of ['neondb', 'thrift_shop_backup']) {
    const client = new Client({ connectionString: withDb(BASE, db), ssl: { rejectUnauthorized: false } });
    await client.connect();
    const before = await client.query('select id, worn_image from looks order by id');
    const result = await client.query(
      `update looks set worn_image = null
       where worn_image is not null
         and (worn_image like '%fly.dev%' or worn_image like '%railway.app%')`,
    );
    const after = await client.query(
      'select count(*)::int as with_image from looks where worn_image is not null',
    );
    console.log(`${db}: cleared ${result.rowCount} dead link(s); ${after.rows[0].with_image} look(s) still have a photograph`);
    await client.end();
  }
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
