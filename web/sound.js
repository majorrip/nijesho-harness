// Runs beside the page, where the sound of the microphone arrives. It packs the sound into small blocks.
class Blocks extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(4800); // 0.3 seconds
    this.at = 0;
    this.port.onmessage = () => { this.send(); this.port.postMessage("end"); };
  }
  send() { if (this.at) { const b = this.block.slice(0, this.at); this.port.postMessage(b.buffer, [b.buffer]); this.at = 0; } }
  process([input]) {
    for (const x of input[0] || []) {
      this.block[this.at++] = Math.max(-1, Math.min(1, x)) * 32767;
      if (this.at === this.block.length) this.send();
    }
    return true;
  }
}
registerProcessor("blocks", Blocks);
