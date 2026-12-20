import { allocate, priceSale, PricingLineInput } from './pricing';

const line = (over: Partial<PricingLineInput> = {}): PricingLineInput => ({
  productId: 'p', name: 'Item', qty: 1, unitPriceCents: 1090, taxable: true, earnsPoints: true, ...over,
});
const loyalty = { spendPerPointCents: 100, pointsPerDollarOff: 100, maxRedeemPercent: 50, multiplier: 1 };

describe('allocate', () => {
  it('splits exactly and never exceeds a weight', () => {
    const s = allocate(100, [333, 333, 334]);
    expect(s.reduce((a, b) => a + b, 0)).toBe(100);
    expect(allocate(7, [10, 10, 10])).toEqual([3, 2, 2]);
    expect(allocate(5, [2, 100])).toEqual([0, 5]);
    expect(allocate(3, [1, 1])).toEqual([1, 1]); // capped by weights
    expect(allocate(10, [0, 0])).toEqual([0, 0]);
  });
});

describe('priceSale', () => {
  it('extracts 9% GST from inclusive prices', () => {
    const r = priceSale({ lines: [line()], gstRateBps: 900, pricesIncludeGst: true, loyalty });
    expect(r.totalCents).toBe(1090);
    expect(r.taxCents).toBe(90);
    expect(r.pointsEarned).toBe(10); // S$10.00 before GST
  });

  it('adds GST when prices exclude it', () => {
    const r = priceSale({ lines: [line({ unitPriceCents: 1000 })], gstRateBps: 900, pricesIncludeGst: false });
    expect(r.taxCents).toBe(90);
    expect(r.totalCents).toBe(1090);
  });

  it('applies line then order discounts and reports the biggest percent', () => {
    const r = priceSale({
      lines: [line({ unitPriceCents: 1000, qty: 2, discount: { type: 'PERCENT', value: 10 } }), line({ unitPriceCents: 500 })],
      orderDiscount: { type: 'AMOUNT', value: 300 },
      gstRateBps: 900, pricesIncludeGst: true,
    });
    expect(r.subtotalCents).toBe(2500);
    expect(r.discountCents).toBe(200 + 300);
    expect(r.totalCents).toBe(2000);
    expect(Math.round(r.maxDiscountPercent)).toBe(13); // 300 of 2300
  });

  it('caps points redemption and earns nothing on the part paid with points', () => {
    const r = priceSale({ lines: [line({ unitPriceCents: 1000 })], gstRateBps: 900, pricesIncludeGst: true, loyalty, redeemPoints: 900 });
    expect(r.pointsDiscountCents).toBe(500); // 50% cap
    expect(r.pointsRedeemed).toBe(500);
    expect(r.totalCents).toBe(500);
    expect(r.taxCents).toBe(41);
    expect(r.pointsEarned).toBe(4); // floor(4.59)
  });

  it('skips points on excluded products and applies the birthday multiplier as bonus', () => {
    const r = priceSale({
      lines: [line({ unitPriceCents: 2180 }), line({ unitPriceCents: 5000, earnsPoints: false, taxable: false })],
      gstRateBps: 900, pricesIncludeGst: true, loyalty: { ...loyalty, multiplier: 2 },
    });
    expect(r.pointsEarned).toBe(20);
    expect(r.pointsBonus).toBe(20);
    expect(r.taxCents).toBe(180);
  });

  it('earns 1 point per ₱10 with the default rule', () => {
    const r = priceSale({ lines: [line({ unitPriceCents: 15000 })], gstRateBps: 0, pricesIncludeGst: true, loyalty: { ...loyalty, spendPerPointCents: 1000, pointsPerDollarOff: 10 } });
    expect(r.pointsEarned).toBe(15); // ₱150 → 15 points
    const r2 = priceSale({ lines: [line({ unitPriceCents: 15000 })], gstRateBps: 0, pricesIncludeGst: true, loyalty: { ...loyalty, spendPerPointCents: 1000, pointsPerDollarOff: 10 }, redeemPoints: 50 });
    expect(r2.pointsDiscountCents).toBe(500); // 50 points → ₱5 off
    expect(r2.pointsRedeemed).toBe(50);
  });

  it('never lets an amount discount go below zero', () => {
    const r = priceSale({ lines: [line({ unitPriceCents: 100, discount: { type: 'AMOUNT', value: 500 } })], gstRateBps: 900, pricesIncludeGst: true });
    expect(r.totalCents).toBe(0);
  });
});
