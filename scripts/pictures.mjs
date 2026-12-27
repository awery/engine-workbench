/**
 * Takes the pictures of the engines for the engine list, and the one that links to
 * the site are shown with. Needs Chrome, a graphics card and Node 22.
 *
 *   npm run pictures                  all of them
 *   npm run pictures v8-crossplane    those of these engines alone
 *   npm run pictures preview          the one for links
 *
 * `CHROME` names the browser when it is not /usr/bin/google-chrome.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = process.env.OUT ?? join(ROOT, 'src/ui/pictures');
/** what the pictures measure in the list, three times over for the sharpest screens */
const SIZE = { width: 360, height: 270 };

/** the picture for links: in public/, for its address must not change from one build to the next */
const PREVIEW = join(process.env.OUT ?? join(ROOT, 'public'), 'preview.jpg');
/** its size is the one the sites that show links ask for; one engine large, for it is often shown small */
const PREVIEW_SIZE = { width: 1200, height: 630 };
const PREVIEW_ENGINES = [
  { id: 'radial-nine', x: 0, y: 0, width: 796, height: 630 },
  { id: 'turbofan', x: 804, y: 0, width: 396, height: 311 },
  { id: 'steam-locomotive', x: 804, y: 319, width: 396, height: 311 },
];

/**
 * Most engines are taken as they come on to the bench. For the others: `cut`, the
 * cutaway, or null for the whole engine; `closer`, how many times nearer the camera
 * comes; `shift`, how far it looks past the middle, to the right and down, as shares
 * of the picture.
 */
const POSES = {
  'steam-locomotive': { closer: 0.72, shift: [0.02, 0.1] },
  'tgv-sud-est': { closer: 0.78, shift: [0.09, 0.02] },
};

/** Drives a page of Chrome over its debugging protocol. */
async function openChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'engine-pictures-'));
  const chrome = spawn(
    process.env.CHROME ?? '/usr/bin/google-chrome',
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--enable-gpu', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const close = async () => {
    const gone = new Promise((resolve) => chrome.once('exit', resolve));
    chrome.kill();
    await gone;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const address = await new Promise((resolve, reject) => {
      let said = '';
      chrome.once('error', reject);
      chrome.once('exit', () => reject(new Error(`Chrome did not start:\n${said}`)));
      chrome.stderr.on('data', (d) => {
        said += d;
        const m = said.match(/DevTools listening on (ws:\S+)/);
        if (m) resolve(m[1]);
      });
    });
    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const waiting = new Map();
    let last = 0;
    socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      if (!waiting.has(id)) return;
      const { resolve, reject } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    };
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        waiting.set(++last, { resolve, reject });
        socket.send(JSON.stringify({ id: last, method, params, sessionId }));
      });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    /** run a function in the page and take what it returns */
    const run = async (fn, ...args) => {
      const { result, exceptionDetails } = await page('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    return { page, run, close };
  } catch (err) {
    await close();
    throw err;
  }
}

/** In the page: wait for the engine, pose it, and take its picture. */
async function takePicture(id, pose, { width, height }, type, quality) {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let k = 0; window.bench?.definition?.id !== id; k++) {
    if (k > 600) throw new Error(`${id} was not put on the bench`);
    await pause(100);
  }
  const { bench } = window;
  const { stage } = bench;
  bench.setPaused(true);
  stage.adaptive = false;
  for (const g of bench.flowOn.keys()) bench.setFlowGroup(g, false);
  bench.setBackdrop('#2b333d');
  const cut = pose.cut === undefined ? bench.cut?.id ?? null : pose.cut;
  bench.setCut(cut, false);
  const cam = bench.cut?.camera ?? bench.instance.view.cameraHome;
  // the picture has a shape of its own
  const three = stage.camera;
  stage.resize = () => {};
  stage.renderer.setPixelRatio(1);
  stage.renderer.setSize(width * 2, height * 2, false);
  three.aspect = width / height;
  // a little longer a lens than the bench has: the engine fills the picture
  three.fov = 30;
  const [right, down] = pose.shift ?? [0, 0];
  three.setViewOffset(width, height, right * width, down * height, width, height);
  const closer = pose.closer ?? 1;
  const at = cam.position.map((p, k) => cam.target[k] + (p - cam.target[k]) / closer);
  const look = () => {
    stage.controls.target.set(...cam.target);
    three.position.set(...at);
    three.lookAt(...cam.target);
  };
  // a few frames, for the shadows and whatever follows the camera
  for (let k = 0; k < 4; k++) {
    look();
    bench.instance.view.update({ dtReal: 0, timeScale: 1, paused: true, units: 'metric' });
    stage.renderer.render(stage.scene, three);
    await pause(60);
  }
  look();
  stage.renderer.render(stage.scene, three);
  const small = document.createElement('canvas');
  small.width = width;
  small.height = height;
  const g = small.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(stage.renderer.domElement, 0, 0, width, height);
  return small.toDataURL(type, quality);
}

/** In the page: put pictures together on one, with the name over the first. */
async function putTogether(pictures, { width, height }) {
  const sheet = document.createElement('canvas');
  sheet.width = width;
  sheet.height = height;
  const g = sheet.getContext('2d');
  g.fillStyle = '#191919';
  g.fillRect(0, 0, width, height);
  for (const p of pictures) {
    const image = new Image();
    image.src = p.url;
    await image.decode();
    g.drawImage(image, p.x, p.y, p.width, p.height);
  }
  const [{ x, y, width: w, height: h }] = pictures;
  const shade = g.createLinearGradient(0, y + h - 210, 0, y + h);
  shade.addColorStop(0, 'rgba(18, 20, 23, 0)');
  shade.addColorStop(0.55, 'rgba(18, 20, 23, 0.86)');
  shade.addColorStop(1, 'rgba(18, 20, 23, 0.96)');
  g.fillStyle = shade;
  g.fillRect(x, y + h - 210, w, 210);
  g.fillStyle = '#efefef';
  g.font = `700 68px ${getComputedStyle(document.body).fontFamily}`;
  g.fillText('Engine Workbench', x + 36, y + h - 44);
  return sheet.toDataURL('image/jpeg', 0.86);
}

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1', watch: null } });
await server.listen();
const site = `http://127.0.0.1:${server.httpServer.address().port}/`;
let chrome;
try {
  chrome = await openChrome();
  const { page, run } = chrome;
  await page('Emulation.setDeviceMetricsOverride', { width: 1000, height: 750, deviceScaleFactor: 1, mobile: false });
  const { ENGINES } = await server.ssrLoadModule('/src/engines/index.ts');
  const ids = ENGINES.filter((e) => e.status === 'available').map((e) => e.id);
  const asked = process.argv.slice(2);
  for (const id of asked) if (id !== 'preview' && !ids.includes(id)) throw new Error(`There is no engine "${id}". There are ${ids.join(', ')}.`);
  const take = async (id, size, type, quality) => {
    await page('Page.navigate', { url: `${site}?engine=${id}` });
    return run(takePicture, id, POSES[id] ?? {}, size, type, quality);
  };
  const save = (file, url) => {
    const bytes = Buffer.from(url.split(',')[1], 'base64');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    console.log(`${basename(file)}  ${(bytes.length / 1024).toFixed(1)} KB`);
  };
  for (const id of asked.length ? ids.filter((i) => asked.includes(i)) : ids) {
    save(join(OUT, `${id}.webp`), await take(id, SIZE, 'image/webp', 0.82));
  }
  if (!asked.length || asked.includes('preview')) {
    const pictures = [];
    for (const { id, ...place } of PREVIEW_ENGINES) pictures.push({ ...place, url: await take(id, place, 'image/png') });
    save(PREVIEW, await run(putTogether, pictures, PREVIEW_SIZE));
  }
} finally {
  await chrome?.close();
  await server.close();
}
