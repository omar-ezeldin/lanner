// Makes the moving pictures of the README. The app is filmed with its made-up chats, so `npx vite` must run in frontend/.
//   node docs/readme/make.mjs hero [folder for the frames]
//   node docs/readme/make.mjs app  [folder for the frames]   APP=http://localhost:5173/
// It needs ffmpeg, and Playwright with its Chromium (npx playwright install chromium).
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright');
const here = fileURLToPath(new URL('.', import.meta.url));
const frames = `${process.argv[3] ?? tmpdir()}/lanner-readme`;
const FPS = 25, SECONDS = 5.2;
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
async function hero() {
  await Promise.all(['day', 'night'].map(async (look) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 560 } });
    const into = `${frames}/${look}`, count = Math.round(FPS * SECONDS);
    rmSync(into, { recursive: true, force: true });
    mkdirSync(into, { recursive: true });
    await page.goto(new URL('hero.html', import.meta.url).href);
    await page.evaluate(() => document.fonts.load('800 40px Jakarta'));
    for (let i = 0; i < count; i++) {
      await page.evaluate(([look, t]) => show(look, t), [look, i / count]);
      await page.screenshot({ path: `${into}/${String(i).padStart(3, '0')}.png`, omitBackground: true });
    }
    // For whoever asked their computer for less motion
    await page.evaluate((look) => show(look, 0, { u: 0.76 }), look);
    await page.screenshot({ path: `${into}/still.png`, omitBackground: true });
    ffmpeg('-framerate', String(FPS), '-i', `${into}/%03d.png`, '-c:v', 'libwebp_anim', '-quality', '72', '-compression_level', '5', '-loop', '0', `${here}hero-${look}.webp`);
    ffmpeg('-i', `${into}/still.png`, '-c:v', 'libwebp', '-quality', '86', `${here}hero-${look}-still.webp`);
  }));
}

/** A walk through the app, with a pointer that can be seen. */
async function app() {
  const into = `${frames}/app`;
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(process.env.APP ?? 'http://localhost:5173/');
  await page.locator('[data-chat-id]').first().waitFor();
  await page.locator('[data-chat-id]', { hasText: 'Family' }).click();
  await page.evaluate(() => {
    const dot = document.createElement('div');
    dot.id = 'pointer';
    dot.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11.5-7 .9L8.3 21z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    dot.style.cssText = 'position:fixed;left:-4px;top:-2px;z-index:2147483647;pointer-events:none;view-transition-name:pointer';
    dot.popover = 'manual';
    dot.style.background = 'none'; dot.style.border = '0'; dot.style.padding = '0'; dot.style.margin = '0'; dot.style.overflow = 'visible';
    document.body.append(dot);
    dot.showPopover();
    addEventListener('pointermove', (e) => { dot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`; }, true);
  });
  let at = [760, 640];
  await page.mouse.move(...at);
  await page.waitForTimeout(900);
  const go = async (x, y, ms = 420) => {
    const from = at, start = Date.now();
    for (let t = 0; t < 1; ) {
      t = Math.min(1, (Date.now() - start) / ms);
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      await page.mouse.move(from[0] + (x - from[0]) * e, from[1] + (y - from[1]) * e);
      await page.waitForTimeout(12);
    }
    at = [x, y];
  };
  const press = async (thing) => {
    const box = await thing.boundingBox();
    await go(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
  };
  const cdp = await page.context().newCDPSession(page), seen = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const name = `${String(seen.length).padStart(4, '0')}.jpg`;
    writeFileSync(`${into}/${name}`, Buffer.from(data, 'base64'));
    seen.push([name, metadata.timestamp]);
    void cdp.send('Page.screencastFrameAck', { sessionId });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92 });
  await page.waitForTimeout(500);
  // A chat, an answer in it
  await press(page.locator('[data-chat-id]', { hasText: 'Nour Hassan' }));
  await page.waitForTimeout(650);
  await press(page.getByRole('textbox', { name: /message/i }).last());
  await page.keyboard.type('Got it, see you at 8', { delay: 42 });
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1000);
  // A photo, out of its message and back into it
  await press(page.locator('[data-chat-id]', { hasText: 'Family' }));
  await page.waitForTimeout(600);
  await go(620, 300);
  for (let i = 0; i < 14; i++) {
    await page.mouse.wheel(0, -20);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(350);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(1200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  // The light on, and off again
  const light = page.getByRole('button', { name: /theme|light|dark/i }).first();
  await press(light);
  await page.waitForTimeout(1300);
  await press(light);
  await page.waitForTimeout(900);
  await go(760, 640);
  await page.waitForTimeout(300);
  await cdp.send('Page.stopScreencast');
  const end = seen.at(-1)[1] + 0.4;
  writeFileSync(`${into}/list.txt`, seen.map(([name, t], i) => `file '${name}'\nduration ${((seen[i + 1]?.[1] ?? end) - t).toFixed(4)}`).join('\n'));
  ffmpeg('-f', 'concat', '-safe', '0', '-i', `${into}/list.txt`, '-vf', `fps=${FPS},scale=1120:-1:flags=lanczos`, '-c:v', 'libwebp_anim', '-quality', '68', '-compression_level', '5', '-loop', '0', `${here}app.webp`);
  console.log(`${seen.length} pictures, ${(end - seen[0][1]).toFixed(1)} s`);
}

await (process.argv[2] === 'app' ? app() : hero());
await browser.close();
