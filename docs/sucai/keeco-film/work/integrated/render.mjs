import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const root = path.resolve('docs/sucai/keeco-film');
const work = path.join(root, 'work/integrated');
const ffmpeg =
  '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1';
const font = '/System/Library/Fonts/STHeiti Medium.ttc';
const stillRoot = path.resolve('docs/architecture/agentic-stills-white');
const source = JSON.parse(fs.readFileSync(path.join(root, 'work/edit-list.json'), 'utf8'));
const timeline = [];
const stillNames = [
  '01-cover',
  '02-architecture',
  '03-creation',
  '04-evaluation',
  '05-repair',
  '06-optimization',
  '07-strategy',
  '08-memory',
  '09-scheduling'
];
const titles = [
  '自然语言构建智能体',
  'Agent、Skill 与插件分工',
  '从需求到发布',
  '创建验收与独立评价',
  '创建阶段的自动修复',
  '独立优化与验证',
  '运行策略',
  '执行运行时：记忆',
  '执行运行时：定时任务'
];
function slide(n, d) {
  timeline.push({
    kind: 'slide',
    file: path.join(stillRoot, stillNames[n - 1] + '.jpg'),
    duration: d,
    chapter: '架构说明 / ' + titles[n - 1],
    title: titles[n - 1]
  });
}
function clip(n, d = source[n].duration, offset = 0) {
  timeline.push({
    kind: 'recording',
    file: path.join(root, `work/clip-${String(n).padStart(2, '0')}.mp4`),
    duration: d,
    offset,
    chapter: source[n].chapter,
    title: source[n].caption,
    originalClip: n,
    original: source[n]
  });
}
slide(1, 14);
clip(1);
clip(2);
clip(3);
slide(2, 14);
clip(4, 39, 3);
slide(3, 14);
clip(5);
clip(6);
for (let n = 7; n <= 13; n++) clip(n, 6);
clip(14);
clip(15);
slide(4, 16);
clip(16);
clip(17);
clip(18, 15, 5);
slide(5, 18);
clip(19);
clip(20);
clip(21);
clip(22);
clip(25);
timeline.push({
  kind: 'bridge',
  duration: 8,
  chapter: '实录与架构说明的边界',
  title: '实录结束，继续了解运行机制'
});
slide(6, 20);
slide(7, 12);
slide(8, 18);
slide(9, 18);
let time = 0;
for (const [i, item] of timeline.entries()) {
  item.index = i;
  item.start = time;
  time += item.duration;
  item.end = time;
  item.output = path.join(work, `part-${String(i).padStart(2, '0')}.mp4`);
}
fs.writeFileSync(
  path.join(work, 'timeline.json'),
  JSON.stringify({ duration: time, fps: 25, width: 1920, height: 1080, timeline }, null, 2)
);
console.log(`Timeline: ${time} seconds, ${timeline.length} segments.`);
const bridgeText = [
  ['实录结束，继续了解运行机制', 56, 300, '0x142039'],
  ['已展示：草稿创建、运行测试与修正', 38, 438, '0x56647b'],
  ['接下来：独立优化、运行策略、记忆与定时任务', 38, 528, '0x3268e7'],
  ['以下为架构说明，不代表本次已完成发布或启用', 34, 645, '0x56647b']
];
bridgeText.forEach(([text], i) => fs.writeFileSync(path.join(work, `bridge-${i}.txt`), text));
function run(args, log) {
  return new Promise((resolve, reject) => {
    const out = fs.openSync(log, 'w');
    const p = spawn(ffmpeg, args, { stdio: ['ignore', out, out] });
    p.on('error', (e) => {
      fs.closeSync(out);
      reject(e);
    });
    p.on('exit', (code) => {
      fs.closeSync(out);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exit ${code}: ${log}`));
    });
  });
}
async function render(item) {
  const args = ['-y', '-hide_banner', '-loglevel', 'warning'];
  let filter = '';
  if (item.kind === 'slide') {
    args.push('-loop', '1', '-framerate', '25', '-i', item.file);
    filter = `scale=1920:1080:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.16:color=white,fade=t=out:st=${item.duration - 0.16}:d=0.16:color=white`;
  } else if (item.kind === 'recording') {
    args.push('-ss', String(item.offset || 0), '-i', item.file);
    filter = `setpts=PTS-STARTPTS,setsar=1,drawbox=x=0:y=1076:w=1920:h=4:color=0x172031:t=fill,drawbox=x=0:y=1076:w=${Math.round((1920 * item.end) / time)}:h=4:color=0x3268e7:t=fill,drawbox=x=36:y=24:w=6:h=31:color=0x3268e7:t=fill`;
  } else {
    args.push('-f', 'lavfi', '-i', 'color=c=white:s=1920x1080:r=25');
    filter =
      bridgeText
        .map(
          ([, size, y, color], i) =>
            `drawtext=fontfile='${font}':textfile='${path.join(work, `bridge-${i}.txt`)}':fontcolor=${color}:fontsize=${size}:x=(w-text_w)/2:y=${y}`
        )
        .join(',') +
      `,fade=t=in:st=0:d=0.16:color=white,fade=t=out:st=${item.duration - 0.16}:d=0.16:color=white`;
  }
  args.push(
    '-vf',
    filter,
    '-t',
    String(item.duration),
    '-an',
    '-r',
    '25',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '18',
    '-threads',
    '4',
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    '-video_track_timescale',
    '25000',
    item.output
  );
  await run(args, path.join(work, `part-${String(item.index).padStart(2, '0')}.log`));
  console.log(`Rendered ${item.index + 1}/${timeline.length}: ${item.title}`);
}
let cursor = 0;
await Promise.all(
  [0, 1].map(async () => {
    while (cursor < timeline.length) {
      const item = timeline[cursor++];
      await render(item);
    }
  })
);
fs.writeFileSync(
  path.join(work, 'concat.txt'),
  timeline.map((c) => `file '${c.output}'`).join('\n') + '\n'
);
let metadata =
  ';FFMETADATA1\ntitle=KeeCo · 灵玑 OS：从创建到执行\ncomment=操作实录与架构说明整合版。保留实际状态；片尾独立优化、记忆与定时任务为架构说明。\n';
const chapters = [];
for (const item of timeline) {
  let last = chapters.at(-1);
  if (last?.title === item.chapter) last.end = item.end;
  else chapters.push({ start: item.start, end: item.end, title: item.chapter });
}
for (const c of chapters)
  metadata += `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${c.start * 1000}\nEND=${c.end * 1000}\ntitle=${c.title}\n`;
fs.writeFileSync(path.join(work, 'chapters.ffmeta'), metadata);
const output = path.join(root, 'KeeCo-灵玑OS-创建与执行-融合版.mp4');
await run(
  [
    '-y',
    '-hide_banner',
    '-loglevel',
    'warning',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    path.join(work, 'concat.txt'),
    '-i',
    path.join(work, 'chapters.ffmeta'),
    '-map',
    '0:v:0',
    '-map_metadata',
    '1',
    '-map_chapters',
    '1',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    output
  ],
  path.join(work, 'concat.log')
);
fs.writeFileSync(path.join(work, 'chapters.json'), JSON.stringify(chapters, null, 2));
console.log(`EXPORT COMPLETE: ${output}`);
