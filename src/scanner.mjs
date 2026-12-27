// Shared AI Shopping Readiness Scanner (zero external dependencies)
// Works in both Node.js 20+ (server.mjs) and Cloudflare Workers (src/worker.js).

const USER_AGENT =
  'CiteShopAuditor/1.0 (+https://github.com/citeshop-free; AI Shopping Readiness Checker)';
const MAX_HTML_BYTES = 550_000;
const FETCH_TIMEOUT_MS = 9000;

const AI_BOTS = ['GPTBot', 'OAI-SearchBot', 'PerplexityBot', 'Google-Extended', 'ClaudeBot'];

function isPrivateHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export function normalizeUrl(raw) {
  let input = String(raw || '').trim();
  if (!input) throw new Error('Please enter a store URL.');
  if (!/^https?:\/\//i.test(input)) input = 'https://' + input;
  const parsed = new URL(input);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (isPrivateHostname(parsed.hostname)) {
    throw new Error('Local or private network URLs are not allowed.');
  }
  if (!parsed.hostname.includes('.')) {
    throw new Error('Please enter a valid domain name (example: yourstore.com).');
  }
  return parsed;
}

async function safeFetchText(url, fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,text/plain,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    const finalUrl = res.url || url;
    try {
      const checkHost = new URL(finalUrl).hostname;
      if (isPrivateHostname(checkHost)) {
        return { ok: false, status: 403, text: '', url: finalUrl, error: 'Blocked redirect target' };
      }
    } catch {
      // ignore malformed final URL
    }
    const contentType = res.headers.get('content-type') || '';
    const buf = await res.arrayBuffer();
    const slice = buf.byteLength > MAX_HTML_BYTES ? buf.slice(0, MAX_HTML_BYTES) : buf;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    return { ok: res.ok, status: res.status, text, url: finalUrl, contentType };
  } catch (err) {
    return { ok: false, status: 0, text: '', url, error: err?.name === 'AbortError' ? 'Timeout' : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMeta(html, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${escaped}["'][^>]*>`, 'i');
  const match = html.match(re1) || html.match(re2);
  return match ? decodeEntities(match[1]) : '';
}

function extractTagText(html, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = html.match(re);
  if (!match) return '';
  return decodeEntities(match[1].replace(/<[^>]+>/g, ' '));
}

function extractCanonical(html) {
  const m =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i) ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["'][^>]*>/i);
  return m ? decodeEntities(m[1]) : '';
}

function extractJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      collectSchemaNodes(parsed, blocks);
    } catch {
      // ignore invalid JSON-LD snippet and record separately
      blocks.push({ __invalid: true });
    }
  }
  return blocks;
}

function collectSchemaNodes(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaNodes(item, out);
    return;
  }
  if (node['@type']) out.push(node);
  if (Array.isArray(node['@graph'])) collectSchemaNodes(node['@graph'], out);
}

function hasType(nodes, target) {
  const low = target.toLowerCase();
  return nodes.some((n) => {
    if (n.__invalid) return false;
    const t = n['@type'];
    if (Array.isArray(t)) return t.some((x) => String(x).toLowerCase() === low);
    return String(t || '').toLowerCase() === low;
  });
}

function findNode(nodes, target) {
  const low = target.toLowerCase();
  return nodes.find((n) => {
    if (n.__invalid) return false;
    const t = n['@type'];
    if (Array.isArray(t)) return t.some((x) => String(x).toLowerCase() === low);
    return String(t || '').toLowerCase() === low;
  });
}

function parseRobotsAiBots(robotsText) {
  if (!robotsText) return { found: false, blocked: [], allowed: [...AI_BOTS] };
  const lines = robotsText.split(/\r?\n/).map((l) => l.replace(/#.*$/, '').trim());
  const rules = {};
  let currentAgents = [];
  for (const line of lines) {
    if (!line) continue;
    const [keyRaw, ...rest] = line.split(':');
    const key = keyRaw.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') {
      if (currentAgents.length && rules[currentAgents[currentAgents.length - 1]]?.length === 0) {
        currentAgents.push(val.toLowerCase());
      } else {
        currentAgents = [val.toLowerCase()];
      }
      if (!rules[val.toLowerCase()]) rules[val.toLowerCase()] = [];
    } else if ((key === 'disallow' || key === 'allow') && currentAgents.length) {
      for (const ag of currentAgents) {
        rules[ag] = rules[ag] || [];
        rules[ag].push({ type: key, path: val });
      }
    }
  }
  const blocked = [];
  const allowed = [];
  for (const bot of AI_BOTS) {
    const specific = rules[bot.toLowerCase()] || [];
    const star = rules['*'] || [];
    const active = specific.length ? specific : star;
    const isBlockedRoot = active.some((r) => r.type === 'disallow' && r.path === '/');
    const isExplicitAllowRoot = active.some((r) => r.type === 'allow' && r.path === '/');
    if (isBlockedRoot && !isExplicitAllowRoot) blocked.push(bot);
    else allowed.push(bot);
  }
  return { found: true, blocked, allowed };
}

function checkImageAlts(html) {
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  const total = imgs.length;
  let withAlt = 0;
  for (const tag of imgs) {
    const m = tag.match(/\balt=["']([^"']*)["']/i);
    if (m && m[1].trim().length > 1) withAlt++;
  }
  const pct = total === 0 ? 100 : Math.round((withAlt / total) * 100);
  return { total, withAlt, pct };
}

function findSampleProductUrl(html, origin) {
  const matches = [...html.matchAll(/href=["'](\/products\/[a-zA-Z0-9_-]+(?:\?[^"']*)?)["']/gi)];
  const seen = new Set();
  for (const m of matches) {
    const clean = m[1].split('?')[0];
    if (clean.length < 12 || seen.has(clean)) continue;
    seen.add(clean);
    return origin + clean;
  }
  return '';
}

function extractPublicEmails(html) {
  const found = new Set();
  const re = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const ignore = /(example\.com|sentry|shopify|wixpress|schema\.org|\.png|\.jpg|\.webp|\.svg|@2x)/i;
  for (const m of html.matchAll(re)) {
    const email = m[0].toLowerCase();
    if (!ignore.test(email) && email.length < 64) found.add(email);
    if (found.size >= 3) break;
  }
  return [...found];
}

function detectShopify(html, url) {
  return (
    /cdn\.shopify\.com|Shopify\.theme|shopify-section|myshopify\.com|Powered by Shopify/i.test(html) ||
    /myshopify\.com/i.test(url)
  );
}

function extractSocialHandles(html) {
  const out = {};
  const ig = html.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9._]+)/i);
  if (ig && !['p', 'reel', 'explore', 'shopify'].includes(ig[1].toLowerCase())) out.instagram = '@' + ig[1];
  return out;
}

function buildFixPack({ brand, url, description, sampleProducts, isShopify }) {
  const cleanBrand = brand || new URL(url).hostname;
  const cleanDesc =
    description ||
    `${cleanBrand} sells curated direct-to-consumer products online.`;

  const productList = sampleProducts.length
    ? sampleProducts.map((p) => `- [${p.name}](${p.url})${p.price ? `: ${p.currency || 'USD'} ${p.price}` : ''}`).join('\n')
    : `- [Shop All Products](${url}/collections/all)`;

  const llmsTxt = [
    `# ${cleanBrand}`,
    '',
    `> ${cleanDesc}`,
    '',
    '## Store Summary for AI Shopping Assistants',
    `- Official Store: ${url}`,
    `- Platform: ${isShopify ? 'Shopify' : 'E-commerce Web Store'}`,
    `- Shipping & Returns: Update with your exact free-shipping threshold and return window (e.g., 30-day returns).`,
    '',
    '## Featured Products',
    productList,
    '',
    '## Frequently Asked Questions',
    `- What makes ${cleanBrand} different? Highlight ingredients, materials, sourcing, or warranty here.`,
    `- How fast do orders ship? State exact dispatch SLA and regions served.`,
    '',
  ].join('\n');

  const jsonLd = JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Organization',
          name: cleanBrand,
          url,
          description: cleanDesc,
          hasMerchantReturnPolicy: {
            '@type': 'MerchantReturnPolicy',
            applicableCountry: 'US',
            returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
            merchantReturnDays: 30,
          },
        },
        {
          '@type': 'FAQPage',
          mainEntity: [
            {
              '@type': 'Question',
              name: `Where can I buy authentic ${cleanBrand} products?`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: `Shop directly from the official ${cleanBrand} store at ${url} for current pricing, stock availability, and full warranty.`,
              },
            },
            {
              '@type': 'Question',
              name: `What is ${cleanBrand}'s return and shipping policy?`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: `Replace this text with your exact shipping times, free-shipping threshold, and return policy so ChatGPT, Gemini, and Perplexity quote it accurately.`,
              },
            },
          ],
        },
      ],
    },
    null,
    2
  );

  return { llmsTxt, jsonLd };
}

function extractProductLinks(html, origin, limit = 5) {
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href=["'](\/products\/[a-zA-Z0-9_-]+(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const path = m[1].split('?')[0];
    if (seen.has(path) || path.length < 12) continue;
    const rawLabel = decodeEntities(m[2].replace(/<[^>]+>/g, ' '));
    const slugName = path
      .replace(/^\/products\//, '')
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const name = rawLabel && rawLabel.length >= 4 && rawLabel.length <= 70 ? rawLabel : slugName;
    seen.add(path);
    out.push({ name, url: origin + path });
    if (out.length >= limit) break;
  }
  return out;
}

export async function analyzeWithOptionalGemini(audit, env = {}) {
  const apiKey = env?.GEMINI_API_KEY || (typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : '');
  if (!apiKey) return null;
  try {
    const prompt = [
      'You are an e-commerce AI Search Visibility (AEO/GEO) expert.',
      `Store: ${audit.brand} (${audit.url}), Score: ${audit.score}/100, Shopify: ${audit.isShopify}.`,
      `Missing / issues: ${audit.issues.slice(0, 6).map((i) => i.title).join('; ')}`,
      'Return 3 short, specific action bullets (max 18 words each) for the store owner to win more ChatGPT & Gemini product recommendations. Plain text, one per line starting with "- ".',
    ].join('\n');
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const bullets = text
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\d.]+\s*/, '').trim())
      .filter((l) => l.length > 8)
      .slice(0, 3);
    return bullets.length ? bullets : null;
  } catch {
    return null;
  }
}

export async function auditStoreUrl(rawUrl, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const parsed = normalizeUrl(rawUrl);
  const origin = parsed.origin;
  const domain = parsed.hostname.replace(/^www\./i, '');

  const [homeRes, llmsRes, robotsRes] = await Promise.all([
    safeFetchText(parsed.toString(), fetchImpl),
    safeFetchText(`${origin}/llms.txt`, fetchImpl, 5000),
    safeFetchText(`${origin}/robots.txt`, fetchImpl, 5000),
  ]);

  if (!homeRes.ok && !homeRes.text) {
    throw new Error(
      `Could not reach ${domain} (${homeRes.status ? 'HTTP ' + homeRes.status : homeRes.error || 'network error'}).`
    );
  }

  const html = homeRes.text;
  const isShopify = detectShopify(html, homeRes.url);
  const title = extractTagText(html, 'title');
  const metaDesc = extractMeta(html, 'description');
  const ogTitle = extractMeta(html, 'og:title');
  const ogDesc = extractMeta(html, 'og:description');
  const ogImage = extractMeta(html, 'og:image');
  const canonical = extractCanonical(html);
  const h1 = extractTagText(html, 'h1');
  const brand =
    extractMeta(html, 'og:site_name') ||
    (title ? title.split(/[|\-–—]/)[0].trim().slice(0, 48) : '') ||
    domain;

  const homeNodes = extractJsonLdBlocks(html);
  const invalidJsonLdCount = homeNodes.filter((n) => n.__invalid).length;
  const hasOrgSchema = hasType(homeNodes, 'Organization') || hasType(homeNodes, 'Store') || hasType(homeNodes, 'OnlineStore');
  const hasFaqSchema = hasType(homeNodes, 'FAQPage');
  const hasWebSiteSchema = hasType(homeNodes, 'WebSite');
  const hasBreadcrumb = hasType(homeNodes, 'BreadcrumbList');

  const llmsOk =
    llmsRes.ok &&
    llmsRes.text.trim().length > 40 &&
    !/<!doctype html|<html/i.test(llmsRes.text.slice(0, 200));

  const robots = parseRobotsAiBots(robotsRes.ok ? robotsRes.text : '');
  const altStats = checkImageAlts(html);
  const productLinks = extractProductLinks(html, origin, 5);
  const sampleProductUrl = findSampleProductUrl(html, origin);

  let productAudit = {
    checked: false,
    url: sampleProductUrl,
    hasProductSchema: false,
    hasPrice: false,
    hasAvailability: false,
    hasBrand: false,
    hasGtinOrSku: false,
    hasRating: false,
    hasProductFaq: false,
    priceValue: '',
    currency: '',
  };

  if (sampleProductUrl && options.checkProduct !== false) {
    const prodRes = await safeFetchText(sampleProductUrl, fetchImpl, 7000);
    if (prodRes.ok && prodRes.text) {
      const pNodes = extractJsonLdBlocks(prodRes.text);
      const prodNode = findNode(pNodes, 'Product');
      const offer = prodNode?.offers
        ? Array.isArray(prodNode.offers)
          ? prodNode.offers[0]
          : prodNode.offers
        : null;
      const priceVal = offer?.price ?? offer?.lowPrice ?? '';
      productAudit = {
        checked: true,
        url: sampleProductUrl,
        hasProductSchema: Boolean(prodNode),
        hasPrice: priceVal !== '' && priceVal !== undefined && priceVal !== null,
        hasAvailability: Boolean(offer?.availability),
        hasBrand: Boolean(prodNode?.brand),
        hasGtinOrSku: Boolean(prodNode?.gtin || prodNode?.gtin13 || prodNode?.gtin12 || prodNode?.sku || prodNode?.mpn),
        hasRating: Boolean(prodNode?.aggregateRating),
        hasProductFaq: hasType(pNodes, 'FAQPage'),
        priceValue: priceVal ? String(priceVal) : '',
        currency: offer?.priceCurrency ? String(offer.priceCurrency) : '',
      };
      if (productLinks[0] && productAudit.priceValue) {
        productLinks[0].price = productAudit.priceValue;
        productLinks[0].currency = productAudit.currency || 'USD';
      }
    }
  }

  // ---- Transparent 0-100 Scoring ----
  const checks = [];
  let score = 0;

  const addCheck = (id, category, titleText, passed, points, maxPoints, fixHint, severity = 'medium') => {
    score += points;
    checks.push({ id, category, title: titleText, passed, points, maxPoints, fixHint, severity });
  };

  // 1. AI Crawler Access (20 pts)
  const blockedCount = robots.blocked.length;
  addCheck(
    'robots_ai',
    'AI Crawler Access',
    blockedCount === 0
      ? 'AI bots allowed in robots.txt'
      : `${blockedCount} AI bot(s) blocked: ${robots.blocked.join(', ')}`,
    blockedCount === 0,
    blockedCount === 0 ? 10 : Math.max(0, 10 - blockedCount * 2),
    10,
    blockedCount === 0
      ? 'Good — GPTBot, OAI-SearchBot, PerplexityBot, and ClaudeBot can read your store.'
      : 'Allow GPTBot, OAI-SearchBot, and PerplexityBot in robots.txt so AI shopping assistants can index your products.',
    'high'
  );
  addCheck(
    'llms_txt',
    'AI Crawler Access',
    llmsOk ? '/llms.txt found and valid' : 'Missing /llms.txt file',
    llmsOk,
    llmsOk ? 10 : 0,
    10,
    llmsOk
      ? 'Great — AI crawlers have a clean markdown summary of your store.'
      : 'Download the generated /llms.txt below and publish it at yourstore.com/llms.txt (or via a Shopify page/redirect).',
    'high'
  );

  // 2. Store Structured Data (25 pts)
  addCheck(
    'org_schema',
    'Structured Data',
    hasOrgSchema ? 'Organization / Store JSON-LD present' : 'Missing Organization / Store JSON-LD',
    hasOrgSchema,
    hasOrgSchema ? 12 : 0,
    12,
    hasOrgSchema
      ? 'Brand entity markup helps AI link your store policies and reputation.'
      : 'Add the generated Organization JSON-LD snippet to theme.liquid inside <head>.',
    'high'
  );
  addCheck(
    'faq_schema',
    'Structured Data',
    hasFaqSchema || productAudit.hasProductFaq ? 'FAQPage JSON-LD detected' : 'Missing FAQPage JSON-LD schema',
    hasFaqSchema || productAudit.hasProductFaq,
    hasFaqSchema || productAudit.hasProductFaq ? 8 : 0,
    8,
    hasFaqSchema || productAudit.hasProductFaq
      ? 'Direct Q&A markup helps ChatGPT and Google AI Overviews quote accurate answers.'
      : 'Add FAQPage JSON-LD answering sizing, ingredients, shipping, and return questions.',
    'medium'
  );
  addCheck(
    'valid_jsonld',
    'Structured Data',
    invalidJsonLdCount === 0 ? 'No broken JSON-LD blocks' : `${invalidJsonLdCount} broken JSON-LD block(s) found`,
    invalidJsonLdCount === 0,
    invalidJsonLdCount === 0 ? 5 : 0,
    5,
    invalidJsonLdCount === 0
      ? 'All detected JSON-LD scripts parsed cleanly.'
      : 'Fix syntax errors in your theme JSON-LD so crawlers do not discard product data.',
    'medium'
  );

  // 3. Product Page Schema (25 pts)
  if (productAudit.checked) {
    addCheck(
      'prod_schema',
      'Product Readiness',
      productAudit.hasProductSchema ? 'Product JSON-LD present on SKU page' : 'Missing Product JSON-LD on product page',
      productAudit.hasProductSchema,
      productAudit.hasProductSchema ? 7 : 0,
      7,
      productAudit.hasProductSchema
        ? `Verified on ${productAudit.url}`
        : 'Add schema.org/Product JSON-LD so AI assistants see structured SKU details.',
      'high'
    );
    addCheck(
      'prod_price',
      'Product Readiness',
      productAudit.hasPrice && productAudit.hasAvailability
        ? `Live price (${productAudit.currency || ''} ${productAudit.priceValue}) & stock in schema`
        : 'Incomplete price or stock availability in schema',
      productAudit.hasPrice && productAudit.hasAvailability,
      productAudit.hasPrice && productAudit.hasAvailability ? 6 : productAudit.hasPrice ? 3 : 0,
      6,
      'Ensure offers.price, offers.priceCurrency, and offers.availability match the live buy button to prevent stale quotes.',
      'high'
    );
    addCheck(
      'prod_gtin',
      'Product Readiness',
      productAudit.hasGtinOrSku && productAudit.hasBrand ? 'Brand & SKU/GTIN present in Product schema' : 'Missing GTIN/SKU or Brand in Product schema',
      productAudit.hasGtinOrSku && productAudit.hasBrand,
      productAudit.hasGtinOrSku && productAudit.hasBrand ? 6 : productAudit.hasBrand || productAudit.hasGtinOrSku ? 3 : 0,
      6,
      'Add barcode (GTIN-12/13), SKU, and Brand name to every Shopify variant for ChatGPT Shopping matching.',
      'medium'
    );
    addCheck(
      'prod_rating',
      'Product Readiness',
      productAudit.hasRating ? 'AggregateRating reviews linked in schema' : 'No review rating (AggregateRating) in schema',
      productAudit.hasRating,
      productAudit.hasRating ? 6 : 0,
      6,
      'Connect your reviews app to output AggregateRating JSON-LD — social proof strongly lifts AI recommendations.',
      'medium'
    );
  } else {
    // Fallback score weight when no /products/ URL discovered
    addCheck(
      'prod_discovery',
      'Product Readiness',
      'No /products/ link detected on homepage',
      false,
      8,
      25,
      'Link top hero products directly from your homepage so crawlers immediately reach SKU price and availability markup.',
      'medium'
    );
  }

  // 4. Metadata & Content Clarity (20 pts)
  const titleOk = title.length >= 20 && title.length <= 75;
  addCheck(
    'title_meta',
    'Content Clarity',
    titleOk ? `Strong page title (${title.length} chars)` : title ? `Page title length suboptimal (${title.length} chars)` : 'Missing <title> tag',
    titleOk,
    titleOk ? 6 : title ? 3 : 0,
    6,
    'Aim for 25–65 chars stating your brand, core product type, and key differentiator.',
    'low'
  );
  const descOk = metaDesc.length >= 70 && metaDesc.length <= 170;
  addCheck(
    'meta_desc',
    'Content Clarity',
    descOk ? `Clear meta description (${metaDesc.length} chars)` : metaDesc ? `Meta description too ${metaDesc.length < 70 ? 'short' : 'long'} (${metaDesc.length} chars)` : 'Missing meta description',
    descOk,
    descOk ? 6 : metaDesc ? 3 : 0,
    6,
    'Write a 90–155 char meta description summarizing who the product is for, price range, and USP.',
    'medium'
  );
  const ogOk = Boolean(ogTitle && ogDesc && ogImage);
  addCheck(
    'og_tags',
    'Content Clarity',
    ogOk ? 'Open Graph tags complete' : 'Incomplete Open Graph tags',
    ogOk,
    ogOk ? 4 : ogTitle || ogImage ? 2 : 0,
    4,
    'Complete og:title, og:description, and og:image for rich shopping previews.',
    'low'
  );
  const canonOk = Boolean(canonical);
  addCheck(
    'canonical',
    'Content Clarity',
    canonOk ? 'Canonical URL tag set' : 'Missing canonical link tag',
    canonOk,
    canonOk ? 4 : 0,
    4,
    'Set a canonical URL tag to avoid duplicate variant/collection URLs confusing AI rankers.',
    'low'
  );

  // 5. Image & Accessibility Signals (10 pts)
  const altOk = altStats.pct >= 80;
  addCheck(
    'img_alt',
    'Media Signals',
    `${altStats.pct}% of images have alt text (${altStats.withAlt}/${altStats.total})`,
    altOk,
    altOk ? 6 : Math.round((altStats.pct / 100) * 6),
    6,
    'Add descriptive alt text (color, size, material, use-case) to product images so multimodal AI can read them.',
    'low'
  );
  const h1Ok = Boolean(h1);
  addCheck(
    'h1_present',
    'Media Signals',
    h1Ok ? 'Clear H1 heading detected' : 'Missing homepage H1 heading',
    h1Ok,
    h1Ok ? 4 : 0,
    4,
    'Include one descriptive H1 summarizing what your store sells.',
    'low'
  );

  score = Math.max(0, Math.min(100, score));
  const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';
  const issues = checks.filter((c) => !c.passed).sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2 };
    return (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3);
  });

  const fixPack = buildFixPack({
    brand,
    url: origin,
    description: metaDesc || ogDesc,
    sampleProducts: productLinks,
    isShopify,
  });

  const contacts = {
    emails: extractPublicEmails(html),
    ...extractSocialHandles(html),
  };

  const result = {
    url: homeRes.url,
    origin,
    domain,
    brand,
    isShopify,
    score,
    grade,
    scannedAt: new Date().toISOString(),
    summary: {
      title,
      metaDesc,
      h1,
      hasLlmsTxt: llmsOk,
      hasOrgSchema,
      hasFaqSchema: hasFaqSchema || productAudit.hasProductFaq,
      hasWebSiteSchema,
      hasBreadcrumb,
      robotsBlocked: robots.blocked,
      altCoveragePct: altStats.pct,
      productAudit,
    },
    checks,
    issues,
    sampleProducts: productLinks,
    contacts,
    fixPack,
    aiTips: null,
  };

  const geminiTips = await analyzeWithOptionalGemini(result, options.env);
  if (geminiTips) result.aiTips = geminiTips;

  return result;
}
