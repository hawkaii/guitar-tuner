/**
 * AudioWorklet that downmixes the microphone to mono and forwards it in
 * fixed-size chunks. Buffering here, on the audio thread, avoids sending one
 * message per 128-sample render quantum (375 messages a second).
 */
class TunerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const size = options && options.processorOptions && options.processorOptions.chunk;
    this.size = size > 0 ? size : 2048;
    this.buffer = new Float32Array(this.size);
    this.pos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const channels = input.length;
    const frames = input[0].length;

    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (let c = 0; c < channels; c++) sample += input[c][i];
      this.buffer[this.pos++] = sample / channels;

      if (this.pos === this.size) {
        const chunk = this.buffer.slice();
        this.port.postMessage(chunk, [chunk.buffer]);
        this.pos = 0;
      }
    }
    return true;
  }
}

registerProcessor('tuner-processor', TunerProcessor);
