// Checks that PostgreSQL is running and the "pos" user and database exist, with a plain-English reason if not.
const path = require('path');
const api = path.join(__dirname, '..', 'apps', 'api');
const req = (m) => require(require.resolve(m, { paths: [api] }));
req('dotenv').config({ path: path.join(api, '.env') });
const { Client } = req('pg');

const url = process.env.DATABASE_URL;
console.log('Connecting to', url.replace(/:[^:@/]*@/, ':****@'));
const c = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
c.connect()
  .then(() => c.query('select current_user, current_database(), version()'))
  .then((r) => { console.log('Database OK:', r.rows[0].current_user, '/', r.rows[0].current_database); return c.end(); })
  .catch((e) => {
    const why = {
      ECONNREFUSED: 'PostgreSQL is not running on port 5432. Open Windows Services and start the "postgresql" service.',
      '28P01': 'The "pos" user does not exist or its password is not "pos". Run the CREATE USER step in SQL Shell (psql).',
      '3D000': 'The "pos" database does not exist. Run the CREATE DATABASE step in SQL Shell (psql).',
    }[e.code] || 'Could not connect to the database.';
    console.error('DATABASE PROBLEM:', why);
    console.error('Details:', e.code || '', e.message);
    process.exit(1);
  });
