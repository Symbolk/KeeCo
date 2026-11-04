import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const work = path.resolve('docs/sucai/keeco-film/work/chronological');
const qa = path.join(work, 'qa');
fs.mkdirSync(qa, { recursive: true });
const ff =
  '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1';
const movie = path.resolve('docs/sucai/keeco-film/KeeCo-Agent创建与测试-顺序修订版.mp4');
const tl = JSON.parse(fs.readFileSync(path.join(work, 'timeline.json')));
const run = (args) =>
  new Promise((res, rej) => {
    let err = '';
    const p = spawn(ff, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    p.stderr.on('data', (d) => (err += d));
    p.on('error', rej);
    p.on('exit', (c) => (c === 0 ? res() : rej(Error(err))));
  });
await run([
  '-y',
  '-hide_banner',
  '-loglevel',
  'error',
  '-i',
  movie,
  '-vf',
  'fps=1,scale=1280:720',
  '-q:v',
  '3',
  path.join(qa, 'second-%04d.jpg')
]);
let next = 0;
await Promise.all(
  [0, 1].map(async () => {
    while (next < tl.timeline.length) {
      const i = next++;
      const t = tl.timeline[i];
      await run([
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(t.start + t.duration / 2),
        '-i',
        movie,
        '-frames:v',
        '1',
        path.join(work, `shot-${String(i).padStart(2, '0')}.jpg`)
      ]);
    }
  })
);
await run([
  '-y',
  '-hide_banner',
  '-loglevel',
  'error',
  '-framerate',
  '1',
  '-i',
  path.join(work, 'shot-%02d.jpg'),
  '-vf',
  'scale=480:270,tile=4x4:padding=3:margin=3:color=0xcbd5e1',
  '-frames:v',
  '1',
  path.join(work, 'contact-sheet.jpg')
]);
console.log('Full decode complete; all per-second frames and 16 segment midpoints extracted.');
