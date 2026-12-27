const $ = (id) => document.getElementById(id);

let lastAudit = null;
let toastTimer = null;

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function setStat(id, ok, goodText, badText) {
  const el = $(id);
  el.textContent = ok ? goodText : badText;
  el.style.color = ok ? 'var(--good)' : 'var(--bad)';
}

function renderAudit(data) {
  lastAudit = data;
  $('results').classList.remove('hidden');

  const score = data.score;
  $('res-score').textContent = score;
  const arc = $('score-arc');
  const circumference = 314.16;
  arc.style.strokeDashoffset = String(circumference - (circumference * score) / 100);
  arc.style.stroke = score >= 75 ? 'var(--good)' : score >= 50 ? 'var(--warn)' : 'var(--bad)';

  $('res-brand').textContent = data.brand || data.domain;
  $('res-url').textContent = data.url;
  $('res-platform').textContent = data.isShopify ? 'Shopify Detected' : 'Web Store';
  $('res-grade').textContent = `Grade ${data.grade}`;
  $('res-grade').className = score >= 75 ? 'badge badge-accent' : score >= 50 ? 'badge badge-warn' : 'badge badge-bad';

  const count = data.issues.length;
  $('res-issue-count').textContent = count === 0 ? 'No issues' : `${count} fix${count === 1 ? '' : 'es'} found`;
  $('res-issue-count').className = count === 0 ? 'badge badge-accent' : 'badge badge-warn';

  setStat('stat-llms', data.summary.hasLlmsTxt, 'Found ✓', 'Missing');
  const blocked = data.summary.robotsBlocked.length;
  setStat('stat-bots', blocked === 0, 'All Allowed ✓', `${blocked} Blocked`);
  const pa = data.summary.productAudit;
  setStat('stat-product', pa.hasProductSchema, pa.hasPrice ? `OK (${pa.currency || '$'}${pa.priceValue})` : 'Partial', pa.checked ? 'Missing' : 'Not linked');
  setStat('stat-faq', data.summary.hasFaqSchema, 'Found ✓', 'Missing');

  $('res-product-checked').textContent = pa.checked ? `SKU checked: ${pa.url.replace(data.origin, '')}` : '';

  if (data.aiTips && data.aiTips.length) {
    $('ai-tips-panel').classList.remove('hidden');
    $('ai-tips-list').innerHTML = data.aiTips.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
  } else {
    $('ai-tips-panel').classList.add('hidden');
  }

  $('checks-list').innerHTML = data.checks.map((c) => `
    <div class="check-row">
      <div class="check-left">
        <span class="status-dot ${c.passed ? 'status-pass' : 'status-fail'}" aria-hidden="true">${c.passed ? '✓' : '!'}</span>
        <div>
          <span class="check-cat">${escapeHtml(c.category)}</span>
          <p class="check-title">${escapeHtml(c.title)}</p>
          <p class="check-fix">${escapeHtml(c.fixHint)}</p>
        </div>
      </div>
      <span class="check-pts">${c.points}/${c.maxPoints}</span>
    </div>
  `).join('');

  $('out-llms').textContent = data.fixPack.llmsTxt;
  $('out-jsonld').textContent = data.fixPack.jsonLd;
  $('waitlist-msg').classList.add('hidden');

  $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function runAudit(url) {
  const errBox = $('error-box');
  errBox.classList.add('hidden');
  $('results').classList.add('hidden');
  $('loading-panel').classList.remove('hidden');
  $('scan-btn').disabled = true;
  $('scan-btn-label').textContent = 'Scanning…';

  try {
    const res = await fetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not audit that store.');
    renderAudit(data);
  } catch (err) {
    errBox.textContent = err.message || 'Network error while scanning.';
    errBox.classList.remove('hidden');
  } finally {
    $('loading-panel').classList.add('hidden');
    $('scan-btn').disabled = false;
    $('scan-btn-label').textContent = 'Run Free Audit';
  }
}

$('audit-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const val = $('store-url').value.trim();
  if (!val) {
    $('error-box').textContent = 'Please enter a Shopify or store domain (for example: dogishuman.com).';
    $('error-box').classList.remove('hidden');
    return;
  }
  runAudit(val);
});

document.querySelectorAll('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('store-url').value = btn.dataset.sample;
    runAudit(btn.dataset.sample);
  });
});

$('copy-llms').addEventListener('click', () => {
  if (!lastAudit) return;
  navigator.clipboard?.writeText(lastAudit.fixPack.llmsTxt);
  showToast('Copied /llms.txt to clipboard');
});

$('dl-llms').addEventListener('click', () => {
  if (!lastAudit) return;
  const blob = new Blob([lastAudit.fixPack.llmsTxt], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${lastAudit.domain}-llms.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('Downloaded llms.txt');
});

$('copy-jsonld').addEventListener('click', () => {
  if (!lastAudit) return;
  navigator.clipboard?.writeText(lastAudit.fixPack.jsonLd);
  showToast('Copied JSON-LD snippet');
});

$('waitlist-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('waitlist-email').value.trim();
  const msgEl = $('waitlist-msg');
  try {
    const res = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, storeUrl: lastAudit?.url || '' }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not submit.');
    msgEl.textContent = data.message;
    msgEl.style.color = 'var(--good)';
    msgEl.classList.remove('hidden');
    $('waitlist-email').value = '';
    showToast('Request received!');
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.style.color = 'var(--bad)';
    msgEl.classList.remove('hidden');
  }
});
