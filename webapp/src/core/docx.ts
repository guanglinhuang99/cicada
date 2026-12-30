import type { Look } from './models.ts'
import { numeral } from './text.ts'
import { kid, kids, readXml, type Tag } from './xml.ts'
import { unzip } from './zip.ts'

export interface Para { text: string; look: Look; table?: string[][] }
export interface Sample { text: string; paras?: Para[]; margins?: number[] }

type Props = { r: Tag[]; p: Tag[] }
interface Level { format: string; text: string; start: number }

const val = (t: Tag | undefined): string | undefined => t?.attrs['w:val']
const on = (t: Tag | undefined): boolean | undefined => (t ? !['0', 'false', 'none'].includes(val(t) ?? '1') : undefined)
const number = (s: string | undefined): number | undefined => (s && Number.isFinite(Number(s)) ? Number(s) : undefined)

function last<T>(tags: Tag[], read: (t: Tag) => T | undefined): T | undefined {
  for (const t of [...tags].reverse()) { const v = read(t); if (v !== undefined) return v }
  return undefined
}

function lookOf({ r, p }: Props): Look {
  const spacing = (t: Tag) => kid(t, 'w:spacing')?.attrs
  const line = last(p, t => number(spacing(t)?.['w:line']))
  const exact = last(p, t => spacing(t)?.['w:lineRule'])
  const size = last(r, t => number(val(kid(t, 'w:sz'))))
  const chars = last(p, t => number(kid(t, 'w:ind')?.attrs['w:firstLineChars']))
  const twips = last(p, t => number(kid(t, 'w:ind')?.attrs['w:firstLine']))
  const out: Look = {
    font: last(r, t => kid(t, 'w:rFonts')?.attrs['w:eastAsia']), size, bold: last(r, t => on(kid(t, 'w:b'))) || undefined, center: last(p, t => val(kid(t, 'w:jc'))) === 'center' || undefined,
    indent: (chars ? chars / 100 : twips ? Math.round(twips / ((size ?? 21) * 10)) : 0) || undefined, line, exact: line && (exact === 'exact' || exact === 'atLeast') ? true : undefined,
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as Look
}

const SKIP = new Set(['w:del', 'w:pPr', 'w:rPr', 'w:instrText', 'w:delText', 'mc:Fallback', 'w:tbl'])
function words(t: Tag): string {
  if (SKIP.has(t.name)) return ''
  if (t.name === 'w:t') return t.text
  if (t.name === 'w:tab') return '  '
  if (t.name === 'w:br' || t.name === 'w:cr') return '\n'
  return t.kids.map(words).join('')
}
const runs = (t: Tag): Tag[] => t.kids.flatMap(k => (SKIP.has(k.name) ? [] : k.name === 'w:r' ? [k] : runs(k)))

export async function readDocx(bytes: Uint8Array<ArrayBuffer>): Promise<Sample> {
  const files = await unzip(bytes, n => /^word\/(document|styles|numbering)\.xml$/.test(n))
  const part = (n: string) => { const b = files.get(`word/${n}.xml`); return b && readXml(new TextDecoder().decode(b)) }
  const body = kid(part('document'), 'w:document', 'w:body')
  if (!body) throw new Error('这个文件不是 Word 文档')
  const sheet = kid(part('styles'), 'w:styles')
  const styles = new Map(kids(sheet, 'w:style').map(s => [s.attrs['w:styleId'], s]))
  const normal = kids(sheet, 'w:style').find(s => s.attrs['w:default'] === '1' && s.attrs['w:type'] === 'paragraph')?.attrs['w:styleId']
  const chain = (id: string | undefined): Tag[] => { const out: Tag[] = []; for (let s = styles.get(id ?? ''); s && !out.includes(s); s = styles.get(val(kid(s, 'w:basedOn')) ?? '')) out.unshift(s); return out }
  const defaults = kid(sheet, 'w:docDefaults')
  const lists = kid(part('numbering'), 'w:numbering')
  const abstract = new Map(kids(lists, 'w:abstractNum').map(a => [a.attrs['w:abstractNumId'], new Map(kids(a, 'w:lvl').map((l): [number, Level] => [Number(l.attrs['w:ilvl']), { format: val(kid(l, 'w:numFmt')) ?? 'decimal', text: val(kid(l, 'w:lvlText')) ?? '', start: Number(val(kid(l, 'w:start')) ?? 1) }]))]))
  const nums = new Map(kids(lists, 'w:num').map(n => [n.attrs['w:numId'], val(kid(n, 'w:abstractNumId')) ?? '']))
  const counts = new Map<string, number[]>()
  const mark = (p: Tag[]): string => {
    const id = last(p, t => val(kid(t, 'w:numPr', 'w:numId')))
    const levels = abstract.get(nums.get(id ?? '') ?? '')
    if (!id || !levels) return ''
    const depth = Number(last(p, t => val(kid(t, 'w:numPr', 'w:ilvl'))) ?? 0)
    const level = levels.get(depth)
    if (!level) return ''
    if (level.format === 'bullet') return '- '
    const c = counts.get(id) ?? []
    counts.set(id, c)
    c[depth] = (c[depth] ?? level.start - 1) + 1
    c.length = depth + 1
    return level.text.replace(/%(\d)/g, (_, n) => { const l = levels.get(Number(n) - 1); return numeral(c[Number(n) - 1] ?? l?.start ?? 1, /chinese|ideograph|japanese|taiwanese/i.test(l?.format ?? '')) }) + (/[、）)]$/.test(level.text) ? '' : ' ')
  }
  const paras: Para[] = []
  const walk = (t: Tag) => {
    for (const k of t.kids) {
      if (k.name === 'w:p') {
        const said = words(k).replace(/[ \u00a0]{3,}/g, '  ').trim()
        const own = kid(k, 'w:pPr')
        const inherited = chain(val(kid(own, 'w:pStyle')) ?? normal)
        const p = [kid(defaults, 'w:pPrDefault', 'w:pPr'), ...inherited.map(s => kid(s, 'w:pPr')), own].filter(x => !!x)
        const main = runs(k).reduce<Tag | undefined>((a, b) => (!a || words(b).length > words(a).length ? b : a), undefined)
        const r = [kid(defaults, 'w:rPrDefault', 'w:rPr'), ...inherited.map(s => kid(s, 'w:rPr')), ...chain(val(kid(main, 'w:rPr', 'w:rStyle'))).map(s => kid(s, 'w:rPr')), kid(main, 'w:rPr')].filter(x => !!x)
        if (said) paras.push({ text: mark(p) + said, look: lookOf({ r, p }) })
        for (const x of tables(k)) walk({ ...k, kids: [x] })
      } else if (k.name === 'w:tbl') {
        const rows = kids(k, 'w:tr').map(row => row.kids.flatMap(c => (c.name === 'w:sdt' ? kids(kid(c, 'w:sdtContent'), 'w:tc') : c.name === 'w:tc' ? [c] : [])).map(c => deep(c, 'w:p').map(words).map(x => x.trim()).filter(Boolean).join(' / ')))
        paras.push({ text: rows.map(x => `| ${x.join(' | ')} |`).join('\n'), look: {}, table: rows })
      } else if (k.name === 'w:sdt' || k.name === 'w:sdtContent' || k.name === 'w:ins') walk(k)
    }
  }
  walk(body)
  const m = kid(body, 'w:sectPr', 'w:pgMar')?.attrs
  const margins = m && ['top', 'right', 'bottom', 'left'].map(x => Number(m[`w:${x}`]))
  const base = common(paras)
  const text = paras.map(p => { const tags = [p.look.center && '居中', p.look.bold && !base.bold && '加粗', p.look.size && base.size && p.look.size !== base.size && `${p.look.size / 2}pt`].filter(Boolean); return (tags.length ? `[${tags.join(' ')}] ` : '') + p.text }).join('\n')
  return { text, paras, margins: margins?.every(x => x > 0) ? margins : undefined }
}

const tables = (t: Tag): Tag[] => t.kids.flatMap(k => (k.name === 'w:tbl' ? [k] : k.name === 'mc:Fallback' ? [] : tables(k)))
const deep = (t: Tag, name: string): Tag[] => t.kids.flatMap(k => (k.name === name ? [k] : deep(k, name)))

export function common(paras: Para[]): Look {
  const seen = new Map<string, number>()
  for (const p of paras) if (!p.table) { const k = JSON.stringify(p.look); seen.set(k, (seen.get(k) ?? 0) + p.text.length) }
  const best = [...seen].sort((a, b) => b[1] - a[1])[0]
  return best ? JSON.parse(best[0]) as Look : {}
}
