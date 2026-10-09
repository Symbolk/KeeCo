/** Local OCR feasibility check; temporary language data never changes the installed runtime. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

const { fetch, AbortSignal } = globalThis;
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
};
if (!args.includes('--execute')) {
  console.log(
    'Run with --execute [--font /path/to/chinese-font] [--report /path/to/report.json] to download pinned official OCR data into a temporary directory and test synthetic images.'
  );
  process.exit(0);
}
const directory = await mkdtemp(join(tmpdir(), 'keeco-ocr-check-'));
const modelCommit = '65727574dfcd264acbb0c3e07860e4e9e9b22185'; // tessdata_fast 4.1.0
const report = {
  checkedAt: new Date().toISOString(),
  engine: 'tesseract',
  modelCommit,
  models: [],
  samples: [],
  temporaryDataRemoved: false
};
const cleanup = () => rm(directory, { recursive: true, force: true });
const interrupted = () => {
  void cleanup().finally(() => process.exit(130));
};
process.once('SIGINT', interrupted);
process.once('SIGTERM', interrupted);
try {
  // Font fallback can render missing Chinese glyphs as boxes. Register a known font explicitly.
  const fontPath = resolve(option('--font', '/System/Library/Fonts/Hiragino Sans GB.ttc'));
  const font = await readFile(fontPath);
  if (!GlobalFonts.register(font, 'KeeCo OCR Fixture')) throw Error('fixture_font_unavailable');
  report.font = {
    name: 'KeeCo OCR Fixture',
    sha256: createHash('sha256').update(font).digest('hex')
  };
  const expectedDigests = {
    eng: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
    chi_sim: 'a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730'
  };
  for (const language of ['eng', 'chi_sim']) {
    const response = await fetch(
      `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${modelCommit}/${language}.traineddata`,
      { signal: AbortSignal.timeout(30_000) }
    );
    if (!response.ok) throw Error(`language_download_${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 20 * 1024 * 1024) throw Error('language_data_too_large');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== expectedDigests[language]) throw Error('language_data_digest_mismatch');
    await writeFile(join(directory, `${language}.traineddata`), bytes);
    report.models.push({
      language,
      bytes: bytes.length,
      sha256
    });
  }
  // Supply the TSV setting explicitly so no system tessdata/config path is required.
  const configFile = join(directory, 'tsv.config');
  await writeFile(configFile, 'tessedit_create_tsv 1\n');
  for (const sample of [
    { text: 'KeeCo OCR 2026', language: 'eng', font: 'sans-serif' },
    { text: '模型网关 附件理解 2026', language: 'chi_sim+eng', font: 'KeeCo OCR Fixture' }
  ]) {
    const canvas = createCanvas(1500, 240);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.font = `72px "${sample.font}"`;
    ctx.fillText(sample.text, 60, 150);
    const tsv = execFileSync(
      'tesseract',
      [
        'stdin',
        'stdout',
        '--tessdata-dir',
        directory,
        '-l',
        sample.language,
        '--psm',
        '6',
        configFile
      ],
      {
        input: canvas.toBuffer('image/png'),
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024
      }
    );
    const words = tsv
      .split('\n')
      .slice(1)
      .map((line) => line.split('\t'))
      .filter((fields) => fields[0] === '5' && fields[11]?.trim())
      .map((fields) => ({
        text: fields[11],
        confidence: Number(fields[10]),
        box: fields.slice(6, 10).map(Number)
      }));
    const text = words.map((word) => word.text).join(' ');
    report.samples.push({
      expected: sample.text,
      language: sample.language,
      text,
      words,
      matched:
        text.replace(/\s/g, '').toLowerCase() === sample.text.replace(/\s/g, '').toLowerCase()
    });
  }
  report.engine = execFileSync('tesseract', ['--version'], {
    encoding: 'utf8',
    timeout: 10_000
  }).split('\n')[0];
  if (report.samples.some((sample) => !sample.matched)) process.exitCode = 1;
} catch (error) {
  report.error = error instanceof Error ? error.name : 'Error';
  process.exitCode = 1;
} finally {
  await cleanup();
  report.temporaryDataRemoved = true;
  process.removeListener('SIGINT', interrupted);
  process.removeListener('SIGTERM', interrupted);
  const reportPath = resolve(option('--report', '.local/ocr-local.json'));
  await mkdir(resolve(reportPath, '..'), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(await readFile(reportPath, 'utf8'));
}
