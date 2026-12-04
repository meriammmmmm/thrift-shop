/**
 * Build the "model wearing the outfit" photograph for a look whose original
 * photograph is gone.
 *
 *   node --env-file=backend/.env backend/scripts/generate-look-model-photo.js 92
 *
 * Why this exists: the merchant's look photos for the looks created on
 * 2026-11-18 (90-95) were only ever stored on a Fly host that was suspended
 * for non-payment, and no copy survived on this machine. The garments
 * themselves never disappeared — they are real product photographs in the
 * catalogue — and the shop's own model photograph survived for eight other
 * looks. So the outfit can still be shown on the same model, built from the
 * real garments.
 *
 * These are generated images, not photographs the merchant took. They are
 * written to `supabase-backup/recovered/look-photos/generated/` so the real
 * ones can replace them whenever the merchant has them — the publish script
 * takes either file.
 *
 * NOTE: the Gemini free tier currently allows 0 image generations for this
 * project's key, so this script will answer with a 429 until the account has
 * billing. The recipe is kept because it is the only way to show those looks
 * before the merchant sends her own photographs.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-3-pro-image-preview';
const KEY = process.env.GEMINI_API_KEY;
const OUT_DIR = path.join(
  __dirname,
  '..',
  '..',
  'supabase-backup',
  'recovered',
  'look-photos',
  'generated',
);
const REFERENCE_MODEL = path.join(
  __dirname,
  '..',
  '..',
  'supabase-backup',
  'recovered',
  'look-photos',
  'look47_worn-image.png',
);

/** look id -> the wording of the outfit, and the product ids that make it. */
const LOOKS = {
  90: {
    products: [235, 237],
    caption:
      'a distressed denim halter mini dress with gingham trim, worn with cream ballet flats with bows',
  },
  91: {
    products: [234, 267, 238],
    caption:
      'a cream ruched halter crop top with acid wash American flag denim shorts and cowboy boots',
  },
  92: {
    products: [272, 229],
    caption: 'a peach floral asymmetrical ruffle mini dress with a rhinestone tiara',
  },
  93: {
    products: [264, 217, 204],
    caption:
      'a navy blue patent accent costume dress with a rhinestone cross necklace and red and black devil horns',
  },
  94: {
    products: [221, 277, 217],
    caption:
      'a nude floral mesh corset top with a dark green flocked floral maxi skirt and a rhinestone cross necklace',
  },
  95: {
    products: [231, 233, 238, 204],
    caption:
      'a black faux leather halter mini dress with a studded biker jacket, cowboy boots and devil horns',
  },
};

function mimeFor(buffer) {
  if (buffer[0] === 0x89) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return 'image/jpeg';
}

async function garmentPhotos(productIds) {
  const base = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL / DATABASE_URL_UNPOOLED is not set');
  const client = new Client({
    connectionString: base,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    const { rows } = await client.query(
      'select id, images from products where id = any($1::int[])',
      [productIds],
    );
    const out = [];
    for (const id of productIds) {
      const row = rows.find((r) => r.id === id);
      if (!row) continue;
      const images = typeof row.images === 'string' ? JSON.parse(row.images || '[]') : row.images || [];
      const url = images.find((u) => typeof u === 'string' && u.trim());
      if (!url) continue;
      const res = await fetch(url);
      if (!res.ok) continue;
      out.push(Buffer.from(await res.arrayBuffer()));
    }
    return out;
  } finally {
    await client.end();
  }
}

async function generate(look) {
  const spec = LOOKS[look];
  if (!spec) throw new Error(`No recipe for look ${look}`);

  const garments = await garmentPhotos(spec.products);
  if (!garments.length) throw new Error(`No garment photograph for look ${look}`);

  const parts = [
    {
      inline_data: {
        mime_type: mimeFor(fs.readFileSync(REFERENCE_MODEL)),
        data: fs.readFileSync(REFERENCE_MODEL).toString('base64'),
      },
    },
  ];
  for (const garment of garments) {
    parts.push({ inline_data: { mime_type: mimeFor(garment), data: garment.toString('base64') } });
  }
  parts.push({
    text: [
      'Image 1 is the reference: the same woman and the same photography style.',
      'The images after it are the exact garments of this outfit.',
      `Make a full-body fashion shop photograph of that exact woman wearing ${spec.caption}.`,
      'She stands facing the camera, relaxed, arms at her sides, her whole body from head to knees in frame.',
      'Use the real garment photographs as the clothing: same colour, same cut, same fabric, same details.',
      'Photograph it like the reference image: bright indoor light, plain white background, the person cut out cleanly on white, no floor, no shadow, no props.',
      'Do not add any text, logo, watermark or border.',
    ].join(' '),
  });

  const res = await fetch(`${API}/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts }] }),
  });

  const json = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(json).slice(0, 300)}`);

  for (const candidate of json.candidates || []) {
    for (const part of candidate.content?.parts || []) {
      const data = part.inlineData?.data || part.inline_data?.data;
      if (data) {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const out = path.join(OUT_DIR, `look${look}_model-photo.png`);
        fs.writeFileSync(out, Buffer.from(data, 'base64'));
        return out;
      }
    }
  }
  throw new Error('No image in the answer.');
}

async function main() {
  if (!KEY) throw new Error('GEMINI_API_KEY is not set');
  const looks = process.argv.slice(2).map(Number).filter(Boolean);
  if (!looks.length) throw new Error('Name the looks, e.g. 92');
  for (const look of looks) {
    const out = await generate(look);
    console.log(`look ${look} -> ${out} (${fs.statSync(out).size} bytes)`);
  }
}

main().catch((err) => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
