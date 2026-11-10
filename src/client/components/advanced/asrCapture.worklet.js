/* global AudioWorkletProcessor, sampleRate, registerProcessor */

const targetSampleRate = 16_000;
const frameSamples = targetSampleRate / 10;

class AsrCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / targetSampleRate;
    this.phase = 0;
    this.carry = new Float32Array(0);
    this.pending = [];
    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'flush') {
        this.flush();
        this.port.postMessage({ type: 'flushed' });
      }
    };
  }

  process(input) {
    const channel = input[0] && input[0][0];
    if (!channel) return true;
    const merged = new Float32Array(this.carry.length + channel.length);
    merged.set(this.carry);
    merged.set(channel, this.carry.length);
    while (this.phase + 1 < merged.length) {
      const index = Math.floor(this.phase);
      const fraction = this.phase - index;
      this.pending.push(merged[index] + (merged[index + 1] - merged[index]) * fraction);
      this.phase += this.step;
      if (this.pending.length >= frameSamples) this.flush();
    }
    // phase may advance past this block by less than one resampling step.
    // Retain that offset relative to the next block instead of resetting it,
    // otherwise 128-sample worklet blocks drift above 16 kHz at 48 kHz input.
    const consumed = Math.min(Math.floor(this.phase), merged.length);
    this.carry = merged.slice(Math.max(0, consumed));
    this.phase = Math.max(0, this.phase - consumed);
    return true;
  }

  flush() {
    if (this.pending.length === 0) return;
    const frame = new Int16Array(this.pending.length);
    for (let index = 0; index < this.pending.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, this.pending[index]));
      frame[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    this.pending = [];
    this.port.postMessage(frame, [frame.buffer]);
  }
}

registerProcessor('asr-capture-processor', AsrCaptureProcessor);
