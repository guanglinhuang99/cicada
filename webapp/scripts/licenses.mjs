import { readFile, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const text = p => readFile(join(root, p), 'utf8')
let out = `知了网页版整体按 GPL-3.0-or-later 分发，因为它包含 GPL-3.0 的 TinyASR。

对应源码
- 本网页：Cicada 仓库的 webapp/ 目录。把 dist 放到别处给他人使用时，请同时提供这份源码。
- TinyASR：https://github.com/dkaraush/tinyasr 提交 39021c5372df3d311c9968583c60331e03ab097b，
  加上 webapp/native/tinyasr.patch（热词上限、单字和中文热词、三个导出函数、中文断句位置）；构建脚本 webapp/native/build.sh。

组件
- Cicada（知了）：Apache-2.0，界面、提示词、数据格式和部分算法移植自原项目，已为浏览器修改。
- TinyASR、tinylid 和它们的识别模型：GPL-3.0。
- WeSpeaker ResNet34-LM 声纹模型：CC BY 4.0，https://github.com/wenet-e2e/wespeaker 。
- pyannote segmentation-3.0 换话模型（ONNX 版取自 sherpa-onnx）：MIT，https://huggingface.co/pyannote/segmentation-3.0 。
- Silero VAD：MIT，https://github.com/snakers4/silero-vad 。
- 其余见下。
`
for (const [name, p] of [['Cicada', '../LICENSE'], ['TinyASR (GPL-3.0)', 'native/LICENSE.tinyasr'], ['pyannote segmentation-3.0 (MIT)', 'native/LICENSE.pyannote']]) out += `\n\n======== ${name} ========\n\n${await text(p)}`
for (const n of ['react', 'react-dom', 'scheduler', 'onnxruntime-web', 'onnxruntime-common', 'mediabunny']) {
  const dir = join(root, 'node_modules', n)
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const file = existsSync(dir) && readdirSync(dir).find(f => /^licen[sc]e/i.test(f))
  out += `\n\n======== ${n} ${pkg.version} (${pkg.license}) ========\n\n${file ? await readFile(join(dir, file), 'utf8') : `${pkg.license}，${pkg.homepage ?? pkg.repository?.url ?? ''}`}`
}
await writeFile(join(root, 'public/licenses.txt'), out)
