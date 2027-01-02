import { log } from '../core/log.ts'
import { readDocx, type Sample } from '../core/docx.ts'
import { readIcs, readMail, readPptx, readText, type Material } from '../core/materials.ts'

const MAX = 30e6
export const ACCEPT = '.docx,.pdf,.txt,.md,.markdown'

function decode(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('gb18030').decode(b) }
}

async function readPdf(data: Uint8Array<ArrayBuffer>, pages = 40): Promise<string> {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href
  const task = pdf.getDocument({ data, cMapUrl: new URL('cmaps/', document.baseURI).href, cMapPacked: true })
  try {
    const doc = await task.promise
    const out: string[] = []
    for (let i = 1; i <= Math.min(doc.numPages, pages); i++) {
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

export const MATERIALS = `${ACCEPT},.pptx,.eml,.ics`
export const TRANSCRIPTS = `${ACCEPT},.srt,.vtt`
export const mayBeTranscript = (f: { name: string }): boolean => new RegExp(`(?:${TRANSCRIPTS.split(',').map(x => `\\${x}`).join('|')})$`, 'i').test(f.name)
export const isMaterial = (f: { name: string }): boolean => new RegExp(`(?:${[...MATERIALS.split(','), '.doc', '.ppt', '.msg', '.wps'].map(x => `\\${x}`).join('|')})$`, 'i').test(f.name)

const kindOf = (f: File): string => f.name.toLowerCase().split('.').at(-1)!
const small = (f: File): void => { if (f.size > MAX) throw new Error('文件太大了，请换一份 30 MB 以内的。') }
const broken = (e: unknown): Error => {
  log.bad(e, '文件没有打开')
  return new Error((e as Error).name === 'PasswordException' ? '这份 PDF 有密码，请先去掉密码。' : '这个文件打不开，可能已损坏或有密码。')
}

export async function readSample(f: File): Promise<Sample> {
  const kind = kindOf(f)
  if (kind === 'doc' || kind === 'wps') throw new Error('打不开旧版格式，请用 Word 或 WPS 另存为 .docx 再上传。')
  if (!ACCEPT.split(',').includes(`.${kind}`)) throw new Error('只支持 Word（.docx）、PDF 和文本文件。')
  small(f)
  const b = new Uint8Array(await f.arrayBuffer())
  let sample: Sample
  try { sample = kind === 'docx' ? await readDocx(b) : { text: kind === 'pdf' ? await readPdf(b) : decode(b) } } catch (e) { throw broken(e) }
  if (sample.text.replace(/\s/g, '').length < 30) throw new Error(kind === 'pdf' ? '这份 PDF 里没有文字，可能是扫描件，请换成 Word 或能复制文字的 PDF。' : '文件里几乎没有文字，请换一份。')
  return sample
}

export async function readWords(f: File): Promise<string> {
  const kind = kindOf(f)
  const b = new Uint8Array(await f.arrayBuffer())
  return kind === 'docx' ? (await readDocx(b)).paras!.map(p => p.text).join('\n') : kind === 'pdf' ? await readPdf(b, 400) : decode(b)
}

export async function readMaterial(f: File): Promise<Material[]> {
  const kind = kindOf(f)
  const name = `「${f.name}」`
  if (['doc', 'ppt', 'wps'].includes(kind)) throw new Error(`${name}是旧版格式，请另存为 .docx 或 .pptx 再放进来。`)
  if (kind === 'msg') throw new Error(`打不开${name}。请在 Outlook 里打开这封邮件，全选复制，再点「粘贴文字」。`)
  if (!MATERIALS.split(',').includes(`.${kind}`)) throw new Error('只支持 Word、PPT、PDF、邮件（.eml）、日历邀请（.ics）和文本文件。')
  small(f)
  const b = new Uint8Array(await f.arrayBuffer())
  try {
    if (kind === 'ics') return [readIcs(decode(b))]
    if (kind === 'eml') {
      const { files, ...mail } = readMail(b)
      const inner = await Promise.all(files.filter(x => isMaterial(x) && !/\.eml$/i.test(x.name)).slice(0, 8).map(x => readMaterial(new File([x.bytes], x.name)).catch(() => [])))
      return [mail, ...inner.flat()]
    }
    const text = kind === 'docx' ? (await readDocx(b)).paras!.map(p => p.text).join('\n') : kind === 'pptx' ? await readPptx(b) : kind === 'pdf' ? await readPdf(b) : decode(b)
    if (!text.trim()) throw new Error('empty')
    return [readText(text)]
  } catch (e) { throw (e as Error).message === 'empty' ? new Error(`${name}里没有文字，可能是扫描件或图片。`) : new Error(`${name}：${broken(e).message}`) }
}
