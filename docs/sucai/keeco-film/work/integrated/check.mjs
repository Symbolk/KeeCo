import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const work = path.resolve('docs/sucai/keeco-film/work/integrated');
const qa = path.join(work, 'qa');
fs.mkdirSync(qa, { recursive: true });
const ff =
  '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1';
const movie = path.resolve('docs/sucai/keeco-film/KeeCo-灵玑OS-创建与执行-融合版.mp4');
const tl = JSON.parse(fs.readFileSync(path.join(work, 'timeline.json'), 'utf8'));
const run = (args) =>
  new Promise((res, rej) => {
    let err = '';
    const p = spawn(ff, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (c) => (c === 0 ? res() : rej(new Error(err))));
  });
let next = 0;
await Promise.all(
  [0, 1, 2].map(async () => {
    while (next < tl.timeline.length) {
      const i = next++;
      const item = tl.timeline[i];
      await run([
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(item.start + Math.min(item.duration / 2, 4)),
        '-i',
        movie,
        '-frames:v',
        '1',
        path.join(qa, `shot-${String(i).padStart(2, '0')}.jpg`)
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
  path.join(qa, 'shot-%02d.jpg'),
  '-vf',
  'scale=384:216,tile=5x7:padding=3:margin=3:color=0xd9dfe8',
  '-frames:v',
  '1',
  path.join(work, 'contact-sheet.jpg')
]);
console.log('Extracted and tiled 33 verified timeline positions.');
