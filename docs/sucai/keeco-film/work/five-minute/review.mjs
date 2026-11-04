import fs from 'node:fs/promises';
import sharp from '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp/dist/index.mjs';
const base = 'docs/sucai/keeco-film/work';
const groups = [
  [1, 10, 17, 25, 40, 55, 68, 80, 95, 106, 115, 130, 145, 155, 170, 190],
  [200, 215, 225, 230, 240, 250, 260, 268, 280, 294, 305, 318, 332, 345, 360, 375],
  [388, 399, 410, 423, 430, 442, 454, 465, 478, 490, 500, 510, 520, 525, 532, 541]
];
for (let g = 0; g < groups.length; g++) {
  const tiles = [];
  for (let k = 0; k < groups[g].length; k++) {
    const second = groups[g][k];
    const img = await sharp(
      `${base}/chronological/qa/second-${String(second + 1).padStart(4, '0')}.jpg`
    )
      .resize(640, 360)
      .toBuffer();
    const tag = Buffer.from(
      `<svg width="100" height="26"><rect width="100" height="26" fill="#172031"/><text x="6" y="20" font-size="18" fill="white">${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}</text></svg>`
    );
    tiles.push({
      input: await sharp(img)
        .composite([{ input: tag, left: 0, top: 0 }])
        .toBuffer(),
      left: (k % 4) * 640,
      top: Math.floor(k / 4) * 360
    });
  }
  await sharp({ create: { width: 2560, height: 1440, channels: 3, background: 'white' } })
    .composite(tiles)
    .jpeg({ quality: 90 })
    .toFile(`${base}/five-minute/review-${g}.jpg`);
}
