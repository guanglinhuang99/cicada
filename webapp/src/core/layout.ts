import type { ChatOptions } from './llm.ts'
import { common, type Sample } from './docx.ts'
import { arr, obj, objs, parseObject, str } from './json.ts'
import { duration, pad, readLayout, type Layout, type LayoutPart, type Look, type NoteItem, type Notes, type PartStyle, type Session } from './models.ts'
import type { Template } from './notes.ts'
import { numeral } from './text.ts'

const LIMIT = 24000
export const BLANK = '（待填）'
export const STYLE_NAMES: [PartStyle, string][] = [['text', '段落'], ['bullets', '圆点'], ['numbers', '1. 2. 3.'], ['cn', '（一）（二）'], ['table', '表格']]

const LEARN = `Below is one organisation's minutes of a past meeting. Work out the template behind it, so that minutes of other meetings can be written in the same form. Describe the form only: never carry over this meeting's names, figures, projects, dates or decisions.
[居中], [加粗] and [16pt] at the start of a line describe how it looked; | marks a table row. They are not text.
Return one JSON object only, on a single line without indentation, all text values in the language of the minutes:
{"minutes": true if this is a record of a meeting (minutes, a decision memo, a work report of a meeting), else false,
 "name": "a short name for the template, at most 12 characters, e.g. 投委会纪要",
 "title": "the document's title with every part that changes from meeting to meeting replaced by a slot in braces, e.g. {公司名称}第{次数}次投委会会议纪要",
 "head": ["labels of the facts listed before the body, in order, e.g. 会议时间, 会议地点, 主持人, 参会人员"],
 "table": true if those facts sit in a table, else false,
 "number": "cn" if section headings are numbered 一、二、, "digit" if 1. 2., else "none",
 "parts": [{"title": "section heading without its number", "style": "text" (paragraphs), "bullets", "numbers" (1. 2. 3.), "cn" (（一）（二）) or "table", "columns": ["table headings"] or null, "todo": true only for the list of follow-up actions, "repeat": false, "plain": true if the text stands there without any heading, else false, "guide": "what this section holds and how it is written: what each entry says, in what order, how long, fixed wording; leave out how entries are numbered"}],
 "foot": ["labels of the facts listed after the body, e.g. 记录人, 抄送"],
 "rules": "the writing style of the whole document in 3 to 6 short sentences: tone, person, fixed expressions (such as 会议认为, 会议要求), how speakers, dates, times and amounts are written, how detailed it is"}
Rules:
- parts: every section of the body, in order, one entry each. Text before the first heading is a part too, with "plain": true and a title you give it, e.g. 开头.
- When the headings are the subjects this meeting happened to discuss (关于某项目的汇报, 议题一…), they are not fixed: return them as one part with "repeat": true, a general title such as 议题, and a guide saying how each one is headed and what is inside it, in order.
- A heading any meeting of this kind would have (会议决议, 下一步工作) is fixed: "repeat": false.
- Leave out attachments and page numbers. Use [] or null when there is nothing.`

const bare = (t: string): string => t.replace(/^\s*(?:第?[（(]?[一二三四五六七八九十\d]+[）)]?[、.．:： ]\s*|[（(][一二三四五六七八九十\d]+[）)]\s*)/, '').replace(/[：:]\s*$/, '').trim()

function looks(sample: Sample, layout: Layout): Layout['look'] {
  const paras = sample.paras?.filter(p => !p.table)
  if (!paras?.length) return undefined
  const titles = new Set(layout.parts.map(p => p.title))
  const heading = paras.find((p, i) => i && titles.has(bare(p.text))) ?? paras.find((p, i) => i && p.text.length < 40 && /^[一二三四五六七八九十]+、/.test(p.text))
  const title = paras[0].look.center || (paras[0].look.size ?? 0) > (common(paras).size ?? 0) ? paras[0] : undefined
  const body = common(paras.filter(p => p !== title && p !== heading))
  return { title: title?.look, heading: heading?.look, body, margins: sample.margins }
}

export class NotMinutes extends Error {}

export async function learn(chat: (system: string, user: string, o: ChatOptions) => Promise<string>, sample: Sample, signal?: AbortSignal): Promise<Template> {
  const text = sample.text.length > LIMIT ? `${sample.text.slice(0, LIMIT - 4000)}\n…\n${sample.text.slice(-4000)}` : sample.text
  for (let attempt = 0; attempt < 2; attempt++) {
    const root = parseObject(await chat(LEARN, text, { maxTokens: 4000, timeout: 900, patient: true, signal }))
    if (!root) continue
    if (root.minutes === false) throw new NotMinutes('这份文件看起来不像会议纪要，请换一份。')
    const layout = readLayout(root)
    if (!layout.parts.length) continue
    layout.look = looks(sample, layout)
    const rules = Array.isArray(root.rules) ? root.rules.map(String).join('\n') : str(root.rules) ?? ''
    return { id: crypto.randomUUID(), custom: true, name: str(root.name)?.trim() || '我的纪要', sections: [], rules: rules.trim(), layout }
  }
  throw new Error('没能归纳出这份纪要的样子，请重试或换一份。')
}

export function whenHeld(s: Session): string {
  const at = new Date(s.startedAt)
  const to = new Date(at.getTime() + duration(s) * 1000)
  const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return `The meeting was held on ${at.getFullYear()}年${at.getMonth() + 1}月${at.getDate()}日（星期${'日一二三四五六'[at.getDay()]}）, ${time(at)} to ${time(to)}.`
}

export function layoutFormat(l: Layout, rules: string, language: string, extra?: string): string {
  const facts = [...l.head, ...l.foot]
  const item = (p: LayoutPart) => (p.repeat ? '{"head": "the subject\'s heading, without a number", "text": "everything under it, one line per paragraph", "evidence": ["L6"]}'
    : p.columns ? `{"cells": [${p.columns.map(() => '"..."').join(', ')}], "evidence": ["L6"]}`
      : `{"head": "lead-in words if the guide asks for them, else null", "text": "...", ${p.todo ? '"owner": null, "due": null, ' : ''}"evidence": ["L6"]}`)
  return `The user's organisation has its own form for minutes. Fill it in. Return one JSON object, on a single line without indentation, with exactly these keys:
{"title": "what the meeting is about, at most 12 Chinese characters or 6 words",
 "summary": "2 sentences on the whole meeting",
 "slots": {${slotsOf(l).map(x => `${JSON.stringify(x)}: "..." or null`).join(', ')}},
 "info": {${facts.map(f => `${JSON.stringify(f)}: "..." or null`).join(', ')}},
 "sections": [${l.parts.map(p => `{"title": ${JSON.stringify(p.title)}, "items": [${item(p)}]}`).join(',\n   ')}]}
The sections:
${l.parts.map(p => `- ${p.title}: ${p.repeat ? 'one item for each subject discussed, in order. ' : { text: 'one item per paragraph. ', bullets: 'one item per bullet. ', numbers: 'one item per numbered entry. ', cn: 'one item per numbered entry. ', table: 'one item per table row; "cells" holds the text of each column, in this order: ' }[p.style]}${p.columns && !p.repeat ? `${p.columns.join(' | ')}. ` : ''}${p.guide}`).join('\n')}
Rules:
- Return every section, in that order, titles unchanged; empty items when the meeting said nothing on it. Put each thing in the section it belongs to; do not repeat it in another.
- Do not number items or sections yourself: numbers are added afterwards. No markdown.
- slots fill the title of the document: ${JSON.stringify(l.title)}. slots and info: only what is known from the transcript and the facts given above, null for anything nobody mentioned; never guess a company, a place, a chair, a recorder or how many meetings there have been (四季度 does not mean 第4次). The people present are those invited, if they are listed, otherwise everyone who spoke, 说话人0 included.
- Every item needs evidence: the exact bracketed ids (e.g. L12) of the lines that say it. Never state anything the transcript does not say, even if the form usually has it.
- Keep a person's view, a suggestion and a formal decision apart; call something decided only when the meeting said it was. Copy amounts, dates, ratings, rates and percentages exactly as said.
- Refer to people by their label in the transcript (a name, "说话人2", "说话人0"), copied exactly; never write "未识别".
- owner is who is responsible, by that label; due is the deadline as said; null when unclear.
- Write about what was said, never about the transcript or recognition quality.
- Write in ${language}, even when the transcript is in another language.
How this organisation writes its minutes (follow it wherever it does not go against the rules above):
${rules || 'Formal and concise.'}${extra?.trim() ? '\nThe user also asks (never at the cost of the rules on evidence): ' + extra.trim() : ''}`
}

const slotsOf = (l: Layout): string[] => [...new Set([...l.title.matchAll(/\{([^{}]+)\}/g)].map(m => m[1].trim()))]

function titled(l: Layout, slots: Record<string, unknown> | undefined, said: string): string {
  return l.title.replace(/\{([^{}]+)\}/g, (_, name: string) => {
    const v = (typeof slots?.[name.trim()] === 'number' ? String(slots[name.trim()]) : str(slots?.[name.trim()]) ?? '').replace(/[{}]/g, '').trim()
    if (!v || v === name.trim() || v === BLANK) return BLANK
    if (!/次|期|届|号|序/.test(name)) return v
    const n = /\d+/.exec(v)?.[0]
    return [v, n, n && numeral(Number(n), true)].some(x => x && new RegExp(`第\\s*${x.replace(/[^\p{L}\p{N}]/gu, '\\$&')}\\s*[次期届号]`, 'u').test(said)) ? v : BLANK
  })
}

const NUMBER = /^(序号|编号|no\.?|#)$/i
export const counted = (column: string): boolean => NUMBER.test(column)

export function readLayoutNotes(n: Notes, root: Record<string, unknown>, l: Layout, refs: (v: unknown) => number[], times: number[], known: string): void {
  const s = (v: unknown): string => (typeof v === 'number' ? String(v) : str(v)?.trim() ?? '')
  const info = obj(root.info)
  const got = objs(root.sections)
  n.heading = titled(l, obj(root.slots), known) || undefined
  n.info = Object.fromEntries([...l.head, ...l.foot].map(k => [k, Array.isArray(info?.[k]) ? (info[k] as unknown[]).map(s).join('、') : s(info?.[k])]))
  const read = (p: LayoutPart): NoteItem[] => objs(got.find(x => bare(s(x.title)) === bare(p.title))?.items).map((i): NoteItem => {
    const cells = p.columns && p.columns.map((c, k) => (NUMBER.test(c) ? '' : s(arr(i.cells)[k])))
    const r = refs(i.evidence)
    const said = (v: unknown) => (p.style === 'numbers' || p.style === 'cn' ? s(v).replace(/^(?:[（(][一二三四五六七八九十\d]+[）)]|\d+[.、](?!\d))\s*/, '') : s(v))
    return { text: said(i.text) || cells?.filter(Boolean).join('，') || '', head: said(i.head) || undefined, cells, owner: s(i.owner) || undefined, due: s(i.due) || undefined, support: r.length, t: r.length ? times[Math.min(...r) - 1] : undefined }
  }).filter(i => i.text || i.head)
  n.sections = l.parts.filter(p => !p.todo).map(p => ({ title: p.title, items: read(p) }))
  const todo = l.parts.find(p => p.todo)
  if (todo) n.todos = read(todo)
}

export interface OutPart { title: string; style: PartStyle; items: NoteItem[]; columns?: string[]; todo?: boolean }

export function outline(n: Notes): OutPart[] {
  const l = n.layout!
  const out: OutPart[] = []
  let count = 0
  const rows = (p: LayoutPart, items: NoteItem[]) => (p.columns ? items.map((i, k) => ({ ...i, cells: p.columns!.map((c, j) => (NUMBER.test(c) ? String(k + 1) : i.cells?.[j] ?? '')) })) : items)
  const add = (title: string, p: Omit<OutPart, 'title'>) => { const k = ++count; out.push({ title: (l.number === 'cn' ? `${numeral(k, true)}、` : l.number === 'digit' ? `${k}. ` : '') + title, ...p }) }
  for (const p of l.parts) {
    const items = p.todo ? n.todos : n.sections?.find(s => s.title === p.title)?.items ?? []
    if (p.plain) out.push({ title: '', style: p.style, columns: p.columns, todo: p.todo, items: rows(p, items) })
    else if (p.repeat) for (const i of items) add(i.head || p.title, { style: 'text', items: i.text.split('\n').map(x => x.trim()).filter(Boolean).map((text, k) => ({ text, support: i.support, t: k ? undefined : i.t })) })
    else add(p.title, { style: p.style, columns: p.columns, todo: p.todo, items: rows(p, items) })
  }
  return out
}

export function grid(p: OutPart, done: (n: number) => boolean): string[][] {
  const marked = p.todo && p.items.some((_, k) => done(k))
  return [marked ? ['', ...p.columns!] : p.columns!, ...p.items.map((i, k) => (marked ? [done(k) ? '☑' : '☐', ...i.cells!] : i.cells!))]
}

export const bullet = (style: PartStyle, i: number): string => (style === 'numbers' ? `${i + 1}. ` : style === 'cn' ? `（${numeral(i + 1, true)}）` : '')
export const factsOf = (n: Notes, labels: string[]): [string, string][] => labels.map(k => [k, n.info?.[k] || BLANK])
export const hasLook = (l?: Layout): boolean => !!l?.look && Object.values(l.look).some(v => v && Object.keys(v as Look).length)
