import express from 'express';
import cors from 'cors';
import { exec } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const app = express();
app.use(cors());
app.use(express.json());

const REPORTS_DIR = path.resolve('reports');
// serve static reports (so you can open them in browser)
app.use('/reports', express.static(REPORTS_DIR));

/**
 * POST /run
 * body: { url?: string, browsers?: string[] }
 * runs playwright and saves HTML report in reports/<timestamp>/
 */
app.post('/run', async (req, res) => {
  const url = (req.body?.url as string) || 'https://example.com';
  const browsers = (req.body?.browsers as string[]) || ['chromium','firefox']; // skip webkit locally for now
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(REPORTS_DIR, stamp);

  fs.mkdirSync(outDir, { recursive: true });

  // Build Playwright command
  const projects = browsers.map(b => `--project=${b}`).join(' ');
  // Use HTML reporter and output to a temp dir; we'll copy after
  const cmd = `TARGET_URL=${url} npx playwright test ${projects} --reporter=html`;

  console.log('Running:', cmd);
  exec(cmd, { env: { ...process.env, TARGET_URL: url } }, (error, stdout, stderr) => {
    console.log(stdout); console.error(stderr);

    // Playwright writes report to ./playwright-report by default; move it to our timestamped folder
    const PW_REPORT_DIR = path.resolve('playwright-report');
    if (fs.existsSync(PW_REPORT_DIR)) {
      // Move existing report into the timestamped directory
      fs.renameSync(PW_REPORT_DIR, outDir);
    } else {
      // fallback: create a note
      fs.writeFileSync(path.join(outDir, 'README.txt'), 'No report found.');
    }

    const link = `/reports/${stamp}/index.html`;
    if (error) {
      return res.status(200).json({
        status: 'completed-with-errors',
        error: error.message,
        reportUrl: link,
      });
    }
    return res.json({ status: 'ok', reportUrl: link });
  });
});

/** GET /runs — list saved reports */
app.get('/runs', (_req, res) => {
  if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const items = fs.readdirSync(REPORTS_DIR)
    .filter(name => fs.existsSync(path.join(REPORTS_DIR, name, 'index.html')))
    .sort()
    .reverse()
    .map(name => ({ stamp: name, reportUrl: `/reports/${name}/index.html` }));
  res.json(items);
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
  console.log(`Cross-browser service running at http://localhost:${PORT}`);
});

