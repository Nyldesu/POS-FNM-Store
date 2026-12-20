import { BadRequestException, Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, or, sql, SQL } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { atLeast, CurrentStaff, Staff, StaffAuth } from '../common/auth';
import { found } from '../common/util';
import { ZodPipe } from '../common/zod.pipe';
import { Db, InjectDb, Tx } from '../db/db.module';
import { categories, products, stockMovements } from '../db/schema';

const cents = z.number().int().min(0).max(100_000_000);
const productBody = z.object({
  name: z.string().min(1).max(120),
  sku: z.string().min(1).max(40),
  barcode: z.string().max(40).nullable().optional(),
  priceCents: cents,
  costCents: cents.optional(),
  categoryId: z.string().uuid().nullable().optional(),
  taxable: z.boolean().optional(),
  earnsPoints: z.boolean().optional(),
  trackStock: z.boolean().optional(),
  lowStockThreshold: z.number().int().min(0).optional(),
  active: z.boolean().optional(),
  openingStock: z.number().int().min(0).optional(),
});
const categoryBody = z.object({ name: z.string().min(1).max(60), sortOrder: z.number().int().optional() });
const adjustBody = z.object({
  productId: z.string().uuid(),
  reason: z.enum(['RECEIVED', 'DAMAGED', 'COUNT', 'ADJUSTMENT']),
  qty: z.number().int(), // COUNT: the number counted on the shelf. Others: change (+/-)
  note: z.string().max(200).optional(),
});

@Injectable()
export class StockService {
  constructor(@InjectDb() private db: Db) {}

  /** Current stock per product: the sum of its movements. */
  async levels(productIds?: string[], tx: Tx = this.db): Promise<Map<string, number>> {
    const where = productIds ? inArray(stockMovements.productId, productIds) : undefined;
    if (productIds && !productIds.length) return new Map();
    const rows = await tx.select({ productId: stockMovements.productId, qty: sql<number>`coalesce(sum(${stockMovements.qty}), 0)::int` })
      .from(stockMovements).where(where).groupBy(stockMovements.productId);
    return new Map(rows.map((r) => [r.productId, Number(r.qty)]));
  }
}

@Controller()
export class CatalogController {
  constructor(@InjectDb() private db: Db, private stock: StockService, private audit: AuditService) {}

  // ----- Categories -----

  @Get('categories')
  @Staff()
  listCategories() {
    return this.db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.name));
  }

  @Post('categories')
  @Staff('ADMIN')
  async createCategory(@Body(new ZodPipe(categoryBody)) b: z.infer<typeof categoryBody>) {
    return (await this.db.insert(categories).values(b).returning())[0];
  }

  @Patch('categories/:id')
  @Staff('ADMIN')
  async updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(categoryBody.partial())) b: Partial<z.infer<typeof categoryBody>>) {
    return found((await this.db.update(categories).set(b).where(eq(categories.id, id)).returning())[0], 'Category');
  }

  // ----- Products -----

  @Get('products')
  @Staff()
  async listProducts(@CurrentStaff() me: StaffAuth, @Query('search') search?: string, @Query('all') all?: string) {
    const conds: SQL[] = [];
    if (all !== '1' || !atLeast(me.role, 'MANAGER')) conds.push(eq(products.active, true));
    if (search) {
      const q = `%${search.trim()}%`;
      conds.push(or(ilike(products.name, q), ilike(products.sku, q), ilike(products.barcode, q))!);
    }
    const rows = await this.db.select().from(products).where(conds.length ? and(...conds) : undefined).orderBy(asc(products.name));
    const levels = await this.stock.levels(rows.map((r) => r.id));
    return rows.map((p) => this.view(p, levels.get(p.id) ?? 0, me));
  }

  /** Scanner / search box at the till: exact barcode or SKU. */
  @Get('products/lookup/:code')
  @Staff()
  async lookup(@Param('code') code: string, @CurrentStaff() me: StaffAuth) {
    const [p] = await this.db.select().from(products)
      .where(and(eq(products.active, true), or(eq(products.barcode, code), eq(products.sku, code))));
    found(p, 'Product');
    const levels = await this.stock.levels([p.id]);
    return this.view(p, levels.get(p.id) ?? 0, me);
  }

  @Post('products')
  @Staff('ADMIN')
  async createProduct(@Body(new ZodPipe(productBody)) b: z.infer<typeof productBody>, @CurrentStaff() me: StaffAuth) {
    const { openingStock, ...data } = b;
    return this.db.transaction(async (tx) => {
      const [p] = await tx.insert(products).values({ ...data, barcode: data.barcode || null }).returning();
      if (openingStock) {
        await tx.insert(stockMovements).values({ productId: p.id, qty: openingStock, reason: 'RECEIVED', note: 'Opening stock', userId: me.sub });
      }
      await this.audit.log({ userId: me.sub, action: 'PRODUCT_CREATED', entity: 'product', entityId: p.id, details: { name: p.name, priceCents: p.priceCents } }, tx);
      return { ...p, stock: openingStock ?? 0 };
    });
  }

  @Patch('products/:id')
  @Staff('ADMIN')
  async updateProduct(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(productBody.partial())) b: Partial<z.infer<typeof productBody>>, @CurrentStaff() me: StaffAuth) {
    const { openingStock: _ignored, ...data } = b;
    const [before] = await this.db.select().from(products).where(eq(products.id, id));
    found(before, 'Product');
    const [p] = await this.db.update(products).set({ ...data, ...(data.barcode === '' ? { barcode: null } : {}) }).where(eq(products.id, id)).returning();
    const priceChanged = data.priceCents !== undefined && data.priceCents !== before.priceCents;
    await this.audit.log({
      userId: me.sub, action: priceChanged ? 'PRICE_CHANGED' : 'PRODUCT_UPDATED', entity: 'product', entityId: id,
      details: { ...data, ...(priceChanged ? { oldPriceCents: before.priceCents } : {}) },
    });
    return p;
  }

  // ----- Inventory -----

  @Get('inventory/levels')
  @Staff('MANAGER')
  async inventory(@Query('low') low?: string) {
    const rows = await this.db.select({
      id: products.id, name: products.name, sku: products.sku, lowStockThreshold: products.lowStockThreshold,
      category: categories.name,
    }).from(products).leftJoin(categories, eq(products.categoryId, categories.id))
      .where(and(eq(products.active, true), eq(products.trackStock, true))).orderBy(asc(products.name));
    const levels = await this.stock.levels(rows.map((r) => r.id));
    const out = rows.map((r) => {
      const stock = levels.get(r.id) ?? 0;
      return { ...r, stock, low: stock <= r.lowStockThreshold };
    });
    return low === '1' ? out.filter((r) => r.low) : out;
  }

  @Post('inventory/adjust')
  @Staff('MANAGER')
  async adjust(@Body(new ZodPipe(adjustBody)) b: z.infer<typeof adjustBody>, @CurrentStaff() me: StaffAuth) {
    return this.db.transaction(async (tx) => {
      found((await tx.select({ id: products.id }).from(products).where(eq(products.id, b.productId)))[0], 'Product');
      // Lock this product's ledger while we read and write, so two counts can't race.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${b.productId}))`);
      const current = (await this.stock.levels([b.productId], tx)).get(b.productId) ?? 0;
      let qty = b.qty;
      if (b.reason === 'COUNT') {
        if (b.qty < 0) throw new BadRequestException({ code: 'VALIDATION', message: 'Counted quantity cannot be negative' });
        qty = b.qty - current;
      } else if (b.reason === 'DAMAGED') qty = -Math.abs(b.qty);
      else if (b.reason === 'RECEIVED') qty = Math.abs(b.qty);
      if (qty === 0) return { stock: current, changed: 0 };
      await tx.insert(stockMovements).values({ productId: b.productId, qty, reason: b.reason, note: b.note, userId: me.sub });
      await this.audit.log({ userId: me.sub, action: 'STOCK_ADJUSTED', entity: 'product', entityId: b.productId, details: { reason: b.reason, qty, note: b.note } }, tx);
      return { stock: current + qty, changed: qty };
    });
  }

  @Get('inventory/movements/:productId')
  @Staff('MANAGER')
  movements(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.db.select().from(stockMovements).where(eq(stockMovements.productId, productId)).orderBy(desc(stockMovements.createdAt)).limit(200);
  }

  /** Cashiers never see cost price. */
  private view(p: typeof products.$inferSelect, stock: number, me: StaffAuth) {
    const { costCents, ...rest } = p;
    return { ...rest, stock, ...(atLeast(me.role, 'MANAGER') ? { costCents } : {}) };
  }
}

@Module({ controllers: [CatalogController], providers: [StockService], exports: [StockService] })
export class CatalogModule {}
