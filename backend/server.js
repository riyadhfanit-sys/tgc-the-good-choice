const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { Pool } = require("pg");

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());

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

async function start() {
  try {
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