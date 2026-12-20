// First-time setup of a live database (e.g. Neon): tables, store settings, the first admin and one till.
// No sample data. Run from the project folder:  npm run bootstrap
// It asks for everything it needs. Passwords and PINs are typed here and never shown.
import { count, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import * as path from 'path';
import { Pool } from 'pg';
import * as readline from 'readline';
import { hashSecret, randomKey, sha256 } from '../common/crypto';
import * as s from './schema';

/** Values can also come from BOOTSTRAP_* environment variables (useful for scripted setups). */
function ask(question: string, envKey: string, hidden = false): Promise<string> {
  const preset = process.env[`BOOTSTRAP_${envKey}`];
  if (preset !== undefined) return Promise.resolve(preset.trim());
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      (rl as unknown as { _writeToOutput: (t: string) => void })._writeToOutput = (t: string) => {
        if (t.includes(question)) process.stdout.write(question);
        else if (t !== '\r\n' && t !== '\n') process.stdout.write('*');
      };
    }
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(a.trim());
    });
  });
}

async function askValid(q: string, key: string, test: (v: string) => string | null, hidden = false): Promise<string> {
  for (;;) {
    const v = await ask(q, key, hidden);
    const problem = test(v);
    if (!problem) return v;
    console.log(`  ${problem}`);
    if (process.env[`BOOTSTRAP_${key}`] !== undefined) throw new Error(problem);
  }
}

async function main() {
  console.log('\nPOS store: first-time setup of the live database\n');
  const url = process.env.DATABASE_URL && process.env.BOOTSTRAP_USE_ENV_DB === '1'
    ? process.env.DATABASE_URL
    : await askValid('Neon connection string (starts with postgresql://): ', 'DATABASE_URL',
      (v) => (/^postgres(ql)?:\/\//.test(v) ? null : 'That does not look like a connection string. Copy it from Neon → Connect.'));

  const pool = new Pool({ connectionString: url, max: 2 });
  const db = drizzle(pool, { schema: s });
  try {
    process.stdout.write('Connecting and creating tables... ');
    await migrate(db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    console.log('done.');

    const [{ n }] = await db.select({ n: count() }).from(s.users).where(eq(s.users.role, 'ADMIN'));
    if (n > 0) {
      console.log('\nThis database already has an admin. Nothing else to do: sign in to the back office.');
      return;
    }

    const storeName = await askValid('Store name (shown on receipts): ', 'STORE_NAME', (v) => (v ? null : 'Enter a name.'));
    const name = await askValid('Your name: ', 'ADMIN_NAME', (v) => (v ? null : 'Enter your name.'));
    const email = (await askValid('Your email (for the back office): ', 'ADMIN_EMAIL',
      (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? null : 'Enter a valid email.'))).toLowerCase();
    const password = await askValid('Back-office password (10+ characters, hidden): ', 'ADMIN_PASSWORD',
      (v) => (v.length >= 10 ? null : 'Use at least 10 characters.'), true);
    const again = await ask('Type the password again: ', 'ADMIN_PASSWORD', true);
    if (again !== password) throw new Error('The passwords did not match. Run the setup again.');
    const staffCode = (await askValid('Your staff code for the till (e.g. A001): ', 'STAFF_CODE',
      (v) => (/^[A-Za-z0-9]{2,12}$/.test(v) ? null : 'Use 2–12 letters or digits.'))).toUpperCase();
    const pin = await askValid('Your till PIN (4–6 digits, hidden): ', 'PIN', (v) => (/^\d{4,6}$/.test(v) ? null : 'Use 4–6 digits.'), true);
    const till = (await ask('Name of your first till [Counter 1]: ', 'TILL_NAME')) || 'Counter 1';

    const deviceKey = randomKey();
    await db.transaction(async (tx) => {
      await tx.insert(s.storeSettings).values({ id: 1, storeName }).onConflictDoUpdate({ target: s.storeSettings.id, set: { storeName } });
      await tx.insert(s.loyaltySettings).values({ id: 1 }).onConflictDoNothing();
      const [u] = await tx.insert(s.users).values({
        name, email, staffCode, role: 'ADMIN', passwordHash: await hashSecret(password), pinHash: await hashSecret(pin),
      }).returning({ id: s.users.id });
      await tx.insert(s.devices).values({ name: till, keyHash: sha256(deviceKey) });
      await tx.insert(s.auditLog).values({ userId: u.id, actorKind: 'system', action: 'BOOTSTRAP', details: { storeName, till } });
    });

    console.log(`
Done. Your live database is ready.

  Back office: sign in with ${email} and the password you chose.
               Then turn on two-factor sign-in when it asks.
  Till:        on the till's first screen, enter this device key for "${till}":

      ${deviceKey}

               (Shown only once. Write it down or register another till later in Staff → Tills.)
               Then sign in with staff code ${staffCode} and your PIN.

Next: add products, staff and your GST number in the back office.`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(`\nSetup stopped: ${e.message ?? e}`);
  if (/password authentication|ENOTFOUND|ECONNREFUSED|timeout/i.test(String(e.message))) {
    console.error('Check the connection string: copy it again from Neon → Connect.');
  }
  process.exit(1);
});
