/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// Microphone at the device's own rate -> 16 kHz mono, in 40 ms pieces. (An AudioContext opened at
// 16 kHz gives silence on some devices.) A 3-sample average, then linear interpolation.
const PIECE = 640

class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    this.position = 0 // of the next output sample, in input samples from the start of the block
    this.lastRaw = 0
    this.lastSmooth = 0
    this.out = []
    // Stop: hand over what is left, then say so.
    this.port.onmessage = () => {
      this.send()
      this.port.postMessage('end')
    }
  }

  send() {
    if (!this.out.length) return
    const piece = Float32Array.from(this.out)
    this.out = []
    this.port.postMessage(piece, [piece.buffer])
  }

  process([input]) {
    const samples = input[0]
    if (!samples) return true
    const n = samples.length
    const smooth = new Float32Array(n)
    for (let i = 0; i < n; i += 1) {
      const before = i > 0 ? samples[i - 1] : this.lastRaw
      const after = i + 1 < n ? samples[i + 1] : samples[i]
      smooth[i] = this.ratio >= 2 ? (before + samples[i] + after) / 3 : samples[i]
    }
    for (; this.position < n - 1; this.position += this.ratio) {
      const i = Math.floor(this.position)
      const a = i < 0 ? this.lastSmooth : smooth[i]
      this.out.push(a + (smooth[i + 1] - a) * (this.position - i))
    }
    this.position -= n
    this.lastRaw = samples[n - 1]
    this.lastSmooth = smooth[n - 1]
    if (this.out.length >= PIECE) this.send()
    return true
  }
}

registerProcessor('journal-capture', Capture)
