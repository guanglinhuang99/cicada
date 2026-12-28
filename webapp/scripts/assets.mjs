import { copyFile, mkdir, access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ort = join(dirname(createRequire(import.meta.url).resolve('onnxruntime-web/wasm')))
const files = [
  [join(root, '../windows/src/Cicada/Assets/voiceprint.onnx'), 'voiceprint.onnx'],
  [join(root, '../Resources/sample/sample.m4a'), 'sample.m4a'],
  [join(root, '../site/icon.svg'), 'icon.svg'],
  [join(ort, 'ort-wasm-simd-threaded.wasm'), 'ort/ort-wasm-simd-threaded.wasm'],
  [join(ort, 'ort-wasm-simd-threaded.mjs'), 'ort/ort-wasm-simd-threaded.mjs'],
]
for (const [from, to] of files) {
  const out = join(root, 'public', to)
  await mkdir(dirname(out), { recursive: true })
  await access(from).catch(() => { throw new Error(`缺少文件 ${from}，请在完整的 Cicada 仓库里构建`) })
  await copyFile(from, out)
}
