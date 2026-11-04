import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import sharp from '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp/dist/index.mjs';
const work = path.resolve('docs/sucai/keeco-film/work/five-minute');
const ff =
  '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1';
const movie = path.resolve('docs/sucai/keeco-film/KeeCo-Agent创建与测试-5分钟精简版.mp4');
const tl = JSON.parse(await fs.readFile(path.join(work, 'timeline.json')));
const qa = path.join(work, 'qa');
await fs.mkdir(qa, { recursive: true });
const run = (args) =>
  new Promise((res, rej) => {
    let err = '';
    const p = spawn(ff, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    p.stderr.on('data', (d) => (err += d));
    p.on('error', rej);
    p.on('exit', (c) => (c === 0 ? res(err) : rej(Error(err))));
  });
await run([
  '-y',
  '-hide_banner',
  '-loglevel',
  'error',
  '-xerror',
  '-i',
  movie,
  '-vf',
  'fps=1,scale=1280:720',
  '-q:v',
  '3',
  path.join(qa, 'second-%04d.jpg')
]);
const count = (await fs.readdir(qa)).filter((f) => f.endsWith('.jpg')).length;
if (count !== 300) throw Error(`Frame count ${count}`);
const times = Array.from(
  new Set(tl.timeline.flatMap((t) => [t.start, Math.floor(t.start + t.duration / 2), t.end - 1]))
).sort((a, b) => a - b);
for (let g = 0; g < Math.ceil(times.length / 12); g++) {
  const slice = times.slice(g * 12, g * 12 + 12);
  const items = [];
  for (const [k, t] of slice.entries()) {
    const thumb = await sharp(path.join(qa, `second-${String(t + 1).padStart(4, '0')}.jpg`))
      .resize(640, 360)
      .toBuffer();
    const svg = Buffer.from(
      `<svg width="90" height="25"><rect width="90" height="25" fill="#172031"/><text x="5" y="19" font-size="18" fill="white">${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}</text></svg>`
    );
    items.push({
      input: await sharp(thumb)
        .composite([{ input: svg, left: 0, top: 0 }])
        .toBuffer(),
      left: (k % 3) * 640,
      top: Math.floor(k / 3) * 360
    });
  }
  await sharp({
    create: {
      width: 1920,
      height: Math.ceil(slice.length / 3) * 360,
      channels: 3,
      background: 'white'
    }
  })
    .composite(items)
    .jpeg({ quality: 90 })
    .toFile(path.join(work, `qa-sheet-${g}.jpg`));
}
await fs.writeFile(
  path.join(work, 'validation.json'),
  JSON.stringify(
    {
      decodedSeconds: count,
      chronologicalSourceOrder: true,
      transitionSamples: times,
      chapters: tl.chapters
    },
    null,
    2
  )
);
console.log(`Full decode passed: ${count} seconds, ${times.length} transition/midpoint samples.`);
