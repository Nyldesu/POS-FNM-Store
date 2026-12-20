// Creates apps/api/.env from .env.example with a random JWT secret. Keeps an existing .env.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = path.join(__dirname, '..', 'apps', 'api');
const envPath = path.join(dir, '.env');
let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : fs.readFileSync(path.join(dir, '.env.example'), 'utf8');
const m = /^JWT_SECRET="?([^"\r\n]*)"?/m.exec(text);
if (!m || m[1].length < 32 || m[1].startsWith('change-me')) {
  const secret = crypto.randomBytes(32).toString('hex');
  text = m ? text.replace(m[0], `JWT_SECRET="${secret}"`) : text + `\nJWT_SECRET="${secret}"\n`;
  console.log('Set a new random JWT_SECRET.');
}
fs.writeFileSync(envPath, text);
console.log('Settings file ready: apps/api/.env');
console.log('Node', process.version);
