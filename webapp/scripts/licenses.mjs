import { readFile, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const text = p => readFile(join(root, p), 'utf8')
let out = `喵记（Miuji）。源码：Cicada 仓库的 webapp/ 目录。

组件
- Cicada（知了）：Apache-2.0，界面、提示词、数据格式和部分算法移植自原项目，已为浏览器修改。
- X-ASR-zh-en 识别模型（ONNX 版取自 sherpa-onnx）：Apache-2.0，https://huggingface.co/GilgameshWind/X-ASR-zh-en 。
- WeSpeaker ResNet34-LM 声纹模型：CC BY 4.0，https://github.com/wenet-e2e/wespeaker 。
- pyannote segmentation-3.0 换话模型（ONNX 版取自 sherpa-onnx）：MIT，https://huggingface.co/pyannote/segmentation-3.0 。
- Silero VAD：MIT，https://github.com/snakers4/silero-vad 。
- 其余见下。
`
for (const [name, p] of [['Cicada', '../LICENSE'], ['X-ASR (Apache-2.0)', '../LICENSE'], ['pyannote segmentation-3.0 (MIT)', 'native/LICENSE.pyannote']]) out += `\n\n======== ${name} ========\n\n${await text(p)}`
for (const n of ['react', 'react-dom', 'scheduler', 'onnxruntime-web', 'onnxruntime-common', 'mediabunny', 'pdfjs-dist']) {
  const dir = join(root, 'node_modules', n)
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const file = existsSync(dir) && readdirSync(dir).find(f => /^licen[sc]e/i.test(f))
  out += `\n\n======== ${n} ${pkg.version} (${pkg.license}) ========\n\n${file ? await readFile(join(dir, file), 'utf8') : `${pkg.license}，${pkg.homepage ?? pkg.repository?.url ?? ''}`}`
}
await writeFile(join(root, 'public/licenses.txt'), out)
