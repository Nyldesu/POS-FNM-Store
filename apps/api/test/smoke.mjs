// End-to-end check against a running API with seed data.
// Usage: API=http://localhost:3000/api DEVICE_KEY=... API_LOG=/path/to/api.log node test/smoke.mjs
// API_LOG is the API's console output, where development OTP codes are printed.
import { readFileSync } from 'node:fs';

const API = process.env.API ?? 'http://localhost:3000/api';
const DEVICE = process.env.DEVICE_KEY ?? 'dev-counter-1-key';
let passed = 0;
const failures = [];

async function call(method, path, { token, body, device } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(device ? { 'x-device-key': device } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); }
}
const lastOtp = (phone) => {
  const log = readFileSync(process.env.API_LOG ?? '/tmp/api.log', 'utf8');
  const m = [...log.matchAll(new RegExp(`SMS to \\${phone}: [^\\d]*(\\d{6})`, 'g'))];
  return m.at(-1)?.[1];
};

console.log('Accounts');
let r = await call('POST', '/auth/staff/pin', { body: { staffCode: 'C001', pin: '1111' } });
check('PIN login refused without a registered till', r.status === 401 && r.data.code === 'NO_DEVICE', r.data);
r = await call('POST', '/auth/staff/pin', { body: { staffCode: 'C001', pin: '1111' }, device: DEVICE });
check('cashier signs in with PIN at the till', r.status === 200 && r.data.user.role === 'CASHIER', r.data);
const cashier = r.data.token;
r = await call('POST', '/auth/staff/login', { body: { email: 'admin@example.com', password: 'ChangeMe-Admin1' } });
check('admin signs in to back office with password', r.status === 200 && r.data.token, r.data);
const admin = r.data.token;
r = await call('PUT', '/settings/loyalty', { token: admin, body: { minRedeemPoints: 10 } });
check('admin can change points rules', r.status === 200 && r.data.spendPerPointCents === 1000 && r.data.pointsPerDollarOff === 10, r.data);
r = await call('GET', '/reports/z', { token: cashier });
check('cashier cannot open reports', r.status === 403, r.data);
r = await call('GET', '/staff', { token: cashier });
check('cashier cannot manage staff', r.status === 403, r.data);

console.log('Products');
r = await call('GET', '/products', { token: cashier });
const prods = r.data;
check('cashier sees products with stock, without cost price', Array.isArray(prods) && prods.length >= 10 && prods[0].costCents === undefined && typeof prods[0].stock === 'number', prods[0]);
const kopi = prods.find((p) => p.sku === 'BEV-001');
const tote = prods.find((p) => p.sku === 'MER-001');
const gift = prods.find((p) => p.sku === 'GFT-020');
r = await call('GET', '/products/lookup/8880000000011', { token: cashier });
check('barcode lookup finds the product', r.data.id === kopi.id, r.data);

console.log('Shift');
r = await call('POST', '/sales', { token: cashier, body: { lines: [{ productId: kopi.id, qty: 1 }], payments: [{ method: 'CASH', amountCents: 500 }] } });
check('cannot sell before the shift is opened', r.status === 400 && r.data.code === 'NO_SHIFT', r.data);
r = await call('POST', '/shifts/open', { token: cashier, body: { openingFloatCents: 10000 } });
check('cashier opens a shift with S$100 float', r.status === 201 && r.data.expectedCashCents === 10000, r.data);

console.log('Customer account');
r = await call('POST', '/auth/customer/otp', { body: { phone: '0917 123 4567' } });
check('customer requests a sign-in code', r.status === 200, r.data);
await new Promise((res) => setTimeout(res, 300));
const code = lastOtp('+639171234567');
r = await call('POST', '/auth/customer/verify', { body: { phone: '09171234567', code: code === '000000' ? '111111' : '000000' } });
check('wrong code is refused', r.status === 401, r.data);
r = await call('POST', '/auth/customer/verify', { body: { phone: '+63 917 123 4567', code } });
check('customer signs in with the right code', r.status === 200 && r.data.token, r.data);
const customer = r.data.token;
r = await call('GET', '/me', { token: customer });
check('customer sees 50 points and a QR code', r.data.balance === 50 && r.data.qrCode?.startsWith('MBR.'), r.data);
const qr = r.data.qrCode;
r = await call('GET', '/products', { token: customer });
check('customer cannot use staff endpoints', r.status === 403, r.data);

console.log('Checkout with member, discount and points');
r = await call('GET', '/members/search?q=4567', { token: cashier });
check('cashier finds member by last 4 digits, phone masked', r.data.length === 1 && r.data[0].phone === '•••• 4567', r.data);
const member = r.data[0];
const cart = { lines: [{ productId: tote.id, qty: 2, discount: { type: 'PERCENT', value: 20 } }, { productId: kopi.id, qty: 1 }], memberId: member.id, redeemPoints: 30 };
r = await call('POST', '/sales/quote', { token: cashier, body: cart });
check('quote flags the 20% discount for approval', r.data.approvalRequired?.length === 1, r.data);
// 2 x 15.00 = 30.00 − 20% = 24.00, + 1.80 = 25.80; 30 points = ₱3 off → 22.80
check('quote total is ₱22.80 after ₱3 of points', r.data.totalCents === 2280 && r.data.pointsRedeemed === 30, r.data);
r = await call('POST', '/sales', { token: cashier, body: { ...cart, payments: [{ method: 'CASH', amountCents: 5000 }] } });
check('points cannot be used without verifying the member', r.status === 403 && r.data.code === 'REDEEM_VERIFY', r.data);
r = await call('POST', '/members/scan', { token: cashier, body: { code: qr } });
check('scanning the member QR gives a redeem token', r.status === 200 && r.data.redeemToken, r.data);
const redeemToken = r.data.redeemToken;
r = await call('POST', '/sales', { token: cashier, body: { ...cart, redeemToken, payments: [{ method: 'CASH', amountCents: 5000 }] } });
check('large discount without approval is refused', r.status === 403 && r.data.code === 'APPROVAL_REQUIRED', r.data);
r = await call('POST', '/sales', { token: cashier, body: { ...cart, redeemToken, payments: [{ method: 'CASH', amountCents: 5000 }], approval: { staffCode: 'C001', pin: '1111' } } });
check('a cashier cannot approve', r.status === 403, r.data);
r = await call('POST', '/sales', { token: cashier, body: { ...cart, redeemToken, payments: [{ method: 'CASH', amountCents: 5000 }], approval: { staffCode: 'M001', pin: '2222' } } });
check('sale completes with manager approval', r.status === 201 && r.data.receiptNo, r.data);
const sale1 = r.data;
check('change of S$27.20 recorded', sale1.payments?.[0]?.changeCents === 2720, sale1.payments);
// No tax by default; ₱22.80 at 1 point per ₱10 → 2 points
check('no tax and points earned are correct', sale1.taxCents === 0 && sale1.pointsEarned === 2, { tax: sale1.taxCents, pts: sale1.pointsEarned });
check('member balance is 50 − 30 + 2 = 22', sale1.member?.balance === 22, sale1.member);

console.log('Split payment and stock');
r = await call('POST', '/sales', { token: cashier, body: { lines: [{ productId: gift.id, qty: 1 }, { productId: kopi.id, qty: 2 }], payments: [{ method: 'GCASH', amountCents: 2000, reference: '1234567890' }, { method: 'CASH', amountCents: 400 }] } });
check('split GCash + cash sale', r.status === 201 && r.data.totalCents === 2360 && r.data.payments.length === 2, r.data);
const sale2 = r.data;
check('no tax on the receipt', sale2.taxCents === 0, sale2.taxCents);
r = await call('POST', '/sales', { token: cashier, body: { lines: [{ productId: kopi.id, qty: 1 }], payments: [{ method: 'PAYNOW', amountCents: 180 }] } });
check('old Singapore payment methods are no longer accepted', r.status === 400, r.data);
r = await call('POST', '/members', { token: cashier, body: { name: 'Test', phone: '9123 4567' } });
check('an 8-digit number is not taken as a mobile', r.status === 400, r.data);
r = await call('POST', '/members', { token: cashier, body: { name: 'Maria Santos', phone: '0918-765-4321' } });
check('a Philippine mobile is saved as +63', r.status === 201 && r.data.phone === '•••• 4321', r.data);
r = await call('POST', '/sales', { token: cashier, body: { lines: [{ productId: kopi.id, qty: 1 }], payments: [{ method: 'CARD', amountCents: 999 }] } });
check('overpaying by card is refused', r.status === 400 && r.data.code === 'PAYMENT', r.data);
r = await call('GET', '/products/lookup/BEV-001', { token: cashier });
check('stock went down by 3 kopi', r.data.stock === kopi.stock - 3, { before: kopi.stock, after: r.data.stock });

console.log('Refunds');
const toteLine = sale1.lines.find((l) => l.productId === tote.id);
r = await call('POST', `/sales/${sale1.id}/refunds`, { token: cashier, body: { lines: [{ saleLineId: toteLine.id, qty: 1 }], method: 'CASH', reason: 'Damaged' } });
check('refund without approval is refused', r.status === 403 && r.data.code === 'APPROVAL_REQUIRED', r.data);
r = await call('POST', `/sales/${sale1.id}/refunds`, { token: cashier, body: { lines: [{ saleLineId: toteLine.id, qty: 1 }], method: 'CASH', reason: 'Damaged', approval: { staffCode: 'M001', pin: '2222' } } });
check('partial refund with approval', r.status === 201 && r.data.status === 'PARTIALLY_REFUNDED', r.data);
const ref = r.data.refunds[0];
check('points reversed and restored proportionally', ref.pointsReversed > 0 && ref.pointsRestored > 0, ref);
check('member balance updated after refund', r.data.member.balance === 22 - ref.pointsReversed + ref.pointsRestored, { bal: r.data.member.balance, ref });
r = await call('POST', `/sales/${sale1.id}/refunds`, { token: cashier, body: { lines: [{ saleLineId: toteLine.id, qty: 5 }], method: 'CASH', reason: 'Too many', approval: { staffCode: 'M001', pin: '2222' } } });
check('cannot refund more than was bought', r.status === 400 && r.data.code === 'QTY', r.data);
r = await call('POST', `/sales/${sale1.id}/refunds`, { token: cashier, body: { lines: sale1.lines.map((l) => ({ saleLineId: l.id, qty: l.productId === tote.id ? 1 : l.qty })), method: 'CASH', reason: 'Changed mind', approval: { staffCode: 'M001', pin: '2222' } } });
const totalRefunded = r.data.refunds?.reduce((a, x) => a + x.amountCents, 0);
check('full refund returns exactly what was paid', r.data.status === 'REFUNDED' && totalRefunded === sale1.totalCents, { status: r.data.status, totalRefunded });
check('member back to 50 points after full refund', r.data.member?.balance === 50, r.data.member);

console.log('Cash drawer');
r = await call('POST', '/shifts/cash', { token: cashier, body: { type: 'NO_SALE', reason: 'Change for customer' } });
check('opening the drawer with no sale needs approval', r.status === 403, r.data);
r = await call('POST', '/shifts/cash', { token: cashier, body: { type: 'NO_SALE', reason: 'Change for customer', approval: { staffCode: 'M001', pin: '2222' } } });
check('no-sale drawer open with approval', r.status === 201 && r.data.noSaleOpens === 1, r.data);
r = await call('POST', '/shifts/cash', { token: cashier, body: { type: 'CASH_OUT', amountCents: 2000, reason: 'Petty cash: milk' } });
check('cash out recorded', r.status === 201 && r.data.cashOutCents === 2000, r.data);
// 100 float + 22.80 + 3.60 cash − 22.80 refunded − 20 out = 83.60
check('expected cash is S$83.60', r.data.expectedCashCents === 8360, r.data);
r = await call('POST', '/shifts/close', { token: cashier, body: { countedCashCents: 8300 } });
check('closing shows a S$0.60 shortfall', r.status === 200 && r.data.differenceCents === -60, r.data);

console.log('Reports');
r = await call('GET', '/reports/z', { token: admin });
check('Z report nets sales and refunds', r.status === 200 && r.data.transactions === 2 && r.data.netSalesCents === sale2.totalCents, r.data);
r = await call('GET', '/reports/members', { token: admin });
check('members report shows outstanding points value', r.data.outstandingPoints === 50 && r.data.outstandingValueCents === 500, r.data);
r = await call('GET', '/reports/products', { token: admin });
check('best sellers report', r.status === 200 && r.data.products.length > 0, r.data);
r = await call('GET', '/reports/sales.csv', { token: admin });
check('CSV export', typeof r.data === 'string' && r.data.startsWith('Receipt,') && r.data.trim().split('\n').length === 3, r.data);
const csvRow = r.data.split('\n').find((l) => l.startsWith(sale1.receiptNo)) ?? '';
check('CSV shows the payment method and refunded amount', csvRow.includes('CASH 22.8') && csvRow.includes(',22.80,'), csvRow);
r = await call('GET', '/members?q=M00000001', { token: admin });
check('members list shows real points and total spend', r.data[0]?.balance === 50 && r.data[0]?.totalSpendCents === sale1.totalCents, r.data[0]);
r = await call('GET', '/audit', { token: admin });
const actions = new Set(r.data.map((a) => a.action));
check('audit log has approvals, refunds and drawer opens', ['SALE_APPROVED', 'REFUND', 'DRAWER_OPENED_NO_SALE', 'SHIFT_CLOSED'].every((a) => actions.has(a)), [...actions]);

console.log('Customer self-service');
r = await call('GET', '/me/receipts', { token: customer });
check('customer sees their receipt', r.data.length === 1 && r.data[0].receiptNo === sale1.receiptNo, r.data);
r = await call('GET', `/me/receipts/${sale2.id}`, { token: customer });
check("customer cannot open someone else's receipt", r.status === 404, r.data);
r = await call('GET', '/me/export', { token: customer });
check('customer can export their data', r.data.profile?.memberNo === 'M00000001' && r.data.points.length >= 4, r.data);

console.log('Admin');
r = await call('POST', '/members/' + member.id + '/adjust', { token: admin, body: { points: -1000, reason: 'Test' } });
check('points adjustment cannot go below zero', r.status === 400, r.data);
r = await call('POST', '/staff', { token: admin, body: { name: 'New Hire', staffCode: 'C002', role: 'CASHIER', pin: '4321' } });
check('admin creates a cashier', r.status === 201 && r.data.staffCode === 'C002', r.data);
for (let i = 0; i < 5; i++) await call('POST', '/auth/staff/pin', { body: { staffCode: 'C002', pin: '0000' }, device: DEVICE });
r = await call('POST', '/auth/staff/pin', { body: { staffCode: 'C002', pin: '4321' }, device: DEVICE });
check('account locks after 5 wrong PINs', r.status === 401 && r.data.code === 'LOCKED', r.data);
r = await call('POST', '/devices', { token: admin, body: { name: 'Counter 2' } });
check('admin registers a new till and gets its key', r.status === 201 && r.data.deviceKey, r.data);
const till2 = r.data;
r = await call('GET', `/devices/${till2.id}/key`, { token: admin });
check('admin can view a till key again', r.status === 200 && r.data.deviceKey === till2.deviceKey, r.data);
r = await call('GET', `/devices/${till2.id}/key`, { token: cashier });
check('a cashier cannot view till keys', r.status === 403, r.data);
r = await call('POST', `/devices/${till2.id}/new-key`, { token: admin });
const till2Key = r.data.deviceKey;
check('admin can replace a till key', r.status === 200 && till2Key && till2Key !== till2.deviceKey, r.data);
r = await call('POST', '/auth/staff/pin', { body: { staffCode: 'C001', pin: '1111' }, device: till2.deviceKey });
check('the old key stops working', r.status === 401 && r.data.code === 'NO_DEVICE', r.data);
r = await call('POST', '/auth/staff/pin', { body: { staffCode: 'C001', pin: '1111' }, device: till2Key });
check('the new key works', r.status === 200, r.data);
const cashier2 = r.data.token;
await call('POST', '/shifts/open', { token: cashier2, body: { openingFloatCents: 0 } });
r = await call('DELETE', `/devices/${till2.id}`, { token: admin });
check('a till with an open shift cannot be deleted', r.status === 400 && r.data.code === 'SHIFT_OPEN', r.data);
await call('POST', '/shifts/close', { token: cashier2, body: { countedCashCents: 0 } });
r = await call('DELETE', `/devices/${till2.id}`, { token: admin });
check('a till can be deleted once its shift is closed', r.status === 200, r.data);
const shiftsBefore = (await call('GET', '/shifts', { token: admin })).data.length;
const counter1 = (await call('GET', '/devices', { token: admin })).data.find((d) => d.name === 'Counter 1');
r = await call('DELETE', `/devices/${counter1.id}`, { token: admin });
const shiftsAfter = (await call('GET', '/shifts', { token: admin })).data.length;
check('deleting a till keeps its shift history', r.status === 200 && shiftsAfter === shiftsBefore && shiftsAfter >= 2, { shiftsBefore, shiftsAfter });
r = await call('POST', '/auth/staff/pin', { body: { staffCode: 'C001', pin: '1111' }, device: DEVICE });
check('a deleted till can no longer sign in', r.status === 401 && r.data.code === 'NO_DEVICE', r.data);

console.log('Points expiry');
if (process.env.PSQL) {
  const { execSync } = await import('node:child_process');
  execSync(`${process.env.PSQL} -c "update points_ledger set expires_at = now() - interval '1 day' where points > 0 and member_id = '${member.id}'"`);
  execSync(`${process.env.PSQL} -c "insert into devices (name, key_hash) values ('Old till', 'legacy-hash')"`);
  const old = (await call('GET', '/devices', { token: admin })).data.find((d) => d.name === 'Old till');
  r = await call('GET', `/devices/${old.id}/key`, { token: admin });
  check('an older till without a viewable key explains what to do', old.keyViewable === false && r.status === 400 && r.data.code === 'KEY_NOT_VIEWABLE', r.data);
  r = await call('POST', '/members/jobs/expire-points', { token: admin });
  check('expiry job expires unused points', r.status === 201 && r.data.points === 50, r.data);
  r = await call('GET', '/me', { token: customer });
  check('customer balance is 0 after expiry', r.data.balance === 0, r.data);
} else console.log('  (skipped: set PSQL to run)');

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:', failures); process.exit(1); }
