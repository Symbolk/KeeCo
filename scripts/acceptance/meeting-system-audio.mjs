/* global window, navigator, AudioContext, MediaRecorder, Blob */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

// Two synthetic inputs, real Web Audio mixing and real Opus encode/decode.
// No daily database, attachments, microphone, desktop audio or cookies are used.
const require = createRequire(resolve('src/client/package.json'));
const { createServer } = await import(require.resolve('vite'));
const output = resolve('.local/meeting-system-audio-acceptance');
await mkdir(output, { recursive: true });
const fixture = await mkdtemp(resolve('.local/meeting-audio-ui-'));
const report = {
  passed: false,
  cleaned: false,
  evidence: null,
  errors: [],
  limits: [
    'Synthetic system and microphone sources. Real OS loopback, permission prompts and installed macOS/Windows packages require separate acceptance.'
  ]
};
let server, browser;
try {
  await writeFile(
    join(fixture, 'index.html'),
    '<!doctype html><title>Isolated meeting audio acceptance</title>'
  );
  server = await createServer({
    configFile: false,
    root: fixture,
    cacheDir: join(fixture, 'cache'),
    server: { host: '127.0.0.1', port: 0, fs: { allow: [resolve('.')] } }
  });
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required']
  });
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  report.evidence = await page.evaluate(
    async (modulePath) => {
      const { acquireMeetingAudio } = await import(modulePath);
      const generator = new AudioContext();
      await generator.resume();
      const inputs = [440, 880].map((frequency) => {
        const tone = generator.createOscillator();
        tone.frequency.value = frequency;
        const gain = generator.createGain();
        gain.gain.value = 0.4;
        const output = generator.createMediaStreamDestination();
        tone.connect(gain).connect(output);
        tone.start();
        return { tone, stream: output.stream };
      });
      let displayCalls = 0,
        microphoneCalls = 0;
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
        value: async () => {
          displayCalls++;
          return inputs[0].stream;
        }
      });
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: async () => {
          microphoneCalls++;
          return inputs[1].stream;
        }
      });
      const abort = new AbortController();
      const source = await acquireMeetingAudio(abort.signal);
      const parts = [];
      const recorder = new MediaRecorder(source.stream, { mimeType: 'audio/webm;codecs=opus' });
      recorder.ondataavailable = (event) => parts.push(event.data);
      recorder.start();
      await new Promise((resolve) => window.setTimeout(resolve, 1400));
      await new Promise((resolve) => {
        recorder.onstop = resolve;
        recorder.stop();
      });
      source.dispose();
      const blob = new Blob(parts, { type: recorder.mimeType });
      const audio = await generator.decodeAudioData(await blob.arrayBuffer());
      const data = audio.getChannelData(0);
      const start = Math.round(audio.sampleRate * 0.25),
        length = Math.round(audio.sampleRate * 0.7);
      const amplitude = (frequency) => {
        let real = 0,
          imaginary = 0;
        for (let i = 0; i < length; i++) {
          const phase = (2 * Math.PI * frequency * i) / audio.sampleRate;
          real += data[start + i] * Math.cos(phase);
          imaginary += data[start + i] * Math.sin(phase);
        }
        return (2 * Math.hypot(real, imaginary)) / length;
      };
      const result = {
        displayCalls,
        microphoneCalls,
        bytes: blob.size,
        duration: audio.duration,
        systemAmplitude: amplitude(440),
        microphoneAmplitude: amplitude(880),
        noiseAmplitude: amplitude(1320),
        inputsEnded: inputs.every(({ stream }) =>
          stream.getTracks().every((track) => track.readyState === 'ended')
        ),
        outputEnded: source.stream.getTracks().every((track) => track.readyState === 'ended'),
        mixerClosed: source.context.state === 'closed'
      };
      for (const { tone } of inputs) tone.stop();
      await generator.close();
      return result;
    },
    `/@fs/${resolve('packages/plugins/src/modules/speech/client/meetingAudioSource.ts')}`
  );
  const value = report.evidence;
  assert.equal(value.displayCalls, 1);
  assert.equal(value.microphoneCalls, 1);
  assert.ok(value.bytes > 1000 && value.duration > 1);
  assert.ok(value.systemAmplitude > 0.08 && value.microphoneAmplitude > 0.08);
  assert.ok(value.noiseAmplitude < 0.02);
  assert.ok(value.inputsEnded && value.outputEnded && value.mixerClosed);
  report.passed = true;
} catch (cause) {
  report.errors.push(String(cause?.stack ?? cause));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  await rm(fixture, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
