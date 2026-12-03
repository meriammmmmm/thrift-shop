/**
 * Clone the primary Neon database into the second, free database.
 *
 *   node --env-file=thrift-shop/.env.local backend/scripts/clone-database.js
 *
 * Why not CREATE DATABASE ... WITH TEMPLATE: Neon keeps internal sessions on
 * the source database that pg_stat_activity cannot show, and Postgres refuses
 * a template copy while any session is attached. Dumping and restoring has no
 * such rule, so the clone always works.
 *
 * The dump/restore needs a client as new as the server (Neon runs 18.x), which
 * is why this script looks for the newest pg_dump on the machine instead of
 * whatever happens to be first on PATH.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('pg');

const BASE = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
const SOURCE_DB = process.env.CLONE_SOURCE_DB || 'neondb';
const TARGET_DB = process.env.CLONE_TARGET_DB || 'thrift_shop_backup';
const DUMP_FILE = path.join(os.tmpdir(), `${TARGET_DB}-${Date.now()}.dump`);

function newestPgTool(name) {
  const candidates = [
    '/opt/homebrew/opt/libpq/bin',            // libpq ships pg_dump/pg_restore
    '/opt/homebrew/opt/postgresql@18/bin',
    '/opt/homebrew/opt/postgresql@17/bin',
    '/opt/homebrew/opt/postgresql@16/bin',
    '/usr/local/opt/postgresql@18/bin',
  ].filter((d) => fs.existsSync(path.join(d, name)));
  for (const dir of candidates) return path.join(dir, name);
  return name; // fall back to PATH
}

function splitUrl(url, db) {
  const u = new URL(url);
  const password = decodeURIComponent(u.password);
  u.pathname = '/' + db;
  u.password = '';
  return { url: u.toString(), password };
}

async function main() {
  if (!BASE) throw new Error('DATABASE_URL / DATABASE_URL_UNPOOLED is not set');

  const src = splitUrl(BASE, SOURCE_DB);
  const tgt = splitUrl(BASE, TARGET_DB);
  const admin = splitUrl(BASE, 'postgres');

  // 1. make sure the target database exists
  const a = new Client({ connectionString: admin.url, password: admin.password, ssl: { rejectUnauthorized: false } });
  await a.connect();
  const found = await a.query('select 1 from pg_database where datname = $1', [TARGET_DB]);
  if (found.rowCount === 0) {
    await a.query(`CREATE DATABASE "${TARGET_DB}"`);
    console.log(`created database ${TARGET_DB}`);
  } else {
    console.log(`database ${TARGET_DB} already exists`);
  }
  await a.end();

  // 2. dump the source (password goes through the environment, never the URL)
  console.log('dumping source…');
  execFileSync(newestPgTool('pg_dump'), [
    '--dbname=' + src.url,
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    '--file=' + DUMP_FILE,
  ], { env: { ...process.env, PGPASSWORD: src.password }, stdio: ['ignore', 'inherit', 'inherit'] });
  console.log(`dump ${(fs.statSync(DUMP_FILE).size / 1048576).toFixed(1)} MB`);

  // 3. empty the target and restore into it
  const t = new Client({ connectionString: tgt.url, password: tgt.password, ssl: { rejectUnauthorized: false } });
  await t.connect();
  await t.query('drop schema public cascade; create schema public;');
  await t.end();

  console.log('restoring…');
  execFileSync(newestPgTool('pg_restore'), [
    '--dbname=' + tgt.url,
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    DUMP_FILE,
  ], { env: { ...process.env, PGPASSWORD: tgt.password }, stdio: ['ignore', 'inherit', 'inherit'] });

  // 4. verify the copy is complete
  const v = new Client({ connectionString: tgt.url, password: tgt.password, ssl: { rejectUnauthorized: false } });
  await v.connect();
  const tables = await v.query(`select count(*)::int as n from information_schema.tables where table_schema='public'`);
  const products = await v.query('select count(*)::int as n from products');
  const videos = await v.query('select count(*)::int as n, coalesce(sum(length(video)),0)::bigint as bytes from product_videos');
  const cats = await v.query('select count(*)::int as n from categories');
  console.log('\n== target database ==');
  console.log({ database: TARGET_DB, tables: tables.rows[0].n, categories: cats.rows[0].n, products: products.rows[0].n, videos: videos.rows[0] });
  await v.end();
  fs.rmSync(DUMP_FILE, { force: true });
  console.log('\nclone complete');
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
