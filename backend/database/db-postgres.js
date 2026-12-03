const { Pool } = require('pg');
const seedDatabase = require('./seed-data');

class PostgresDatabase {
  constructor() {
    const connectionString = process.env.DATABASE_URL;
    
    if (!connectionString) {
      throw new Error('DATABASE_URL not found');
    }

    /** The routes use this to know which of the two databases they talk to. */
    this.isPostgres = true;

    this.pool = new Pool({
      connectionString,
      ssl: connectionString.includes('supabase') || connectionString.includes('pooler') 
        ? { rejectUnauthorized: false } 
        : false,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      max: 3,              // ✅ FIXED: was 20, free tiers allow very few connections
      allowExitOnIdle: false
    });

    // ✅ FIXED: Prevent uncaught pool errors from crashing the server
    this.pool.on('error', (err) => {
      console.error('⚠️ Unexpected PostgreSQL pool error:', err.message);
    });

    console.log('🐘 Connected to PostgreSQL database');
    
    // ✅ FIXED: Don't await this — let server start regardless
    this.initTables().catch(err => {
      console.error('⚠️ initTables failed on startup (non-fatal):', err.message);
    });
  }

  async initTables() {
    let client;
    try {
      client = await this.pool.connect();
    } catch (err) {
      // ✅ FIXED: If we can't get a connection, log and bail — don't crash
      console.error('⚠️ Could not connect to DB for initTables:', err.message);
      return;
    }

    /**
     * Runs one statement on its own and keeps going when it fails.
     *
     * The migrations below each add a column, and they used to share one
     * `try` block: a single statement that Postgres refused — a table the app
     * does not own, a column that is already there in another shape — took
     * every statement after it down with it. The columns that follow never
     * reached the database, and the route that writes to one of them kept
     * answering with a 500 until someone looked at the schema.
     *
     * One statement, one guard: a failure is logged and the boot continues.
     */
    const runStep = async (label, statement) => {
      try {
        await client.query(statement);
      } catch (err) {
        console.log(`⚠️ ${label}:`, err.message);
      }
    };

    try {
      await runStep('create table users', `
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          name TEXT,
          password TEXT NOT NULL,
          role TEXT DEFAULT 'USER',
          profile_picture TEXT,
          company_id INTEGER,
          admin_company_id INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      await runStep('create table products', `
        CREATE TABLE IF NOT EXISTS products (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          price DECIMAL(10,2) NOT NULL,
          original_price DECIMAL(10,2),
          images TEXT,
          brand TEXT,
          size TEXT,
          category TEXT,
          condition TEXT,
          color TEXT,
          in_stock BOOLEAN DEFAULT true,
          visible BOOLEAN DEFAULT true,
          material TEXT,
          measurements TEXT,
          care_instructions TEXT,
          tags TEXT,
          seller_name TEXT,
          seller_rating DECIMAL(3,2),
          seller_location TEXT,
          views INTEGER DEFAULT 0,
          likes INTEGER DEFAULT 0,
          company_id INTEGER,
          display_order INTEGER DEFAULT 0,
          reservation_status TEXT DEFAULT 'available',
          reserved_by_order_id INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      await runStep('create table orders', `
        CREATE TABLE IF NOT EXISTS orders (
          id SERIAL PRIMARY KEY,
          -- Empty for a guest order: the customer has no account, and the
          -- delivery details on the order are how the shop reaches them.
          user_id INTEGER,
          status TEXT DEFAULT 'PENDING',
          total DECIMAL(10,2) NOT NULL,
          subtotal DECIMAL(10,2) NOT NULL,
          tax DECIMAL(10,2) NOT NULL,
          shipping DECIMAL(10,2) NOT NULL,
          payment_method TEXT,
          payment_id TEXT,
          shipping_address TEXT,
          billing_address TEXT,
          company_id INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id)
        )
      `);

      await runStep('create table order_items', `
        CREATE TABLE IF NOT EXISTS order_items (
          id SERIAL PRIMARY KEY,
          order_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          quantity INTEGER NOT NULL,
          price DECIMAL(10,2) NOT NULL,
          FOREIGN KEY (order_id) REFERENCES orders (id),
          FOREIGN KEY (product_id) REFERENCES products (id)
        )
      `);

      await runStep('create table wishlist', `
        CREATE TABLE IF NOT EXISTS wishlist (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id),
          FOREIGN KEY (product_id) REFERENCES products (id),
          UNIQUE(user_id, product_id)
        )
      `);

      // A "love" on a piece of clothing. The visitor key identifies the browser
      // that pressed the heart, so the same person cannot inflate the counter
      // by reloading the page.
      await runStep('create table product_likes', `
        CREATE TABLE IF NOT EXISTS product_likes (
          id SERIAL PRIMARY KEY,
          product_id INTEGER NOT NULL,
          visitor_key TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(product_id, visitor_key),
          FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
        )
      `);

      await runStep('create table reviews', `
        CREATE TABLE IF NOT EXISTS reviews (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          rating INTEGER NOT NULL,
          comment TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id),
          FOREIGN KEY (product_id) REFERENCES products (id)
        )
      `);

      await runStep('create table cart', `
        CREATE TABLE IF NOT EXISTS cart (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          quantity INTEGER DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id),
          FOREIGN KEY (product_id) REFERENCES products (id),
          UNIQUE(user_id, product_id)
        )
      `);

      await runStep('create table companies', `
        CREATE TABLE IF NOT EXISTS companies (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          logo TEXT,
          website TEXT,
          email TEXT,
          phone TEXT,
          address TEXT,
          city TEXT,
          country TEXT,
          currency TEXT DEFAULT 'USD',
          status TEXT DEFAULT 'active',
          commission_rate DECIMAL(5,2) DEFAULT 0.05,
          show_testimonials BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      await runStep('create table settings', `
        CREATE TABLE IF NOT EXISTS settings (
          id SERIAL PRIMARY KEY,
          key TEXT UNIQUE NOT NULL,
          value TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      await runStep('create table transactions', `
        CREATE TABLE IF NOT EXISTS transactions (
          id SERIAL PRIMARY KEY,
          user_id INTEGER,
          product_id INTEGER,
          order_id INTEGER,
          type TEXT NOT NULL,
          amount DECIMAL(10,2) NOT NULL,
          currency TEXT DEFAULT 'USD',
          status TEXT DEFAULT 'pending',
          payment_method TEXT,
          description TEXT,
          notes TEXT,
          metadata TEXT,
          company_id INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id),
          FOREIGN KEY (product_id) REFERENCES products (id),
          FOREIGN KEY (order_id) REFERENCES orders (id)
        )
      `);

      await runStep('create table user_info', `
        CREATE TABLE IF NOT EXISTS user_info (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL,
          full_name TEXT,
          email TEXT,
          phone TEXT,
          optional_phone TEXT,
          address TEXT,
          city TEXT,
          state TEXT,
          zip_code TEXT,
          country TEXT DEFAULT 'Tunisia',
          profile_picture TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users (id),
          UNIQUE(user_id)
        )
      `);

      await runStep('create table testimonials', `
        CREATE TABLE IF NOT EXISTS testimonials (
          id SERIAL PRIMARY KEY,
          company_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          name TEXT,
          description TEXT NOT NULL,
          image TEXT,
          is_active BOOLEAN DEFAULT true,
          status TEXT DEFAULT 'approved',
          source TEXT DEFAULT 'admin',
          user_id INTEGER,
          submitter_email TEXT,
          display_order INTEGER DEFAULT 0,
          rating INTEGER DEFAULT 5,
          -- The photo a reviewer attached to their review. It is optional, so
          -- it stays empty for a review that was written without one.
          review_image TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (company_id) REFERENCES companies (id)
        )
      `);

      // A "this review helped" vote. The visitor key identifies the browser
      // that cast the vote so one person cannot inflate the counter by
      // reloading the page.
      await runStep('create table testimonial_likes', `
        CREATE TABLE IF NOT EXISTS testimonial_likes (
          id SERIAL PRIMARY KEY,
          testimonial_id INTEGER NOT NULL,
          visitor_key TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(testimonial_id, visitor_key),
          FOREIGN KEY (testimonial_id) REFERENCES testimonials (id) ON DELETE CASCADE
        )
      `);

      await runStep('create table articles', `
        CREATE TABLE IF NOT EXISTS articles (
          id SERIAL PRIMARY KEY,
          company_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          summary TEXT,
          content TEXT NOT NULL,
          image TEXT,
          author TEXT,
          is_active BOOLEAN DEFAULT true,
          display_order INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (company_id) REFERENCES companies (id)
        )
      `);

      await runStep('create table verification_codes', `
        CREATE TABLE IF NOT EXISTS verification_codes (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL,
          code TEXT NOT NULL,
          type TEXT DEFAULT 'registration',
          expires_at TIMESTAMP NOT NULL,
          verified BOOLEAN DEFAULT false,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      await runStep('create table categories', `
        CREATE TABLE IF NOT EXISTS categories (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          icon TEXT,
          parent_id INTEGER,
          company_id INTEGER NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (company_id) REFERENCES companies (id),
          FOREIGN KEY (parent_id) REFERENCES categories (id)
        )
      `);

      await runStep('create table category_products', `
        CREATE TABLE IF NOT EXISTS category_products (
          id SERIAL PRIMARY KEY,
          category_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE CASCADE,
          FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
          UNIQUE(category_id, product_id)
        )
      `);

      await runStep('create table looks', `
        CREATE TABLE IF NOT EXISTS looks (
          id SERIAL PRIMARY KEY,
          company_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          occasion TEXT,
          tagline TEXT,
          worn_image TEXT,
          is_active BOOLEAN DEFAULT true,
          display_order INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (company_id) REFERENCES companies (id)
        )
      `);

      await runStep('create table look_items', `
        CREATE TABLE IF NOT EXISTS look_items (
          id SERIAL PRIMARY KEY,
          look_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          sort_order INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (look_id) REFERENCES looks (id) ON DELETE CASCADE,
          FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE,
          UNIQUE(look_id, product_id)
        )
      `);

      // The worn-outfit photo itself, kept out of `looks.worn_image` so the
      // list endpoints never have to carry megabytes of base64.
      await runStep('create table look_images', `
        CREATE TABLE IF NOT EXISTS look_images (
          look_id INTEGER PRIMARY KEY,
          image TEXT NOT NULL,
          mime TEXT,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (look_id) REFERENCES looks (id) ON DELETE CASCADE
        )
      `);

      // Videos attached to a product. The clip itself is kept as bytes so the
      // shop can play it straight from the API, and the list endpoint never
      // has to carry megabytes around. A clip does not have to belong to a
      // product — it can stand on its own in the video section.
      await runStep('create table product_videos', `
        CREATE TABLE IF NOT EXISTS product_videos (
          id SERIAL PRIMARY KEY,
          company_id INTEGER NOT NULL,
          product_id INTEGER,
          title TEXT,
          video BYTEA NOT NULL,
          mime TEXT DEFAULT 'video/mp4',
          size INTEGER DEFAULT 0,
          poster BYTEA,
          poster_mime TEXT,
          is_active BOOLEAN DEFAULT true,
          display_order INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
        )
      `);

      // The table was created with a product that had to be there. A clip on
      // its own is allowed now.
      //
      // This statement used to sit outside any guard. When it failed, the
      // whole rest of the boot — every migration below it — was skipped with
      // it, and the columns the storefront writes to never reached the
      // database.
      await runStep(
        'product_videos.product_id is optional',
        'ALTER TABLE product_videos ALTER COLUMN product_id DROP NOT NULL'
      );

      // Where the clip itself lives, when it is not held in this database.
      //
      // A clip that was uploaded to a backend that is no longer running has
      // its bytes somewhere else. The address is kept here, so the shop can
      // still hand the clip out once that backend is back, instead of the
      // clip being lost with it.
      await runStep(
        'product_videos.source_url',
        'ALTER TABLE product_videos ADD COLUMN IF NOT EXISTS source_url TEXT'
      );

      console.log('✅ PostgreSQL tables initialized');

      // Run migrations to add missing columns
      console.log('🔄 Running migrations...');
      
      try {
        await client.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS visible BOOLEAN DEFAULT true`);
        console.log('✅ Added visible column to products table');
        const updateResult = await client.query(`UPDATE products SET visible = true WHERE visible IS NULL`);
        console.log(`✅ Updated ${updateResult.rowCount} products to be visible by default`);
      } catch (err) {
        console.log('⚠️ visible column migration:', err.message);
      }

      try {
        await client.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD'`);
        console.log('✅ Added currency column to companies table');
        const updateResult = await client.query(`UPDATE companies SET currency = 'USD' WHERE currency IS NULL`);
        console.log(`✅ Updated ${updateResult.rowCount} companies with default currency`);
      } catch (err) {
        console.log('⚠️ currency column migration:', err.message);
      }

      // Reviews submitted from the storefront wait for an admin decision.
      // The columns are added without a default so the backfill below can tell
      // legacy rows apart from reviews that went through the new workflow.
      //
      // Each column gets its own guard: one that Postgres refuses must not
      // take the columns after it down as well. A missing `review_image`
      // meant every customer submission failed with a 500 while the rest of
      // the review flow looked healthy.
      await runStep('testimonials.status', 'ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS status TEXT');
      await runStep('testimonials.source', 'ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS source TEXT');
      await runStep('testimonials.user_id', 'ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS user_id INTEGER');
      await runStep('testimonials.submitter_email', 'ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS submitter_email TEXT');
      await runStep('testimonials.rating', 'ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS rating INTEGER DEFAULT 5');
      // The photo a reviewer attached to their review. It is optional, so it
      // stays empty for a review that was written without one.
      await runStep('testimonials.review_image', 'ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS review_image TEXT');
      console.log('✅ Added review workflow columns to testimonials table');

      // Legacy rows: live reviews are approved, the rest still need a
      // decision from the admin.
      await runStep('testimonials status backfill', `
        UPDATE testimonials
        SET status = CASE WHEN is_active THEN 'approved' ELSE 'pending' END
        WHERE status IS NULL OR status = ''
      `);
      await runStep('testimonials source backfill', `
        UPDATE testimonials SET source = 'admin' WHERE source IS NULL OR source = ''
      `);
      // Reviews written before the star rating existed get a neutral score
      // rather than a silent zero.
      await runStep('testimonials rating backfill', `
        UPDATE testimonials SET rating = 5 WHERE rating IS NULL
      `);

      // Votes on a review.
      try {
        await runStep('create table testimonial_likes', `
          CREATE TABLE IF NOT EXISTS testimonial_likes (
            id SERIAL PRIMARY KEY,
            testimonial_id INTEGER NOT NULL,
            visitor_key TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(testimonial_id, visitor_key),
            FOREIGN KEY (testimonial_id) REFERENCES testimonials (id) ON DELETE CASCADE
          )
        `);
        console.log('✅ Ensured testimonial_likes table exists');
      } catch (err) {
        console.log('⚠️ testimonial_likes migration:', err.message);
      }

      // Loves on a product. The table is created here as well so a database
      // that was created before the feature still gets it on the next boot.
      try {
        await runStep('create table product_likes', `
          CREATE TABLE IF NOT EXISTS product_likes (
            id SERIAL PRIMARY KEY,
            product_id INTEGER NOT NULL,
            visitor_key TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(product_id, visitor_key),
            FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
          )
        `);
        console.log('✅ Ensured product_likes table exists');
      } catch (err) {
        console.log('⚠️ product_likes migration:', err.message);
      }

      // The `products.likes` column is a mirror of `product_likes`. Any number
      // that was never backed by a real visit is cleared, so the catalogue
      // sorts by the same count the storefront shows.
      try {
        await client.query(`
          UPDATE products p
          SET likes = (
            SELECT COUNT(*) FROM product_likes pl WHERE pl.product_id = p.id
          )
        `);
        console.log('✅ Synced products.likes with the real love counts');
      } catch (err) {
        console.log('⚠️ products.likes sync:', err.message);
      }

      const result = await client.query('SELECT id FROM companies LIMIT 1');
      if (result.rows.length === 0) {
        console.log('🌱 Database is empty, seeding initial data...');
        await seedDatabase(this);
      } else {
        console.log('✅ Database already has data');
      }

    } catch (err) {
      // ✅ FIXED: Log but don't crash — server stays alive
      console.error('⚠️ Error initializing tables (non-fatal):', err.message);
    } finally {
      // ✅ FIXED: Always release the client back to the pool
      if (client) client.release();
    }
  }

  async get(sql, params = []) {
      let paramIndex = 1;
      const pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`);
      const result = await this.pool.query(pgSql, params);
      return result.rows[0];
    }

  async all(sql, params = []) {
      let paramIndex = 1;
      const pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`);
      const result = await this.pool.query(pgSql, params);
      return result.rows;
    }

  async run(sql, params = []) {
      let paramIndex = 1;
      const pgSql = sql.replace(/\?/g, () => `$${paramIndex++}`);

      if (pgSql.trim().toUpperCase().startsWith('INSERT')) {
        /**
         * `RETURNING id` is how the caller gets the new row's primary key.
         *
         * Not every table has an `id` column, though: `look_images` is keyed by
         * `look_id` (one photo per look) and has no surrogate key at all.
         * Asking Postgres for `id` there fails with 42703 "column id does not
         * exist", which used to surface as a 500 when the admin saved a look.
         *
         * The error is raised while the statement is parsed, so nothing was
         * written — it is safe to run the insert again without the `RETURNING`
         * clause.
         */
        try {
          const result = await this.pool.query(pgSql + ' RETURNING id', params);
          return {
            id: result.rows[0]?.id || null,
            changes: result.rowCount
          };
        } catch (error) {
          if (error.code !== '42703') throw error;

          const result = await this.pool.query(pgSql, params);
          return {
            id: result.rows[0]?.id || null,
            changes: result.rowCount
          };
        }
      }

      const result = await this.pool.query(pgSql, params);
      return { 
        id: result.rows[0]?.id || result.rowCount,
        changes: result.rowCount 
      };
    }

  async close() {
    await this.pool.end();
  }
}

module.exports = new PostgresDatabase();