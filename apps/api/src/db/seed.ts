// Sample data for development: npm run db:seed
// Creates staff, one till, products with stock, and a member. Skips if staff already exist.
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { encryptSecret, hashSecret, randomKey, sha256 } from '../common/crypto';
import * as s from './schema';

const products: [string, string, string, number, number, string, number, boolean?][] = [
  // name, sku, barcode, price, cost, category, stock, earnsPoints
  ['Kopi O', 'BEV-001', '8880000000011', 180, 40, 'Drinks', 200],
  ['Teh Tarik', 'BEV-002', '8880000000028', 220, 50, 'Drinks', 200],
  ['Mineral Water 600ml', 'BEV-003', '8880000000035', 120, 35, 'Drinks', 120],
  ['Iced Lemon Tea', 'BEV-004', '8880000000042', 250, 70, 'Drinks', 80],
  ['Kaya Toast Set', 'FOD-001', '8880000000059', 550, 160, 'Food', 50],
  ['Curry Puff', 'FOD-002', '8880000000066', 180, 60, 'Food', 40],
  ['Nasi Lemak', 'FOD-003', '8880000000073', 450, 150, 'Food', 30],
  ['Pineapple Tart (box)', 'FOD-004', '8880000000080', 1280, 600, 'Food', 4],
  ['Notebook A5', 'STA-001', '8880000000097', 390, 120, 'Stationery', 60],
  ['Gel Pen (black)', 'STA-002', '8880000000103', 150, 40, 'Stationery', 150],
  ['Tote Bag', 'MER-001', '8880000000110', 1500, 450, 'Merchandise', 25],
  ['Enamel Mug', 'MER-002', '8880000000127', 1890, 700, 'Merchandise', 12],
  ['Gift Card $20', 'GFT-020', '8880000000134', 2000, 2000, 'Gift cards', 0, false],
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema: s });
  const existing = await db.select({ id: s.users.id }).from(s.users).limit(1);
  if (existing.length) {
    console.log('Staff already exist: seed skipped.');
    await pool.end();
    return;
  }

  await db.insert(s.storeSettings).values({
    id: 1, storeName: 'Tindahan ni Aling Nena (sample)', address: '123 Sample St., Brgy. Sample, Quezon City', phone: '0917 000 0000',
  }).onConflictDoNothing();
  await db.insert(s.loyaltySettings).values({ id: 1 }).onConflictDoNothing();

  const [admin] = await db.insert(s.users).values([
    { name: 'Alex Admin', staffCode: 'A001', role: 'ADMIN', email: 'admin@example.com', passwordHash: await hashSecret('ChangeMe-Admin1'), pinHash: await hashSecret('1234') },
    { name: 'Mei Manager', staffCode: 'M001', role: 'MANAGER', email: 'manager@example.com', passwordHash: await hashSecret('ChangeMe-Manager1'), pinHash: await hashSecret('2222') },
    { name: 'Chris Cashier', staffCode: 'C001', role: 'CASHIER', pinHash: await hashSecret('1111') },
  ]).returning();

  const deviceKey = process.env.SEED_DEVICE_KEY ?? randomKey();
  await db.insert(s.devices).values({ name: 'Counter 1', keyHash: sha256(deviceKey), keyCipher: encryptSecret(deviceKey) });

  const catNames = [...new Set(products.map((p) => p[5]))];
  const cats = await db.insert(s.categories).values(catNames.map((name, i) => ({ name, sortOrder: i }))).returning();
  const catId = new Map(cats.map((c) => [c.name, c.id]));
  for (const [name, sku, barcode, priceCents, costCents, cat, stock, earnsPoints] of products) {
    const isGiftCard = cat === 'Gift cards';
    const [p] = await db.insert(s.products).values({
      name, sku, barcode, priceCents, costCents, categoryId: catId.get(cat), earnsPoints: earnsPoints ?? true,
      taxable: !isGiftCard, trackStock: !isGiftCard,
    }).returning();
    if (stock) await db.insert(s.stockMovements).values({ productId: p.id, qty: stock, reason: 'RECEIVED', note: 'Opening stock', userId: admin.id });
  }

  const [m] = await db.insert(s.members).values({
    memberNo: 'M00000001', name: 'Juan Dela Cruz (sample)', phone: '+639171234567', email: 'juan@example.com', birthday: '1990-06-15',
    marketingConsent: true, consentAt: new Date(),
  }).returning();
  const exp = new Date();
  exp.setMonth(exp.getMonth() + 12);
  await db.insert(s.pointsLedger).values({ memberId: m.id, type: 'BONUS', points: 50, reason: 'Welcome bonus', expiresAt: exp });

  console.log(`
Seeded sample data.
  Back office (admin):   admin@example.com / ChangeMe-Admin1
  Back office (manager): manager@example.com / ChangeMe-Manager1
  Till PINs:             A001 / 1234 (admin), M001 / 2222 (manager), C001 / 1111 (cashier)
  Till "Counter 1" device key: ${deviceKey}
  Sample member:         0917 123 4567 (50 points)
Change these before real use.`);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
