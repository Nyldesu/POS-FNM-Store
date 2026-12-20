export type Role = 'CASHIER' | 'MANAGER' | 'ADMIN';
export interface Staff { id: string; name: string; role: Role; staffCode: string }
export interface Product {
  id: string; name: string; sku: string; barcode: string | null; priceCents: number; categoryId: string | null;
  stock: number; trackStock: boolean; earnsPoints: boolean;
}
export interface Category { id: string; name: string }
export interface Discount { type: 'PERCENT' | 'AMOUNT'; value: number }
export interface CartLine { key: string; productId: string; name: string; qty: number; unitPriceCents: number; discount?: Discount; priceOverrideCents?: number }
export interface Member { id: string; memberNo: string; name: string; phone: string | null; balance: number; expiringIn30Days: number; birthdayMonth: boolean }
export interface Cart {
  lines: CartLine[];
  orderDiscount?: Discount;
  member?: Member;
  redeemPoints?: number;
  redeemToken?: string;
  parkedSaleId?: string;
}
export interface Quote {
  subtotalCents: number; discountCents: number; pointsDiscountCents: number; pointsRedeemed: number; taxCents: number; totalCents: number;
  pointsEarned: number; pointsBonus: number; approvalRequired: string[]; redeemProblem: string | null;
  lines: { productId: string; lineTotalCents: number; lineDiscountCents: number; orderDiscountCents: number }[];
}
export interface Settings {
  store: { storeName: string; address: string; phone: string; gstRegNo: string; gstRateBps: number; pricesIncludeGst: boolean; receiptFooter: string; idleLockSeconds: number; discountApprovalPercent: number };
  loyalty: { enabled: boolean; pointsPerDollarOff: number; minRedeemPoints: number; maxRedeemPercent: number };
}
export interface ShiftSummary {
  shift: { id: string; openedAt: string; openingFloatCents: number };
  salesCount: number; salesTotalCents: number; paymentsByMethod: Record<string, number>; refundsByMethod: Record<string, number>;
  cashInCents: number; cashOutCents: number; noSaleOpens: number; expectedCashCents: number;
}
