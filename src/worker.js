// Cloudflare Workers Free-Tier Entrypoint for CiteShop AI Free Auditor
import { auditStoreUrl } from './scanner.mjs';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({ ok: true, mode: 'cloudflare-workers-free', hasDb: Boolean(env.DB), hasGemini: Boolean(env.GEMINI_API_KEY) });
    }

    if (url.pathname === '/api/audit' && request.method === 'POST') {
      try {
        const body = await request.json();
        const target = body?.url;
        const result = await auditStoreUrl(target, { env });

        if (env.DB) {
          try {
            await env.DB.prepare(
              `INSERT INTO audits (domain, url, score, is_shopify, has_llms_txt, product_schema_ok, faq_schema_ok, price_visible, issues_count, summary_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
              .bind(
                result.domain,
                result.url,
                result.score,
                result.isShopify ? 1 : 0,
                result.summary.hasLlmsTxt ? 1 : 0,
                result.summary.productAudit.hasProductSchema ? 1 : 0,
                result.summary.hasFaqSchema ? 1 : 0,
                result.summary.productAudit.hasPrice ? 1 : 0,
                result.issues.length,
                JSON.stringify({ grade: result.grade, title: result.summary.title })
              )
              .run();
          } catch {
            // Do not fail audit response if optional D1 write fails
          }
        }

        return json(result, 200);
      } catch (err) {
        return json({ error: err?.message || 'Audit failed.' }, 400);
      }
    }

    if (url.pathname === '/api/waitlist' && request.method === 'POST') {
      try {
        const body = await request.json();
        const email = String(body?.email || '').trim().toLowerCase();
        const storeUrl = String(body?.storeUrl || '').trim().slice(0, 200);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json({ error: 'Please enter a valid email address.' }, 400);
        }
        if (env.DB) {
          await env.DB.prepare('INSERT INTO waitlist (email, store_url, note) VALUES (?, ?, ?)')
            .bind(email, storeUrl, 'requested full fix pack')
            .run();
        }
        return json({ ok: true, message: 'Request saved! We will send your full fix pack soon.' });
      } catch (err) {
        return json({ error: err?.message || 'Could not save request.' }, 400);
      }
    }

    // Serve static frontend files from ./public
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not found', { status: 404 });
  },
};
