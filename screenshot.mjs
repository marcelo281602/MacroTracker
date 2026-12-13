// node screenshot.mjs <url> [label] [--w=390] [--h=844] [--dpr=2] [--full]
// Saves to ./temporary screenshots/screenshot-N[-label].png (never overwrites).
import puppeteer from 'puppeteer-core';
import { mkdirSync, readdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => {
  const [k, v] = a.slice(2).split('=');
  return [k, v ?? true];
}));
const [url = 'http://localhost:3000', label] = args.filter((a) => !a.startsWith('--'));
const OUT = join(process.cwd(), 'temporary screenshots');
mkdirSync(OUT, { recursive: true });
const n = readdirSync(OUT).map((f) => Number((f.match(/^screenshot-(\d+)/) || [])[1] || 0)).reduce((a, b) => Math.max(a, b), 0) + 1;
const file = join(OUT, `screenshot-${n}${label ? `-${label}` : ''}.png`);

const scratch = 'D:/Claude Code/_scratch';
mkdirSync(scratch, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  userDataDir: mkdtempSync(join(scratch, 'shot-profile-')),
  headless: true,
});
const page = await browser.newPage();
await page.setViewport({ width: Number(flags.w || 390), height: Number(flags.h || 844), deviceScaleFactor: Number(flags.dpr || 2) });
await page.goto(url, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 400));
await page.screenshot({ path: file, fullPage: Boolean(flags.full) });
await browser.close();
console.log(file);
