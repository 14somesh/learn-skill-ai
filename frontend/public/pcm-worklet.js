// Runs in the browser's audio thread.
// Turns mic audio into 16 kHz, 16-bit mono chunks of about 100 ms,
// and reports how loud each chunk was (for detecting speech).
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.out = [];
    this.sumSq = 0;
    this.count = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sumSq += ch[i] * ch[i];
      this.count++;
    }
    while (this.pos < ch.length) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      const a = ch[i];
      const b = i + 1 < ch.length ? ch[i + 1] : a;
      this.out.push(a + (b - a) * f);
      this.pos += this.ratio;
    }
    this.pos -= ch.length;
    if (this.out.length >= 1600) {
      const pcm = new Int16Array(this.out.length);
      for (let i = 0; i < this.out.length; i++) {
        const s = Math.max(-1, Math.min(1, this.out[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const rms = Math.sqrt(this.sumSq / Math.max(1, this.count));
      this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
      this.out = [];
      this.sumSq = 0;
      this.count = 0;
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
