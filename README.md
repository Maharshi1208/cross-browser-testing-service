# Cross-Browser Testing Service 🚦

Run the **same E2E tests** on **Chromium, Firefox, and WebKit** (Safari engine) via **Playwright**.
Trigger tests via a tiny **Express API**, and get a **timestamped HTML report** you can download or share.

## Features
- 🔁 Cross-browser by default (Chromium, Firefox, WebKit)
- 🛰️ API endpoint to **trigger tests on demand**
- 🗂️ **Timestamped HTML reports** exposed at `/reports/<stamp>/index.html`
- ⚙️ GitHub Actions CI that installs OS deps and **runs WebKit in the cloud**

## Quick Start (Local)
```bash
# 1) Run API
npm run dev

# 2) Trigger tests for any URL (Chromium + Firefox by default)
curl -X POST http://localhost:8080/run \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com","browsers":["chromium","firefox"]}'
# Response → { "status":"ok", "reportUrl":"/reports/<STAMP>/index.html" }

# 3) Open the report in your browser:
http://localhost:8080/reports/<STAMP>/index.html
