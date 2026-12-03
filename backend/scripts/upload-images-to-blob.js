#!/usr/bin/env node

/**
 * ============================================================
 *  PUT THE CATALOGUE'S PHOTOS INTO VERCEL BLOB
 * ============================================================
 *
 *  The shop's pictures are the last thing that cannot live in the
 *  database. A product carries a list of image names, and the files
 *  themselves sit in a folder on disk. The database keeps the names;
 *  the bytes live in Blob, where the browser can fetch one picture
 *  without downloading the whole catalogue.
 *
 *  The upload is done with the store's own token, so it can be run
 *  from any machine that has that token — no Vercel CLI login needed.
 *
 *  Every name that was uploaded is written to a small JSON file, so
 *  the catalogue seed can look up the address of each picture.
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

require('dotenv').config();

const ROOT = path.join(__dirname, '..', '..');
const IMAGE_DIR = path.join(ROOT, 'supabase-backup', 'product_images');
const CSV_PATH = path.join(ROOT, 'supabase-backup', 'products_clean.csv');
const MAP_PATH = path.join(ROOT, 'supabase-backup', 'blob-image-map.json');

/**
 * Parse the CSV into rows.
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

/** The names of the pictures one product carries. */
function imageNames(product) {
  return (product.images || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

async function uploadFile(token, storeId, filePath, fileName) {
  const bytes = fs.readFileSync(filePath);
  const contentType = fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';

  // The Vercel Blob REST API takes the bytes as the request body and
  // the file name as a query parameter.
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
    console.error('BLOB_READ_WRITE_TOKEN is missing. Run `vercel blob create-store` first.');
    process.exit(1);
  }

  const storeId = process.env.BLOB_STORE_ID || '';
  const csv = parseCsv(fs.readFileSync(CSV_PATH, 'utf8'));

  const wanted = new Set();
  for (const product of csv) {
    for (const name of imageNames(product)) wanted.add(name);
  }

  const available = new Set(fs.readdirSync(IMAGE_DIR));
  const missing = [...wanted].filter((name) => !available.has(name));
  if (missing.length) {
    console.error(`❌ ${missing.length} picture(s) are not on disk: ${missing.slice(0, 5).join(', ')}`);
    process.exit(1);
  }

  console.log(`📸 ${wanted.size} pictures to upload\n`);

  const map = {};
  let done = 0;

  for (const name of [...wanted].sort()) {
    const filePath = path.join(IMAGE_DIR, name);

    // A picture that is already there must not be uploaded twice.
    const marker = path.join(IMAGE_DIR, `${name}.uploaded`);
    if (fs.existsSync(marker)) {
      const cached = fs.readFileSync(marker, 'utf8').trim();
      if (cached) {
        map[name] = cached;
        done++;
        console.log(`↷ ${done}/${wanted.size} ${name} (already uploaded)`);
        continue;
      }
    }

    try {
      const url = await uploadFile(token, storeId, filePath, name);
      map[name] = url;
      fs.writeFileSync(marker, url);
      done++;
      console.log(`✅ ${done}/${wanted.size} ${name}`);
    } catch (error) {
      console.error(`❌ ${name}: ${error.message}`);
      process.exit(1);
    }
  }

  fs.writeFileSync(MAP_PATH, JSON.stringify(map, null, 2));
  console.log(`\n📝 ${done} pictures mapped → ${path.relative(ROOT, MAP_PATH)}`);
  console.log('   sample:', Object.values(map)[0]);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
