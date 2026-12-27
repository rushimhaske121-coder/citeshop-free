// Zero-dependency local server for CiteShop AI Free Auditor (Node.js 20+)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditStoreUrl } from './src/scanner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const WAITLIST_FILE = path.join(__dirname, 'waitlist.local.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64_000) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (url.pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      mode: 'node-local',
      hasGemini: Boolean(process.env.GEMINI_API_KEY),
    });
  }

  if (url.pathname === '/api/audit' && req.method === 'POST') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const result = await auditStoreUrl(body.url, { env: process.env });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Audit failed.' });
    }
  }

  if (url.pathname === '/api/waitlist' && req.method === 'POST') {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      const storeUrl = String(body.storeUrl || '').trim().slice(0, 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      }
      let list = [];
      try {
        list = JSON.parse(await fs.readFile(WAITLIST_FILE, 'utf8'));
      } catch {
        list = [];
      }
      list.push({ email, storeUrl, createdAt: new Date().toISOString() });
      await fs.writeFile(WAITLIST_FILE, JSON.stringify(list, null, 2));
      return sendJson(res, 200, { ok: true, message: 'Request saved! We will send your full fix pack soon.' });
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Could not save request.' });
    }
  }

  // Static files
  let rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const safePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const data = await fs.readFile(safePath);
    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`CiteShop AI Free Auditor running at http://localhost:${PORT}`);
});
