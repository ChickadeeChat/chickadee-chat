// RNNoise on a 480-sample render quantum: one quantum is one RNNoise frame, so no ring buffer and no added delay.
const FRAME = 480;
const SCALE = 32767; // RNNoise takes 16-bit-range floats

class RnnoiseProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    let memory;
    const env = {
      // Returns dest: handing wasm the array instead coerces all 16 MB of it to a number on every call.
      emscripten_memcpy_big: (dest, src, num) => {
        new Uint8Array(memory.buffer).copyWithin(dest, src, src + num);
        return dest;
      },
      emscripten_resize_heap: (size) => {
        try {
          memory.grow(Math.ceil((size - memory.buffer.byteLength) / 65536));
          return 1;
        } catch {
          return 0;
        }
      },
      __assert_fail: () => {
        throw new Error('rnnoise assertion failed');
      },
    };
    void WebAssembly.instantiate(options.processorOptions.wasmBinary, { env }).then(({ instance }) => {
      const wasm = instance.exports;
      memory = wasm.memory;
      wasm.emscripten_stack_init();
      wasm.__wasm_call_ctors();
      const state = wasm.rnnoise_create(0);
      const inPtr = wasm.malloc(FRAME * 4);
      const outPtr = wasm.malloc(FRAME * 4);
      // Views last: an allocation that grows the heap detaches any view taken before it.
      this.frameIn = new Float32Array(memory.buffer, inPtr, FRAME);
      this.frameOut = new Float32Array(memory.buffer, outPtr, FRAME);
      this.denoise = () => wasm.rnnoise_process_frame(state, outPtr, inPtr);
    });
  }

  process(inputs, outputs) {
    const input = inputs[0][0];
    const output = outputs[0][0];
    if (!this.denoise || !input || !output) return true; // silent until the wasm is ready, as the package was
    for (let i = 0; i < FRAME; i++) this.frameIn[i] = input[i] * SCALE;
    this.denoise();
    for (let i = 0; i < FRAME; i++) output[i] = this.frameOut[i] / SCALE;
    return true;
  }
}

registerProcessor('chickadee-rnnoise', RnnoiseProcessor);
