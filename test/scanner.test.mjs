import assert from 'node:assert/strict';
import { auditStoreUrl, normalizeUrl } from '../src/scanner.mjs';

const MOCK_HOME = `
<!doctype html>
<html>
<head>
  <title>GlowLeaf Botanicals — Vegan Skincare</title>
  <meta name="description" content="Fragrance-free vegan botanical skincare formulated for sensitive and acne-prone skin. Free US shipping over $50." />
  <meta property="og:site_name" content="GlowLeaf Botanicals" />
  <meta property="og:title" content="GlowLeaf Botanicals" />
  <meta property="og:description" content="Vegan skincare for sensitive skin." />
  <meta property="og:image" content="https://glowleaf.example/og.jpg" />
  <link rel="canonical" href="https://glowleaf.example/" />
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Organization","name":"GlowLeaf Botanicals","url":"https://glowleaf.example"}
  </script>
</head>
<body>
  <h1>Gentle botanical skincare</h1>
  <a href="/products/calm-niacinamide-serum">Calm Niacinamide Serum</a>
  <img src="/hero.jpg" alt="GlowLeaf serum bottle on stone" />
  <img src="/badge.jpg" />
  <footer>Powered by Shopify &middot; <a href="mailto:hello@glowleaf.example">hello@glowleaf.example</a></footer>
</body>
</html>`;

const MOCK_PRODUCT = `
<!doctype html>
<html>
<head>
  <title>Calm Niacinamide Serum</title>
  <script type="application/ld+json">
    {
      "@context":"https://schema.org",
      "@type":"Product",
      "name":"Calm Niacinamide Serum",
      "brand":{"@type":"Brand","name":"GlowLeaf Botanicals"},
      "offers":{"@type":"Offer","price":"38.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}
    }
  </script>
</head>
<body><h1>Calm Niacinamide Serum</h1></body>
</html>`;

const mockFetch = async (url) => {
  if (url.endsWith('/llms.txt')) {
    return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
  }
  if (url.endsWith('/robots.txt')) {
    return new Response('User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\n', {
      status: 200,
      headers: { 'content-type': 'text/plain' },
    });
  }
  if (url.includes('/products/calm-niacinamide-serum')) {
    return new Response(MOCK_PRODUCT, { status: 200, headers: { 'content-type': 'text/html' } });
  }
  return new Response(MOCK_HOME, { status: 200, headers: { 'content-type': 'text/html' } });
};

// 1. SSRF guard test
assert.throws(() => normalizeUrl('http://localhost:3000'), /not allowed/i);
assert.throws(() => normalizeUrl('http://127.0.0.1/test'), /not allowed/i);
assert.throws(() => normalizeUrl('http://192.168.1.1'), /not allowed/i);

// 2. Full mock Shopify store audit test
const result = await auditStoreUrl('glowleaf.example', { fetchImpl: mockFetch });
assert.equal(result.isShopify, true, 'Should detect Shopify');
assert.equal(result.summary.hasLlmsTxt, false, 'Should detect missing llms.txt');
assert.equal(result.summary.hasOrgSchema, true, 'Should detect Organization schema');
assert.equal(result.summary.hasFaqSchema, false, 'Should detect missing FAQPage');
assert.deepEqual(result.summary.robotsBlocked, ['GPTBot'], 'Should detect blocked GPTBot');
assert.equal(result.summary.productAudit.hasProductSchema, true, 'Should detect Product schema');
assert.equal(result.summary.productAudit.hasPrice, true, 'Should detect live price');
assert.equal(result.summary.productAudit.hasGtinOrSku, false, 'Should flag missing GTIN/SKU');
assert.equal(result.summary.productAudit.hasRating, false, 'Should flag missing AggregateRating');
assert.ok(result.score > 40 && result.score < 90, `Unexpected score: ${result.score}`);
assert.ok(result.fixPack.llmsTxt.includes('GlowLeaf Botanicals'), 'Should generate personalized llms.txt');
assert.ok(result.fixPack.jsonLd.includes('FAQPage'), 'Should generate FAQPage JSON-LD');
assert.equal(result.contacts.emails[0], 'hello@glowleaf.example', 'Should extract public email');

console.log(`ALL TESTS PASSED — score=${result.score}/100 (${result.grade}), issues=${result.issues.length}`);
