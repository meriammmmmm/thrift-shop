const express = require('express');
const crypto = require('crypto');
const db = require('../database/db');
const { requireAdmin } = require('../middleware/auth');
const {
  decodeDataUri,
  publicBaseUrl,
  firstProductImageUrl,
} = require('../services/imageUrl');

const router = express.Router();

/** How much of a clip is held in memory while it is being served. */
const STREAM_CHUNK_BYTES = 2 * 1024 * 1024;

/**
 * Reads one piece of a clip out of the database.
 *
 * The bytes are asked for by their place in the file, so the server never
 * holds a whole movie in memory. Postgres hands the piece over as text,
 * which keeps it small on the way in and out.
 */
async function readVideoChunk(id, offset, length) {
  if (db.isPostgres) {
    const row = await db.get(
      "SELECT encode(substr(video, ?, ?), 'base64') AS chunk FROM product_videos WHERE id = ?",
      [offset + 1, length, id]
    );
    if (!row?.chunk) return Buffer.alloc(0);
    return Buffer.from(String(row.chunk), 'base64');
  }

  const row = await db.get(
    'SELECT substr(video, ?, ?) AS chunk FROM product_videos WHERE id = ?',
    [offset + 1, length, id]
  );
  if (!row?.chunk) return Buffer.alloc(0);
  return Buffer.isBuffer(row.chunk)
    ? row.chunk
    : Buffer.from(String(row.chunk), 'base64');
}

/**
 * Videos for the products of a company.
 *
 * A clip is uploaded from the admin panel and kept as bytes next to the
 * product it belongs to, so the shop can play it straight from the API. The
 * list endpoint never carries the bytes — it hands out links instead, and the
 * clip itself is served from its own route with range support so the browser
 * can seek without downloading the whole file.
 */

/** The biggest clip we accept. Base64 makes it a third bigger on the wire. */
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_VIDEO_MB = MAX_VIDEO_BYTES / 1024 / 1024;
const MAX_POSTER_BYTES = 3 * 1024 * 1024;

const ALLOWED_VIDEO_MIMES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
];

/** A strong ETag for a body, so a repeat request costs a 304 instead of a copy. */
const bodyEtag = (buffer) =>
  `"${crypto.createHash('sha1').update(buffer).digest('hex')}"`;

/** The shape the storefront and the panel both work with. */
function toVideo(row, baseUrl) {
  const hasProduct = row.product_id !== null && row.product_id !== undefined;

  return {
    id: row.id,
    product_id: hasProduct ? row.product_id : null,
    title: row.title || null,
    mime: row.mime,
    size: row.size,
    is_active: row.is_active === true || row.is_active === 1 || row.is_active === '1',
    display_order: row.display_order ?? 0,
    created_at: row.created_at,
    video_url: `${baseUrl}/videos/${row.id}/stream`,
    poster_url: row.poster_mime ? `${baseUrl}/videos/${row.id}/poster` : null,
    product: hasProduct
      ? {
          id: row.product_id,
          name: row.product_name,
          price: row.price !== null && row.price !== undefined ? parseFloat(row.price) : 0,
          original_price:
            row.original_price !== null && row.original_price !== undefined
              ? parseFloat(row.original_price)
              : null,
          brand: row.brand,
          category: row.category,
          in_stock: row.in_stock === true || row.in_stock === 1,
          visible: row.visible === true || row.visible === 1 || row.visible === null,
          image: firstProductImageUrl(row.product_id, row.images, baseUrl),
        }
      : null,
  };
}

const VIDEO_SELECT = `
  SELECT v.id, v.product_id, v.title, v.mime, v.size, v.is_active, v.display_order,
         v.created_at, v.poster_mime,
         p.name AS product_name, p.price, p.original_price, p.brand, p.category,
         p.images, p.in_stock, p.visible
  FROM product_videos v
  LEFT JOIN products p ON p.id = v.product_id
`;

/**
 * The clips of a company, newest first in the order the panel gave them.
 *
 * The bytes are left out on purpose — the response only carries links.
 */
router.get('/', async (req, res) => {
  try {
    const companyId = parseInt(req.query.companyId || '2', 10);
    if (!companyId || companyId <= 0) {
      return res.status(400).json({ error: 'companyId is required' });
    }

    const baseUrl = publicBaseUrl(req);
    const rows = await db.all(
      `${VIDEO_SELECT}
       WHERE v.company_id = ?
       ORDER BY v.display_order ASC, v.created_at DESC`,
      [companyId]
    );

    res.json({ videos: rows.map((row) => toVideo(row, baseUrl)) });
  } catch (error) {
    console.error('Videos fetch error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Every clip of a company for the admin panel, hidden ones included.
 */
router.get('/admin/list', requireAdmin, async (req, res) => {
  try {
    const companyId = req.user.admin_company_id;
    if (!companyId) {
      return res.status(403).json({ error: 'Admin not associated with any company' });
    }

    const baseUrl = publicBaseUrl(req);
    const rows = await db.all(
      `${VIDEO_SELECT}
       WHERE v.company_id = ?
       ORDER BY v.display_order ASC, v.created_at DESC`,
      [companyId]
    );

    res.json({ videos: rows.map((row) => toVideo(row, baseUrl)) });
  } catch (error) {
    console.error('Admin videos fetch error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Play the clip.
 *
 * Range requests are answered, so the browser can start playing before the
 * whole file has arrived and can seek to any point in it.
 *
 * A big clip is never held whole in memory. The bytes are read in small
 * pieces straight from the database and handed to the browser as they come,
 * so a two hundred megabyte movie costs the server no more than a small one.
 */
router.get('/:id/stream', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);

    // How long the clip is, without touching the bytes.
    const meta = await db.get(
      db.isPostgres
        ? 'SELECT mime, source_url, octet_length(video) AS bytes FROM product_videos WHERE id = ?'
        : 'SELECT mime, source_url, length(video) AS bytes FROM product_videos WHERE id = ?',
      [id]
    );
    if (!meta) {
      return res.status(404).json({ error: 'No video with this id' });
    }

    const total = Number(meta.bytes || 0);
    if (!total) {
      /**
       * The clip is not held in this database.
       *
       * It was uploaded to a backend that is no longer running, and its
       * bytes are still there. The clip is handed out from where it lives
       * instead, so the shop shows it again as soon as that backend is
       * back — without the clip having to be uploaded a second time.
       */
      if (meta.source_url) {
        return res.redirect(302, meta.source_url);
      }
      return res.status(404).json({ error: 'No video with this id' });
    }

    const mime = meta.mime || 'video/mp4';
    const etag = `W/"video-${id}-${total}"`;

    res.set({
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      ETag: etag,
    });

    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    let start = 0;
    let end = total - 1;
    const range = req.headers.range;

    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (match) {
        if (!match[1] && match[2]) {
          // The last few bytes of the clip.
          const tail = parseInt(match[2], 10);
          start = Math.max(0, total - tail);
        } else {
          start = match[1] ? parseInt(match[1], 10) : 0;
          end = match[2] ? parseInt(match[2], 10) : total - 1;
        }

        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          res.set('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
      }
    }

    const safeEnd = Math.min(end, total - 1);
    const length = safeEnd - start + 1;

    if (range) {
      res.status(206).set({
        'Content-Range': `bytes ${start}-${safeEnd}/${total}`,
        'Content-Length': length,
      });
    } else {
      res.set('Content-Length', length);
    }

    // Hand the pieces over as they are read.
    let offset = start;
    while (offset <= safeEnd) {
      const piece = await readVideoChunk(id, offset, Math.min(STREAM_CHUNK_BYTES, safeEnd - offset + 1));
      if (!piece.length) break;

      const flowing = res.write(piece);
      offset += piece.length;

      if (!flowing) {
        await new Promise((resolve) => res.once('drain', resolve));
      }
    }

    return res.end();
  } catch (error) {
    console.error('Video stream error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    } else {
      res.end();
    }
  }
});

/**
 * The still that stands in for the clip before it is played.
 */
router.get('/:id/poster', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const row = await db.get(`SELECT poster, poster_mime FROM product_videos WHERE id = ?`, [id]);
    if (!row?.poster) {
      return res.status(404).json({ error: 'No poster for this video' });
    }

    const buffer = Buffer.isBuffer(row.poster)
      ? row.poster
      : Buffer.from(String(row.poster), 'base64');
    if (!buffer.length) {
      return res.status(404).json({ error: 'No poster for this video' });
    }

    const etag = bodyEtag(buffer);
    res.set({
      'Content-Type': row.poster_mime || 'image/jpeg',
      'Cache-Control': 'public, max-age=3600',
      ETag: etag,
    });

    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    res.set('Content-Length', buffer.length);
    return res.end(buffer);
  } catch (error) {
    console.error('Video poster error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Attach a clip to a product.
 *
 * The panel sends the file as a data URI, the same way the worn-outfit photo
 * is sent, and the bytes are unpacked here before they are stored.
 */
router.post('/', requireAdmin, async (req, res) => {
  try {
    const companyId = req.user.admin_company_id;
    if (!companyId) {
      return res.status(403).json({ error: 'Admin not associated with any company' });
    }

    const { product_id, title, video, poster } = req.body;
    const productId = product_id ? parseInt(product_id, 10) : null;

    // A clip can belong to a piece, or stand on its own in the video
    // section. A clip on its own needs a name, so it can be recognised.
    if (productId) {
      const product = await db.get(
        'SELECT id FROM products WHERE id = ? AND company_id = ?',
        [productId, companyId]
      );
      if (!product) {
        return res.status(404).json({ error: 'This product is not in your shop' });
      }
    }

    const clipTitle = title ? String(title).slice(0, 120) : null;
    if (!productId && !clipTitle) {
      return res.status(400).json({ error: 'A clip without a piece needs a title' });
    }

    const clip = decodeDataUri(video);
    if (!clip) {
      return res.status(400).json({ error: 'The video could not be read' });
    }
    if (!ALLOWED_VIDEO_MIMES.includes(clip.mime)) {
      return res.status(400).json({
        error: `Videos have to be MP4, WebM, MOV or OGG (this one is ${clip.mime})`,
      });
    }
    if (clip.buffer.length > MAX_VIDEO_BYTES) {
      return res.status(400).json({
        error: `That video is ${(clip.buffer.length / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB.`,
      });
    }

    let posterBytes = null;
    let posterMime = null;
    if (poster) {
      const still = decodeDataUri(poster);
      if (still) {
        if (still.buffer.length > MAX_POSTER_BYTES) {
          return res.status(400).json({ error: 'That poster is too large (3 MB is the limit)' });
        }
        posterBytes = still.buffer;
        posterMime = still.mime;
      }
    }

    const place = await db.get(
      `SELECT COALESCE(MAX(display_order), -1) + 1 AS next FROM product_videos WHERE company_id = ?`,
      [companyId]
    );

    const result = await db.run(
      `INSERT INTO product_videos
         (company_id, product_id, title, video, mime, size, poster, poster_mime, is_active, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        productId,
        clipTitle,
        clip.buffer,
        clip.mime,
        clip.buffer.length,
        posterBytes,
        posterMime,
        true,
        place?.next ?? 0,
      ]
    );

    const row = await db.get(
      `${VIDEO_SELECT} WHERE v.id = ?`,
      [result.id]
    );
    res.status(201).json({ video: toVideo(row, publicBaseUrl(req)) });
  } catch (error) {
    console.error('Video upload error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * A clip, sent as the file itself.
 *
 * The panel puts the bytes straight in the body — no base64, so a big clip
 * costs only its own weight on the wire — and the title rides in a header.
 * The bytes are kept the same way the small ones are.
 */
router.post('/upload', requireAdmin, async (req, res) => {
  try {
    const companyId = req.user.admin_company_id;
    if (!companyId) {
      return res.status(403).json({ error: 'Admin not associated with any company' });
    }

    const clip = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!clip.length) {
      return res.status(400).json({ error: 'The video could not be read' });
    }
    if (clip.length > MAX_VIDEO_BYTES) {
      return res.status(400).json({
        error: `That video is ${(clip.length / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_VIDEO_MB} MB.`,
      });
    }

    const mime = String(req.headers['content-type'] || 'video/mp4')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!ALLOWED_VIDEO_MIMES.includes(mime)) {
      return res.status(400).json({
        error: `Videos have to be MP4, WebM, MOV or OGG (this one is ${mime})`,
      });
    }

    const clipTitle = req.headers['x-video-title']
      ? String(req.headers['x-video-title']).slice(0, 120)
      : null;
    if (!clipTitle) {
      return res.status(400).json({ error: 'A clip needs a title' });
    }

    const place = await db.get(
      `SELECT COALESCE(MAX(display_order), -1) + 1 AS next FROM product_videos WHERE company_id = ?`,
      [companyId]
    );

    const result = await db.run(
      `INSERT INTO product_videos
         (company_id, product_id, title, video, mime, size, is_active, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        companyId,
        null,
        clipTitle,
        clip,
        mime,
        clip.length,
        true,
        place?.next ?? 0,
      ]
    );

    const row = await db.get(`${VIDEO_SELECT} WHERE v.id = ?`, [result.id]);
    res.status(201).json({ video: toVideo(row, publicBaseUrl(req)) });
  } catch (error) {
    console.error('Video upload error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Put the clips in a new order. The panel sends the whole list.
 *
 * This route is declared before `/:id` on purpose: `/reorder` would
 * otherwise be read as an id.
 */
router.put('/reorder', requireAdmin, async (req, res) => {
  try {
    const companyId = req.user.admin_company_id;
    const { videos } = req.body;

    if (!Array.isArray(videos)) {
      return res.status(400).json({ error: 'videos must be an array' });
    }

    for (let index = 0; index < videos.length; index += 1) {
      const id = parseInt(videos[index]?.id, 10);
      if (!id) continue;
      await db.run(
        `UPDATE product_videos SET display_order = ? WHERE id = ? AND company_id = ?`,
        [index, id, companyId]
      );
    }

    res.json({ message: 'Video order updated successfully', reordered: videos.length });
  } catch (error) {
    console.error('Video reorder error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Rename a clip, move it to another product, hide it, or swap the file.
 */
router.put('/:id', requireAdmin, async (req, res) => {
  try {
    const companyId = req.user.admin_company_id;
    const id = parseInt(req.params.id, 10);

    const existing = await db.get(
      'SELECT id FROM product_videos WHERE id = ? AND company_id = ?',
      [id, companyId]
    );
    if (!existing) {
      return res.status(404).json({ error: 'No video with this id' });
    }

    const { title, product_id, is_active, display_order, video, poster } = req.body;

    if (title !== undefined) {
      await db.run(`UPDATE product_videos SET title = ? WHERE id = ?`, [
        title ? String(title).slice(0, 120) : null,
        id,
      ]);
    }

    if (product_id !== undefined) {
      // An empty product takes the clip out of the piece and leaves it in the
      // video section on its own.
      const productId = product_id ? parseInt(product_id, 10) : null;
      if (productId) {
        const product = await db.get(
          'SELECT id FROM products WHERE id = ? AND company_id = ?',
          [productId, companyId]
        );
        if (!product) {
          return res.status(404).json({ error: 'This product is not in your shop' });
        }
      }
      await db.run(`UPDATE product_videos SET product_id = ? WHERE id = ?`, [productId, id]);
    }

    if (is_active !== undefined) {
      await db.run(`UPDATE product_videos SET is_active = ? WHERE id = ?`, [
        is_active ? true : false,
        id,
      ]);
    }

    if (display_order !== undefined) {
      await db.run(`UPDATE product_videos SET display_order = ? WHERE id = ?`, [
        parseInt(display_order, 10) || 0,
        id,
      ]);
    }

    if (video) {
      const clip = decodeDataUri(video);
      if (!clip) {
        return res.status(400).json({ error: 'The video could not be read' });
      }
      if (!ALLOWED_VIDEO_MIMES.includes(clip.mime)) {
        return res.status(400).json({
          error: `Videos have to be MP4, WebM, MOV or OGG (this one is ${clip.mime})`,
        });
      }
      if (clip.buffer.length > MAX_VIDEO_BYTES) {
        return res.status(400).json({
          error: `That video is ${(clip.buffer.length / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB.`,
        });
      }
      await db.run(
        `UPDATE product_videos SET video = ?, mime = ?, size = ? WHERE id = ?`,
        [clip.buffer, clip.mime, clip.buffer.length, id]
      );
    }

    if (poster) {
      const still = decodeDataUri(poster);
      if (still && still.buffer.length <= MAX_POSTER_BYTES) {
        await db.run(`UPDATE product_videos SET poster = ?, poster_mime = ? WHERE id = ?`, [
          still.buffer,
          still.mime,
          id,
        ]);
      }
    }

    await db.run(`UPDATE product_videos SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [id]);

    const row = await db.get(`${VIDEO_SELECT} WHERE v.id = ?`, [id]);
    res.json({ video: toVideo(row, publicBaseUrl(req)) });
  } catch (error) {
    console.error('Video update error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * Remove a clip.
 */
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const companyId = req.user.admin_company_id;
    const id = parseInt(req.params.id, 10);

    const result = await db.run(
      'DELETE FROM product_videos WHERE id = ? AND company_id = ?',
      [id, companyId]
    );

    if (!result.changes) {
      return res.status(404).json({ error: 'No video with this id' });
    }

    res.json({ message: 'Video deleted successfully' });
  } catch (error) {
    console.error('Video delete error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
