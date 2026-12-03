#!/usr/bin/env node

/**
 * ============================================================
 *  PUT THE RECOVERED PICTURES INTO VERCEL BLOB
 * ============================================================
 *
 *  The old catalogue's photos were never on disk — they lived in the
 *  database of the backend that is no longer running. They were
 *  salvaged out of the browser's caches (see
 *  supabase-backup/recovered-catalogue.json) and now sit in
 *  supabase-backup/recovered_images.
 *
 *  This script sends them to Blob, so the shop can show them again,
 *  and writes the address of each picture to a small JSON file that
 *  the catalogue seed reads.
 *
 *  A picture that is already there is not uploaded twice: its
 *  address is remembered in a marker file next to it.
 * ============================================================
 */

const fs = require('fs');
const path = require('path');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const IMAGE_DIR = path.join(ROOT, 'supabase-backup', 'recovered_images');
const MAP_PATH = path.join(ROOT, 'supabase-backup', 'recovered-image-map.json');
const SLOT_MAP_PATH = path.join(ROOT, 'supabase-backup', 'recovered-image-slots.json');

async function uploadFile(token, storeId, filePath, fileName) {
  const bytes = fs.readFileSync(filePath);
  const contentType = fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';

  const url = new URL(`https://blob.vercel-storage.com/${encodeURIComponent(fileName)}`);
  url.searchParams.set('contentType', contentType);
  url.searchParams.set('access', 'public');
  if (storeId) url.searchParams.set('addRandomSuffix', '0');

  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
      'x-content-type': contentType,
    },
    body: bytes,
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${response.status} ${response.statusText} — ${detail.slice(0, 200)}`);
  }

  const result = await response.json();
  return result.url;
}

async function main() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    console.error('BLOB_READ_WRITE_TOKEN is missing.');
    process.exit(1);
  }

  if (!fs.existsSync(IMAGE_DIR)) {
    console.error(`❌ ${IMAGE_DIR} is missing.`);
    process.exit(1);
  }

  const storeId = process.env.BLOB_STORE_ID || '';
  const files = fs
    .readdirSync(IMAGE_DIR)
    .filter((name) => !name.endsWith('.uploaded') && !name.startsWith('.'))
    .sort();

  console.log(`📸 ${files.length} recovered pictures to upload\n`);

  const map = {};
  let done = 0;

  for (const name of files) {
    const filePath = path.join(IMAGE_DIR, name);
    const marker = path.join(IMAGE_DIR, `${name}.uploaded`);

    if (fs.existsSync(marker)) {
      const cached = fs.readFileSync(marker, 'utf8').trim();
      if (cached) {
        map[name] = cached;
        done++;
        console.log(`↷ ${done}/${files.length} ${name} (already uploaded)`);
        continue;
      }
    }

    try {
      const url = await uploadFile(token, storeId, filePath, name);
      map[name] = url;
      fs.writeFileSync(marker, url);
      done++;
      console.log(`✅ ${done}/${files.length} ${name}`);
    } catch (error) {
      console.error(`❌ ${name}: ${error.message}`);
      process.exit(1);
    }
  }

  fs.writeFileSync(MAP_PATH, JSON.stringify(map, null, 2));

  // The catalogue stores a product's pictures in order, so the pictures are
  // also recorded by "<product id>_<position>" — the shape the seed needs.
  const slots = {};
  for (const [name, url] of Object.entries(map)) {
    const match = /^(\d+)_(.+)_(\d+)\.jpg$/.exec(name);
    if (match) slots[`${match[1]}_${match[3]}`] = url;
  }
  fs.writeFileSync(SLOT_MAP_PATH, JSON.stringify(slots, null, 2));

  console.log(`\n📝 ${done} pictures mapped → ${path.relative(ROOT, MAP_PATH)}`);
  console.log(`   ${Object.keys(slots).length} of them addressed by product and position`);
  console.log('   sample:', Object.values(map)[0]);
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
