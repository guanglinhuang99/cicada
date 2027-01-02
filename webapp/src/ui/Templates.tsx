import { log } from '../core/log.ts'
import { ReportButton } from './Report.tsx'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/app.ts'
import { ACCEPT, readSample } from '../app/sample.ts'
import { hasLook, learn, STYLE_NAMES } from '../core/layout.ts'
import { chat } from '../core/llm.ts'
import type { Layout, LayoutPart, PartStyle } from '../core/models.ts'
import type { Template } from '../core/notes.ts'
import { Icon, IconButton, Modal, pick } from './bits.tsx'
import { Dial } from './motion.tsx'

const list = (t: string): string[] => [...new Set(t.split(/[、,，;；\n]+/).map(x => x.trim()).filter(Boolean))].slice(0, 12)

function useTemplates() {
  const app = useApp()
  const others = (t: Template) => app.settings.templates.filter(x => x.id !== t.id)
  return {
    save: (t: Template) => app.set({ templates: app.settings.templates.some(x => x.id === t.id) ? app.settings.templates.map(x => (x.id === t.id ? t : x)) : [...app.settings.templates, t] }),
    drop: (t: Template) => app.set({ templates: others(t), template: app.settings.template === t.id ? 'cicada' : app.settings.template }),
    saved: (t: Template) => app.settings.templates.some(x => x.id === t.id),
  }
}

function Plain({ t, onClose }: { t: Template; onClose: () => void }) {
  const { save, drop, saved } = useTemplates()
  const [name, setName] = useState(t.name)
  const [sections, setSections] = useState(t.sections.join('\n'))
  const [rules, setRules] = useState(t.rules)
  const go = () => { save({ id: t.id, custom: true, name: name.trim(), sections: [...new Set(sections.split('\n').map(x => x.trim()).filter(Boolean))].slice(0, 12), rules: rules.trim() }); onClose() }
  return <form onSubmit={e => { e.preventDefault(); go() }}>
    <div className="info"><label>名称<input autoFocus value={name} onChange={e => setName(e.target.value)} /></label><label>额外栏目<textarea rows={5} value={sections} onChange={e => setSections(e.target.value)} placeholder={'一行一个，例如：\n主要风险\n待确认事项'} /></label><label>写法要求<textarea rows={4} value={rules} onChange={e => setRules(e.target.value)} placeholder="例如：每条风险写明涉及的主体和金额" /></label></div>
    <p className="help">摘要、议题、结论、待办和术语每个模板都有。</p>
    <footer>{saved(t) && <button type="button" className="danger" onClick={() => { drop(t); onClose() }}>删除</button>}<span className="grow" /><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!name.trim()}>保存</button></footer>
  </form>
}

interface Row extends LayoutPart { key: number; cols: string }

function Formed({ t, onClose, onUse, onAgain }: { t: Template; onClose: () => void; onUse?: (id: string) => void; onAgain?: () => void }) {
  const { save, drop, saved } = useTemplates()
  const l = t.layout!
  const next = useRef(l.parts.length)
  const [name, setName] = useState(t.name)
  const [title, setTitle] = useState(l.title)
  const [head, setHead] = useState(l.head.join('、'))
  const [foot, setFoot] = useState(l.foot.join('、'))
  const [number, setNumber] = useState(l.number)
  const [rules, setRules] = useState(t.rules)
  const [parts, setParts] = useState<Row[]>(l.parts.map((p, key) => ({ ...p, key, cols: p.columns?.join('、') ?? '' })))
  const put = (key: number, c: Partial<Row>) => setParts(parts.map(p => (p.key === key ? { ...p, ...c } : p)))
  const move = (i: number, by: number) => { const out = [...parts]; const [p] = out.splice(i, 1); out.splice(i + by, 0, p); setParts(out) }
  const names = parts.map(p => p.title.trim())
  const twice = names.find((n, i) => n && names.indexOf(n) !== i)
  const bare = parts.find(p => p.style === 'table' && !p.repeat && !list(p.cols).length)
  const wrong = twice ? `有两个栏目都叫「${twice}」，请改掉一个。` : bare ? `请填「${bare.title || '表格'}」的列名。` : ''
  const ok = !!name.trim() && names.some(Boolean) && !wrong
  const keep = () => {
    const layout: Layout = { ...l, title: title.trim(), head: list(head), foot: list(foot), number, parts: parts.filter(p => p.title.trim()).map(({ key: _, cols, ...p }) => ({ ...p, title: p.title.trim(), guide: p.guide.trim(), columns: p.style === 'table' && !p.repeat ? list(cols) : undefined })) }
    save({ ...t, name: name.trim(), rules: rules.trim(), layout })
    onClose()
  }
  return <form className="formed" onSubmit={e => { e.preventDefault(); keep(); onUse?.(t.id) }}>
    <p className="tag">{hasLook(l) ? '导出 Word 时沿用原文件的字体和版式' : '导出 Word 时用默认字体'}</p>
    <div className="info">
      <label>模板名称<input value={name} onChange={e => setName(e.target.value)} /></label>
      <label>纪要标题<input value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>开头信息<input value={head} onChange={e => setHead(e.target.value)} placeholder="时间、地点、参会人员" /></label>
      <label>栏目编号<select value={number} onChange={e => setNumber(e.target.value as Layout['number'])}><option value="cn">一、二、三、</option><option value="digit">1. 2. 3.</option><option value="none">不编号</option></select></label>
    </div>
    <ol className="parts">{parts.map((p, i) => <li key={p.key}>
      <div className="line"><input value={p.title} aria-label={`第 ${i + 1} 个栏目的名称`} placeholder="栏目名称" onChange={e => put(p.key, { title: e.target.value })} />
        {p.repeat ? <span className="tag">每个议题一节</span> : <select value={p.style} aria-label={`第 ${i + 1} 个栏目的样式`} onChange={e => put(p.key, { style: e.target.value as PartStyle })}>{STYLE_NAMES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>}
        {p.plain && <span className="tag">不显示名称</span>}
        <IconButton icon="up" label="上移" disabled={!i} onClick={() => move(i, -1)} /><IconButton icon="down" label="下移" disabled={i === parts.length - 1} onClick={() => move(i, 1)} /><IconButton icon="trash" label="删除栏目" onClick={() => setParts(parts.filter(x => x.key !== p.key))} /></div>
      {p.style === 'table' && !p.repeat && <input value={p.cols} aria-label={`第 ${i + 1} 个栏目的列名`} placeholder="列名，例如：事项、责任人、完成时间" onChange={e => put(p.key, { cols: e.target.value })} />}
      <textarea rows={2} value={p.guide} aria-label={`第 ${i + 1} 个栏目写什么`} placeholder="这一栏写什么" onChange={e => put(p.key, { guide: e.target.value })} />
    </li>)}</ol>
    <button type="button" className="add" onClick={() => setParts([...parts, { key: next.current++, title: '', style: 'text', guide: '', cols: '' }])}><Icon name="plus" size={14} />添加栏目</button>
    <div className="info">
      <label>整体写法<textarea rows={4} value={rules} onChange={e => setRules(e.target.value)} /></label>
      <label>结尾信息<input value={foot} onChange={e => setFoot(e.target.value)} placeholder="记录人、抄送" /></label>
    </div>
    {wrong && <p className="alert" role="alert">{wrong}</p>}
    <footer>{saved(t) ? <button type="button" className="danger" onClick={() => { drop(t); onClose() }}>删除</button> : onAgain && <button type="button" className="link" onClick={onAgain}>换一份文件</button>}<span className="grow" />{onUse ? <><button type="button" disabled={!ok} onClick={keep}>仅保存</button><button className="primary" disabled={!ok}>保存并写这场纪要</button></> : <><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!ok}>保存</button></>}</footer>
  </form>
}

export const EditTemplate = ({ t, onClose }: { t: Template; onClose: () => void }) => <Modal title="纪要模板" wide={!!t.layout} onClose={onClose}>{t.layout ? <Formed t={t} onClose={onClose} /> : <Plain t={t} onClose={onClose} />}</Modal>

export function LearnTemplate({ onClose, onUse }: { onClose: () => void; onUse?: (id: string) => void }) {
  const app = useApp()
  const [made, setMade] = useState<Template>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const stop = useRef<AbortController>(undefined)
  useEffect(() => () => stop.current?.abort(), [])
  const read = async (f: File) => {
    const c = new AbortController()
    stop.current = c
    setProblem('')
    setBusy(true)
    try {
      const t = await learn((system, user, o) => chat(app.settings.ai, system, user, { ...o, model: app.settings.ai.notesModel }), await readSample(f), c.signal)
      if (!c.signal.aborted) setMade(t)
    } catch (e) { if (!c.signal.aborted) { log.bad(e, '归纳模板'); setProblem((e as Error).message) } } finally { if (stop.current === c) setBusy(false) }
  }
  return <Modal title={made ? '确认模板' : '用以前的纪要做模板'} wide={!!made} onClose={onClose}>
    {made ? <Formed t={made} onClose={onClose} onUse={onUse} onAgain={() => setMade(undefined)} /> : busy ? <div className="busy big" role="status"><Dial mood="search" /><span className="shine">正在归纳栏目、版式和写法</span><small>一般要一两分钟</small><button type="button" className="link" onClick={() => { stop.current?.abort(); setBusy(false) }}>取消</button></div> : <>
      <button type="button" className="upload" onClick={() => pick(ACCEPT, f => void read(f[0]))} onDragOver={e => { e.preventDefault(); e.stopPropagation() }} onDrop={e => { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer.files[0]) void read(e.dataTransfer.files[0]) }}><Icon name="paper" size={30} /><b>选择文件</b><small>Word（.docx）、PDF、TXT 或 Markdown</small></button>
      {problem && <div className="alert" role="alert"><p>{problem}</p><ReportButton what={problem} /></div>}
      <p className="help">文件里的文字会发给你设置的 AI 接口。只保存归纳出的模板，不保存原文件。</p>
    </>}
  </Modal>
}
