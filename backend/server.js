
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "20kb" }));
app.set("trust proxy", 1);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
});

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : false
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    project: "TGC - The Good Choice",
    version: "2.0"
  });
});

app.get("/api/v1/sectors", (req, res) => {
  res.json([
    { id: "trade", name: "التجارة" },
    { id: "pharmacy", name: "الصيدليات" },
    { id: "services", name: "الخدمات" }
  ]);
});
app.post("/api/v1/listings", authenticateMerchant, async (req, res) => {
  try {
    const { title, sector, price, quantity, city } = req.body || {};

    if (
      typeof title !== "string" ||
      title.trim().length < 2 ||
      !["trade", "pharmacy", "services"].includes(sector) ||
      !Number.isFinite(Number(price)) ||
      Number(price) < 0 ||
      !Number.isInteger(Number(quantity)) ||
      Number(quantity) < 0 ||
      typeof city !== "string" ||
      !city.trim()
    ) {
      return res.status(400).json({
        error: "تحقق من بيانات المنتج"
      });
    }

    const result = await pool.query(
      `INSERT INTO listings
       (merchant_id, title, sector, price, quantity, city)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, title, sector, price, quantity, city`,
      [
        req.merchant.merchantId,
        title.trim(),
        sector,
        Number(price),
        Number(quantity),
        city.trim()
      ]
    );

    return res.status(201).json({
      message: "تمت إضافة المنتج",
      listing: result.rows[0]
    });
  } catch (error) {
    console.error("Create listing error:", error.message);
    return res.status(500).json({
      error: "تعذرت إضافة المنتج حالياً"
    });
  }
});
app.put("/api/v1/listings/:id", authenticateMerchant, async (req, res) => {
  try {
    const { title, price, quantity } = req.body || {};
    const id = Number(req.params.id);

    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      typeof title !== "string" ||
      title.trim().length < 2 ||
      !Number.isFinite(Number(price)) ||
      Number(price) < 0 ||
      !Number.isInteger(Number(quantity)) ||
      Number(quantity) < 0
    ) {
      return res.status(400).json({
        error: "تحقق من بيانات المنتج"
      });
    }

    const result = await pool.query(
      `UPDATE listings
       SET title = $1, price = $2, quantity = $3
       WHERE id = $4 AND merchant_id = $5
       RETURNING id, title, sector, price, quantity, city`,
      [
        title.trim(),
        Number(price),
        Number(quantity),
        id,
        req.merchant.merchantId
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "المنتج غير موجود أو لا تملك صلاحية تعديله"
      });
    }

    return res.json({
      message: "تم تعديل المنتج بنجاح",
      listing: result.rows[0]
    });
  } catch (error) {
    console.error("Update listing error:", error.message);
    return res.status(500).json({
      error: "تعذر تعديل المنتج حالياً"
    });
  }
});
app.delete("/api/v1/listings/:id", authenticateMerchant, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "رقم المنتج غير صحيح" });
    }

    const result = await pool.query(
      `DELETE FROM listings
       WHERE id = $1 AND merchant_id = $2
       RETURNING id`,
      [id, req.merchant.merchantId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "المنتج غير موجود أو لا تملك صلاحية حذفه"
      });
    }

    return res.json({
      message: "تم حذف المنتج بنجاح",
      id: result.rows[0].id
    });
  } catch (error) {
    console.error("Delete listing error:", error.message);
    return res.status(500).json({
      error: "تعذر حذف المنتج حالياً"
    });
  }
});
app.get("/api/v1/merchants/my-listings", authenticateMerchant, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, sector, price, quantity, city
       FROM listings
       WHERE merchant_id = $1
       ORDER BY id DESC`,
      [req.merchant.merchantId]
    );

    return res.json(result.rows);
  } catch (error) {
    console.error("My listings error:", error.message);
    return res.status(500).json({
      error: "تعذر عرض منتجاتك حالياً"
    });
  }
});
app.get("/api/v1/listings", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, title, sector, price, quantity, city FROM listings ORDER BY id DESC LIMIT 100"
    );
    res.json(result.rows);
  } catch (error) {
    console.error("Listings error:", error.message);
    res.status(500).json({ error: "تعذر جلب العروض حالياً" });
  }
});

app.get("/api/v1/db-status", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ database: "connected" });
  } catch (error) {
    res.status(503).json({ database: "not_connected" });
  }
});

function authenticateMerchant(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  if (!token) {
    return res.status(401).json({
      error: "يجب تسجيل الدخول أولاً"
    });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(503).json({
      error: "خدمة الدخول غير مهيأة"
    });
  }

  try {
    req.merchant = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch (error) {
    return res.status(401).json({
      error: "رمز الدخول غير صالح أو انتهت صلاحيته"
    });
  }
}

app.post("/api/v1/merchants/register", authLimiter, async (req, res) => {
  try {
    const body = req.body || {};
console.log("TGC body keys:", Object.keys(body));

const shop_name = body.shop_name;
const email = body.email;
const password = body.password;
const city = body.city;

console.log("TGC registration fields:", {
  bodyIsObject: typeof body === "object" && !Array.isArray(body),
  shopNameType: typeof shop_name,
  emailType: typeof email,
  passwordType: typeof password,
  passwordLength: typeof password === "string" ? password.length : null,
  cityType: typeof city
});

    if (
      typeof shop_name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      shop_name.trim().length < 2 ||
      shop_name.trim().length > 200 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 12 ||
      password.length > 72 ||
      (city !== undefined && city !== null && typeof city !== "string")
    ) {
      return res.status(400).json({
        error: "تحقق من البيانات وكلمة المرور (12 حرفاً على الأقل)"
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({
        error: "خدمة التسجيل غير مهيأة"
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO merchants (shop_name, email, password_hash, city)
       VALUES ($1, $2, $3, $4)
       RETURNING id, shop_name, email, city`,
      [
        shop_name.trim(),
        normalizedEmail,
        passwordHash,
        typeof city === "string" ? city.trim().slice(0, 100) : null
      ]
    );

    const merchant = result.rows[0];

    const token = jwt.sign(
      { merchantId: merchant.id, email: merchant.email },
      process.env.JWT_SECRET,
      { expiresIn: "2h" }
    );

    return res.status(201).json({
      message: "تم إنشاء حساب التاجر",
      merchant,
      token
    });

  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        error: "هذا البريد الإلكتروني مسجل من قبل"
      });
    }

    console.error("Merchant registration:", error.message);
    return res.status(500).json({
      error: "تعذر إنشاء الحساب حالياً"
    });
  }
});

app.post("/api/v1/merchants/login", authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      email.length > 255 ||
      password.length > 72
    ) {
      return res.status(400).json({
        error: "بيانات الدخول غير صحيحة"
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({
        error: "خدمة الدخول غير مهيأة"
      });
    }

    const result = await pool.query(
      `SELECT id, shop_name, email, password_hash, city, is_active
       FROM merchants WHERE email = $1`,
      [email.trim().toLowerCase()]
    );

    const merchant = result.rows[0];

    if (
      !merchant ||
      !merchant.is_active ||
      !(await bcrypt.compare(password, merchant.password_hash))
    ) {
      return res.status(401).json({
        error: "البريد الإلكتروني أو كلمة المرور غير صحيحة"
      });
    }

    const token = jwt.sign(
      { merchantId: merchant.id, email: merchant.email },
      process.env.JWT_SECRET,
      { expiresIn: "2h" }
    );

    return res.json({
      message: "تم تسجيل الدخول",
      merchant: {
        id: merchant.id,
        shop_name: merchant.shop_name,
        email: merchant.email,
        city: merchant.city
      },
      token
    });

  } catch (error) {
    console.error("Merchant login:", error.message);
    return res.status(500).json({
      error: "تعذر تسجيل الدخول حالياً"
    });
  }
});

app.get("/api/v1/merchants/me", authenticateMerchant, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, shop_name, email, city
       FROM merchants
       WHERE id = $1 AND is_active = TRUE`,
      [req.merchant.merchantId]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: "حساب التاجر غير موجود"
      });
    }

    return res.json(result.rows[0]);

  } catch (error) {
    console.error("Merchant profile:", error.message);
    return res.status(500).json({
      error: "تعذر جلب بيانات الحساب"
    });
  }
});

async function start() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS merchants (
        id SERIAL PRIMARY KEY,
        shop_name VARCHAR(200) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        city VARCHAR(100),
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS listings (
        id SERIAL PRIMARY KEY,
        title VARCHAR(200) NOT NULL,
        sector VARCHAR(50) NOT NULL,
        price NUMERIC(12,2),
        quantity INTEGER DEFAULT 0,
        city VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

        await pool.query(`
      ALTER TABLE listings
      ADD COLUMN IF NOT EXISTS merchant_id INTEGER REFERENCES merchants(id)
    `);
        await pool.query(`
      CREATE TABLE IF NOT EXISTS bookings (
        id SERIAL PRIMARY KEY,
        listing_id INTEGER REFERENCES listings(id),
        customer_name VARCHAR(150),
        phone VARCHAR(30),
        booking_time TIMESTAMP,
        status VARCHAR(30) DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log("TGC database tables ready");

    await pool.query(`
      INSERT INTO listings (title, sector, price, quantity, city)
      SELECT 'بطارية سيارة 12V', 'trade', 8500, 5, 'جيجل'
      WHERE NOT EXISTS (
        SELECT 1 FROM listings
        WHERE title = 'بطارية سيارة 12V'
          AND city = 'جيجل'
      )
    `);

  } catch (error) {
    console.error("Database initialization:", error.message);
  }

  const port = process.env.PORT || 3000;

  app.listen(port, "0.0.0.0", () => {
    console.log(`TGC API running on port ${port}`);
  });
}

start();
