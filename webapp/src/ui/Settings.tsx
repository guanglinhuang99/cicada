import { useEffect, useRef, useState } from 'react'
import { useApp } from '../app/app.ts'
import { MODELS } from '../asr/catalog.ts'
import * as models from '../asr/modelstore.ts'
import { server } from '../asr/remote.ts'
import { Capture, openMic } from '../audio/capture.ts'
import { displayTitle, type Session } from '../core/models.ts'
import { chineseName, SPOKEN } from '../core/languages.ts'
import { log } from '../core/log.ts'
import { chat, endpoint } from '../core/llm.ts'
import { TEMPLATES, type Template } from '../core/notes.ts'
import { active, chinese, COMPANY, goodEnglish, own, parseText, writeCsv, writeTerms, writeTxt, type Term } from '../core/vocabulary.ts'
import { normalized, sum } from '../voice/cluster.ts'
import { allowAlerts, canAlert, permission } from '../app/alerts.ts'
import { AutoBackup, FolderExport } from '../app/folder.ts'
import { stopped } from './Stopped.tsx'
import { localTranslation } from '../app/localtranslate.ts'
import { SITE } from '../app/site.ts'
import { AudioCheck } from './AudioCheck.tsx'
import { Confirm, Icon, IconButton, megabytes, Modal, pick, Row, save, Segmented, Toggle } from './bits.tsx'
import { ReportPage } from './Report.tsx'
import { Suggested } from './Suggested.tsx'
import { Empty, Roll, Thumb } from './motion.tsx'
import { EditTemplate, LearnTemplate } from './Templates.tsx'

export const PAGES: [string, string][] = [['general', '通用'], ['words', '词库'], ['voices', '声纹'], ['ai', 'AI 服务'], ['audio', '检查声音'], ['data', '模型和数据'], ['report', '报告问题'], ['about', '关于']]

function General() {
  const app = useApp()
  const s = app.settings
  return <>
    <section className="card">
      <Row title="外观"><Segmented label="外观" value={s.theme} options={[['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']]} onChange={v => app.set({ theme: v })} /></Row>
    </section>
    {canAlert && <><h3>提醒</h3>
    <section className="card">
      <Row title="开会时用桌面通知提醒" help={permission() === 'denied' ? '浏览器没有允许通知。请点地址栏左侧的图标，把通知改成「允许」。' : '共享断开、录音停住、转文字中断时提醒，不会响。'}><Toggle label="开会时用桌面通知提醒" on={s.alerts && permission() === 'granted'} disabled={permission() === 'denied'} onChange={v => { app.set({ alerts: v }); if (v) void allowAlerts().then(app.changed) }} /></Row>
    </section></>}
    <h3>录音</h3>
    <section className="card">
      <Row title="消除回声" help="外放时，减少麦克风里对方的声音。现场会议不使用。"><Toggle label="消除回声" on={s.echo} onChange={v => app.set({ echo: v })} /></Row>
      <Row title="降噪"><Toggle label="降噪" on={s.noise} onChange={v => app.set({ noise: v })} /></Row>
      <Row title="不记旁边的人说话" help="线上会议里，麦克风只记你的话，明显比你小声的不写进记录。和同事共用一个麦克风时请关掉。"><Toggle label="不记旁边的人说话" on={s.onlyMe} onChange={v => app.set({ onlyMe: v })} /></Row>
      <Row title="去掉重复的话" help="对方的话被麦克风再录到一次时，只保留一份文字。"><Toggle label="去掉重复的话" on={s.dedupe} onChange={v => app.set({ dedupe: v })} /></Row>
      <Row title="区分说话人" help={{ after: '会议结束后分好，再请你确认是谁。', live: '开会时就显示是谁在说，更占用电脑。会后还会再分一遍。', off: '只区分你和对方。' }[s.speakers]}><Segmented label="区分说话人" value={s.speakers} options={[['after', '会后'], ['live', '边开会边分'], ['off', '不分']]} onChange={v => app.set({ speakers: v })} /></Row>
    </section>
    <h3>存到文件夹</h3>
    <section className="card">
      {FolderExport.supported ? <Row title={app.folder.dir ? app.folder.dir.name : '会议结束后自动存一份 Markdown'} help={app.folder.dir && app.folder.state !== 'ok' ? stopped(app.folder) : app.folder.dir ? '会议有改动时会自动更新文件。' : '也可以选笔记软件（如 Obsidian）的文件夹。'}>
        {app.folder.state === 'ask' && <button type="button" className="primary" onClick={() => void app.folder.allow().catch(app.fail)}>允许</button>}
        {app.folder.state === 'ok' && <button type="button" onClick={() => app.folder.all()}>以前的会议也存</button>}
        <button type="button" onClick={() => void app.folder.choose().catch(app.fail)}>{app.folder.dir ? '更换' : '选择文件夹'}</button>
        {app.folder.dir && <button type="button" onClick={() => void app.folder.off()}>关闭</button>}
      </Row> : <Row title="这个浏览器不能写入文件夹" help="请用 Chrome 或 Edge，或在会议里手动导出。" />}
    </section>
  </>
}

function EditWord({ term, onClose, onRemove }: { term: Term; onClose: () => void; onRemove: () => void }) {
  const app = useApp()
  const [word, setWord] = useState(term.word)
  const [english, setEnglish] = useState(app.englishOf(term))
  const [heard, setHeard] = useState(term.heard.join('、'))
  const [category, setCategory] = useState(term.category ?? '')
  const [on, setOn] = useState(active(term))
  const [bad, setBad] = useState('')
  const go = () => {
    if (chinese(word) && english.trim() && !goodEnglish(english.trim())) { setBad('英文只能填英文，不超过 80 个字符，也不能有“=”和“|”'); return }
    if (word.trim() !== term.word && !app.vocabulary.rename(term.word, word)) { setBad('这个词已经有了，或超过 40 个字'); return }
    app.vocabulary.update(word.trim(), { english: chinese(word) ? app.ownEnglish(word, english) : undefined, heard: heard.split(/[、,，;；]/).map(x => x.trim()).filter(Boolean), category: category.trim() || undefined, enabled: on, source: 'user' })
    void app.checkWords([word.trim()]).catch(() => {})
    onClose()
  }
  return <Modal title="编辑词" onClose={onClose}><form onSubmit={e => { e.preventDefault(); go() }}><div className="info"><label>词<input value={word} onChange={e => { setWord(e.target.value); setBad('') }} /></label>{chinese(word) && <label>英文<input value={english} onChange={e => { setEnglish(e.target.value); setBad('') }} placeholder="翻译时按它译，不填就由翻译自己决定" /></label>}<label>常被听成<input value={heard} onChange={e => setHeard(e.target.value)} placeholder="用顿号隔开，出现时自动改正" /></label><label>分类<input value={category} onChange={e => setCategory(e.target.value)} list="categories" /></label></div><div className="line"><span>启用</span><span className="grow" /><Toggle label={`启用 ${term.word}`} on={on} onChange={setOn} /></div>{bad && <p className="alert">{bad}</p>}<footer><button type="button" className="danger" onClick={onRemove}>删除</button><span className="grow" /><button type="button" onClick={onClose}>取消</button><button className="primary" disabled={!word.trim()}>保存</button></footer></form></Modal>
}

const INDUSTRY: Record<string, string> = { 保险资产管理: 'shield', 公募基金: 'pie', 银行理财: 'bank', 证券: 'trend', 信托: 'paper', 私募股权: 'seed' }

function Words() {
  const app = useApp()
  const v = app.vocabulary
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [text, setText] = useState('')
  const [edit, setEdit] = useState<Term>()
  const [paste, setPaste] = useState(false)
  const [wipe, setWipe] = useState(false)
  const cats = [...new Set(v.terms.map(t => t.category).filter((x): x is string => !!x))]
  const shown = v.terms.filter(t => (!cat || t.category === cat) && (!q || [t.word, app.englishOf(t), ...t.heard].some(x => x.toLowerCase().includes(q.toLowerCase()))))
  useEffect(() => { void app.checkWords(v.terms.map(t => t.word)).catch(() => {}) }, [v.terms.length])
  const add = () => { const list = parseText(text).map(t => ({ ...t, category: cat || t.category })); if (!list.length) return; const r = app.addWords(list); setText(''); setPaste(false); app.say(r.updated ? `新增 ${r.added} 个，已有 ${r.updated} 个` : `新增 ${r.added} 个词`) }
  const full = () => shown.map(t => ({ ...t, english: app.englishOf(t) || t.english }))
  const on = shown.some(active)
  const undo = (f: () => void, say: string) => { const old = v.terms; f(); app.say(say, { undo: () => v.restore(old) }) }
  const industry = async (name: string) => {
    const old = v.terms
    await app.useIndustry(name)
    setCat('')
    app.say(name ? `已换成${name}的热词` : '已去掉行业热词', { undo: () => v.restore(old) })
  }
  return <>
    {app.packs.length > 0 && <div className="tiles packs" role="radiogroup" aria-label="行业热词">{[...app.packs, ''].map(p => (
      <button type="button" role="radio" aria-checked={app.industry === p} className="tile" key={p} title={p ? '换行业只换这一组，公司的词和自己加的词不变' : undefined} onClick={() => { if (app.industry !== p) void industry(p).catch(app.fail) }}><span className="badge"><Icon name={p ? INDUSTRY[p] ?? 'folder' : 'none'} size={21} /></span><b>{p || '不用行业词'}</b></button>
    ))}</div>}
    <div className="pair">
      {app.companyWords.length > 0 && <section className="card"><Row title="公司热词" help="公司的系统、产品和常打交道的单位"><Toggle label="公司热词" on={v.terms.some(t => !own(t) && t.category === COMPANY)} onChange={x => { undo(() => v.pack(COMPANY, x ? app.companyWords : []), x ? '已加入公司热词' : '已去掉公司热词'); setCat('') }} /></Row></section>}
      <section className="card"><Row title="识别时优先听成这些词" help={app.asrServer && app.asrServer.baseUrl !== SITE.asr.baseUrl ? '识别服务不一定支持，本机识别一定有效' : '听的时候就优先听成这些词'}><Toggle label="识别时优先听成这些词" on={app.settings.bias} onChange={x => app.set({ bias: x })} /></Row></section>
      {app.settings.bias && !app.asrServer && <section className="card"><Row title="优先程度" help="调得太高，会把没说过的话也听成热词"><Segmented label="优先程度" value={String(app.settings.boost)} options={[['1.3', '低'], ['2', '适中'], ['2.5', '高']]} onChange={x => app.set({ boost: Number(x) })} /></Row></section>}
    </div>
    {app.suggestions.length > 0 && <section className="card wall"><h4>建议加进词库</h4><Suggested list={app.suggestions} /></section>}
    <section className="card wall">
      <div className="tools">
        <span className="count"><b><Roll text={String(shown.length)} /></b>个词</span>
        {shown.length > 0 && <><label className="check"><Toggle label="全部启用" on={on} onChange={x => v.updateAll(t => shown.includes(t), { enabled: x })} />全部启用</label><button type="button" className="link" onClick={() => setWipe(true)}>删除这些</button></>}
        <span className="grow" />
        <label className="search"><Icon name="search" size={14} /><input type="search" placeholder="搜索词" aria-label="搜索词" value={q} onChange={e => setQ(e.target.value)} /></label>
        <select aria-label="分类" value={cat} onChange={e => setCat(e.target.value)}><option value="">全部分类</option>{cats.map(c => <option key={c}>{c}</option>)}</select>
        <button type="button" onClick={() => pick('.txt,.csv,.json', f => void Promise.all(f.map(x => app.importWords(x))).catch(app.fail), { multiple: true })}>导入</button>
        <select aria-label="导出词库" value="" onChange={e => { const k = e.target.value; if (k === 'txt') save('词库.txt', writeTxt(full())); if (k === 'csv') save('词库.csv', writeCsv(full()), 'text/csv'); if (k === 'json') save('vocabulary.json', writeTerms(full()), 'application/json') }}><option value="" disabled>导出</option><option value="txt">TXT</option><option value="csv">CSV</option><option value="json">JSON</option></select>
      </div>
      <form className="add-word" onSubmit={e => { e.preventDefault(); add() }}><input value={text} onChange={e => setText(e.target.value)} placeholder={'加一个词，或写成“词 | 英文 = 常被听成的写法”'} aria-label="新词" /><button className="primary" disabled={!text.trim()}>添加</button><button type="button" onClick={() => setPaste(true)}>批量粘贴</button></form>
      {app.unencodable.size > 0 && v.terms.some(t => app.unencodable.has(t.word)) && <p className="alert">标红的词，识别模型不认识，不会优先听成它。可以换一种写法，或填上“常被听成”。</p>}
      <div className="chips words" key={app.industry}>{shown.map((t, i) => <button type="button" className={`chip ${active(t) ? '' : 'off'} ${app.unencodable.has(t.word) ? 'bad' : ''}`} key={t.word} style={{ animationDelay: `${Math.min(i, 60) * 9}ms` }} title={[app.englishOf(t), t.heard.length && `听成 ${t.heard.join('、')}`, t.category].filter(Boolean).join(' · ') || undefined} onClick={() => setEdit(t)}>{t.word}</button>)}</div>
      {!shown.length && <Empty mood={q || cat ? 'search' : 'rest'}>{q || cat ? '没有找到' : '还没有词'}</Empty>}
    </section>
    {edit && <EditWord term={edit} onClose={() => setEdit(undefined)} onRemove={() => { setEdit(undefined); undo(() => v.remove([edit.word]), `已删除「${edit.word}」`) }} />}
    {paste && <Modal title="批量粘贴" onClose={() => setPaste(false)}><form onSubmit={e => { e.preventDefault(); add() }}><textarea autoFocus rows={10} value={text} onChange={e => setText(e.target.value)} aria-label="要添加的词" placeholder={'一行一个，也可以用顿号隔开\n敞口 | exposure = 长口、厂口'} /><footer><button type="button" onClick={() => setPaste(false)}>取消</button><button className="primary" disabled={!text.trim()}>添加</button></footer></form></Modal>}
    {wipe && <Confirm title={`删除 ${shown.length} 个词？`} text="只删除现在列出来的词。" action="删除" onClose={() => setWipe(false)} onYes={() => undo(() => v.remove(shown.map(t => t.word)), '已删除')} />}
    <datalist id="categories">{cats.map(c => <option key={c} value={c} />)}</datalist>
  </>
}

function Enroll({ into, onClose }: { into?: { id: string; name: string }; onClose: () => void }) {
  const app = useApp()
  const [name, setName] = useState(into?.name ?? '')
  const [consent, setConsent] = useState(false)
  const [heard, setHeard] = useState(0)
  const [state, setState] = useState<'idle' | 'on' | 'busy'>('idle')
  const cap = useRef<Capture>(undefined)
  const parts = useRef<Float32Array[]>([])
  const loud = useRef(0)
  useEffect(() => () => { void cap.current?.stop() }, [])
  const start = async () => {
    try {
      const c = await Capture.create()
      cap.current = c
      const s = await openMic({ deviceId: app.settings.micId, echo: false, noise: app.settings.noise, gain: true }).catch(e => { void c.stop(); throw e })
      parts.current = []
      loud.current = 0
      c.onBlock = b => { let e = 0; for (const x of b.mic) e += x * x; if (Math.sqrt(e / b.mic.length) > 0.008) { loud.current += b.mic.length / 16000; parts.current.push(b.mic) } setHeard(loud.current) }
      c.attach('mic', s)
      setState('on')
    } catch (e) { app.fail(e) }
  }
  const finish = async () => {
    setState('busy')
    await cap.current?.stop()
    try {
      const n = parts.current.reduce((a, p) => a + p.length, 0)
      const all = new Float32Array(n)
      let at = 0
      for (const p of parts.current) { all.set(p, at); at += p.length }
      const vs: Float32Array[] = []
      for (let i = 0; i + 32000 <= n; i += 48000) { const v = await app.voiceClient().embed(all.slice(i, i + 48000)); if (v) vs.push(v) }
      if (!vs.length) throw new Error('声音太短，请多说几句')
      await app.saveProfile(name, normalized(sum(vs)), into?.id)
      onClose()
    } catch (e) { app.fail(e); setState('idle'); setHeard(0) }
  }
  return <Modal title={into ? `给「${into.name}」补充声音` : '录一段声音'} onClose={onClose}>
    <p className="body">请本人用平常说话的声音说 10 秒以上，说什么都行。只保存声音特征，不保存这段录音。</p>
    {!into && <div className="info"><label>姓名<input autoFocus value={name} onChange={e => setName(e.target.value)} disabled={state !== 'idle'} /></label></div>}
    <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} disabled={state !== 'idle'} />本人同意保存声纹</label>
    {state !== 'idle' && <><progress value={Math.min(10, heard)} max={10} /><p className="help">{heard >= 10 ? '可以了，也可以多说几句' : `已听到 ${Math.floor(heard)} 秒说话声`}</p></>}
    <footer><button type="button" onClick={onClose}>取消</button>{state === 'idle' ? <button type="button" className="primary" disabled={!consent || !name.trim()} onClick={() => void start()}>开始录</button> : <button type="button" className="primary" disabled={heard < 5 || state === 'busy'} onClick={() => void finish()}>{state === 'busy' ? '正在保存…' : '完成'}</button>}</footer>
  </Modal>
}

function Voices() {
  const app = useApp()
  const [enroll, setEnroll] = useState<{ id: string; name: string } | true>()
  const [wipe, setWipe] = useState<string | true>()
  const [renaming, setRenaming] = useState<{ id: string; name: string }>()
  const list = [...app.profiles].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  return <>
    <section className="card"><Row title="跨会议认人" help="声音很接近时自动标上姓名，不确定时只提示。声纹只存在这个浏览器里。"><Toggle label="跨会议认人" on={app.settings.memory} onChange={v => app.set({ memory: v })} /></Row></section>
    <div className="tools"><h3>声纹库</h3><span className="grow" /><button type="button" onClick={() => setEnroll(true)}><Icon name="mic" size={14} />录一段声音</button>{list.length > 0 && <button type="button" onClick={() => setWipe(true)}>清空</button>}</div>
    <section className="card words">
      {list.map(p => <div className="word" key={p.id}>
        {renaming?.id === p.id ? <form className="grow name" onSubmit={e => { e.preventDefault(); if (renaming.name.trim()) void app.editProfile(p.id, { name: renaming.name.trim() }); setRenaming(undefined) }}><input autoFocus aria-label="姓名" value={renaming.name} onChange={e => setRenaming({ id: p.id, name: e.target.value })} /><button className="primary">改名</button></form>
          : <span className="grow"><b>{p.name}</b><small>{p.sampleCount} 段声音 · {new Date(p.createdAt).toLocaleDateString('zh-CN')} 保存</small></span>}
        <IconButton icon="edit" label={`给 ${p.name} 改名`} onClick={() => setRenaming({ id: p.id, name: p.name })} /><IconButton icon="mic" label={`给 ${p.name} 补充声音`} onClick={() => setEnroll({ id: p.id, name: p.name })} /><IconButton icon="trash" label={`删除 ${p.name}`} onClick={() => setWipe(p.id)} />
      </div>)}
      {!list.length && <Empty mood="rest">还没有保存声纹。可以在这里录一段，也可以在会议里点说话人的名字保存。</Empty>}
    </section>
    {enroll && <Enroll into={enroll === true ? undefined : enroll} onClose={() => setEnroll(undefined)} />}
    {wipe && <Confirm title={wipe === true ? '清空声纹库？' : `删除「${app.profiles.find(p => p.id === wipe)?.name}」的声纹？`} text="以后的会议不会再自动认出，已经填好的名字不受影响。" action="删除" onClose={() => setWipe(undefined)} onYes={() => void app.dropProfiles(wipe === true ? undefined : [wipe]).catch(app.fail)} />}
  </>
}

function Asr() {
  const app = useApp()
  const s = app.settings
  const [test, setTest] = useState<{ ok?: boolean; text: string }>()
  const change = (c: Partial<typeof s.asrApi>) => { setTest(undefined); app.set({ asrApi: { ...app.settings.asrApi, ...c } }) }
  const go = async () => {
    setTest({ text: '正在连接…' })
    const t = performance.now()
    try { await server(app.asrServer!).check(); setTest({ ok: true, text: `连接成功，用时 ${((performance.now() - t) / 1000).toFixed(1)} 秒` }) } catch (e) { log.bad(e, '测试识别'); setTest({ ok: false, text: (e as Error).message }) }
  }
  return <>
    <h3>语音转文字</h3>
    <section className="card">
      <Row title="识别模型" help={s.engine === 'local' ? '录音不离开这台电脑，只能听中文和英文。' : app.asrServer ? '录音会传给下面的识别服务，日语、韩语等外语要用它。开会时，正在说的话先由这台电脑识别出临时文字，说完一句再换成识别服务的结果；第一次要下载约 128 MB。连不上时，会先录音，连上后补上文字。' : '填好地址和模型后生效，现在仍用本机识别。'}><Segmented label="识别模型" value={s.engine} options={[['local', '本机 X-ASR'], ['server', '识别服务']]} onChange={v => app.set({ engine: v })} /></Row>
    </section>
    {s.engine === 'server' && <section className="card info">
      <label>识别地址<input type="url" value={s.asrApi.baseUrl} onChange={e => change({ baseUrl: e.target.value })} placeholder="https://api.example.com/v1" autoComplete="off" spellCheck={false} /></label>
      <label>识别 Key<input type="password" value={s.asrApi.key} onChange={e => change({ key: e.target.value })} placeholder={s.asrApi.baseUrl && s.asrApi.baseUrl === s.ai.baseUrl ? '不填就用下面的 API Key' : ''} autoComplete="off" spellCheck={false} /></label>
      <label>识别用的模型<input value={s.asrApi.model} onChange={e => change({ model: e.target.value })} autoComplete="off" spellCheck={false} /></label>
      <div className="buttons"><button type="button" className="primary" disabled={!app.asrServer} onClick={() => void go()}>测试识别</button>{test && <span className={`tag ${test.ok === undefined ? '' : test.ok ? 'good' : 'bad'}`} role="status">{test.text}</span>}</div>
    </section>}
    <h3>翻译和纪要</h3>
  </>
}

function Ai() {
  const app = useApp()
  const s = app.settings
  const [test, setTest] = useState<{ ok?: boolean; text: string }>()
  const [show, setShow] = useState(false)
  const [edit, setEdit] = useState<Template>()
  const [learning, setLearning] = useState(false)
  const ai = (c: Partial<typeof s.ai>) => { setTest(undefined); app.set({ ai: { ...app.settings.ai, ...c } }) }
  const go = async () => {
    setTest({ text: '正在连接…' })
    const t = performance.now()
    try { await chat(s.ai, 'Reply with only this JSON object: {"ok": true}', 'Reply now.', { json: true, maxTokens: 200, timeout: 60 }); setTest({ ok: true, text: `连接成功，用时 ${((performance.now() - t) / 1000).toFixed(1)} 秒` }) } catch (e) { log.bad(e, '测试 AI 接口'); setTest({ ok: false, text: (e as Error).message + (SITE.ai.baseUrl && s.ai.baseUrl !== SITE.ai.baseUrl ? '也可以点「恢复预设」，换回网站自带的接口。' : '') }) }
  }
  return <>
    <Asr />
    <section className="card info">
      <label>接口地址<input type="url" value={s.ai.baseUrl} onChange={e => ai({ baseUrl: e.target.value })} placeholder="https://api.example.com/v1" autoComplete="off" spellCheck={false} /></label>
      <label>API Key<span className="name"><input type={show ? 'text' : 'password'} value={s.ai.key} onChange={e => ai({ key: e.target.value })} placeholder="接口不要求就不填" autoComplete="off" spellCheck={false} /><button type="button" onClick={() => setShow(!show)}>{show ? '隐藏' : '显示'}</button></span></label>
      <label>模型<input value={s.ai.model} onChange={e => ai({ model: e.target.value })} autoComplete="off" spellCheck={false} /></label>
      <label>写纪要用的模型<input value={s.ai.notesModel ?? ''} onChange={e => ai({ notesModel: e.target.value })} placeholder="不填就用上面的" autoComplete="off" spellCheck={false} /></label>
      <div className="buttons"><button type="button" className="primary" disabled={!app.ai} onClick={() => void go()}>测试连接</button>{SITE.ai.baseUrl && (s.ai.baseUrl !== SITE.ai.baseUrl || s.ai.model !== SITE.ai.model) && <button type="button" onClick={() => ai({ ...SITE.ai, notesModel: '' })}>恢复预设</button>}{test && <span className={`tag ${test.ok === undefined ? '' : test.ok ? 'good' : 'bad'}`} role="status">{test.text}</span>}</div>
      <p className="help">{s.ai.baseUrl ? `会请求 ${endpoint(s.ai.baseUrl)}。` : '支持 OpenAI 兼容接口。'}用 AI 时，会议文字会发给这个接口；{app.asrServer ? '声纹' : '录音和声纹'}不会发。Key 只存在这个浏览器里。</p>
    </section>
    <h3>纪要</h3>
    <section className="card">
      <Row title="自动写纪要" help={{ live: '开会时持续更新，结束后再整理一遍。', after: '会议结束或导入录音后写一次。', off: '需要时在会议里点「生成纪要」。' }[s.notesWhen]}><Segmented label="自动写纪要" value={s.notesWhen} options={[['live', '边开会边写'], ['after', '只在会后写'], ['off', '不自动写']]} onChange={v => app.set({ notesWhen: v })} /></Row>
      <Row title="默认模板"><select aria-label="默认模板" value={s.template} onChange={e => app.set({ template: e.target.value })}>{[...TEMPLATES, ...s.templates].map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Row>
      <Row title="纪要语言"><select aria-label="纪要语言" value={s.notesLanguage} onChange={e => app.set({ notesLanguage: e.target.value })}><option value="zh-CN">中文</option><option value="en">英文</option></select></Row>
      <Row title="自定义模板">{s.templates.map(t => <button type="button" key={t.id} onClick={() => setEdit(t)}>{t.name}</button>)}<button type="button" onClick={() => setEdit({ id: crypto.randomUUID(), name: '', sections: [], rules: '' })}>新建</button><button type="button" disabled={!app.ai} onClick={() => setLearning(true)}><Icon name="import" size={14} />用以前的纪要新建</button></Row>
      <label className="stack">写纪要的额外要求<textarea rows={2} value={s.notesExtra} onChange={e => app.set({ notesExtra: e.target.value })} placeholder="例如：金额统一写成亿元" /></label>
    </section>
    <h3>翻译</h3>
    <section className="card">
      <Row title="边听边翻译" help={!app.canTranslate ? '需要先填 AI 接口，或改用新版电脑版 Chrome。' : !localTranslation ? undefined : app.ai ? '开会时用浏览器自带的翻译，速度快，译文比较粗。会后在“字幕和显示”里点“翻译全文”，由 AI 重新翻译。' : '用浏览器自带的翻译，文字不离开这台电脑。'}><Toggle label="边听边翻译" on={s.translate && app.canTranslate} disabled={!app.canTranslate} onChange={v => void app.setTranslate(v)} /></Row>
      <Row title="译成"><select aria-label="译成" value={s.target} onChange={e => app.set({ target: e.target.value })}><option value="auto">中文和外语互译</option><option value="zh-CN">中文</option><option value="en">英文</option>{SPOKEN.map(l => <option key={l} value={l}>{chineseName(l)}</option>)}</select></Row>
      {app.ai && <label className="stack">AI 翻译的额外要求<textarea rows={2} value={s.translateExtra} onChange={e => app.set({ translateExtra: e.target.value })} placeholder="例如：公司名保留英文" /></label>}
    </section>
    {learning && <LearnTemplate onClose={() => setLearning(false)} />}
    {edit && <EditTemplate t={edit} onClose={() => setEdit(undefined)} />}
  </>
}

type Saving = { createWritable(): Promise<{ write(x: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> }
const picker = (globalThis as unknown as { showSaveFilePicker?: (o: object) => Promise<Saving> }).showSaveFilePicker

function Backup({ audio }: { audio: number }) {
  const app = useApp()
  const [full, setFull] = useState(true)
  const [busy, setBusy] = useState<{ text: string; done: number }>()
  const during = async (text: string, f: (on: (done: number) => void) => Promise<string | undefined>) => {
    setBusy({ text, done: 0 })
    try { const said = await f(done => setBusy({ text, done })); if (said) app.say(said) } catch (e) { app.fail(e) } finally { setBusy(undefined) }
  }
  const make = () => during('正在备份', async on => {
    const d = new Date()
    const name = `喵记备份 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.miuji`
    const file = picker && await picker({ suggestedName: name, types: [{ description: '喵记备份', accept: { 'application/octet-stream': ['.miuji'] } }] })
    const out = await file?.createWritable()
    const parts: Blob[] = []
    try {
      const n = await app.backUp(async p => { if (out) await out.write(new Blob(p)); else parts.push(new Blob(p)) }, full, on)
      if (out) await out.close()
      else save(name, new Blob(parts, { type: 'application/octet-stream' }))
      return `已备份 ${n} 场会议`
    } catch (e) { await out?.abort().catch(() => {}); throw e }
  })
  const auto = app.backup
  return <section className="card">
    {AutoBackup.supported && <Row title="自动备份" help={auto.state === 'off' ? '选一个文件夹，会议整理完就自动存一份，含录音。' : auto.state === 'ok' ? `存到「${auto.dir?.name}」，会议有改动时会自动更新。在喵记里删掉的会议，备份还在。` : stopped(auto)}>
      {auto.state === 'ask' && <button type="button" className="primary" onClick={() => void auto.allow().catch(app.fail)}>允许</button>}
      {auto.state === 'failed' && <button type="button" onClick={() => auto.all()}>重试</button>}
      <button type="button" onClick={() => void auto.choose().catch(app.fail)}>{auto.dir ? '更换文件夹' : '选择文件夹'}</button>
      {auto.dir && <button type="button" onClick={() => void auto.off()}>关闭</button>}
    </Row>}
    <Row title="手动备份" help="会议、纪要、词库、模板、声纹和设置存成一个文件。不含 API Key。"><Segmented label="备份内容" value={full ? 'full' : 'text'} options={[['full', audio ? `含录音（${megabytes(audio)}）` : '含录音'], ['text', '不含录音']]} onChange={v => setFull(v === 'full')} /><button type="button" className="primary" disabled={!!busy || !!app.live} onClick={() => void make()}>备份</button></Row>
    <Row title="恢复" help="现有的会议、词库、模板和声纹都会保留，设置会换成备份里的。"><button type="button" disabled={!!busy || !!app.live} onClick={() => pick('.miuji', f => void during('正在恢复', on => app.restoreBackup(f, on)), { multiple: true })}>选择备份文件</button><button type="button" disabled={!!busy || !!app.live} onClick={() => pick('', f => void during('正在恢复', on => app.restoreBackup(f, on)), { folder: true })}>选择备份文件夹</button></Row>
    {busy && <div className="line" role="status"><span>{busy.text}</span><progress value={busy.done} max={1} aria-label={busy.text} /></div>}
  </section>
}

function Data() {
  const app = useApp()
  const [have, setHave] = useState<Set<string>>(new Set())
  const [use, setUse] = useState<{ usage: number; quota: number }>()
  const [sizes, setSizes] = useState<[Session, number][]>([])
  const [audio, setAudio] = useState(0)
  const [drop, setDrop] = useState<Session>()
  const [wipe, setWipe] = useState(false)
  const look = async () => {
    const got = new Set<string>()
    for (const m of MODELS) if (await models.has(m.file)) got.add(m.file)
    setHave(got)
    const e = await navigator.storage?.estimate?.()
    if (e) setUse({ usage: e.usage ?? 0, quota: e.quota ?? 0 })
    const all = await app.db.audioSizes()
    setAudio([...all].reduce((n, [id, x]) => (app.get(id) ? n + x : n), 0))
    setSizes([...all].flatMap(([id, n]): [Session, number][] => { const s = app.get(id); return s ? [[s, n]] : [] }).sort((a, b) => b[1] - a[1]).slice(0, 20))
  }
  useEffect(() => { void look() }, [app.downloads.size, app.sessions.size])
  const get = (f: string) => void app.ensure([f]).then(look).catch(app.fail)
  return <>
    <h3>本机识别模型</h3>
    <section className="card words">
      {MODELS.map(m => { const p = app.downloads.get(m.file); return <div className="word" key={m.file}><span className="grow"><b>{m.name}</b><small>{have.has(m.file) ? `已下载 · 占用 ${megabytes(m.bytes)}` : `下载约 ${megabytes(m.download)}`}</small></span>
        {p !== undefined ? <progress value={p} max={1} aria-label={`正在下载${m.name}`} /> : have.has(m.file) ? <><button type="button" onClick={() => void models.remove(m.file).then(() => get(m.file))}>重新下载</button><IconButton icon="trash" label={`删除${m.name}`} disabled={!!app.live} onClick={() => void models.remove(m.file).then(look)} /></> : <button type="button" onClick={() => get(m.file)}>下载</button>}</div> })}
    </section>
    <div className="buttons"><button type="button" onClick={() => pick('.gz,.bin', f => void (async () => { for (const x of f) app.say(`已导入「${await models.importFile(x)}」`); await look() })().catch(app.fail), { multiple: true })}>手动导入模型</button><button type="button" onClick={() => void app.ensure(MODELS.map(m => m.file)).then(look).catch(app.fail)}>全部下载</button></div>
    <h3>存储空间</h3>
    <section className="card words">
      <Row title={use ? `已用 ${megabytes(use.usage)}` : '已用空间'} help={use?.quota ? `浏览器最多允许约 ${megabytes(use.quota)}` : undefined}><button type="button" disabled={!!app.live} onClick={() => setWipe(true)}>删除已下载的模型</button></Row>
      {sizes.map(([s, n]) => <div className="word" key={s.id}><span className="grow"><b>{displayTitle(s)}</b><small>录音 {megabytes(n)}</small></span><button type="button" disabled={app.live?.id === s.id || app.jobs.has(s.id)} onClick={() => setDrop(s)}>删除录音</button></div>)}
    </section>
    <h3>备份和恢复</h3>
    <Backup audio={audio} />
    <h3>导入会议记录</h3>
    <section className="card"><Row title="会议记录" help="选单个 session.json，或整个会议记录文件夹。"><button type="button" onClick={() => pick('.json', f => void app.importSessions(f).then(n => app.say(n ? `导入了 ${n} 场会议` : '没有新的会议可以导入')).catch(app.fail), { multiple: true })}>选文件</button><button type="button" onClick={() => pick('', f => void app.importSessions(f).then(n => app.say(n ? `导入了 ${n} 场会议` : '没有新的会议可以导入')).catch(app.fail), { folder: true })}>选文件夹</button></Row></section>
    {drop && <Confirm title="只删录音？" text="文字和纪要保留。删掉后不能回放，也不能重新转写。" action="删除录音" onClose={() => setDrop(undefined)} onYes={() => void app.dropAudio(drop.id).then(look)} />}
    {wipe && <Confirm title="删除已下载的模型？" text="已保存的会议不受影响。下次识别前需要重新下载模型。" action="清理" onClose={() => setWipe(false)} onYes={() => void models.removeAll().then(look)} />}
  </>
}

const About = () => { const app = useApp(); return <section className="card about">
  <p><b>喵记（Miuji）</b> {__VERSION__}</p>
  <p>改自开源的知了（Cicada），感谢原作者。{app.asrServer ? `录音和声纹存在这个浏览器里，转成文字由你设置的识别服务完成` : '录音、转写和声纹都在这个浏览器里完成'}，没有统计和跟踪。{SITE.report && '出错时，只有你点「报告问题」才会发出报告。'}</p>
  <p>用到的开源组件：</p>
  <ul><li>Cicada：Apache-2.0，© 2026 wquguru</li><li>X-ASR 识别模型：Apache-2.0</li><li>WeSpeaker ResNet34-LM 声纹模型：CC BY 4.0</li><li>pyannote segmentation-3.0、Silero VAD、ONNX Runtime、React：MIT</li><li>Mediabunny：MPL-2.0</li></ul>
  <p><a href="./licenses.txt" target="_blank" rel="noreferrer">许可证全文和源码说明</a></p>
</section> }

export function Settings({ page, onPage }: { page: string; onPage: (p: string) => void }) {
  const View = { general: General, words: Words, voices: Voices, ai: Ai, audio: AudioCheck, data: Data, report: ReportPage, about: About }[page] ?? General
  const nav = useRef<HTMLElement>(null)
  useEffect(() => { const n = nav.current!; const show = () => { const b = n.querySelector<HTMLElement>('[aria-current=true]'); if (b) n.scrollTo({ left: b.offsetLeft - (n.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' }) }; const o = new ResizeObserver(show); o.observe(n); return () => o.disconnect() }, [page])
  return <div className="settings"><nav aria-label="设置" ref={nav}><Thumb />{PAGES.map(([k, n]) => <button type="button" key={k} aria-current={page === k} onClick={() => onPage(k)}>{n}</button>)}</nav><div className="scroll"><div className={`settings-body ${page}`} key={page}><View /></div></div></div>
}
