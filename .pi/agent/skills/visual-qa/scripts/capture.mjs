#!/usr/bin/env node
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node capture.mjs --url URL --out DIRECTORY [--wait-ms 1500]');
  console.log('Uses project Playwright or PI_VISUAL_QA_PLAYWRIGHT. Does not install packages or start servers.');
  process.exit(0);
}
const options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--url', '--out', '--wait-ms'].includes(args[i]) || args[i + 1] === undefined) {
    throw new Error('Expected --url URL --out DIRECTORY [--wait-ms INTEGER]. Use --help.');
  }
  options[args[i].slice(2)] = args[i + 1];
}
if (!options.url || !options.out) throw new Error('--url and --out are required.');
const url = new URL(options.url);
if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use an http(s) URL for the running app.');
const waitMs = Number(options['wait-ms'] ?? 1500);
if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 60000) throw new Error('--wait-ms must be an integer from 0 to 60000.');

async function withDeadline(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms} ms.`)), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadPlaywright() {
  const bases = [join(process.cwd(), 'package.json'), join(homedir(), '.pi/agent/npm/package.json')];
  const candidates = [];
  if (process.env.PI_VISUAL_QA_PLAYWRIGHT) candidates.push(process.env.PI_VISUAL_QA_PLAYWRIGHT);
  for (const base of bases) {
    const req = createRequire(base);
    for (const name of ['playwright', '@playwright/test']) {
      try { candidates.push(req.resolve(name)); } catch { /* Try the next installed candidate. */ }
    }
  }
  for (const candidate of candidates) {
    try {
      const loaded = createRequire(join(process.cwd(), 'package.json'))(candidate);
      if (loaded.chromium) return loaded;
    } catch { /* Report one actionable error if no candidate works. */ }
  }
  throw new Error('Playwright is unavailable. Use the project browser harness, install Playwright under its dependency policy, or set PI_VISUAL_QA_PLAYWRIGHT to an installed package entry.');
}

const { chromium } = await loadPlaywright();
const out = resolve(options.out);
await mkdir(out, { recursive: true });
const report = {
  kind: 'smoke-capture', url: url.href, capturedAt: new Date().toISOString(),
  note: 'Screenshots require visual inspection. RAF rate is not proof of completed GPU frames or real phone performance.',
  captures: [],
};
let browser;
try {
  browser = await withDeadline(chromium.launch({ timeout: 15000 }), 17000, 'Browser launch');
  for (const profile of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile-sized', width: 390, height: 844 }]) {
    const page = await withDeadline(browser.newPage({ viewport: { width: profile.width, height: profile.height }, deviceScaleFactor: 1 }), 10000, 'Page creation');
    const consoleErrors = [], pageErrors = [], failedRequests = [], httpFailures = [];
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 1000)); });
    page.on('pageerror', e => pageErrors.push(e.message.slice(0, 1000)));
    page.on('requestfailed', r => failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) httpFailures.push({ url: r.url(), status: r.status() }); });
    try {
      const response = await page.goto(url.href, { waitUntil: 'load', timeout: 45000 });
      await page.waitForTimeout(waitMs);
      const measurement = await withDeadline(page.evaluate(async () => {
        const start = performance.now();
        let callbacks = 0;
        await new Promise((done, reject) => {
          const deadline = setTimeout(() => reject(new Error('RAF sampling did not complete within 6 seconds.')), 6000);
          const tick = now => { callbacks++; if (now - start < 2000) requestAnimationFrame(tick); else { clearTimeout(deadline); done(); } };
          requestAnimationFrame(tick);
        });
        const seconds = (performance.now() - start) / 1000;
        return {
          rafCallbacksPerSecond: callbacks / seconds, sampleSeconds: seconds,
          dpr: devicePixelRatio, userAgent: navigator.userAgent,
          viewport: [innerWidth, innerHeight], document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
          canvases: Array.from(document.querySelectorAll('canvas'), c => ({ width: c.width, height: c.height, css: [c.clientWidth, c.clientHeight] })),
        };
      }), 10000, 'Browser measurement');
      const screenshot = join(out, `${profile.name}.png`);
      await page.screenshot({ path: screenshot, fullPage: false, timeout: 15000 });
      report.captures.push({ profile: profile.name, status: response?.status(), screenshot, ...measurement, consoleErrors, pageErrors, failedRequests, httpFailures });
    } catch (error) {
      report.captures.push({ profile: profile.name, error: String(error), consoleErrors, pageErrors, failedRequests, httpFailures });
    } finally {
      await withDeadline(page.close(), 5000, 'Page cleanup').catch(error => {
        report.cleanupError = String(error.message);
        process.exitCode = 1;
      });
    }
  }
} catch (error) {
  report.error = String(error.message || error).split('\n')[0];
  process.exitCode = 1;
} finally {
  if (browser) await withDeadline(browser.close(), 5000, 'Browser cleanup').catch(error => {
    report.cleanupError = String(error.message);
    process.exitCode = 1;
  });
  await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ report: join(out, 'report.json'), error: report.error, captures: report.captures.map(c => ({ profile: c.profile, screenshot: c.screenshot, error: c.error, pageErrors: c.pageErrors.length, consoleErrors: c.consoleErrors.length, httpFailures: c.httpFailures.length })) }, null, 2));
if (report.captures.some(c => c.error || c.pageErrors.length)) process.exitCode = 1;
if (report.cleanupError) process.exit(1);
