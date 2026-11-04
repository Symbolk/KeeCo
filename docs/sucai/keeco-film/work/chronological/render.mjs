import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const root = path.resolve('docs/sucai/keeco-film');
const work = path.join(root, 'work/chronological');
const ff =
  '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1';
const font = '/System/Library/Fonts/STHeiti Medium.ttc';
const inventory = JSON.parse(fs.readFileSync(path.join(root, 'work/inventory.json')));
const rows = [
  ['v09', 0, 17, 17, '01 / 项目起点', '创建项目，进入工作页面', ''],
  ['v11', 0, 60, 50, '02 / 提出需求', '提出研究目标，规划 Agent 与七个技能', ''],
  [
    'v11',
    60,
    120,
    40,
    '02 / 提出需求',
    '回应来源确认：先创建草稿，稍后提供网址',
    '保留实际确认过程'
  ],
  ['v11', 120, 175, 45, '03 / 创建草稿', '创建器展开职责、步骤和质量要求', ''],
  ['v11', 175, 240, 45, '03 / 创建草稿', '七个技能与 Agent 陆续出现在创建卡片中', ''],
  ['v11', 240, 280, 30, '03 / 创建草稿', '查看草稿与测试进度', '创建器在创建过程中自动测试'],
  [
    'v11',
    1500,
    1585,
    40,
    '04 / 首轮反馈',
    '来源尚未配置，真实读取与 HTML 交付未通过',
    '省略中间等待 · 原片 25:00'
  ],
  [
    'v11',
    1640,
    1685,
    35,
    '05 / 补充来源',
    '根据反馈补充八个指定来源，提出验收要求',
    '来源在这一步才实际提供'
  ],
  ['v11', 1685, 1740, 35, '05 / 补充来源', '记录来源，并修订已有 Agent 与七个技能', ''],
  ['v11', 1740, 1811, 35, '06 / 再次测试', '修订保存后，启动整套验收', ''],
  ['v11', 1811, 1831, 15, '06 / 再次测试', '查看运行中的测试任务', ''],
  [
    'v11',
    2300,
    2370,
    40,
    '07 / 根据反馈修正',
    '报告撰写环节未通过，修正判断标准后重测',
    '省略中间等待 · 原片 38:20'
  ],
  ['v11', 2390, 2450, 35, '07 / 根据反馈修正', '接着发现采集环节问题，补充规则并再次验证', ''],
  ['v11', 2480, 2540, 30, '07 / 根据反馈修正', '沿用已有草稿，继续查看重测进度', ''],
  [
    'v11',
    2650,
    2710,
    30,
    '08 / 查看实际状态',
    '按技能查看结果：部分通过，部分仍在执行',
    '省略中间等待 · 原片 44:10'
  ],
  [
    'v11',
    14680,
    14710,
    20,
    '08 / 查看实际状态',
    '后续记录中，整套验收仍未完成',
    '原片 04:04:40 · 本片收尾于草稿与测试状态'
  ]
];
let time = 0,
  last = {};
const timeline = rows.map(([source, start, end, duration, chapter, caption, note], index) => {
  if (last[source] !== undefined && start < last[source]) throw Error('Non-monotonic source order');
  last[source] = end;
  const item = {
    index,
    source,
    sourceStart: start,
    sourceEnd: end,
    duration,
    start: time,
    end: time + duration,
    chapter,
    caption,
    note,
    file: inventory.find((x) => x.id === source).file,
    output: path.join(work, `part-${String(index).padStart(2, '0')}.mp4`)
  };
  time += duration;
  return item;
});
const chapters = [];
for (const i of timeline) {
  const prev = chapters.at(-1);
  if (prev?.title === i.chapter) prev.end = i.end;
  else chapters.push({ start: i.start, end: i.end, title: i.chapter });
}
fs.writeFileSync(
  path.join(work, 'timeline.json'),
  JSON.stringify({ duration: time, timeline, chapters }, null, 2)
);
const run = (args, log) =>
  new Promise((resolve, reject) => {
    const fd = fs.openSync(log, 'w');
    const p = spawn(ff, args, { stdio: ['ignore', fd, fd] });
    p.on('error', reject);
    p.on('exit', (code) => {
      fs.closeSync(fd);
      code === 0 ? resolve() : reject(Error(`FFmpeg ${code}: ${log}`));
    });
  });
async function render(i) {
  const texts = [
    i.chapter,
    i.caption,
    i.note,
    `${((i.sourceEnd - i.sourceStart) / i.duration).toFixed(1)}×`
  ];
  const files = texts.map((t, n) => {
    const f = path.join(work, `text-${i.index}-${n}.txt`);
    fs.writeFileSync(f, t);
    return f;
  });
  const dt = (n, size, x, y, color) =>
    `drawtext=fontfile='${font}':textfile='${files[n]}':fontsize=${size}:x=${x}:y=${y}:fontcolor=${color}`;
  const filter = [
    `setpts=(PTS-STARTPTS)*${i.duration / (i.sourceEnd - i.sourceStart)}`,
    'fps=25',
    'crop=iw:ih-32:0:32',
    'scale=1920:888:force_original_aspect_ratio=decrease',
    'pad=1920:1080:(ow-iw)/2:80:color=0xf7f8fc',
    'setsar=1',
    'drawbox=x=0:y=970:w=1920:h=110:color=0x172031:t=fill',
    'drawbox=x=36:y=24:w=6:h=31:color=0x3268e7:t=fill',
    dt(0, 30, 58, 22, '0x202a3c'),
    dt(1, 32, 40, i.note ? 987 : 1008, 'white'),
    dt(3, 22, 1790, 28, '0x667187')
  ];
  if (i.note) filter.push(dt(2, 23, 40, 1035, '0xc5cedd'));
  filter.push(
    `drawbox=x=0:y=1076:w=${Math.round((1920 * i.end) / time)}:h=4:color=0x3268e7:t=fill`,
    'format=yuv420p'
  );
  await run(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'warning',
      '-ss',
      String(i.sourceStart),
      '-t',
      String(i.sourceEnd - i.sourceStart),
      '-i',
      i.file,
      '-vf',
      filter.join(','),
      '-t',
      String(i.duration),
      '-an',
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-preset',
      'veryfast',
      '-threads',
      '4',
      '-r',
      '25',
      '-video_track_timescale',
      '25000',
      i.output
    ],
    path.join(work, `part-${i.index}.log`)
  );
  console.log(`Rendered ${i.index + 1}/${timeline.length} ${i.chapter}`);
}
let cursor = 0;
await Promise.all(
  [0, 1].map(async () => {
    while (cursor < timeline.length) await render(timeline[cursor++]);
  })
);
fs.writeFileSync(
  path.join(work, 'concat.txt'),
  timeline.map((i) => `file '${i.output}'`).join('\n')
);
let meta =
  ';FFMETADATA1\ntitle=KeeCo · Agent 创建与测试实录（顺序修订版）\ncomment=按源素材时间顺序剪辑；无演示文稿、无重复定格；保留真实创建与测试状态。\n';
for (const c of chapters)
  meta += `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${c.start * 1000}\nEND=${c.end * 1000}\ntitle=${c.title}\n`;
fs.writeFileSync(path.join(work, 'chapters.ffmeta'), meta);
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
    path.join(root, 'KeeCo-Agent创建与测试-顺序修订版.mp4')
  ],
  path.join(work, 'concat.log')
);
console.log(`COMPLETE ${time}s`);
