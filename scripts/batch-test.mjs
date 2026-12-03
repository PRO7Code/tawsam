// Phase 0b acceptance run: scans every business in tests/businesses.csv against a deployed Worker
// and writes tests/results-<date>.csv for manual review.
// Usage: node scripts/batch-test.mjs https://tawsam-scan-dev.<account>.workers.dev
// Note: production quotas apply; raise SCANS_PER_VISITOR_PER_DAY in the dev Worker for the run.
import { readFile, writeFile } from 'node:fs/promises';

const base = process.argv[2];
if (!base) { console.error('Usage: node scripts/batch-test.mjs <worker-url>'); process.exit(1); }

const rows = (await readFile(new URL('../tests/businesses.csv', import.meta.url), 'utf8'))
  .split('\n').slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  .map((l) => { const [sector, input, sectorQuery, notes] = l.split(','); return { sector, input, sectorQuery, notes }; });

const out = [['sector', 'input', 'seconds', 'confirmed', 'estimated', 'unavailable', 'top_opportunity', 'error', 'scan_link', 'review_ok (fill in)', 'review_notes (fill in)']];
let under60 = 0;

for (const r of rows) {
  const t0 = Date.now();
  const res = await fetch(`${base}/api/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: r.input, sectorQuery: r.sectorQuery || '' }) });
  const counts = { confirmed: 0, estimated: 0, unavailable: 0 };
  let top = ''; let error = ''; let scanId = '';
  if (!res.ok) { error = (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`; }
  else {
    const text = await res.text();
    for (const p of text.split('\n\n')) {
      if (!p.startsWith('data: ')) continue;
      const e = JSON.parse(p.slice(6));
      if (e.type === 'finding') counts[e.finding.label]++;
      if (e.type === 'opportunities' && e.top) top = e.top.title;
      if (e.type === 'error') error = e.message;
      if (e.type === 'saved') scanId = e.scanId;
    }
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (Number(secs) <= 60) under60++;
  out.push([r.sector, r.input, secs, counts.confirmed, counts.estimated, counts.unavailable, top, error, scanId ? `${base}/r/${scanId}` : '', '', '']);
  console.log(`${r.input}: ${secs}s, ${counts.confirmed}/${counts.estimated}/${counts.unavailable}, ${top || error || '—'}`);
}

const csv = out.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
const file = new URL(`../tests/results-${new Date().toISOString().slice(0, 10)}.csv`, import.meta.url);
await writeFile(file, '﻿' + csv);
console.log(`\n${under60}/${rows.length} scans finished within 60 s (target: 90%). Results: ${file.pathname}`);
