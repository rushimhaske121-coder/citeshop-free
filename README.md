# CiteShop AI (Free ₹0 / $0 Edition)

Live **AI Shopping Readiness Auditor** for Shopify & D2C stores. Checks `/llms.txt`, AI crawler access in `robots.txt` (`GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `Google-Extended`, `ClaudeBot`), `Organization` / `Product` / `FAQPage` JSON-LD, live price/stock schema, image alt coverage, and generates a downloadable **`/llms.txt` + JSON-LD Fix Pack**.

Zero external npm dependencies. Runs locally with Node.js 20+ and deploys free on **Cloudflare Workers + D1**.

---

## 1. Run Locally (Free)

```bash
cd citeshop-free
npm test
npm start
```

Open `http://localhost:3000`.

---

## 2. Deploy Live for ₹0 / $0 (Cloudflare Workers Free Tier)

1. Create a free account at Cloudflare (no credit card required for Workers Free / D1 Free).
2. Inside this folder run:
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
   You immediately get a free live HTTPS URL like:
   `https://citeshop-free.<your-subdomain>.workers.dev`

3. *(Optional)* Save audit logs & leads in **Cloudflare D1 Free**:
   ```bash
   npx wrangler d1 create citeshop-db
   # Paste the returned database_id into wrangler.toml and uncomment the [[d1_databases]] block
   npx wrangler d1 execute citeshop-db --remote --file=./schema.sql
   npx wrangler deploy
   ```

4. *(Optional)* Add free **Google Gemini AI tips**:
   - Get a free API key from Google AI Studio (`aistudio.google.com`).
   - Run:
     ```bash
     npx wrangler secret put GEMINI_API_KEY
     ```
   The app works 100% cleanly even without this key.

---

## 3. Turn Free Audits into $5,000–$6,000 MRR

1. Run the auditor on 5–10 Shopify D2C brands per day.
2. Send each founder a helpful, personalized message showing their exact score and top 2 missing items (no spam!).
3. Offer:
   - **One-time Done-For-You Fix Pack:** `$99` (via Dodo Payments or Paddle — zero upfront fee)
   - **Monthly Monitoring + Auto Updates:** `$49/mo` or `$99/mo`
4. After your first paying client, use `$19` from that revenue to register on the Shopify App Store and launch the native app.
