/**
 * Pure pricing engine: discounts, GST and points for one sale. All amounts are integer cents.
 * The server always recalculates with this; the till uses the result only for display.
 */

export interface Discount { type: 'PERCENT' | 'AMOUNT'; value: number } // AMOUNT in cents

export interface PricingLineInput {
  productId: string;
  name: string;
  qty: number;
  unitPriceCents: number;
  taxable: boolean;
  earnsPoints: boolean;
  discount?: Discount;
}

export interface PricingInput {
  lines: PricingLineInput[];
  orderDiscount?: Discount;
  gstRateBps: number; // 900 = 9%
  pricesIncludeGst: boolean;
  loyalty?: {
    spendPerPointCents: number; // e.g. 1000: every ₱10 earns 1 point
    pointsPerDollarOff: number;
    maxRedeemPercent: number;
    multiplier: number; // e.g. 2 in the member's birthday month
  };
  redeemPoints?: number;
}

export interface PricedLine extends PricingLineInput {
  grossCents: number;
  lineDiscountCents: number;
  orderDiscountCents: number;
  pointsDiscountCents: number;
  lineTotalCents: number;
  taxCents: number;
  earnableCents: number;
  discountPercent: number; // this line's own discount, for approval checks
}

export interface PricingResult {
  lines: PricedLine[];
  subtotalCents: number;
  discountCents: number;
  pointsDiscountCents: number;
  pointsRedeemed: number;
  taxCents: number;
  totalCents: number;
  pointsEarned: number; // base
  pointsBonus: number; // from the multiplier
  maxDiscountPercent: number; // largest line or order discount, for approval checks
}

/** Splits `amount` across `weights` in proportion, in whole cents, never more than each weight. */
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (amount <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (amount * w) / total);
  const shares = exact.map(Math.floor);
  let rest = amount - shares.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    if (shares[i] < weights[i]) {
      shares[i]++;
      rest--;
    }
  }
  return shares;
}

const discountAmount = (base: number, d?: Discount) => {
  if (!d || d.value <= 0) return 0;
  const raw = d.type === 'PERCENT' ? Math.round((base * Math.min(d.value, 100)) / 100) : Math.round(d.value);
  return Math.min(raw, base);
};

/** GST contained in a GST-inclusive amount. */
const gstIn = (amount: number, bps: number) => Math.round((amount * bps) / (10_000 + bps));

export function priceSale(input: PricingInput): PricingResult {
  const { gstRateBps: bps } = input;

  // 1. Line discounts
  const step1 = input.lines.map((l) => {
    const grossCents = l.unitPriceCents * l.qty;
    const lineDiscountCents = discountAmount(grossCents, l.discount);
    return { ...l, grossCents, lineDiscountCents, afterLine: grossCents - lineDiscountCents };
  });

  // 2. Order discount, spread across lines in proportion
  const afterLineTotal = step1.reduce((a, l) => a + l.afterLine, 0);
  const orderDiscount = discountAmount(afterLineTotal, input.orderDiscount);
  const orderShares = allocate(orderDiscount, step1.map((l) => l.afterLine));

  // 3. Amount payable per line before points (adds GST when prices exclude it)
  const step3 = step1.map((l, i) => {
    const net = l.afterLine - orderShares[i];
    const tax = !l.taxable ? 0 : input.pricesIncludeGst ? gstIn(net, bps) : Math.round((net * bps) / 10_000);
    const payable = input.pricesIncludeGst ? net : net + tax;
    return { ...l, orderDiscountCents: orderShares[i], payable, tax };
  });
  const payableTotal = step3.reduce((a, l) => a + l.payable, 0);

  // 4. Points redemption, capped at a share of the bill
  let pointsDiscountCents = 0;
  let pointsRedeemed = 0;
  if (input.loyalty && input.redeemPoints && input.redeemPoints > 0) {
    const { pointsPerDollarOff, maxRedeemPercent } = input.loyalty;
    const requested = Math.floor((input.redeemPoints * 100) / pointsPerDollarOff);
    const cap = Math.floor((payableTotal * maxRedeemPercent) / 100);
    pointsDiscountCents = Math.min(requested, cap);
    pointsRedeemed = Math.ceil((pointsDiscountCents * pointsPerDollarOff) / 100);
  }
  const pointShares = allocate(pointsDiscountCents, step3.map((l) => l.payable));

  // 5. Final lines: GST is worked out again on what is actually paid
  const lines: PricedLine[] = step3.map((l, i) => {
    const lineTotalCents = l.payable - pointShares[i];
    const taxCents = !l.taxable ? 0 : pointShares[i] === 0 ? l.tax : gstIn(lineTotalCents, bps);
    return {
      productId: l.productId, name: l.name, qty: l.qty, unitPriceCents: l.unitPriceCents,
      taxable: l.taxable, earnsPoints: l.earnsPoints, discount: l.discount,
      grossCents: l.grossCents,
      lineDiscountCents: l.lineDiscountCents,
      orderDiscountCents: l.orderDiscountCents,
      pointsDiscountCents: pointShares[i],
      lineTotalCents,
      taxCents,
      // Points are earned on what was paid, before GST, not on the part paid with points
      earnableCents: l.earnsPoints ? lineTotalCents - taxCents : 0,
      discountPercent: l.grossCents ? (l.lineDiscountCents / l.grossCents) * 100 : 0,
    };
  });

  const earnable = lines.reduce((a, l) => a + l.earnableCents, 0);
  const pointsEarned = input.loyalty ? Math.floor(earnable / Math.max(1, input.loyalty.spendPerPointCents)) : 0;
  const pointsBonus = input.loyalty ? pointsEarned * (Math.max(1, input.loyalty.multiplier) - 1) : 0;
  const sum = (k: keyof PricedLine) => lines.reduce((a, l) => a + (l[k] as number), 0);

  return {
    lines,
    subtotalCents: sum('grossCents'),
    discountCents: sum('lineDiscountCents') + sum('orderDiscountCents'),
    pointsDiscountCents,
    pointsRedeemed,
    taxCents: sum('taxCents'),
    totalCents: sum('lineTotalCents'),
    pointsEarned,
    pointsBonus,
    maxDiscountPercent: Math.max(
      0,
      ...lines.map((l) => l.discountPercent),
      afterLineTotal ? (orderDiscount / afterLineTotal) * 100 : 0,
    ),
  };
}
