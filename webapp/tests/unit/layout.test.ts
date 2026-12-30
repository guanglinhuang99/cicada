import { readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { blocks, docx } from '../../src/core/document.ts'
import { readDocx } from '../../src/core/docx.ts'
import { markdown, txt } from '../../src/core/export.ts'
import { faceOf, speakers } from '../../src/core/faces.ts'
import { learn, NotMinutes, outline } from '../../src/core/layout.ts'
import { readSession, writeSession, type Session } from '../../src/core/models.ts'
import { writeNotes } from '../../src/core/notes.ts'
import { labels } from '../../src/core/speakers.ts'
import { zip } from '../../src/core/zip.ts'

const p = (text: string, ppr = '', rpr = '') => `<w:p><w:pPr>${ppr}</w:pPr><w:r><w:rPr>${rpr}</w:rPr><w:t>${text}</w:t></w:r></w:p>`
const song = '<w:rFonts w:eastAsia="仿宋_GB2312"/><w:sz w:val="32"/>'
const black = '<w:rFonts w:eastAsia="黑体"/><w:sz w:val="32"/>'
const list = (id: number) => `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`
const DOC: [string, string][] = [
  ['word/document.xml', `<?xml version="1.0"?><w:document><w:body>
    ${p('某某公司第3次投委会会议纪要', '<w:jc w:val="center"/>', '<w:rFonts w:eastAsia="方正小标宋简体"/><w:sz w:val="44"/>')}
    ${p('会议时间：2026年3月5日', '', song)}
    ${p('会议决议', list(1), black)}${p('会议认为，项目风险&amp;收益匹配，原则同意投资。', '<w:pStyle w:val="Body"/>', '')}
    ${p('下一步工作', list(1), black)}
    <w:tbl><w:tr><w:tc>${p('事项')}</w:tc><w:tc>${p('责任人')}</w:tc></w:tr><w:tr><w:tc>${p('补充材料')}</w:tc><w:tc>${p('王某')}</w:tc></w:tr></w:tbl>
    <w:sectPr><w:pgMar w:top="2098" w:right="1474" w:bottom="1984" w:left="1588"/></w:sectPr></w:body></w:document>`],
  ['word/styles.xml', `<w:styles><w:style w:type="paragraph" w:styleId="Body"><w:pPr><w:spacing w:line="560" w:lineRule="exact"/><w:ind w:firstLineChars="200"/></w:pPr><w:rPr>${song}</w:rPr></w:style></w:styles>`],
  ['word/numbering.xml', '<w:numbering><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="%1、"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num></w:numbering>'],
]
const LEARNED = {
  minutes: true, name: '投委会纪要', title: '{公司}第{次数}次投委会会议纪要', head: ['会议时间：', '会议地点'], table: false, number: 'cn', foot: ['记录人'], rules: '用“会议认为”。',
  parts: [{ title: '开头', plain: true, style: 'text', guide: '概述' }, { title: '议题', repeat: true, style: 'bullets', guide: '每个项目一节' }, { title: '会议决议', style: 'text', guide: '写结论' }, { title: '下一步工作', style: 'table', columns: ['序号', '事项', '责任人'], todo: true, guide: '写任务' }, { title: '其他事项', style: 'numbers', guide: '' }],
}
const session: Session = {
  id: 's', title: '会议 1', startedAt: '2026-12-30T06:00:00Z', endedAt: '2026-12-30T06:42:00Z', hasAudio: false,
  lines: ['甲项目风险可控', '同意投资', '下周五前补材料'].map((src, i) => ({ id: String(i), t: i * 10, src, speaker: 'them' as const, voice: i % 2, srcLang: 'zh-CN', dstLang: 'en' })),
}
const REPLY = {
  title: '甲项目评审', summary: '会议评审了甲项目。', slots: { 公司: '某某公司', 次数: 4 }, info: { 会议时间: '2026年12月30日', 会议地点: null, 记录人: null },
  sections: [
    { title: '开头', items: [{ text: '会议评审了甲项目。', evidence: ['L1'] }] },
    { title: '议题', items: [{ head: '关于甲项目', text: '汇报：风险可控。\n意见：同意。', evidence: ['L1'] }, { head: '关于乙项目', text: '未展开。', evidence: ['L2'] }] },
    { title: '一、会议决议', items: [{ text: '同意投资。', evidence: ['L2'] }] },
    { title: '下一步工作', items: [{ cells: ['9', '补材料', '说话人1'], text: '补材料', owner: '说话人1', evidence: ['L3'] }] },
    { title: '其他事项', items: [{ text: '（一）3.5亿元', evidence: ['L1'] }, { text: '2、报送', evidence: ['L1'] }] },
  ],
}

test('读 Word：编号、表格、字体、行距和页边距', async () => {
  const s = await readDocx(zip(DOC))
  expect(s.text).toContain('一、会议决议')
  expect(s.text).toContain('二、下一步工作')
  expect(s.text).toContain('| 事项 | 责任人 |\n| 补充材料 | 王某 |')
  expect(s.text).toContain('风险&收益')
  expect(s.text).toMatch(/^\[居中.*22pt\] 某某公司/)
  expect(s.margins).toEqual([2098, 1474, 1984, 1588])
  expect(s.paras!.find(x => x.text.startsWith('会议认为'))!.look).toEqual({ font: '仿宋_GB2312', size: 32, indent: 2, line: 560, exact: true })
})

test('读压缩过的 Word', async () => {
  const text = new TextEncoder().encode(DOC[0][1])
  const body = deflateRawSync(text)
  const [local, central, end] = [Buffer.alloc(30), Buffer.alloc(46), Buffer.alloc(22)]
  const name = Buffer.from('word/document.xml')
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26)
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(8, 10); central.writeUInt32LE(body.length, 20); central.writeUInt16LE(name.length, 28)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + body.length, 16)
  expect((await readDocx(new Uint8Array(Buffer.concat([local, name, body, central, name, end])))).text).toContain('某某公司')
})

test('学到的模板：写纪要、改名、导出都按它的样子', async () => {
  const t = await learn(async () => JSON.stringify(LEARNED), await readDocx(zip(DOC)))
  expect(t.layout!.head).toEqual(['会议时间', '会议地点'])
  expect(t.layout!.parts[1].style).toBe('text')
  expect(t.layout!.look).toMatchObject({ title: { font: '方正小标宋简体', center: true }, heading: { font: '黑体' }, body: { font: '仿宋_GB2312', line: 560 } })
  let seen = ''
  const n = (await writeNotes(async s => { seen = s; return JSON.stringify(REPLY) }, session, { template: t, language: 'Simplified Chinese' }, 'final'))!
  expect(seen).toContain('2026年12月30日')
  expect(seen).toContain('用“会议认为”')
  expect(outline(n).map(x => x.title)).toEqual(['', '一、关于甲项目', '二、关于乙项目', '三、会议决议', '四、下一步工作', '五、其他事项'])
  expect(n.todos[0]).toMatchObject({ text: '补材料', t: 20 })
  const s = readSession(JSON.parse(writeSession({ ...session, notes: n, voiceNames: { 0: '陈晨' }, web: { done: ['补材料'] } })))
  expect(markdown({ ...s, web: {} }, 'notes')).toContain('| 1 | 补材料 | 陈晨 |')
  const md = markdown(s, 'notes')
  expect(md).toMatch(/^# 某某公司第（待填）次投委会会议纪要\n/)
  expect(md).toMatch(/\n\n会议评审了甲项目。\n\n## 一、关于甲项目\n/)
  expect(md).toContain('**会议地点**：（待填）')
  expect(md).toContain('| ☑ | 1 | 补材料 | 陈晨 |')
  expect(md).toContain('## 五、其他事项\n\n1. 3.5亿元\n2. 报送')
  expect(txt(s, 'notes')).toContain('☑　1　补材料　陈晨')
  expect(txt(s, 'notes')).not.toContain('|')
  expect(blocks(s, 'notes').find(b => b.rows)!.rows![1]).toEqual(['☑', '1', '补材料', '陈晨'])
  const word = new TextDecoder().decode(docx(s, 'notes'))
  for (const x of ['方正小标宋简体', '仿宋_GB2312', 'w:line="560"', 'w:top="2098"', '<w:tbl>']) expect(word).toContain(x)
  expect(new TextDecoder().decode(docx(s, 'transcript'))).not.toContain('仿宋')
  expect(markdown(s, 'transcript')).toMatch(/^# .*甲项目评审/)
})

test('标题里的次数要会上说过才填，没填的空都写待填', async () => {
  const t = await learn(async () => JSON.stringify(LEARNED), { text: 'x' })
  const title = async (slots: unknown, src: string) => (await writeNotes(async () => JSON.stringify({ ...REPLY, slots }), { ...session, lines: [...session.lines, { ...session.lines[0], id: '9', t: 40, src }] }, { template: t, language: 'Simplified Chinese' }, 'final'))!.heading
  expect(await title({ 公司: '公司', 次数: '4' }, '四季度的情况')).toBe('（待填）第（待填）次投委会会议纪要')
  expect(await title({ 公司: null, 次数: '12' }, '现在开第十二次投委会')).toBe('（待填）第12次投委会会议纪要')
})

test('不是会议纪要的文件不收', async () => {
  await expect(learn(async () => '{"minutes":false}', { text: '发票' })).rejects.toBeInstanceOf(NotMinutes)
})

test('同一场会议里每个人的图标不同，而且固定', () => {
  const who = labels(session)
  const faces = [...speakers(session, who).map(x => x.who), 'me' as const].map(w => faceOf('s', w, 16))
  expect(new Set(faces).size).toBe(3)
  expect(faceOf('s', 0, 16)).toBe(faces[0])
  expect(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(id => faceOf(id, 0, 16))).size).toBeGreaterThan(2)
})

test('圆角只用三档，最大 12 像素', () => {
  const css = readFileSync('src/ui/style.css', 'utf8')
  const bad = [...css.matchAll(/border-radius:([^;}!]+)/g)].map(m => m[1].trim()).filter(v => !/^(var\(--r(-[sl])?\)|50%|0|[1-6]px)$/.test(v))
  expect(bad, '圆角请用 var(--r-s)、var(--r)、var(--r-l)，圆形用 50%').toEqual([])
  for (const m of css.matchAll(/--r(?:-[sl])?:(\d+)px/g)) expect(Number(m[1])).toBeLessThanOrEqual(12)
})
