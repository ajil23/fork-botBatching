const mysql = require("mysql2/promise");
require("dotenv").config();

async function seedTestData() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || "3306"),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });

  console.log("🌱 Seeding test data...");

  // Clear existing data
  await connection.execute('DELETE FROM users WHERE email LIKE "%@test.com"');
  await connection.execute('DELETE FROM batches WHERE name LIKE "Test%"');

  // Insert test users
  const users = [
    [
      "John Expert",
      "john@test.com",
      "Jakarta Pusat",
      50000000,
      "expert",
      "123456789012345678", // Ganti dengan Discord ID test
      null,
    ],
    [
      "Jane Beginner",
      "jane@test.com",
      "Surabaya",
      25000000,
      "beginner",
      "234567890123456789", // Ganti dengan Discord ID test
      null,
    ],
    [
      "Bob Student",
      "bob@test.com",
      "Bandung",
      30000000,
      "beginner",
      "345678901234567890", // Ganti dengan Discord ID test
      null,
    ],
    [
      "Alice Learner",
      "alice@test.com",
      "Yogyakarta",
      20000000,
      "beginner",
      "456789012345678901", // Ganti dengan Discord ID test
      null,
    ],
    [
      "Charlie Pro",
      "charlie@test.com",
      "Medan",
      75000000,
      "expert",
      "567890123456789012", // Ganti dengan Discord ID test
      null,
    ],
  ];

  for (const user of users) {
    await connection.execute(
      "INSERT INTO users (name, email, alamat, modal_awal, level, verification_code, discord_verified, discord_id, current_batch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      user
    );
  }

  // Insert test batches
  const batches = [
    ["Test Batch Waiting", "waiting", 50, 0, "2025-02-01", null],
    ["Test Batch Active", "active", 50, 15, "2025-01-10", null],
    ["Test Batch Full", "full", 30, 30, "2025-01-05", null],
    ["Test Batch Future", "waiting", 40, 0, "2025-04-01", null],
  ];

  for (const batch of batches) {
    await connection.execute(
      "INSERT INTO batches (name, status, max_participants, current_participants, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?)",
      batch
    );
  }

  await connection.end();
}

seedTestData().catch(console.error);
