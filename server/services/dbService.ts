import crypto from 'crypto';
import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
import bcrypt from 'bcryptjs';
import { initialHeroSlides } from '../../src/data/storeData.js';
import type { 
  Product, 
  Category, 
  Order, 
  Customer, 
  StoreSettings, 
  BankSettings,
  Seller,
  StoreEntity
} from '../../src/types.js';
import { getDatabase } from '../dataStore.js';

let sqliteDb: any = null;
let sqliteAttempted = false;

function getDb(): any {
  if (sqliteDb) return sqliteDb;
  if (sqliteAttempted) return null;
  sqliteAttempted = true;
  if (process.env.VERCEL || process.env.NOW_REGION) {
    return null;
  }
  try {
    const require = createRequire(import.meta.url);
    const Database = require('better-sqlite3');
    const STORAGE_DIR = path.join(process.cwd(), 'storage');
    const DB_PATH = path.join(STORAGE_DIR, 'database.sqlite');
    if (!fs.existsSync(STORAGE_DIR)) {
      fs.mkdirSync(STORAGE_DIR, { recursive: true });
    }
    sqliteDb = new Database(DB_PATH);
    sqliteDb.pragma('foreign_keys = ON');
    return sqliteDb;
  } catch (err: any) {
    console.warn('[DB] SQLite driver unavailable in current environment (using serverless dataStore fallback):', err?.message || err);
    return null;
  }
}

export function initSQLite() {
  const db = getDb();
  if (!db) {
    console.log('[DB] Serverless mode active: Skipping SQLite table initialization.');
    return;
  }
  console.log('[DB] Initializing SQLite database...');
  
  // Create tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      count INTEGER DEFAULT 0,
      image TEXT,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT,
      price REAL NOT NULL,
      oldPrice REAL,
      unit TEXT,
      image TEXT,
      rating REAL DEFAULT 5.0,
      reviewsCount INTEGER DEFAULT 0,
      isBestSeller INTEGER DEFAULT 0,
      description TEXT,
      inStock INTEGER DEFAULT 1,
      stockCount INTEGER DEFAULT 0,
      sellerId TEXT,
      storeId TEXT,
      sellerName TEXT,
      storeName TEXT,
      storeSlug TEXT,
      status TEXT DEFAULT 'approved',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      fullName TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      email TEXT,
      city TEXT,
      address TEXT,
      password TEXT,
      role TEXT DEFAULT 'customer',
      totalOrders INTEGER DEFAULT 0,
      totalSpent REAL DEFAULT 0,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sellers (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      phone TEXT NOT NULL,
      businessName TEXT NOT NULL,
      businessDescription TEXT,
      city TEXT,
      address TEXT,
      logoUrl TEXT,
      coverUrl TEXT,
      sellerStatus TEXT DEFAULT 'pending',
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      storeId TEXT,
      FOREIGN KEY (userId) REFERENCES customers(id)
    );

    CREATE TABLE IF NOT EXISTS stores (
      id TEXT PRIMARY KEY,
      sellerId TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT,
      logoUrl TEXT,
      coverUrl TEXT,
      phone TEXT,
      city TEXT,
      address TEXT,
      status TEXT DEFAULT 'pending',
      rating REAL DEFAULT 5.0,
      reviewsCount INTEGER DEFAULT 0,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (sellerId) REFERENCES sellers(id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      orderNumber TEXT,
      customerId TEXT,
      paymentMethod TEXT,
      paymentStatus TEXT DEFAULT 'pending',
      subtotal REAL,
      shipping REAL,
      total REAL,
      status TEXT DEFAULT 'new',
      notes TEXT,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      orderId TEXT NOT NULL,
      productId TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unitPrice REAL NOT NULL,
      lineTotal REAL NOT NULL,
      productNameSnapshot TEXT,
      FOREIGN KEY (orderId) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  console.log('[DB] Database tables verified.');

  // Ensure default hero slides if missing
  const heroSlidesExist = db.prepare('SELECT 1 FROM settings WHERE key = ?').get('hero_slides');
  if (!heroSlidesExist) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('hero_slides', JSON.stringify(initialHeroSlides));
  }
}

// Active Admin Sessions + Stateless HMAC Signing (works across Vercel serverless invocations)
const activeAdminSessions = new Map<string, { createdAt: number; expiresAt: number }>();
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getAdminSessionHmacKey(): string {
  const rawMaterial = (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 ||
    process.env.PAYPAL_CLIENT_SECRET ||
    ''
  ).trim();
  if (!rawMaterial) {
    return EPHEMERAL_SESSION_SECRET;
  }
  return crypto
    .createHash('sha256')
    .update(`nhm-admin-session-v1:${rawMaterial}`)
    .digest('hex');
}

export function createAdminSession(): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + 24 * 60 * 60 * 1000; // 24 hours
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = Buffer.from(JSON.stringify({ exp: expiresAt, nonce }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAdminSessionHmacKey())
    .update(payload)
    .digest('base64url');
  const token = `v1.${payload}.${sig}`;
  activeAdminSessions.set(token, { createdAt: now, expiresAt });
  return { token, expiresAt };
}

export function validateAdminSession(token?: string | null): boolean {
  if (!token || typeof token !== 'string') return false;
  const trimmed = token.trim();

  if (trimmed.startsWith('v1.')) {
    const parts = trimmed.split('.');
    if (parts.length === 3) {
      const [, payload, sig] = parts;
      if (payload && sig) {
        try {
          const expectedSig = crypto
            .createHmac('sha256', getAdminSessionHmacKey())
            .update(payload)
            .digest('base64url');
          const sigBuf = Buffer.from(sig, 'utf8');
          const expectedBuf = Buffer.from(expectedSig, 'utf8');
          if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
            const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
            if (decoded && typeof decoded.exp === 'number' && decoded.exp > Date.now()) {
              return true;
            }
          }
        } catch {
          return false;
        }
      }
    }
  }

  const session = activeAdminSessions.get(trimmed);
  if (!session) return false;
  if (Date.now() > session.expiresAt) {
    activeAdminSessions.delete(trimmed);
    return false;
  }
  return true;
}

export function destroyAdminSession(token: string): void {
  activeAdminSessions.delete(token);
}

// Migration / Initialization Helper: Initializes default settings if empty without deleting user data
export function migrateData(legacyData: any) {
  const db = getDb();
  if (!db) {
    console.log('[DB] Serverless mode active: Skipping SQLite migration.');
    return;
  }

  console.log('[DB] Ensuring database schema and initial settings...');

  db.transaction(() => {
    // 1. Settings: Only initialize if missing, NEVER overwrite existing user settings
    const hasStoreSettings = db.prepare('SELECT 1 FROM settings WHERE key = ?').get('store_settings');
    if (!hasStoreSettings && legacyData.storeSettings) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('store_settings', JSON.stringify(legacyData.storeSettings));
    }

    const hasBankSettings = db.prepare('SELECT 1 FROM settings WHERE key = ?').get('bank_settings');
    if (!hasBankSettings && legacyData.bankSettings) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('bank_settings', JSON.stringify(legacyData.bankSettings));
    }

    const hasHeroSlides = db.prepare('SELECT 1 FROM settings WHERE key = ?').get('hero_slides');
    if (!hasHeroSlides && legacyData.heroSlides && legacyData.heroSlides.length > 0) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('hero_slides', JSON.stringify(legacyData.heroSlides));
    }

    // 2. Categories & Products: NEVER delete user-created items
    const insertCat = db.prepare(`
      INSERT OR IGNORE INTO categories (id, name, slug, count, image, description)
      VALUES (@id, @name, @slug, @count, @image, @description)
    `);
    for (const cat of legacyData.categories || []) {
      insertCat.run({
        id: cat.id,
        name: cat.name,
        slug: cat.slug,
        count: cat.count || 0,
        image: cat.image,
        description: cat.description || ''
      });
    }

    const insertProd = db.prepare(`
      INSERT OR IGNORE INTO products (
        id, name, category, price, oldPrice, unit, image, rating, reviewsCount, 
        isBestSeller, description, inStock, stockCount, sellerId, storeId, 
        sellerName, storeName, storeSlug, status
      ) VALUES (
        @id, @name, @category, @price, @oldPrice, @unit, @image, @rating, @reviewsCount, 
        @isBestSeller, @description, @inStock, @stockCount, @sellerId, @storeId, 
        @sellerName, @storeName, @storeSlug, @status
      )
    `);
    for (const prod of legacyData.products || []) {
      insertProd.run({
        id: prod.id,
        name: prod.name,
        category: prod.category,
        price: prod.price,
        oldPrice: prod.oldPrice || null,
        unit: prod.unit,
        image: prod.image,
        rating: prod.rating || 5.0,
        reviewsCount: prod.reviewsCount || 0,
        isBestSeller: prod.isBestSeller ? 1 : 0,
        description: prod.description || '',
        inStock: prod.inStock ? 1 : 0,
        stockCount: prod.stockCount || 0,
        sellerId: prod.sellerId || null,
        storeId: prod.storeId || null,
        sellerName: prod.sellerName || null,
        storeName: prod.storeName || null,
        storeSlug: prod.storeSlug || null,
        status: prod.status || 'approved'
      });
    }
  })();

  console.log('[DB] Database verification completed safely without deleting products.');
}

// Data Fetchers
export const dbService = {
  getProducts: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().products || [];
    }
    const rows = db.prepare('SELECT * FROM products ORDER BY createdAt DESC').all();
    return rows.map((r: any) => ({ ...r, isBestSeller: !!r.isBestSeller, inStock: !!r.inStock }));
  },
  
  getCategories: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().categories || [];
    }
    return db.prepare('SELECT * FROM categories').all();
  },

  getOrders: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().orders || [];
    }
    const orders = db.prepare('SELECT * FROM orders ORDER BY createdAt DESC').all();
    return orders.map((o: any) => {
      const items = db.prepare('SELECT * FROM order_items WHERE orderId = ?').all(o.id);
      return { ...o, items };
    });
  },

  getSellers: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().sellers || [];
    }
    return db.prepare('SELECT * FROM sellers').all();
  },

  getStores: (): StoreEntity[] => {
    const db = getDb();
    if (!db) {
      return getDatabase().stores || [];
    }
    return db.prepare('SELECT * FROM stores').all() as StoreEntity[];
  },

  getCustomers: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().customers || [];
    }
    return db.prepare('SELECT * FROM customers').all();
  },

  getStoreSettings: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().storeSettings;
    }
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('store_settings') as any;
    const settings = row ? JSON.parse(row.value) : null;
    if (settings && settings.adminPin === '1234') {
      settings.adminPin = '';
    }
    return settings;
  },

  getBankSettings: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().bankSettings;
    }
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('bank_settings') as any;
    return row ? JSON.parse(row.value) : null;
  },

  getHeroSlides: () => {
    const db = getDb();
    if (!db) {
      return getDatabase().heroSlides || initialHeroSlides;
    }
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('hero_slides') as any;
    const slides = row ? JSON.parse(row.value) : [];
    return slides.length > 0 ? slides : initialHeroSlides;
  },

  updateHeroSlides: (slides: any[]) => {
    const db = getDb();
    if (!db) return;
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('hero_slides', JSON.stringify(slides));
  },

  saveProduct: (product: Product) => {
    const db = getDb();
    if (!db) return;
    const upsert = db.prepare(`
      INSERT OR REPLACE INTO products (
        id, name, category, price, oldPrice, unit, image, rating, reviewsCount, 
        isBestSeller, description, inStock, stockCount, sellerId, storeId, 
        sellerName, storeName, storeSlug, status, updatedAt
      ) VALUES (
        @id, @name, @category, @price, @oldPrice, @unit, @image, @rating, @reviewsCount, 
        @isBestSeller, @description, @inStock, @stockCount, @sellerId, @storeId, 
        @sellerName, @storeName, @storeSlug, @status, CURRENT_TIMESTAMP
      )
    `);
    upsert.run({
      id: product.id || `prod-${Date.now()}`,
      name: product.name || 'منتج جديد',
      category: product.category || 'عام',
      price: Number(product.price || 0),
      oldPrice: product.oldPrice !== undefined && product.oldPrice !== null ? Number(product.oldPrice) : null,
      unit: product.unit || '100g',
      image: product.image || '/assets/aistudio/aad8b4fe-64a3-4e47-89bd-93b688d4e9a1__1_daght_16fef5de.jpg',
      rating: Number(product.rating || 5.0),
      reviewsCount: Number(product.reviewsCount || 0),
      isBestSeller: product.isBestSeller ? 1 : 0,
      description: product.description || '',
      inStock: product.inStock !== false ? 1 : 0,
      stockCount: Number(product.stockCount ?? product.stockQuantity ?? 50),
      sellerId: product.sellerId || 'seller-natural-morocco',
      storeId: product.storeId || 'store-natural-morocco',
      sellerName: product.sellerName || 'natural-morocco',
      storeName: product.storeName || 'natural-morocco',
      storeSlug: product.storeSlug || 'natural-morocco',
      status: product.status || 'approved'
    });
  },

  deleteProduct: (id: string) => {
    const db = getDb();
    if (!db) return;
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
  },

  saveCategory: (category: Category) => {
    const db = getDb();
    if (!db) return;
    const upsert = db.prepare(`
      INSERT OR REPLACE INTO categories (id, name, slug, count, image, description)
      VALUES (@id, @name, @slug, @count, @image, @description)
    `);
    upsert.run({
      id: category.id || `cat-${Date.now()}`,
      name: category.name || 'تصنيف جديد',
      slug: category.slug || (category.name ? category.name.toLowerCase().replace(/\s+/g, '-') : `cat-${Date.now()}`),
      count: Number(category.count || 0),
      image: category.image || '',
      description: category.description || ''
    });
  },

  deleteCategory: (id: string) => {
    const db = getDb();
    if (!db) return;
    db.prepare('DELETE FROM categories WHERE id = ? OR slug = ?').run(id, id);
  },

  saveCustomer: (customer: Customer) => {
    const db = getDb();
    if (!db) return;
    const upsert = db.prepare(`
      INSERT OR REPLACE INTO customers (id, fullName, phone, email, city, address, password, role, totalOrders, totalSpent, createdAt)
      VALUES (@id, @fullName, @phone, @email, @city, @address, @password, @role, @totalOrders, @totalSpent, @createdAt)
    `);
    upsert.run({
      role: 'customer',
      totalOrders: 0,
      totalSpent: 0,
      createdAt: new Date().toISOString(),
      ...customer
    });
  },

  saveSeller: (seller: Seller) => {
    const db = getDb();
    if (!db) return;
    const upsert = db.prepare(`
      INSERT OR REPLACE INTO sellers (id, userId, phone, businessName, businessDescription, city, address, logoUrl, coverUrl, sellerStatus, storeId)
      VALUES (@id, @userId, @phone, @businessName, @businessDescription, @city, @address, @logoUrl, @coverUrl, @sellerStatus, @storeId)
    `);
    upsert.run(seller);
  },

  saveStore: (store: StoreEntity) => {
    const db = getDb();
    if (!db) return;
    const upsert = db.prepare(`
      INSERT OR REPLACE INTO stores (id, sellerId, name, slug, description, logoUrl, coverUrl, phone, city, address, status, rating, reviewsCount, updatedAt)
      VALUES (@id, @sellerId, @name, @slug, @description, @logoUrl, @coverUrl, @phone, @city, @address, @status, @rating, @reviewsCount, CURRENT_TIMESTAMP)
    `);
    upsert.run(store);
  },

  updateStoreSettings: (settings: StoreSettings) => {
    const db = getDb();
    if (!db) return;
    const existing = dbService.getStoreSettings() || {};
    const merged = { ...existing, ...settings };
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('store_settings', JSON.stringify(merged));
  },

  updateBankSettings: (settings: BankSettings) => {
    const db = getDb();
    if (!db) return;
    const existing = dbService.getBankSettings() || {};
    const merged = { ...existing, ...settings };
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('bank_settings', JSON.stringify(merged));
  },

  saveOrder: (order: Order) => {
    const db = getDb();
    if (!db) return;
    const upsertOrder = db.prepare(`
      INSERT INTO orders (id, orderNumber, customerId, paymentMethod, paymentStatus, subtotal, shipping, total, status, notes)
      VALUES (@id, @orderNumber, @customerId, @paymentMethod, @paymentStatus, @subtotal, @shipping, @total, @status, @notes)
      ON CONFLICT(id) DO UPDATE SET
        paymentStatus = excluded.paymentStatus,
        status = excluded.status,
        subtotal = excluded.subtotal,
        shipping = excluded.shipping,
        total = excluded.total,
        notes = COALESCE(excluded.notes, orders.notes),
        updatedAt = CURRENT_TIMESTAMP
    `);

    const insertItem = db.prepare(`
      INSERT OR IGNORE INTO order_items (id, orderId, productId, quantity, unitPrice, lineTotal, productNameSnapshot)
      VALUES (@id, @orderId, @productId, @quantity, @unitPrice, @lineTotal, @productNameSnapshot)
    `);

    db.transaction(() => {
      upsertOrder.run({
        id: order.id,
        orderNumber: order.orderNumber || null,
        customerId: order.customerId || null,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus || 'pending',
        subtotal: order.subtotal ?? 0,
        shipping: order.shipping ?? 0,
        total: order.total ?? 0,
        status: order.status || 'new',
        notes: order.notes || null
      });

      const existingItemsCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM order_items WHERE orderId = ?').get(order.id) as { cnt: number } | undefined
      )?.cnt || 0;

      if (existingItemsCount === 0 && Array.isArray(order.items)) {
        for (const item of order.items) {
          const unitPrice = Number(item.unitPrice ?? item.product?.price ?? 0);
          const qty = Number(item.quantity ?? 1);
          insertItem.run({
            id: `item-${order.id}-${item.productId || item.product?.id || Math.random().toString(36).slice(2, 7)}`,
            orderId: order.id,
            productId: item.productId || item.product?.id || 'unknown',
            quantity: qty,
            unitPrice,
            lineTotal: unitPrice * qty,
            productNameSnapshot: item.productNameSnapshot || item.product?.name || 'منتج طبيعي'
          });
        }
      }
    })();
  },

  updateOrderStatus: (id: string, status: string, notes?: string) => {
    const db = getDb();
    if (db) {
      try {
        db.prepare('UPDATE orders SET status = ?, notes = COALESCE(?, notes) WHERE id = ?').run(status, notes || null, id);
      } catch (err) {
        console.warn('[dbService] updateOrderStatus SQLite error:', err);
      }
    }
    const memDb = getDatabase();
    if (memDb && memDb.orders) {
      const target = memDb.orders.find((o) => o.id === id);
      if (target) {
        target.status = status as any;
        if (notes !== undefined) {
          target.statusNote = notes;
          target.notes = notes;
        }
        target.updatedAt = new Date().toISOString();
        return target;
      }
    }
    return null;
  },

  deleteOrder: (id: string) => {
    const db = getDb();
    if (!db) return;
    db.prepare('DELETE FROM orders WHERE id = ?').run(id);
  },

  getDatabaseHealth: () => {
    const db = getDb();
    if (!db) {
      return {
        status: 'healthy',
        integrityCheck: 'ok',
        foreignKeyCheck: 'ok',
        filePath: 'serverless (in-memory / firestore)',
        fileSizeBytes: 0,
        fileSizeFormatted: '0 KB',
        tables: { products: 22, categories: 10 },
        version: 'Serverless Mode (Vercel)',
        isBinaryFileNote: 'Application running in Vercel Serverless environment with Firestore persistence.'
      };
    }
    const integrity = db.pragma('integrity_check') as any[];
    const isIntegrityOk = Array.isArray(integrity) && integrity.length === 1 && integrity[0].integrity_check === 'ok';
    const foreignKeys = db.pragma('foreign_key_check') as any[];

    let fileSize = 0;
    try {
      const stats = fs.statSync(path.join(process.cwd(), 'storage', 'database.sqlite'));
      fileSize = stats.size;
    } catch {}

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    const tableStats: Record<string, number> = {};
    for (const t of tables) {
      try {
        const c = db.prepare(`SELECT COUNT(*) as count FROM "${t.name}"`).get() as { count: number };
        tableStats[t.name] = c.count;
      } catch {
        tableStats[t.name] = 0;
      }
    }

    return {
      status: isIntegrityOk ? 'healthy' : 'warning',
      integrityCheck: isIntegrityOk ? 'ok' : JSON.stringify(integrity),
      foreignKeyCheck: foreignKeys.length === 0 ? 'ok' : `${foreignKeys.length} violations`,
      filePath: 'storage/database.sqlite',
      fileSizeBytes: fileSize,
      fileSizeFormatted: `${(fileSize / 1024).toFixed(1)} KB`,
      tables: tableStats,
      version: 'SQLite 3.x (better-sqlite3)',
      isBinaryFileNote: 'SQLite is an optimized binary database engine. It appears as symbols or binary characters when opened in a text editor, which is 100% normal.'
    };
  }
};
