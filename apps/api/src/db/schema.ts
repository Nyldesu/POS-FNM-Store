// POS store database schema (PostgreSQL, Drizzle ORM).
// Money is stored as integer cents. Stock and points are ledgers: balances are sums of movements.
import {
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, date, jsonb, serial, index,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();

// ---------- Accounts ----------

export const roleEnum = pgEnum('role', ['CASHIER', 'MANAGER', 'ADMIN']);

export const users = pgTable('users', {
  id: id(),
  name: text('name').notNull(),
  staffCode: text('staff_code').notNull().unique(), // typed at the till with the PIN
  email: text('email').unique(), // managers and admins sign in to the back office with this
  passwordHash: text('password_hash'),
  pinHash: text('pin_hash').notNull(),
  role: roleEnum('role').notNull().default('CASHIER'),
  totpSecret: text('totp_secret'),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  active: boolean('active').notNull().default(true),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: ts('locked_until'),
  createdAt: createdAt(),
});

export const devices = pgTable('devices', {
  id: id(),
  name: text('name').notNull(),
  keyHash: text('key_hash').notNull().unique(), // sha256 of the key, used to recognise the till
  keyCipher: text('key_cipher'), // the key, encrypted with the server secret, so admins can view it again
  active: boolean('active').notNull().default(true),
  lastSeenAt: ts('last_seen_at'),
  createdAt: createdAt(),
});

export const clockEntries = pgTable('clock_entries', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id),
  clockIn: ts('clock_in').notNull().defaultNow(),
  clockOut: ts('clock_out'),
});

// ---------- Settings (single rows, id = 1) ----------

export const storeSettings = pgTable('store_settings', {
  id: integer('id').primaryKey().default(1),
  storeName: text('store_name').notNull().default('My Store'),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  gstRegNo: text('gst_reg_no').notNull().default(''), // optional tax ID shown on receipts
  gstRateBps: integer('gst_rate_bps').notNull().default(0), // tax rate in basis points (1200 = 12%). 0 = no tax shown
  pricesIncludeGst: boolean('prices_include_gst').notNull().default(true),
  receiptFooter: text('receipt_footer').notNull().default('Thank you for shopping with us!'),
  discountApprovalPercent: integer('discount_approval_percent').notNull().default(10),
  idleLockSeconds: integer('idle_lock_seconds').notNull().default(120),
});

export const loyaltySettings = pgTable('loyalty_settings', {
  id: integer('id').primaryKey().default(1),
  enabled: boolean('enabled').notNull().default(true),
  pointsPerDollar: integer('points_per_dollar').notNull().default(1), // no longer used: see spendPerPointCents
  spendPerPointCents: integer('spend_per_point_cents').notNull().default(1000), // spend ₱10 to earn 1 point
  pointsPerDollarOff: integer('points_per_dollar_off').notNull().default(10), // points for ₱1 off
  minRedeemPoints: integer('min_redeem_points').notNull().default(50),
  maxRedeemPercent: integer('max_redeem_percent').notNull().default(50),
  expiryMonths: integer('expiry_months').notNull().default(12),
  birthdayMultiplier: integer('birthday_multiplier').notNull().default(2), // in birthday month
  reminderDaysBefore: integer('reminder_days_before').notNull().default(30),
});

// ---------- Catalog & inventory ----------

export const categories = pgTable('categories', {
  id: id(),
  name: text('name').notNull().unique(),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const products = pgTable('products', {
  id: id(),
  name: text('name').notNull(),
  sku: text('sku').notNull().unique(),
  barcode: text('barcode').unique(),
  priceCents: integer('price_cents').notNull(),
  costCents: integer('cost_cents').notNull().default(0),
  categoryId: uuid('category_id').references(() => categories.id),
  taxable: boolean('taxable').notNull().default(true),
  earnsPoints: boolean('earns_points').notNull().default(true),
  trackStock: boolean('track_stock').notNull().default(true),
  lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const stockReasonEnum = pgEnum('stock_reason', ['SALE', 'REFUND', 'RECEIVED', 'DAMAGED', 'COUNT', 'ADJUSTMENT']);

export const stockMovements = pgTable('stock_movements', {
  id: id(),
  productId: uuid('product_id').notNull().references(() => products.id),
  qty: integer('qty').notNull(), // + in, - out
  reason: stockReasonEnum('reason').notNull(),
  note: text('note'),
  saleId: uuid('sale_id'),
  userId: uuid('user_id'),
  createdAt: createdAt(),
}, (t) => [index('stock_movements_product_idx').on(t.productId)]);

// ---------- Members & points ----------

export const members = pgTable('members', {
  id: id(),
  memberNo: text('member_no').notNull().unique(),
  name: text('name').notNull(),
  phone: text('phone').unique(), // E.164, e.g. +6591234567. Null once anonymised.
  email: text('email'),
  birthday: date('birthday'),
  marketingConsent: boolean('marketing_consent').notNull().default(false),
  consentAt: ts('consent_at'),
  active: boolean('active').notNull().default(true),
  mergedIntoId: uuid('merged_into_id'),
  deletionRequestedAt: ts('deletion_requested_at'),
  createdAt: createdAt(),
});

export const pointsTypeEnum = pgEnum('points_type', [
  'EARN', 'BONUS', 'REDEEM',
  'REFUND_REVERSE', // points earned on a refunded sale taken back
  'REFUND_RESTORE', // points spent on a refunded sale given back
  'ADJUST', 'EXPIRE', 'MERGE',
]);

export const pointsLedger = pgTable('points_ledger', {
  id: id(),
  memberId: uuid('member_id').notNull().references(() => members.id),
  type: pointsTypeEnum('type').notNull(),
  points: integer('points').notNull(), // + credit, - debit
  saleId: uuid('sale_id'),
  refundId: uuid('refund_id'),
  reason: text('reason'),
  userId: uuid('user_id'),
  expiresAt: ts('expires_at'), // set on credits
  createdAt: createdAt(),
}, (t) => [index('points_ledger_member_idx').on(t.memberId)]);

export const customerOtps = pgTable('customer_otps', {
  id: id(),
  phone: text('phone').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
}, (t) => [index('customer_otps_phone_idx').on(t.phone)]);

// ---------- Sales ----------

export const saleStatusEnum = pgEnum('sale_status', ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED']);
// PAYNOW and NETS_QR are kept so older records stay readable; the till no longer offers them.
export const paymentMethodEnum = pgEnum('payment_method', ['CASH', 'CARD', 'PAYNOW', 'NETS_QR', 'OTHER', 'GCASH', 'MAYA', 'QRPH']);

export const sales = pgTable('sales', {
  id: id(),
  number: serial('number').notNull().unique(),
  receiptNo: text('receipt_no').notNull().unique(),
  status: saleStatusEnum('status').notNull().default('COMPLETED'),
  userId: uuid('user_id').notNull().references(() => users.id),
  approvedById: uuid('approved_by_id').references(() => users.id),
  shiftId: uuid('shift_id'),
  memberId: uuid('member_id').references(() => members.id),
  subtotalCents: integer('subtotal_cents').notNull(), // before any discount
  discountCents: integer('discount_cents').notNull(), // line + order discounts
  pointsDiscountCents: integer('points_discount_cents').notNull().default(0),
  taxCents: integer('tax_cents').notNull(),
  totalCents: integer('total_cents').notNull(), // amount paid
  pointsEarned: integer('points_earned').notNull().default(0),
  pointsRedeemed: integer('points_redeemed').notNull().default(0),
  note: text('note'),
  createdAt: createdAt(),
}, (t) => [index('sales_created_idx').on(t.createdAt)]);

export const saleLines = pgTable('sale_lines', {
  id: id(),
  saleId: uuid('sale_id').notNull().references(() => sales.id, { onDelete: 'cascade' }),
  productId: uuid('product_id').notNull().references(() => products.id),
  name: text('name').notNull(),
  qty: integer('qty').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  discountCents: integer('discount_cents').notNull(), // line discount + share of order discount
  pointsDiscountCents: integer('points_discount_cents').notNull().default(0),
  lineTotalCents: integer('line_total_cents').notNull(), // paid for this line
  taxCents: integer('tax_cents').notNull(),
  earnableCents: integer('earnable_cents').notNull().default(0), // pre-GST amount that earned points
  refundedQty: integer('refunded_qty').notNull().default(0),
}, (t) => [index('sale_lines_sale_idx').on(t.saleId)]);

export const payments = pgTable('payments', {
  id: id(),
  saleId: uuid('sale_id').notNull().references(() => sales.id, { onDelete: 'cascade' }),
  method: paymentMethodEnum('method').notNull(),
  amountCents: integer('amount_cents').notNull(), // applied to the sale, after change
  tenderedCents: integer('tendered_cents'),
  changeCents: integer('change_cents'),
  reference: text('reference'),
}, (t) => [index('payments_sale_idx').on(t.saleId)]);

export const refunds = pgTable('refunds', {
  id: id(),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  approvedById: uuid('approved_by_id').references(() => users.id),
  shiftId: uuid('shift_id'),
  reason: text('reason').notNull(),
  method: paymentMethodEnum('method').notNull(),
  amountCents: integer('amount_cents').notNull(),
  pointsReversed: integer('points_reversed').notNull().default(0),
  pointsRestored: integer('points_restored').notNull().default(0),
  createdAt: createdAt(),
});

export const refundLines = pgTable('refund_lines', {
  id: id(),
  refundId: uuid('refund_id').notNull().references(() => refunds.id, { onDelete: 'cascade' }),
  saleLineId: uuid('sale_line_id').notNull().references(() => saleLines.id),
  qty: integer('qty').notNull(),
  amountCents: integer('amount_cents').notNull(),
  taxCents: integer('tax_cents').notNull().default(0),
});

export const parkedSales = pgTable('parked_sales', {
  id: id(),
  label: text('label').notNull(),
  userId: uuid('user_id').notNull(),
  cart: jsonb('cart').notNull(),
  createdAt: createdAt(),
});

// ---------- Cash & shifts ----------

export const shifts = pgTable('shifts', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }), // kept when a till is deleted
  openingFloatCents: integer('opening_float_cents').notNull(),
  expectedCashCents: integer('expected_cash_cents'),
  countedCashCents: integer('counted_cash_cents'),
  openedAt: ts('opened_at').notNull().defaultNow(),
  closedAt: ts('closed_at'),
});

export const cashMovementTypeEnum = pgEnum('cash_movement_type', ['CASH_IN', 'CASH_OUT', 'NO_SALE']);

export const cashMovements = pgTable('cash_movements', {
  id: id(),
  shiftId: uuid('shift_id').notNull().references(() => shifts.id),
  type: cashMovementTypeEnum('type').notNull(),
  amountCents: integer('amount_cents').notNull().default(0),
  reason: text('reason').notNull(),
  userId: uuid('user_id').notNull(),
  approvedById: uuid('approved_by_id'),
  createdAt: createdAt(),
});

// ---------- Audit ----------

export const auditLog = pgTable('audit_log', {
  id: id(),
  userId: uuid('user_id'), // staff who did it (the approver for approved actions)
  actorKind: text('actor_kind').notNull().default('staff'), // staff | customer | system
  action: text('action').notNull(),
  entity: text('entity'),
  entityId: text('entity_id'),
  details: jsonb('details'),
  createdAt: createdAt(),
}, (t) => [index('audit_created_idx').on(t.createdAt)]);
