import { readDocx, type Sample } from '../core/docx.ts'

const MAX = 30e6
export const ACCEPT = '.docx,.pdf,.txt,.md,.markdown'

function decode(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('gb18030').decode(b) }
}

async function readPdf(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href
  const task = pdf.getDocument({ data, cMapUrl: new URL('cmaps/', document.baseURI).href, cMapPacked: true })
  try {
    const doc = await task.promise
    const out: string[] = []
    for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
      let line = ''
      let y: number | undefined
      for (const x of (await (await doc.getPage(i)).getTextContent()).items) {
        if (!('str' in x)) continue
        const at = x.transform[5] as number
        if (y !== undefined && Math.abs(at - y) > 3) { out.push(line.trim()); line = '' }
        y = at
        line += x.str
      }
      out.push(line.trim())
    }
    return out.filter(Boolean).join('\n')
  } finally { await task.destroy() }
}

export async function readSample(f: File): Promise<Sample> {
  const kind = f.name.toLowerCase().split('.').at(-1)
  if (kind === 'doc' || kind === 'wps') throw new Error('打不开旧版格式，请用 Word 或 WPS 另存为 .docx 再上传。')
  if (!ACCEPT.split(',').includes(`.${kind}`)) throw new Error('只支持 Word（.docx）、PDF 和文本文件。')
  if (f.size > MAX) throw new Error('文件太大了，请换一份 30 MB 以内的。')
  const b = new Uint8Array(await f.arrayBuffer())
  let sample: Sample
  try { sample = kind === 'docx' ? await readDocx(b) : { text: kind === 'pdf' ? await readPdf(b) : decode(b) } } catch (e) {
    console.warn(e)
    throw new Error((e as Error).name === 'PasswordException' ? '这份 PDF 有密码，请先去掉密码。' : '这个文件打不开，可能已损坏或有密码。')
  }
  if (sample.text.replace(/\s/g, '').length < 30) throw new Error(kind === 'pdf' ? '这份 PDF 里没有文字，可能是扫描件，请换成 Word 或能复制文字的 PDF。' : '文件里几乎没有文字，请换一份。')
  return sample
}
