import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const root = path.resolve('docs/sucai/keeco-film');
const work = path.join(root, 'work/five-minute');
const prior = JSON.parse(fs.readFileSync(path.join(root, 'work/chronological/timeline.json')));
const ff =
  '/Users/zhpeng/.cache/uv/archive-v0/MurVzRFSK-cgrFufZ8Xg0/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1';
const font = '/System/Library/Fonts/STHeiti Medium.ttc';
// Reference times are from the reviewed 09:02 edit. Rendering uses original MOVs.
const rows = [
  [5, 17, 8, '01 / 提出需求', '创建项目，进入研究场景', ''],
  [17, 34, 15, '01 / 提出需求', '提出目标：做一份服务产品判断的 Agent 行业报告', ''],
  [43, 67, 19, '01 / 提出需求', '规划 Agent 与七个配套技能，明确研究与交付要求', ''],
  [67, 80, 12, '01 / 提出需求', '回应来源确认，先建立草稿', '来源网址在后续反馈中补充'],
  [99, 107, 8, '01 / 提出需求', '确认后，进入创建流程', ''],
  [128, 152, 19, '02 / 创建草稿', '创建器细化技能职责、执行步骤和质量要求', ''],
  [160, 181, 20, '02 / 创建草稿', '七个技能与 Agent 草稿陆续出现', ''],
  [189, 197, 7, '02 / 创建草稿', '查看整套草稿的创建状态', ''],
  [197, 208, 10, '02 / 创建草稿', '创建器同步启动测试，检查执行情况', ''],
  [
    229,
    248,
    20,
    '03 / 反馈与来源',
    '首轮反馈：来源未配置，读取与 HTML 交付尚未通过',
    '省略等待，转到首轮反馈'
  ],
  [254, 267, 13, '03 / 反馈与来源', '根据反馈明确下一步：补齐来源，再验证整条链路', ''],
  [267, 290, 21, '03 / 反馈与来源', '补充八个指定来源，明确真实读取与交付要求', ''],
  [305, 322, 15, '03 / 反馈与来源', '将来源写入已有草稿，保留原来的 Agent 与技能', ''],
  [350, 368, 16, '04 / 再次测试', '修订保存后，重新启动整套验收', ''],
  [374, 381, 7, '04 / 再次测试', '查看执行中的测试任务', ''],
  [
    387,
    409,
    22,
    '05 / 反馈修正',
    '报告撰写环节未通过：修正判断标准并重测',
    '省略等待，转到测试反馈'
  ],
  [418, 427, 8, '05 / 反馈修正', '沿用当前草稿，继续验证修正结果', ''],
  [429, 453, 22, '05 / 反馈修正', '采集环节发现问题：补充规则，再次验证', ''],
  [475, 484, 8, '05 / 反馈修正', '返回技能列表，检查重测进度', ''],
  [493, 510, 16, '06 / 测试状态', '逐项查看结果：部分通过，部分仍在执行', ''],
  [525, 541, 14, '06 / 测试状态', '本次实录收尾：草稿已建立，整套验收仍未完成', '保留真实测试状态']
];
let cursor = 0;
const last = {};
const timeline = rows.map(([from, to, duration, chapter, caption, note], index) => {
  const original = prior.timeline.find((p) => from >= p.start && to <= p.end);
  if (!original) throw Error(`Reference span crosses source boundaries: ${from}-${to}`);
  const scale = (original.sourceEnd - original.sourceStart) / original.duration;
  const sourceStart = original.sourceStart + (from - original.start) * scale;
  const sourceEnd = original.sourceStart + (to - original.start) * scale;
  if (last[original.source] !== undefined && sourceStart < last[original.source] - 0.001)
    throw Error('Source order regressed');
  last[original.source] = sourceEnd;
  const item = {
    index,
    referenceStart: from,
    referenceEnd: to,
    source: original.source,
    file: original.file,
    sourceStart,
    sourceEnd,
    duration,
    start: cursor,
    end: cursor + duration,
    chapter,
    caption,
    note,
    speed: (sourceEnd - sourceStart) / duration,
    output: path.join(work, `part-${String(index).padStart(2, '0')}.mp4`)
  };
  cursor += duration;
  return item;
});
if (cursor !== 300) throw Error(`Unexpected duration ${cursor}`);
const chapters = [];
for (const item of timeline) {
  if (chapters.at(-1)?.title === item.chapter) chapters.at(-1).end = item.end;
  else chapters.push({ start: item.start, end: item.end, title: item.chapter });
}
fs.writeFileSync(
  path.join(work, 'timeline.json'),
  JSON.stringify({ duration: cursor, timeline, chapters }, null, 2)
);
const run = (args, log) =>
  new Promise((resolve, reject) => {
    const fd = fs.openSync(log, 'w');
    const child = spawn(ff, args, { stdio: ['ignore', fd, fd] });
    child.on('error', reject);
    child.on('exit', (code) => {
      fs.closeSync(fd);
      code === 0 ? resolve() : reject(Error(`FFmpeg ${code}: ${log}`));
    });
  });
async function render(item) {
  const texts = [item.chapter, item.caption, item.note, `${item.speed.toFixed(1)}×`];
  const files = texts.map((text, n) => {
    const file = path.join(work, `text-${item.index}-${n}.txt`);
    fs.writeFileSync(file, text);
    return file;
  });
  const dt = (n, size, x, y, color) =>
    `drawtext=fontfile='${font}':textfile='${files[n]}':fontsize=${size}:x=${x}:y=${y}:fontcolor=${color}`;
  const filter = [
    `setpts=(PTS-STARTPTS)/${item.speed}`,
    'fps=25',
    'crop=iw:ih-32:0:32',
    'scale=1920:888:force_original_aspect_ratio=decrease',
    'pad=1920:1080:(ow-iw)/2:80:color=0xf7f8fc',
    'setsar=1',
    'drawbox=x=0:y=970:w=1920:h=110:color=0x172031:t=fill',
    'drawbox=x=36:y=24:w=6:h=31:color=0x3268e7:t=fill',
    dt(0, 30, 58, 22, '0x202a3c'),
    dt(1, 32, 40, item.note ? 987 : 1008, 'white'),
    dt(3, 22, 1790, 28, '0x667187')
  ];
  if (item.note) filter.push(dt(2, 23, 40, 1035, '0xc5cedd'));
  filter.push(
    `drawbox=x=0:y=1076:w=${Math.round((1920 * item.end) / cursor)}:h=4:color=0x3268e7:t=fill`,
    'format=yuv420p'
  );
  await run(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'warning',
      '-ss',
      String(item.sourceStart),
      '-t',
      String(item.sourceEnd - item.sourceStart),
      '-i',
      item.file,
      '-vf',
      filter.join(','),
      '-t',
      String(item.duration),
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
      item.output
    ],
    path.join(work, `part-${item.index}.log`)
  );
  console.log(`Rendered ${item.index + 1}/${timeline.length}: ${item.start}-${item.end}s`);
}
let next = 0;
await Promise.all(
  [0, 1].map(async () => {
    while (next < timeline.length) await render(timeline[next++]);
  })
);
fs.writeFileSync(
  path.join(work, 'concat.txt'),
  timeline.map((t) => `file '${t.output}'`).join('\n')
);
let meta =
  ';FFMETADATA1\ntitle=KeeCo · Agent 创建与测试实录（5分钟精简版）\ncomment=原始录屏顺序剪辑，保留需求、创建、反馈、来源补充与重测；收尾为真实测试状态。\n';
for (const chapter of chapters)
  meta += `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${chapter.start * 1000}\nEND=${chapter.end * 1000}\ntitle=${chapter.title}\n`;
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
    path.join(root, 'KeeCo-Agent创建与测试-5分钟精简版.mp4')
  ],
  path.join(work, 'concat.log')
);
console.log(`COMPLETE ${cursor}s`);
