// Runs on the audio render thread. Takes the mic's native sample rate
// (typically 48kHz float32) and downsamples to 16kHz mono PCM16 — what
// Deepgram's streaming STT expects — then posts chunks to the main thread.
class PCMDownsamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate;
    this.buffer = [];
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channelData = input[0];
    if (!channelData) return true;

    for (let i = 0; i < channelData.length; i += this.ratio) {
      const idx = Math.floor(i);
      this.buffer.push(channelData[idx] ?? 0);
    }

    // Flush roughly every 20ms of downsampled audio (320 samples at 16kHz).
    if (this.buffer.length >= 320) {
      const chunk = this.buffer.splice(0, this.buffer.length);
      const pcm16 = new Int16Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        const s = Math.max(-1, Math.min(1, chunk[i]));
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.port.postMessage(pcm16.buffer, [pcm16.buffer]);
    }

    return true;
  }
}

registerProcessor("pcm-downsampler", PCMDownsamplerProcessor);
