# Putting the POS online (free)

You'll end up with four web addresses:

| Part | Hosted on | Address looks like |
|---|---|---|
| Database | Neon (free) | (private, no address) |
| API | Render (free) | `https://pos-api-xxxx.onrender.com` |
| Till | Cloudflare Pages (free) | `https://myshop-till.pages.dev` |
| Back office | Cloudflare Pages (free) | `https://myshop-admin.pages.dev` |
| Member portal | Cloudflare Pages (free) | `https://myshop-members.pages.dev` |

It takes about 45 minutes the first time. You need free accounts on **GitHub**, **Neon**, **Render** and **Cloudflare**.

> **About the free API:** Render's free plan puts the API to sleep after 15 minutes without use. The next request then waits about a minute while it wakes. Daily jobs (points expiry and reminders) also don't run while it's asleep. Fine for trying it out; before real customers, switch the API to Render's **Starter** plan (about US$7/month): Render → your service → **Settings → Instance type**.

---

## 1. Put the code on GitHub (private)

Render and Cloudflare build the apps from GitHub.

The easy way, with **GitHub Desktop** (https://desktop.github.com):

1. Sign in to GitHub Desktop with your GitHub account.
2. **File → Add local repository…** and choose your `pos-store` folder.
3. It says the folder isn't a repository yet: click **create a repository**, then **Create repository**.
4. Click **Publish repository**. Keep **"Keep this code private"** ticked. Click **Publish**.

The project's `.gitignore` keeps your `.env` file and `setup-log.txt` (which hold passwords and keys) off GitHub. In GitHub Desktop, check neither appears in the list of changed files before publishing.

## 2. Create the database on Neon

1. Sign up at https://neon.com and create a project. Pick the **Singapore** region if it's offered (otherwise the nearest one), and the newest Postgres version.
2. On the project dashboard click **Connect**. Turn **off** "Connection pooling", then copy the connection string. It looks like
   `postgresql://user:password@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
3. Keep it somewhere safe for the next two steps. It contains the database password.

## 3. Create your admin account and first till

On your computer, in the `pos-store` folder, run:

```bat
npm run bootstrap
```

It asks for the Neon connection string, your store name, your name and email, a back-office password, your staff code and PIN, and a till name. Passwords and PINs don't show as you type. It creates the tables, your admin account and one till, then prints the till's **device key**. Write the key down: it's shown only once.

No sample data is added. Running it again later does nothing once an admin exists.

## 4. Put the API on Render

1. Sign up at https://render.com with your GitHub account.
2. Click **New → Blueprint**, pick your `pos-store` repository. Render reads `render.yaml` and shows one service, **pos-api**.
3. It asks for two values:
   - **DATABASE_URL**: the Neon connection string from step 2.
   - **CORS_ORIGINS**: type `https://example.com` for now. You'll fix it in step 6.
4. Click **Apply**. The first build takes a few minutes.
5. When it's live, open the service and copy its address (e.g. `https://pos-api-xxxx.onrender.com`). Check it works by opening that address plus `/api/health`: it should show `{"ok":true}`.

`JWT_SECRET` is generated automatically. Database changes in future updates are applied automatically on each deploy.

If you'd rather not use a Blueprint: **New → Web Service**, choose the repository, region **Singapore**, then:
build command `npm ci && npm run build -w apps/api`, start command `npm run start:prod -w apps/api`, health check path `/api/health`,
and add environment variables `DATABASE_URL`, `CORS_ORIGINS`, `JWT_SECRET` (any random 64 characters), `TRUST_PROXY` = `1`, `NODE_VERSION` = `22`.

## 5. Put the three front ends on Cloudflare Pages

Sign up at https://dash.cloudflare.com, then do this **three times**, once per app:

1. Go to **Workers & Pages → Create → Pages → Connect to Git**. (If the page offers to create a Worker, look for the **Pages** option.)
2. Pick your `pos-store` repository.
3. Fill in the build settings from the list below. Leave **Root directory** empty and **Framework preset** on *None*.
4. Under **Environment variables**, add the ones listed. Replace `https://pos-api-xxxx.onrender.com` with your own Render address, keeping `/api` at the end.
5. Click **Save and Deploy**.

**Till**
- Project name: e.g. `myshop-till`
- Build command: `npm run build -w apps/pos`
- Build output directory: `apps/pos/dist`
- Variables: `VITE_API_URL` = `https://pos-api-xxxx.onrender.com/api`, `NODE_VERSION` = `22`

**Back office**
- Project name: e.g. `myshop-admin`
- Build command: `npm run build -w apps/admin`
- Build output directory: `apps/admin/out`
- Variables: `NEXT_OUTPUT` = `export`, `NEXT_PUBLIC_API_URL` = `https://pos-api-xxxx.onrender.com/api`, `NODE_VERSION` = `22`

**Member portal**
- Project name: e.g. `myshop-members`
- Build command: `npm run build -w apps/customer`
- Build output directory: `apps/customer/dist`
- Variables: `VITE_API_URL` = `https://pos-api-xxxx.onrender.com/api`, `NODE_VERSION` = `22`

Each one gets an address like `https://myshop-till.pages.dev`.

## 6. Let the front ends talk to the API

Back in Render → **pos-api → Environment**, change **CORS_ORIGINS** to your three Cloudflare addresses, separated by commas, with no spaces or paths:

```
https://myshop-till.pages.dev,https://myshop-admin.pages.dev,https://myshop-members.pages.dev
```

Save. Render restarts the API with the new setting.

## 7. First sign-in

1. **Back office** (`myshop-admin.pages.dev`): sign in with the email and password from step 3. It takes you to two-factor sign-in: set it up with an authenticator app. Then fill in **Settings** (address, GST number, points rules), add **Products**, and add **Staff**.
2. **Till**: open `myshop-till.pages.dev` on the counter computer, enter the device key from step 3, and sign in with your staff code and PIN. In Chrome or Edge, click the install icon in the address bar to give the till its own window and icon.
3. **Members**: share `myshop-members.pages.dev` with customers. Until SMS is set up (below), their sign-in codes appear in Render → **pos-api → Logs**.

## Updating later

Change the code, then in GitHub Desktop **Commit** and **Push**. Render and Cloudflare rebuild and update everything automatically within a few minutes.

## Optional

- **Real SMS / WhatsApp codes:** add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` in Render → Environment.
- **Your own domain** (e.g. `till.myshop.sg`): add it under each Cloudflare Pages project's **Custom domains**, and use the new addresses in `CORS_ORIGINS`.
- **Backups:** the free database plan's restore options are limited. Export sales regularly from Back office → Reports → Export sales CSV, or move Neon to a paid plan for longer restore history.

## If something goes wrong

- **Till or back office says "Cannot reach the server" or shows a network error:** the free API may be waking up. Wait a minute and try again. If it persists, check that `CORS_ORIGINS` in Render lists that exact address (starting with `https://`, no `/` at the end).
- **Render build fails:** open the deploy's log. "DATABASE_URL" errors mean the Neon string is missing or wrong.
- **Cloudflare build fails:** check the build command, output directory and `NODE_VERSION` = `22` against step 5.
- **Bootstrap says password authentication failed:** copy the connection string from Neon again (it includes the password).
