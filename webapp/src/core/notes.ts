import { arr, num, obj, objs, parseObject, parsePartial, str, writeJson } from './json.ts'
import { clock, emptyNotes, iso, notesEmpty, type Fishbone, type Layout, type Line, type NoteItem, type Notes, type NoteTerm, type NoteTopic, type Session } from './models.ts'
import { known as knownNames, labels, namedNotes, namesFor, tag, tagged, voicesOf, type Labels } from './speakers.ts'
import { shown, told } from './correction.ts'
import { layoutFormat, readLayoutNotes, whenHeld } from './layout.ts'
import { writtenIn } from './text.ts'
import type { ChatOptions } from './llm.ts'

export const INTERVAL = 45
export const LIVE_BATCH = 60
const MAX_TOPICS = 8
const LIVE_MAX_TOPICS = 12
const EDITABLE_TOPICS = 2
const TITLE_LIMIT = 48
const SUMMARY_LIMIT = 160
const SPLIT_MINUTES = 100
const PART_MINUTES = 60
const PART_CHARS = 13500
const LINE_HEAD = 20
const DRAFT_EVERY = 200

export interface Template { id: string; name: string; sections: string[]; rules: string; order?: string[]; custom?: boolean; layout?: Layout }

export const OPEN_ITEMS = '遗留问题'

export const TEMPLATES: Template[] = [
  { id: 'cicada', name: '标准纪要', sections: [OPEN_ITEMS], rules: `- ${OPEN_ITEMS}: questions the meeting raised and left without an answer or decision, one short line each. Usually empty. Nothing that is already a to-do, a conclusion or a matter of course.`, order: ['#topics', '#conclusions', '#todos', OPEN_ITEMS, '#terms'] },
  {
    id: 'brief', name: '简洁纪要', sections: [],
    rules: '- This user wants short notes: at most 3 topics, at most 2 points per topic, no fishbone, at most 3 conclusions, only the to-dos that were clearly given to someone, at most 4 terms.',
    order: ['#conclusions', '#todos', '#topics', '#terms'],
  },
  {
    id: 'detailed', name: '详细纪要', sections: ['主要观点', '分歧和未决问题'],
    rules: '- This user wants detailed notes: up to 8 points per topic, keeping figures, reasons, examples and who said them; a topic\'s summary may run to two sentences.\n- 主要观点: the views people argued for, each starting with who held it. 分歧和未决问题: what was disputed or left open.',
  },
  {
    id: 'risk', name: '金融风险管理会议', sections: ['会议背景', '各方观点', '主要风险', '风险缓释措施', '待确认事项'],
    rules: '- This is a risk management meeting at a financial institution. 会议背景: why it was held and what it covers. 各方观点: each person\'s view, starting with who held it. 主要风险: the risks named, with the entity, product or exposure and the figures said. 风险缓释措施: measures named, saying whether each is in place, agreed or only suggested. 待确认事项: open questions and data still to be checked.\n- todos are the follow-up actions: owner is who is responsible, due is the deadline as said.\n- Copy amounts, dates, ratings, rates and percentages exactly as said.',
    order: ['会议背景', '#topics', '各方观点', '主要风险', '风险缓释措施', '#conclusions', '待确认事项', '#todos', '#terms'],
  },
  {
    id: 'investment', name: '投资评审会议', sections: ['项目概况', '评审意见', '主要风险和关注点', '评审条件', '待补充材料'],
    rules: '- This is an investment review meeting. 项目概况: the deal, the parties, structure, size, tenor, rate and rating as said. 评审意见: each reviewer\'s opinion, starting with who gave it, for, against or with conditions. 主要风险和关注点: risks and concerns raised. 评审条件: conditions precedent and requirements attached. 待补充材料: documents and data asked for.\n- conclusions: the committee\'s decision only if it was actually announced; otherwise leave it empty.\n- Copy amounts, dates, ratings, rates and percentages exactly as said.',
    order: ['项目概况', '#topics', '评审意见', '主要风险和关注点', '评审条件', '#conclusions', '待补充材料', '#todos', '#terms'],
  },
]

export const templateOf = (id: string | undefined, custom: Template[] = []): Template => [...TEMPLATES, ...custom].find(t => t.id === id) ?? TEMPLATES[0]

export function orderOf(n: Notes): string[] {
  const titles = (n.sections ?? []).map(s => s.title)
  const own = TEMPLATES.find(t => t.id === (n.template ?? 'cicada'))?.order
  if (own) return [...own, ...titles.filter(t => !own.includes(t))]
  return ['#topics', ...titles, '#conclusions', '#todos', '#terms']
}

export function shortened(s: string): string {
  if (s.length <= SUMMARY_LIMIT) return s
  const head = s.slice(0, SUMMARY_LIMIT)
  const m = /[。！？；.!?;]/.exec(head.slice(10))
  return m ? head.slice(0, 10 + m.index + 1) : head.trimEnd() + '…'
}

export function shortenedTitle(title: string): string {
  const cut = (s: string) => (s.length <= TITLE_LIMIT ? s : s.slice(0, TITLE_LIMIT).trim() + '…')
  const parts = title.split(' / ').map(p => p.trim().replace(/^…+|…+$/g, '')).filter(Boolean)
  if (!parts.length) return title
  if (parts.length === 1) return cut(parts[0])
  const kept: string[] = []
  for (const p of parts) { if (kept.length && [...kept, p].join(' / ').length > TITLE_LIMIT) break; kept.push(p) }
  const out = kept.join(' / ')
  return kept.length < parts.length ? out.slice(0, TITLE_LIMIT).trim() + '…' : out
}

function joinedSummary(a: string, b: string): string {
  if (!a || !b) return shortened(a || b)
  const all = a + ('。！？；'.includes(a.at(-1)!) ? '' : ' ') + b
  if (all.length <= SUMMARY_LIMIT) return all
  const head = all.slice(0, SUMMARY_LIMIT)
  const end = Math.max(...[...'。！？；.!?;'].map(c => head.lastIndexOf(c)))
  return end >= 10 ? head.slice(0, end + 1) : shortened(all)
}

const timed = (times: (number | null)[]): (number | null)[] | undefined => (times.some(x => x !== null) ? times : undefined)
const pointTime = (t: NoteTopic, i: number): number | null => t.pointTimes?.[i] ?? null

function joined(a: NoteTopic, b: NoteTopic): NoteTopic {
  const fromA = Math.min(a.points.length, Math.max(2, 4 - b.points.length))
  const fromB = Math.min(b.points.length, 4 - fromA)
  return {
    start: a.start, title: shortenedTitle(`${a.title} / ${b.title}`), summary: joinedSummary(a.summary, b.summary),
    points: [...a.points.slice(0, fromA), ...b.points.slice(0, fromB)], fishbone: a.fishbone ?? b.fishbone,
    pointTimes: timed([...a.points.slice(0, fromA).map((_, i) => pointTime(a, i)), ...b.points.slice(0, fromB).map((_, i) => pointTime(b, i))]),
  }
}

function capped(topics: NoteTopic[], count: number): NoteTopic[] {
  const out = [...topics]
  while (out.length > Math.max(1, count)) {
    const extra = out.pop()!
    const last = out.pop()!
    out.push({ ...last, points: [...last.points, ...extra.points], pointTimes: timed([...last.points.map((_, i) => pointTime(last, i)), ...extra.points.map((_, i) => pointTime(extra, i))]) })
  }
  return out
}

export function merge(old: NoteTopic[], frozen: number, returned: NoteTopic[]): NoteTopic[] {
  const kept = old.slice(0, frozen)
  const fixed = new Set(kept.map(t => t.title))
  const own = returned.filter(t => !fixed.has(t.title))
  let tail = kept.length ? own.slice(-(old.length - kept.length + 1)) : own
  if (!tail.length) return old
  let floor = kept.at(-1)?.start ?? 0
  tail = tail.map(t => {
    const f = floor
    const start = Math.max(f, t.start)
    floor = start
    return { ...t, start, title: shortenedTitle(t.title), summary: shortened(t.summary), pointTimes: t.pointTimes && timed(t.pointTimes.map(x => (x !== null && x >= f ? x : null))) }
  })
  tail = capped(tail, LIVE_MAX_TOPICS - Math.min(kept.length, 1))
  while (kept.length + tail.length > LIVE_MAX_TOPICS && kept.length >= 2) {
    const ends = [...kept.slice(1).map(t => t.start), tail[0].start]
    let i = 0
    for (let j = 1; j < kept.length - 1; j++) if (ends[j + 1] - kept[j].start < ends[i + 1] - kept[i].start) i = j
    kept.splice(i, 2, joined(kept[i], kept[i + 1]))
  }
  return capped([...kept, ...tail], LIVE_MAX_TOPICS)
}

const least = (a?: number | null, b?: number | null): number | undefined => (a == null ? b ?? undefined : b == null ? a : Math.min(a, b))
const itemsOf = (n: Notes): NoteItem[] => [...n.conclusions, ...n.todos, ...(n.sections ?? []).flatMap(s => s.items)]

export function carryTimes(old: Notes, next: Notes): void {
  const known = new Map<string, number>()
  for (const t of old.topics) t.points.forEach((p, i) => { const x = pointTime(t, i); if (x !== null && !known.has(p)) known.set(p, x) })
  next.topics.forEach((t, k) => {
    const floor = k ? next.topics[k - 1].start : 0
    t.start = Math.max(floor, t.start)
    const times = t.points.map((p, i) => { const c = [pointTime(t, i), known.get(p)].filter((x): x is number => x != null && x >= floor); return c.length ? Math.min(...c) : null })
    t.pointTimes = timed(times)
    const said = times.filter((x): x is number => x !== null)
    if (said.length) t.start = Math.max(floor, Math.min(t.start, ...said))
  })
  const items = new Map(itemsOf(old).filter(i => i.t !== undefined || i.support > 0).map(i => [i.text, i]))
  for (const i of itemsOf(next)) { const p = items.get(i.text); if (p) { i.t = least(i.t, p.t); if (!i.support) i.support = p.support } }
  const id = (b: { label: string; detail: string }) => b.label + '\x1f' + b.detail
  const branches = new Map(old.topics.flatMap(t => t.fishbone?.branches ?? []).map(b => [id(b), b]))
  for (const b of next.topics.flatMap(t => t.fishbone?.branches ?? [])) { const p = branches.get(id(b)); if (p) { b.t = least(b.t, p.t); if (!b.support) b.support = p.support } }
}

export function heardAsSaid(terms: NoteTerm[], lines: Line[]): NoteTerm[] {
  const srcs = lines.map(l => l.src.toLowerCase())
  return terms.map(t => ({ ...t, heard: t.heard.filter(h => srcs.some(s => s.includes(h.toLowerCase()))) }))
}

function keepOrder(old: NoteTerm[], next: NoteTerm[]): NoteTerm[] {
  const at = new Map(old.map((t, i) => [t.name, i]))
  return next.map((t, i) => ({ t, k: at.get(t.name) ?? old.length + i })).sort((a, b) => a.k - b.k).map(x => x.t)
}

export const written = (n: Notes, language: string): boolean => writtenIn(n.summary + n.topics.map(t => t.title).join(''), language)
const partTopics = (n: number): number => Math.max(2, Math.floor(MAX_TOPICS / Math.max(1, n)))

export interface Ask { template: Template; language: string; extra?: string; context?: string }

function compact(n: Notes, from: number, layout?: Layout): string {
  if (layout) return writeJson({ title: n.title, heading: n.heading, summary: n.summary, info: n.info, sections: layout.parts.map(p => ({ title: p.title, items: (p.todo ? n.todos : n.sections?.find(s => s.title === p.title)?.items ?? []).map(i => ({ head: i.head, text: i.text, cells: i.cells, owner: i.owner, due: i.due })) })) }, false)
  return writeJson({
    title: n.title, summary: n.summary, topics: n.topics.slice(from).map(t => ({ start: t.start, title: t.title, summary: t.summary, points: t.points, fishbone: t.fishbone })),
    conclusions: n.conclusions.map(c => c.text), todos: n.todos.map(t => t.text), terms: n.terms,
    sections: n.sections?.map(s => ({ title: s.title, items: s.items.map(i => i.text) })),
  }, false)
}

// 不说明时，模型常只记中文说的数字，漏掉外方用外语说的
const SUM = /[\d〇一二三四五六七八九十百千][\d.,\s]*[万億兆円]|[\d일이삼사오육칠팔구십백천]\s?[만억조]|[\d만억조천]\s?원|[%％€£$¥]|パーセント|퍼센트|\b(?:millions?|millionen|mio|milliards?|milliarden|mrd|billions?|euros?|dollars?|yen|won|percent|prozent|pour cent)\b/i
const MAX_NAMED = 12

export function abroadSums(lines: Line[], from: number, layout = false): string {
  const zh = (l: Line) => l.srcLang.startsWith('zh')
  if (!lines.some(zh)) return ''
  const ids = lines.flatMap((l, i) => (i >= from && !zh(l) && SUM.test(l.src) ? [`L${i + 1}`] : []))
  return ids.length && ids.length <= MAX_NAMED ? ` People spoke different languages here. Lines ${ids.join(', ')} give figures in a foreign language: put each of those figures in the ${layout ? 'notes' : 'points'} too, with its currency and whose it is. A figure another side gives is a second figure, not a correction of the first.` : ''
}

export function prompt(notes: Notes, lines: Line[], from: number, who: Labels, ask: Ask, o: { final: boolean; frozen?: number; part?: [number, number] }): string {
  const { final, frozen = 0, part } = o
  const chinese = ask.language.includes('Chinese')
  const line = (i: number) => {
    const l = lines[i]
    return `[L${i + 1} ${clock(l.t)} ${l.speaker === 'me' ? (ask.template.layout ? '说话人0' : '你') : tagged(l, who)}] ${(chinese ? told : shown)(l)}`
  }
  const task = part ? `that has just ended. It was long, so it is noted in parts: write the notes for part ${part[0]} of ${part[1]} only, from the lines below`
    : final ? 'that has just ended. Rewrite them from the whole transcript' : 'that is still going on. Update them with the new lines'
  let p = `You keep notes for a meeting ${task}.\nWrite the notes in ${ask.language}. Return JSON only.\n`
  if (ask.context) p += ask.context + '\n'
  if (who.names.size) p += knownNames(who) + '\n'
  if (!final) {
    if (frozen) p += 'Earlier topics (settled: kept as they are, do not return them):\n' + notes.topics.slice(0, frozen).map(t => `- ${clock(t.start)} ${t.title}: ${t.summary}`).join('\n') + '\n\n'
    p += `Current notes (JSON${frozen ? ', latest topics only' : ''}):\n${notesEmpty(notes) ? '{}' : compact(notes, frozen, ask.template.layout)}\n\n`
  }
  const context = Math.max(0, from - 2)
  if (context < from) p += 'Already covered (context only):\n' + Array.from({ length: from - context }, (_, i) => line(context + i)).join('\n') + '\n\n'
  p += `${final ? 'Transcript' : 'New lines'} (exact line id as shown in brackets${from ? `, starting at L${from + 1}` : ''}, mm:ss, speaker 对方=the other side / 现场=people in the room / ${ask.template.layout ? '说话人0=the user' : '你=me'} / 说话人N=one person on the other side, told apart by voice and possibly wrong when several people share a mic / 未识别=someone on the other side not identified, text). Speech recognition makes mistakes, often in names: correct them from context (when several known terms could fit, or none clearly does, keep what the transcript says; never pick one by guess; never change an amount, date, rating, rate or percentage), and write a public figure's name as the news spells it. Distinguish greetings ("大家好，X老师好，我是Y" means the speaker is Y, not X), and if a new person introduces themselves under an existing 说话人N, attribute their remarks to their own name.\n`
  p += lines.slice(from).map((_, i) => line(from + i)).join('\n')
  if (ask.template.layout) return p + '\n\n' + format(ask, who.any, final, frozen)
  if (final && from < lines.length) {
    const span = lines.at(-1)!.t - lines[from].t
    const most = Math.max(1, Math.min(part ? partTopics(part[1]) : MAX_TOPICS, Math.floor(span / 180) + 1))
    p += `\n\nThis ${part ? 'part' : 'meeting'} ran ${clock(span)}: use at most ${most} topic${most === 1 ? '' : 's'}.`
  } else if (!final && notes.topics.length && lines.length && lines.at(-1)!.t - notes.topics.at(-1)!.start < 120) {
    const t = notes.topics.at(-1)!
    p += `\n\nThe current topic "${t.title}" started at ${clock(t.start)}, under 2 minutes ago: do not start a new topic in this update; add the new lines to it.`
  } else if (!final && !notes.topics.length) p += '\n\nThese are the first lines: make one topic.'
  return p + '\n\n' + format(ask, who.any, final, frozen)
}

function format(ask: Ask, voices: boolean, final: boolean, frozen: number, conclusions = 5): string {
  const { template: t, language, extra } = ask
  if (t.layout) return layoutFormat(t.layout, t.rules, language, extra)
  const sections = t.sections.length ? `,\n "sections": [${t.sections.map(s => `{"title": ${JSON.stringify(s)}, "items": [{"text": "...", "owner": null, "evidence": ["L6"]}]}`).join(', ')}]` : ''
  return `Return the full notes as one JSON object with exactly these keys:
{"title": "the meeting's name: what it is about, a few words",
 "summary": "2-3 sentences on the whole meeting so far",
 "topics": [{"start": seconds, "title": "short title", "summary": "one sentence on the whole topic", "points": [{"text": "key point", "evidence": ["L4"]}], "evidence": ["L3"],
             "fishbone": null or {"question": "the problem or question", "branches": [{"label": "2-6 words", "detail": "one short line", "t": seconds, "evidence": ["L5"]}]}}],
 "conclusions": [{"text": "...", "evidence": ["L7", "L8"]}],
 "todos": [{"text": "...", "owner": ${voices ? 'the person\'s label from the transcript ("说话人2"), the name of somebody else who was given the task, "你", or null when unclear' : '"对方" or "你" or null'}, "due": "the deadline as said, or null", "evidence": ["L9"]}],
 "terms": [{"name": "correct spelling", "note": "who or what, a few words", "heard": ["how it was misrecognised"]}]${sections}}
Rules (be brief: these notes are read at a glance during the meeting):
- title: a name for the whole meeting, like a calendar entry (at most 12 Chinese characters or 6 words; no date, no quotes, not "会议" alone). Keep the current title unless the meeting's subject has clearly changed.
- summary: at most 3 short sentences.
- Topics in time order, ${frozen ? 'returning only the topics in the current notes and at most one new one after them' : `at most ${MAX_TOPICS} in total`}. A topic is a stretch of the meeting, usually 3-10 minutes, not a single remark: start a new one only when the subject clearly changes and the current topic started at least 2 minutes before the newest line${final ? '' : '; add at most one new topic per update'}. Otherwise add to the current one, and merge small neighbouring topics. Keep earlier topics as they are unless new lines correct them. The last topic is the one being discussed now.
- A topic's summary is one sentence on the whole topic, at most 40 Chinese characters or 25 words: as the topic grows, rewrite it; never append to it or narrate what came next ("最新", "又", "补充", "then", "later").
- At most 4 points per topic, each one short phrase. Merge rather than repeat.
- At most ${conclusions} conclusions across the whole meeting (keep important earlier takeaways rather than replacing them with minor remarks from the last lines) and only real to-dos (often none).
- Keep a person's view, a suggestion and a formal decision apart: write "某人认为…" for a view, "某人建议…" for a suggestion, and call something decided only when the meeting said it was.
- Add a fishbone (with a clear non-empty question and 3-5 branches) only to a topic that genuinely analyses multiple causes, reasons or factors of a problem; leave it null on introductions, narratives and most topics.
- Every topic, point, branch, conclusion, to-do${sections ? ' and section item' : ''} needs evidence: the exact bracketed ids (e.g. L12) of the lines that say it. Never state anything the transcript does not say. Never write raw labels like "未识别" or "未识别者" in the notes.
- terms: at most 10 in total, replacing less useful ones rather than adding: first names the transcript misspells (heard), then the people, places and jargon a reader would not know. Leave out what everyone knows (a famous company, index or politician) unless it was misheard. name is the correct spelling in the transcript's language (no translation in brackets); heard lists only the wrong forms the transcript used, and only of that same thing: a name said again and again in one spelling that context doesn't tie to a known one ("我们 twoty", "our platform") is a thing of its own, its own term with that spelling, not a mishearing of a similar name; note is a few words.
- Write the meeting title and every summary, title, point, branch, conclusion and to-do in ${language}, even when the transcript is in another language. Only term names keep the transcript's spelling.
- Write about what was said, never about the transcript or recognition quality.
- Use empty arrays when there is nothing. No markdown, no text outside the JSON.${sections ? '\n- sections: return every section listed, in that order, titles unchanged; empty items when the meeting said nothing on it.' : ''}${t.rules ? '\n' + t.rules : ''}${extra?.trim() ? '\nThe user also asks (never at the cost of the rules on evidence): ' + extra.trim() : ''}`
}

export function parse(raw: string, times: number[], startedAt: number, sections: string[] = [], layout?: Layout, known = '', draft = false): Notes | undefined {
  const root = (draft ? parsePartial : parseObject)(raw)
  if (!root) return undefined
  const s = (v: unknown): string => str(v)?.trim() ?? ''
  const refs = (v: unknown): number[] => [...new Set(arr(v).map(x => Number(/\d+/.exec(String(x))?.[0])).filter(n => n >= 1 && n <= times.length))]
  const timeOf = (v: unknown): number | undefined => { const r = refs(v); return r.length ? times[Math.min(...r) - 1] : undefined }
  const n = emptyNotes()
  n.summary = s(root.summary)
  n.title = s(root.title).replace(/^["“”「」《》]+|["“”「」《》]+$/g, '') || undefined
  for (const t of objs(root.topics)) {
    const title = s(t.title)
    if (!title || n.topics.some(x => x.title === title && x.summary === s(t.summary))) continue
    let fishbone: Fishbone | undefined
    const f = obj(t.fishbone)
    if (f) {
      const branches = objs(f.branches).filter(b => s(b.label)).slice(0, 5).map(b => {
        const ev = refs(b.evidence).length
        const at = ev ? timeOf(b.evidence) : num(b.t)
        return { label: s(b.label), detail: s(b.detail), t: at, support: ev || (at !== undefined ? Math.max(0, num(b.support) ?? 0) : 0) }
      })
      const question = s(f.question)
      if (branches.length >= 2 && (question || branches.some(b => b.support))) fishbone = { question, branches }
    }
    const points = arr(t.points).map(p => ({ text: s(obj(p)?.text ?? p), t: timeOf(obj(p)?.evidence) ?? null })).filter(p => p.text)
    const said = [timeOf(t.evidence), ...points.map(p => p.t)].filter((x): x is number => x != null)
    n.topics.push({ start: said.length ? Math.min(...said) : num(t.start) ?? startedAt, title, summary: s(t.summary), points: points.map(p => p.text), pointTimes: timed(points.map(p => p.t)), fishbone })
  }
  if (layout) {
    if (draft && !root.info) return undefined
    readLayoutNotes(n, root, layout, refs, times, known)
    if (draft) return n
    return notesEmpty(n) || !itemsOf(n).length ? undefined : n
  }
  const items = (v: unknown): NoteItem[] => objs(v).map(i => ({ text: s(i.text), owner: s(i.owner) || undefined, due: s(i.due) || undefined, support: refs(i.evidence).length, t: timeOf(i.evidence) })).filter(i => i.text)
  n.conclusions = items(root.conclusions)
  n.todos = items(root.todos)
  n.terms = objs(root.terms).map(t => ({ name: s(t.name), note: s(t.note), heard: arr(t.heard).map(s).filter(h => h && h !== s(t.name)) })).filter(t => t.name).slice(0, 20)
  if (sections.length) { const got = objs(root.sections); n.sections = sections.map(title => ({ title, items: items(got.find(x => s(x.title) === title)?.items) })) }
  return notesEmpty(n) && !(draft && itemsOf(n).length) ? undefined : n
}

export function parts(lines: Line[]): [number, number][] {
  if (!lines.length) return []
  const sizes = lines.map(l => shown(l).length + LINE_HEAD)
  const chars = sizes.reduce((n, x) => n + x, 0)
  const minutes = (lines.at(-1)!.t - lines[0].t) / 60
  const count = Math.max(minutes > SPLIT_MINUTES ? Math.ceil(minutes / PART_MINUTES) : 1, Math.ceil(chars / PART_CHARS))
  const bounds = [0]
  let seen = 0
  sizes.forEach((x, i) => { if (i > bounds.at(-1)! && bounds.length < count && seen >= (chars / count) * bounds.length) bounds.push(i); seen += x })
  bounds.push(lines.length)
  return bounds.slice(1).map((b, i) => [bounds[i], b])
}

function thinned(topics: NoteTopic[], count: number, end: number): NoteTopic[] {
  const out = [...topics]
  const subject = (t: string) => t.trim().replace(/(.)[（(][^（(]*[）)]$/, '$1').trim()
  while (out.length > Math.max(1, count)) {
    let i = out.findIndex((t, k) => k + 1 < out.length && subject(t.title) === subject(out[k + 1].title))
    const same = i >= 0
    if (!same) { i = 0; for (let j = 1; j < out.length - 1; j++) if ((out[j + 2]?.start ?? end) - out[j].start < (out[i + 2]?.start ?? end) - out[i].start) i = j }
    const one = joined(out[i], out[i + 1])
    out.splice(i, 2, same ? { ...one, title: out[i].title, summary: out[i].summary } : one)
  }
  return out
}

function mergePrompt(all: string[], lines: Line[], ask: Ask, voices: boolean): string {
  let p = `You keep notes for a meeting that has just ended. It was long, so each part was noted on its own; below are those notes, in time order (JSON; evidence ids are transcript lines, L1 the first). Merge them into the notes for the whole meeting.\nWrite the notes in ${ask.language}. Return JSON only.\n\n`
  all.forEach((x, i) => { p += `Part ${i + 1} of ${all.length}:\n${x}\n\n` })
  p += `This meeting ran ${clock(lines.at(-1)!.t - lines[0].t)}. ${ask.template.layout ? '' : `Return "topics": []: the parts' topics are kept as they are. `}Name and summarise the whole meeting, every part of it; keep each conclusion, to-do${ask.template.sections.length || ask.template.layout ? ', section item' : ''} and term once, with the evidence ids it had (joined when you merge two).\n\n`
  return p + format(ask, voices, true, 0, Math.min(15, 5 * all.length))
}

export type Chat = (system: string, user: string, o: ChatOptions) => Promise<string>
export type Mode = 'live' | 'final' | 'fresh'

export async function writeNotes(chat: Chat, session: Session, ask: Ask, mode: Mode, o: { signal?: AbortSignal; onDraft?: (n: Notes) => void } = {}): Promise<Notes | undefined> {
  const { onDraft } = o
  if (!onDraft || mode === 'live') return write(chat, session, ask, mode, o.signal)
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest: () => Notes | undefined
  const tell = () => { timer = undefined; const n = latest(); if (n) onDraft({ ...n, layout: ask.template.layout, template: ask.template.id === 'cicada' ? undefined : ask.template.id }) }
  try { return await write(chat, session, ask, mode, o.signal, f => { latest = f; timer ??= setTimeout(tell, DRAFT_EVERY) }) } finally { clearTimeout(timer) }
}

function renumbered(s: Session): Notes {
  const n = s.notes ?? emptyNotes()
  const now = labels(s).numbers
  return n.voices ? namedNotes(n, new Map(n.voices.flatMap((v, i): [number, string][] => { const k = now.get(v); return k && k !== i + 1 ? [[i + 1, tag(k)]] : [] }))) : n
}

async function write(chat: Chat, session: Session, ask: Ask, mode: Mode, signal?: AbortSignal, draft?: (raw: () => Notes | undefined) => void): Promise<Notes | undefined> {
  const final = mode === 'final'
  const prior = renumbered(session)
  const base = mode === 'live' && (prior.template ?? 'cicada') === ask.template.id ? prior : emptyNotes()
  let lines = session.lines
  if (mode === 'live') lines = lines.slice(0, Math.min(lines.length, Math.min(base.covered, lines.length) + LIVE_BATCH))
  if (!lines.length) return undefined
  const from = final ? 0 : Math.min(base.covered, lines.length)
  const who = labels(session)
  const start = lines[0].t
  const frozen = mode === 'live' ? Math.max(0, base.topics.length - EDITABLE_TOPICS) : 0
  const times = lines.map(l => l.t)
  const maxTokens = ask.template.id === 'brief' ? 4000 : 8000
  const opts: ChatOptions = { json: !ask.template.layout, maxTokens, timeout: mode === 'live' ? 180 : 1200, patient: mode !== 'live', signal, onText: () => {} }
  const { sections, layout } = ask.template
  if (layout) ask = { ...ask, context: [ask.context, whenHeld(session)].filter(Boolean).join('\n') }
  const known = () => `${ask.context}\n${lines.map(shown).join('\n')}`
  let next = mode !== 'live' ? await inParts(chat, lines, who, ask, times, start, opts, draft) : undefined
  for (let attempt = 0; !next && attempt < (mode === 'live' ? 1 : 2); attempt++) {
    const parsed = parse(await chat(prompt(base, lines, from, who, ask, { final, frozen }), `Update the notes. Write them in ${ask.language}.${abroadSums(lines, from, !!layout)}`, draft ? { ...opts, onText: t => draft(() => parse(t, times, start, sections, layout, known(), true)) } : opts), times, start, sections, layout, known())
    if (parsed && written(parsed, ask.language)) next = parsed
  }
  if (!next) return undefined
  if (mode === 'live') next.topics = merge(base.topics, frozen, next.topics)
  next.terms = heardAsSaid(mode === 'fresh' ? next.terms : keepOrder(prior.terms, next.terms), lines)
  carryTimes(base, next)
  next.title ??= base.title ?? prior.title
  next.covered = lines.length
  next.voices = voicesOf(session)
  next.updatedAt = iso(new Date())
  next.final = final
  next.layout = layout
  next.template = ask.template.id === 'cicada' ? undefined : ask.template.id
  return next
}

function together(all: (Notes | undefined)[]): Notes | undefined {
  const [first, ...rest] = all.filter(n => !!n)
  if (!first) return undefined
  const every = [first, ...rest]
  return {
    ...first, topics: every.flatMap(n => n.topics), conclusions: every.flatMap(n => n.conclusions), todos: every.flatMap(n => n.todos), terms: every.flatMap(n => n.terms),
    sections: first.sections?.map(s => ({ title: s.title, items: every.flatMap(n => n.sections?.find(x => x.title === s.title)?.items ?? []) })),
  }
}

async function inParts(chat: Chat, lines: Line[], who: Labels, ask: Ask, times: number[], start: number, opts: ChatOptions, draft?: (raw: () => Notes | undefined) => void): Promise<Notes | undefined> {
  const ranges = parts(lines)
  if (ranges.length <= 1) return undefined
  const { layout, sections } = ask.template
  const known = `${ask.context}\n${lines.map(shown).join('\n')}`
  const got: string[] = ranges.map(() => '')
  const replies: string[] = []
  for (const [i, [a, b]] of ranges.entries()) replies.push(await chat(prompt(emptyNotes(), lines.slice(0, b), a, who, ask, { final: true, part: [i + 1, ranges.length] }), `Write the notes for this part. Write them in ${ask.language}.${abroadSums(lines.slice(0, b), a, !!layout)}`,
      draft ? { ...opts, onText: t => { got[i] = t; draft(() => together(got.map(x => parse(x, times, start, sections, layout, known, true)))) } } : opts))
  const topics: NoteTopic[] = []
  const rest: string[] = []
  for (const [i, raw] of replies.entries()) {
    const parsed = parse(raw, times, start, [], layout)
    const root = parseObject(raw)
    if (!parsed || (!layout && !parsed.topics.length) || !root) return undefined
    topics.push(...thinned(parsed.topics, partTopics(ranges.length), lines[ranges[i][1] - 1].t))
    delete root.topics
    rest.push(writeJson(root, false))
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const merged = parse(await chat(mergePrompt(rest, lines, ask, who.any), `Merge the notes. Write them in ${ask.language}.`,
      draft ? { ...opts, onText: t => draft(() => { const n = parse(t, times, start, sections, layout, known, true); return n && { ...n, topics } }) } : opts), times, start, sections, layout, known)
    if (!merged) continue
    merged.topics = topics
    if (written(merged, ask.language)) return merged
  }
  return undefined
}

export const namesIn = (s: Session, layout = s.notes?.layout): Map<number, string> => { const names = namesFor(s, s.notes?.voices); return layout ? new Map([[0, s.voiceNames?.me || '我'], ...names]) : names }
export const shownNotes = (s: Session): Notes | undefined => (s.notes && !notesEmpty(s.notes) ? namedNotes(s.notes, namesIn(s)) : undefined)
export const withOwner = (i: NoteItem): string => i.text + (i.owner || i.due ? `（${[i.owner, i.due].filter(Boolean).join('，')}）` : '')
