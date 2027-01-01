import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../app/app.ts'
import { stem } from '../core/export.ts'
import type { Session } from '../core/models.ts'
import { draw, pageHtml, pieces } from '../core/onepage.ts'
import { Icon, Modal, save } from './bits.tsx'

export function OnePage({ s, onClose }: { s: Session; onClose: () => void }) {
  const app = useApp()
  const all = useMemo(() => pieces(s), [s])
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  const [image, setImage] = useState<{ blob: Blob; page: string; url: string }>()
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const chosen = all.filter(p => marks[p.id] ?? p.on)
  const page = pageHtml(s, chosen)
  const unnamed = /说话人\s?\d/.test(chosen.map(p => p.html).join(''))
  const doubts = chosen.flatMap(p => p.unsure)
  const ready = image?.page === page
  useEffect(() => {
    let gone = false
    setCopied(false)
    setFailed(false)
    draw(page).then(blob => { if (!gone) setImage({ blob, page, url: URL.createObjectURL(blob) }) }).catch(() => { if (!gone) setFailed(true) })
    return () => { gone = true }
  }, [page])
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])
  const copy = () => void navigator.clipboard.write([new ClipboardItem({ 'image/png': image!.blob })]).then(() => setCopied(true)).catch(() => app.say('复制不了，请用“保存图片”'))
  return <Modal title="一页图" wide onClose={onClose}>
    <div className="line picks" role="group" aria-label="图里放哪些内容">{all.map(p => <label className="check" key={p.id}><input type="checkbox" checked={chosen.includes(p)} disabled={chosen.length === 1 && chosen.includes(p)} onChange={e => setMarks({ ...marks, [p.id]: e.target.checked })} />{p.name}</label>)}</div>
    {unnamed && <div className="alert"><p>图里还有“说话人 1”这样的称呼，别人看不出是谁。先在文字记录里改成人名，再来做图。</p></div>}
    {doubts.length > 0 && <div className="alert"><p>这 {doubts.length} 条在会上没找到原话，发之前请核对：{doubts.join('；')}</p></div>}
    {failed ? <p className="alert">这张图没有画成功，请少选一些内容再试。</p> : <div className="one-page">{image && <img src={image.url} alt={`${chosen.map(p => p.name).join('、')}的图片预览`} />}</div>}
    <footer className="one-end"><span className="help grow">要改图里的字，先关掉这里，再点“改纪要”。</span><button type="button" disabled={!ready} onClick={() => save(`${stem(s)}.png`, image!.blob)}>保存图片</button><button type="button" className="primary" disabled={!ready} onClick={copy}><Icon name={copied ? 'check' : 'copy'} />{copied ? '已复制' : '复制图片'}</button></footer>
  </Modal>
}
