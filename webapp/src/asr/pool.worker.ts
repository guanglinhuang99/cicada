interface Start { mod: WebAssembly.Module; memory: WebAssembly.Memory; ctl: Int32Array<SharedArrayBuffer>; index: number; top: number; tls: number; spin: number }

self.onmessage = (ev: MessageEvent<Start>) => {
  const w = ev.data
  const e = new WebAssembly.Instance(w.mod, { env: { memory: w.memory, now: () => performance.now() / 1000, parallel_for: () => { throw new Error('nested') } } }).exports as unknown as Record<string, ((...a: number[]) => void) & { value: number }>
  e.__stack_pointer.value = w.top
  e.__wasm_init_tls(w.tls)
  self.postMessage('up')
  const { ctl } = w
  let seen = 0
  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen)
    seen = Atomics.load(ctl, 0)
    if (w.index >= (seen & 7)) { Atomics.wait(ctl, 6, seen & 7); continue }
    const n = ctl[1]
    const task = ctl[4]
    const ctx = ctl[5]
    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; e.tinyasr_web_task(task, ctx, i) }
    Atomics.add(ctl, 3, 1)
    Atomics.notify(ctl, 3)
  }
}
