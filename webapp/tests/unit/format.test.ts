import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { docx, html } from '../../src/core/document.ts'
import { fileName, frontmatter, markdown, quote, safeName, srt, stem, txt } from '../../src/core/export.ts'
import { readSession, writeSession, type Session } from '../../src/core/models.ts'
import { shown } from '../../src/core/correction.ts'
import { parseFile, readTerms, writeCsv, writeTerms, writeTxt } from '../../src/core/vocabulary.ts'

const dir = '../Tests/fixtures/folder-export/'
const cases = JSON.parse(readFileSync(dir + 'cases.json', 'utf8'))
const session = readSession(JSON.parse(readFileSync(dir + 'session.json', 'utf8')))

test('和原版一样的文件头、文件名和转义', () => {
  expect(frontmatter(session, cases.timeZone)).toBe(readFileSync(dir + 'frontmatter.md', 'utf8'))
  expect(fileName(stem(session, cases.timeZone), () => false)).toBe(cases.fileName)
  for (const [a, b] of cases.names) expect(safeName(a)).toBe(b)
  for (const [name, want] of cases.stems) expect(stem({ ...session, title: name, renamed: true }, cases.timeZone)).toBe(want)
  for (const [a, b] of cases.escapes) expect(quote(a)).toBe(b)
  for (const c of cases.collisions) expect(fileName(c.stem, n => c.taken.includes(n))).toBe(c.want)
})

test('读写 Mac 版 session.json 不丢内容', () => {
  for (const f of [dir + 'session.json', '../linux/tests/mac-fixes-session.json']) {
    const raw = readFileSync(f, 'utf8')
    const s = readSession(JSON.parse(raw))
    expect(JSON.parse(writeSession(s))).toEqual(JSON.parse(raw))
    expect(s.lines.length).toBeGreaterThan(0)
    expect(s.lines.every(l => shown(l).length > 0)).toBe(true)
  }
  const raw = readFileSync('../linux/tests/mac-fixes-session.json', 'utf8')
  expect(writeSession(readSession(JSON.parse(raw))).trim()).toBe(raw.trim())
})

test('导出 Markdown、TXT、SRT', () => {
  const s: Session = {
    id: 'a', title: '周会', renamed: true, startedAt: '2026-11-06T06:00:00Z', endedAt: '2026-11-06T06:10:00Z', hasAudio: false, voiceNames: { 0: '张三' },
    lines: [{ id: '1', t: 12, speaker: 'them', voice: 0, src: '今天讨论一下信用风险的问题。', srcLang: 'zh-CN', dstLang: 'en', dst: 'Credit risk today.' }, { id: '2', t: 25, speaker: 'them', voice: 1, src: '目前有三个主体需要重点关注。', srcLang: 'zh-CN', dstLang: 'en' }],
    notes: { summary: '讨论信用风险。', topics: [], conclusions: [], todos: [{ text: '核对名单', owner: '说话人2', due: '周五', support: 1, t: 25 }], terms: [], covered: 2, final: true },
  }
  expect(markdown(s)).toContain('**[00:12] 张三**  \n今天讨论一下信用风险的问题。\n> Credit risk today.\n')
  expect(markdown(s)).toContain('- [ ] 核对名单（说话人2，周五）')
  expect(markdown(s, 'notes')).not.toContain('文字记录')
  expect(markdown(s, 'transcript')).not.toContain('## 纪要')
  expect(txt(s)).toContain('00:00:12 张三：今天讨论一下信用风险的问题。')
  expect(srt(s)).toContain('1\n00:00:12,000 --> 00:00:20,000\n[张三] 今天讨论一下信用风险的问题。\nCredit risk today.\n')
})

test('词库导入导出', () => {
  const terms = [...parseFile('a.txt', '恒生O32 = 恒生波32、恒生欧32\n敞口'), ...parseFile('b.csv', '词,误听写法,分类,启用\r\n"A,B",甲、乙,机构,否')]
  expect(terms.map(t => t.word)).toEqual(['恒生O32', '敞口', 'A,B'])
  for (const back of [readTerms(JSON.parse(writeTerms(terms))), parseFile('x.csv', writeCsv(terms))]) expect(back.map(t => [t.word, t.heard, t.enabled ?? true])).toEqual(terms.map(t => [t.word, t.heard, t.enabled ?? true]))
  expect(parseFile('x.txt', writeTxt(terms)).map(t => t.word)).toEqual(terms.map(t => t.word))
})

test('导出 Word 和网页文件', () => {
  const s: Session = {
    id: 'a', title: '<b>周会</b> & "复盘"', renamed: true, startedAt: '2026-11-06T06:00:00Z', endedAt: '2026-11-06T06:10:00Z', hasAudio: false, voiceNames: { 0: '张三' },
    lines: [{ id: '1', t: 12, speaker: 'them', voice: 0, src: '1 < 2 <script>alert(1)</script>\u0001', srcLang: 'zh-CN', dstLang: 'en', dst: 'One & two.' }],
    notes: { summary: '讨论信用风险。', topics: [], conclusions: [{ text: '暂停新增', support: 1 }], todos: [{ text: '核对名单', owner: '张三', support: 1 }], terms: [], covered: 1, final: true },
  }
  const page = html(s)
  expect(page).toContain('<title>&lt;b&gt;周会&lt;/b&gt; &amp; &quot;复盘&quot;</title>')
  expect(page).not.toContain('<script')
  expect(page).toContain('<ul class="todo">\n<li class="todo">核对名单（张三）</li>\n</ul>')
  const file = new TextDecoder().decode(docx(s))
  expect(file.startsWith('PK')).toBe(true)
  expect(file).toContain('1 &lt; 2 &lt;script&gt;alert(1)&lt;/script&gt;</w:t>')
  expect(new TextDecoder().decode(docx(s, 'notes'))).not.toContain('One &amp; two.')
  expect(html(s, 'transcript')).not.toContain('暂停新增')
})

test('原因分析画成鱼骨图，导出的 Word 和网页文件也带着', () => {
  const branches = [{ label: '接口', detail: '对方 <改> 了格式', t: 12, support: 1 }, { label: '人手', detail: '', support: 0 }, { label: '测试', detail: '只测了一半', support: 1 }]
  const s: Session = {
    id: 'a', title: '复盘', startedAt: '2026-11-06T06:00:00Z', hasAudio: false, lines: [],
    notes: { summary: '复盘。', topics: [{ start: 12, title: '延期', summary: '', points: [], fishbone: { question: '为什么延期', branches } }], conclusions: [], todos: [], terms: [], covered: 0, final: true },
  }
  const page = html(s)
  expect(page).toContain('<figcaption>为什么延期</figcaption><ul><li><b>接口</b><span>对方 &lt;改&gt; 了格式</span></li><li><b>人手</b></li>')
  const file = new TextDecoder().decode(docx(s))
  const table = file.slice(file.indexOf('<w:tbl>'), file.indexOf('</w:tbl>'))
  expect(table).toContain('<w:tblCellMar>')
  expect(table.match(/<w:tr>/g)).toHaveLength(5)
  expect(table.match(/<w:bottom w:val="single" w:sz="12"/g)).toHaveLength(3)
  for (const t of ['为什么延期', '接口', '对方 &lt;改&gt; 了格式', '人手', '测试']) expect(table).toContain(t)
  expect(markdown(s)).toContain('**为什么延期**\n\n- 接口：对方 <改> 了格式\n- 人手\n- 测试：只测了一半\n')
  expect(html(s, 'transcript')).not.toContain('<figure>')
})

test('待办按期限排成时间线，导出的 Word 和网页文件一样；期限只有一个时还是列表', () => {
  const todos = [{ text: '发清单 <1>', owner: '运营部', due: '下周三', support: 1 }, { text: '比对', due: '月底', support: 1 }, { text: '归档', support: 1 }]
  const s: Session = { id: 'a', title: '周会', startedAt: '2026-11-06T06:00:00Z', hasAudio: false, lines: [], web: { done: ['比对'] }, notes: { summary: '周会。', topics: [], conclusions: [], todos, terms: [], covered: 0, final: true } }
  expect(html(s)).toContain('<dl class="times"><dt>11月11日 周三</dt><dd>发清单 &lt;1&gt;<small>运营部，下周三</small></dd><dt>月底</dt><dd class="done">比对</dd><dt>没说期限</dt><dd>归档</dd></dl>')
  const file = new TextDecoder().decode(docx(s))
  for (const t of ['11月11日 周三', '☐ 发清单 &lt;1&gt;（运营部，下周三）', '☑ 比对<', '没说期限']) expect(file).toContain(t)
  expect(markdown(s)).toContain('- [ ] 发清单 <1>（运营部，下周三）\n- [x] 比对（月底）\n')
  expect(html({ ...s, notes: { ...s.notes!, todos: todos.slice(0, 1) } })).toContain('<li class="todo">发清单 &lt;1&gt;（运营部，下周三）</li>')
})
