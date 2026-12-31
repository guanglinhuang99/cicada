import { describe, expect, test } from 'vitest'
import { peopleOf, plainHtml, readIcs, readMail, readPptx, readText } from '../../src/core/materials.ts'
import { byRule, fill, prepare } from '../../src/core/prep.ts'
import { candidates } from '../../src/core/vocabulary.ts'
import { zip } from '../../src/core/zip.ts'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'))

const ICS = ['BEGIN:VCALENDAR', 'BEGIN:VTIMEZONE', 'TZID:China', 'END:VTIMEZONE', 'BEGIN:VEVENT', 'ORGANIZER;CN="王芳(风险管理部)":mailto:wf@example.com', 'ATTENDEE;ROLE=REQ-PARTICIPANT;CN=李文博:mailto:lwb@example.com', 'ATTENDEE;CN="Chen, Grace":mailto:g', ' c@example.com', 'ATTENDEE;CUTYPE=ROOM;CN=18楼会议室:mailto:room@example.com', 'ATTENDEE;CN=someone@example.com:mailto:someone@example.com', 'SUMMARY;LANGUAGE=zh-CN:四季度信用风险评审会', 'DESCRIPTION:讨论“星河二号”资产支持计划\\, 以及 ALM 系统\\n主持人：赵启明', 'BEGIN:VALARM', 'DESCRIPTION:REMINDER', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

describe('读会议邀请和材料', () => {
  test('日历邀请里读出标题、参会人和说明，不把会议室和邮箱当成人', () => {
    const m = readIcs(ICS)
    expect(m.title).toBe('四季度信用风险评审会')
    expect(m.people).toEqual(['王芳', '李文博', 'Grace Chen', '赵启明'])
    expect(m.text).toContain('星河二号')
  })
  test('提醒里的说明不会盖掉会议的说明', () => expect(readIcs(ICS).text).toContain('星河二号'))
  test('参会人写法不同也能认出来', () => {
    expect(peopleOf('张敏、李强（投资部），王五')).toEqual(['张敏', '李强', '王五'])
    expect(peopleOf('"张敏" <zm@x.com>; Li, Qiang <lq@x.com>; all@x.com')).toEqual(['张敏', 'Qiang Li'])
  })
  test('粘贴的邀请文字里读出主题和参会人', () => {
    const m = readText('发件人: 王芳 <wf@example.com>\n收件人: 李文博; 陈静怡\n主题: 答复: 星河二号立项会\n\n各位好')
    expect(m.title).toBe('星河二号立项会')
    expect(m.people).toEqual(['王芳', '李文博', '陈静怡'])
  })
  test('邮件：中文标题、正文、日历邀请和附件都读得出', () => {
    const mail = readMail(bytes(['From: =?utf-8?B?' + b64('王芳') + '?= <wf@example.com>', 'To: =?gb2312?B?wO7OxLKp?= <lwb@example.com>, "Chen, Grace" <gc@example.com>', 'Subject: =?utf-8?B?' + b64('转发: 星河') + '?=', ' =?utf-8?B?' + b64('二号立项会') + '?=', 'Content-Type: multipart/mixed; boundary="A"', '', '--A', 'Content-Type: multipart/alternative; boundary=B', '', '--B', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<p>=E8=AE=AE=E7=A8=8B</p><p>=E4=B8=80&nbsp;=E4=BA=8C</p>', '--B', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64('请看附件里的久期缺口测算。'), '--B--', '--A', 'Content-Type: application/octet-stream', 'Content-Disposition: attachment; filename="=?utf-8?B?' + b64('材料.txt') + '?="', 'Content-Transfer-Encoding: base64', '', b64('附件内容'), '--A--'].join('\r\n')))
    expect(mail.title).toBe('星河二号立项会')
    expect(mail.people).toEqual(['王芳', '李文博', 'Grace Chen'])
    expect(mail.text).toContain('久期缺口')
    expect(mail.files.map(f => [f.name, Buffer.from(f.bytes).toString()])).toEqual([['材料.txt', '附件内容']])
    expect(plainHtml('<style>p{}</style><p>议程</p><p>一&nbsp;二</p>')).toBe('议程\n一 二')
  })
  test('PPT 按页的顺序读出文字', async () => {
    const page = (t: string) => `<p:sld><p:cSld><a:p><a:r><a:t>${t}</a:t></a:r><a:r><a:t>计划</a:t></a:r></a:p></p:cSld></p:sld>`
    expect(await readPptx(zip([['ppt/slides/slide10.xml', page('十')], ['ppt/slides/slide2.xml', page('星河')]]))).toBe('星河计划\n\n十计划')
  })
})

describe('会前备词', () => {
  const papers = [{ title: '立项会', people: ['李文博'], text: '星河二号由远山资本发起，用 ALM 系统测算久期。汇报人陈静怡。' }]
  test('只收材料里真的写着的词，参会人也算热词', async () => {
    const f = await prepare(async () => JSON.stringify({ title: '别的名字', people: ['陈静怡', '不存在的人'], agenda: '立项', background: null, words: ['星河二号', '远山资本', 'alm', '编出来的公司', '2026', '用 ALM 系统测算久期。汇报人'] }), papers)
    expect(f.title).toBe('立项会')
    expect(f.people).toEqual(['李文博', '陈静怡'])
    expect(f.words).toEqual(['李文博', '陈静怡', '星河二号', '远山资本', 'alm'])
  })
  test('AI 的回答不能用时，按规则找出来的词只供挑选', async () => {
    const f = await prepare(async () => '不知道', papers)
    expect(f.words).toEqual(['李文博'])
    expect(f.maybe).toContain('ALM')
    expect(f).toEqual(byRule(papers))
  })
  test('已经填过的不会被盖掉，只补上没有的', () => {
    const f = fill({ title: '我写的', attendees: '王芳 ', agenda: '', background: '旧的', words: ['ALM'] }, { title: '材料的', people: ['王芳', '李文博'], agenda: '一、立项', background: '新的', words: ['alm', '星河二号'], maybe: [] })
    expect(f).toEqual({ title: '我写的', attendees: '王芳、李文博', agenda: '一、立项', background: '旧的\n新的', words: ['ALM', '星河二号'] })
  })
  test('英文人名不会被空格拆成两个词', () => expect(candidates({ attendees: '张敏 李强、Grace Chen' })).toEqual(['张敏', '李强', 'Grace Chen']))
})
