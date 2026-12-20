# POS Store MVP

A point-of-sale system for a single store in Singapore. It has four parts:

| App | Folder | Who uses it | Dev URL |
|---|---|---|---|
| API | `apps/api` | Everything talks to it | http://localhost:3000/api |
| POS till | `apps/pos` | Cashiers, managers at the counter | http://localhost:5173 |
| Back office | `apps/admin` | Managers and admins | http://localhost:3001 |
| Member portal | `apps/customer` | Customers, on their phones | http://localhost:5174 |

**Stack:** PostgreSQL · Drizzle ORM · NestJS (TypeScript) · React + Vite (till and member portal, installable PWAs) · Next.js (back office).

> Drizzle is used instead of Prisma: it plays the same role (typed queries, migrations, transactions) and installs entirely from npm, with no engine binary to download.

## Put it online

See **[DEPLOY.md](DEPLOY.md)** for the free setup: Neon (database), Render (API) and Cloudflare Pages (till, back office, member portal).

## Run it locally

On Windows with PostgreSQL installed, double-click `setup.bat`: it does all the steps below and opens the four apps.


Needs Node.js 20+ and Docker (or your own PostgreSQL 16).

```bash
npm install
npm run db:up                      # starts PostgreSQL in Docker
cp apps/api/.env.example apps/api/.env   # then set JWT_SECRET to a long random string
npm run db:migrate
npm run db:seed                    # prints sign-in details and the till's device key

# each in its own terminal
npm run dev:api
npm run dev:pos
npm run dev:admin
npm run dev:customer
```

The seed creates sample data (all marked "sample"):

- Back office: `admin@example.com` / `ChangeMe-Admin1`, `manager@example.com` / `ChangeMe-Manager1`
- Till PINs: `A001`/`1234` (admin), `M001`/`2222` (manager), `C001`/`1111` (cashier)
- One till, "Counter 1". Its device key is printed by the seed. Enter it on the till's first screen.
- One member, +65 9123 4567, with 500 points

**One-time codes in development:** without Twilio settings, SMS codes (customer sign-in, points verification, e-receipts) are printed in the API console instead of sent.

## Tests

```bash
npm test                                   # pricing engine unit tests (GST, discounts, points)
node apps/api/test/smoke.mjs               # 55 end-to-end checks against a running API with fresh seed data
```

The end-to-end test covers all three account types, role limits, checkout, approvals, split payments, points earn/redeem/verify, partial and full refunds, cash drawer and shift close, reports, CSV export, the audit log, customer data export, lockout after wrong PINs and points expiry (set `PSQL` to run that part).

## How it works

### Accounts
- **Cashier:** staff code + PIN, only on a registered till. Auto-locks when idle.
- **Manager:** everything a cashier can do, plus approvals at the till, reports, inventory and members.
- **Admin:** full access. Back office sign-in is email + password + authenticator app (two-factor).
- **Customer:** mobile number + one-time code. Sees only their own points, receipts and QR code.
- **Approvals:** refunds, discounts above the limit, price overrides and no-sale drawer opens need a manager's code + PIN on the cashier's screen. The action is logged under the approver.
- Five wrong PINs or passwords lock the account for 15 minutes. Staff are deactivated, never deleted.

### Money, GST and points
- All money is stored in cents (integers). GST defaults to 9%, prices including GST; both are settings.
- The server prices every sale (`apps/api/src/sales/pricing.ts`); the till only displays the result.
- Points are earned on what was paid, before GST, after discounts and excluding the part paid with points.
- Using points requires proof the member is there: their daily-changing QR code, or a code sent to their phone.
- Stock and points are **ledgers**: every movement is a row and balances are sums. Expiry is first-in, first-out.
- Refunds take back earned points and give back spent points in proportion; a full refund returns exactly what was paid.

### Jobs
- 02:00 daily: expire points. 10:00 daily: remind members whose points expire soon (both Singapore time).

## Not in this MVP (by design)

- Offline selling (the till app is installable and caches its screens, but needs the server to sell)
- Card terminal / PayNow / NETS integration: payments are recorded by the cashier
- Direct thermal printer and cash drawer control (printing goes through the browser's print dialog)
- Product variants (create each size/colour as its own product), CSV product import, purchase orders, multi-store, tiers

## Going live checklist

1. Set a long random `JWT_SECRET`, and real `CORS_ORIGINS`.
2. Use managed PostgreSQL in Singapore with daily backups and point-in-time recovery.
3. Serve everything over HTTPS. Put the API and back office on one domain, or set `NEXT_PUBLIC_API_URL` / `VITE_API_URL`.
4. Replace the seed accounts, turn on two-factor sign-in for every manager and admin.
5. Add Twilio settings (or another SMS/WhatsApp provider) for real codes and e-receipts.
6. Add your privacy notice and data-protection contact (PDPA).
# POS-FNM-Store
