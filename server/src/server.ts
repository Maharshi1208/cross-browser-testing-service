import express from 'express';
import cors from 'cors';
import { exec } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';

const app = express();
app.use(cors());
app.use(express.json());

const REPORTS_DIR = path.resolve('reports');
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

/** ---- Presets: add/edit for your clients/environments ---- */
const PRESETS: Record<string, string> = {
  example: 'https://example.com',
  staging: 'https://example.com', // change to your staging
  prod:    'https://example.com', // change to your prod
};

/** ---- Request schema ---- */
const RunSchema = z.object({
  url: z.string().url().optional(),               // optional if preset provided
  preset: z.string().toLowerCase().optional(),    // e.g., 'staging' | 'prod'
  browsers: z
    .array(z.enum(['chromium', 'firefox', 'webkit']))
    .nonempty('Choose at least one browser.')
    .optional(),
});
type RunInput = z.infer<typeof RunSchema>;

/** ---- Helpers ---- */
function tsStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** Create a simple HTML summary that links to each browser’s report */
function writeSummaryHTML(dir: string, entries: { browser: string; link: string; status: 'ok' | 'error'; note?: string }[]) {
  const rows = entries.map(e => `
    <tr>
      <td>${e.browser}</td>
      <td>${e.status === 'ok' ? `<a href="${e.link}">Open report</a>` : 'failed'}</td>
      <td>${e.note ?? ''}</td>
    </tr>
  `).join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Cross-Browser Run Summary</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 24px; }
    table { border-collapse: collapse; width: 100%; max-width: 900px; }
    th, td { border: 1px solid #ddd; padding: 8px; }
    th { background: #f6f6f6; text-align: left; }
    .ok { color: #0a8; }
    .error { color: #d33; }
    code { background: #f5f5f5; padding: 2px 4px; border-radius: 4px; }
  </style>
</head>
<body>
  <h1>Run summary</h1>
  <p>Saved under <code>${path.basename(dir)}</code></p>
  <table>
    <thead><tr><th>Browser</th><th>Report</th><th>Notes</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf-8');
}

/** Run one browser and stash its HTML report under reports/<stamp>/<browser>/ */
function runBrowser({
  browser,
  url,
  stampDir,
}: { browser: 'chromium' | 'firefox' | 'webkit'; url: string; stampDir: string; }): Promise<{ status: 'ok' | 'error'; note?: string; link?: string; }> {
  return new Promise((resolve) => {
    const browserOut = path.join(stampDir, browser);
    fs.mkdirSync(browserOut, { recursive: true });

    // Playwright will write to ./playwright-report; we’ll move it afterwards
    const cmd = `TARGET_URL=${url} npx playwright test --project=${browser} --reporter=html`;

    exec(cmd, { env: { ...process.env, TARGET_URL: url } }, (error, stdout, stderr) => {
      // Move the freshly generated report directory if it exists
      const PW_REPORT_DIR = path.resolve('playwright-report');
      if (fs.existsSync(PW_REPORT_DIR)) {
        // Move/replace any existing browser report directory
        if (fs.existsSync(browserOut)) fs.rmSync(browserOut, { recursive: true, force: true });
        fs.renameSync(PW_REPORT_DIR, browserOut);
      } else {
        fs.writeFileSync(path.join(browserOut, 'README.txt'), 'No HTML report produced by Playwright.');
      }

      const link = `/reports/${path.basename(stampDir)}/${browser}/index.html`;
      if (error) {
        // Even on failures Playwright usually generates a report — we still return the link
        return resolve({ status: 'error', note: error.message.split('\n')[0], link });
      }
      return resolve({ status: 'ok', link });
    });
  });
}

/** Static hosting for saved reports and the tiny web UI */
app.use('/reports', express.static(REPORTS_DIR));
app.use('/', express.static(path.resolve('public')));

/** POST /run — trigger a run */
app.post('/run', async (req, res) => {
  let parsed: RunInput;
  try {
    parsed = RunSchema.parse(req.body ?? {});
  } catch (err) {
    return res.status(400).json({ error: 'Invalid input', details: err instanceof Error ? err.message : String(err) });
  }

  // Resolve URL: preset wins if provided; else use url; else fallback to example
  const presetUrl = parsed.preset ? PRESETS[parsed.preset] : undefined;
  const url = presetUrl ?? parsed.url ?? PRESETS.example;

  // Pick browsers: user input or default to all three
  const requested = parsed.browsers ?? ['chromium', 'firefox', 'webkit'];

  const stamp = tsStamp();
  const stampDir = path.join(REPORTS_DIR, stamp);
  fs.mkdirSync(stampDir, { recursive: true });

  const results: { browser: any; status: 'ok' | 'error'; link?: string; note?: string }[] = [];

  // Run each browser sequentially to avoid report directory clobbering
  for (const b of requested) {
    // If webkit tends to fail on your WSL, we still try it; failure won’t stop the others.
    /* eslint-disable no-await-in-loop */
    const r = await runBrowser({ browser: b as any, url, stampDir });
    results.push({ browser: b, ...r });
  }

  // Write a summary index.html that links to each per-browser report
  writeSummaryHTML(stampDir, results.map(r => ({
    browser: String(r.browser),
    link: r.link ?? '#',
    status: r.status,
    note: r.note,
  })));

  // Build response
  const summaryUrl = `/reports/${stamp}/index.html`;
  const payload = {
    status: results.every(r => r.status === 'ok') ? 'ok' : 'completed-with-errors',
    url,
    preset: parsed.preset ?? null,
    results,
    summaryUrl,
  };

  // If at least one browser ran, return 200; else 500
  const anyRan = results.length > 0;
  const httpStatus = anyRan ? 200 : 500;
  return res.status(httpStatus).json(payload);
});

/** GET /runs — list saved summaries */
app.get('/runs', (_req, res) => {
  const items = fs.readdirSync(REPORTS_DIR)
    .filter(name => fs.existsSync(path.join(REPORTS_DIR, name, 'index.html')))
    .sort()
    .reverse()
    .map(name => ({ stamp: name, summaryUrl: `/reports/${name}/index.html` }));
  res.json(items);
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(`Cross-browser service running at http://localhost:${PORT}`);
});
