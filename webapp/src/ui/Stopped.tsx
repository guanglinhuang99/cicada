import { useApp } from '../app/app.ts'
import type { AutoBackup, FolderExport } from '../app/folder.ts'

export const stopped = (f: AutoBackup | FolderExport): string =>
  f.state === 'ask' ? '重新打开浏览器后，需要再次允许访问文件夹。' : f.state === 'missing' ? '找不到原来的文件夹了，请重新选择。' : `${f.problem}，没有存成功。`

// 停了要在打开喵记时就看得见，不能等进设置才发现
export function Stopped() {
  const app = useApp()
  return <>{([[app.backup, '自动备份'], [app.folder, '自动存文字']] as const).map(([f, name]) => f.state !== 'off' && f.state !== 'ok' && <div className="notice" role="status" key={name}>
    <p>{name}停了：{stopped(f)}</p>
    {f.state === 'ask' ? <button type="button" className="primary" onClick={() => void f.allow().catch(app.fail)}>允许</button> : f.state === 'failed' ? <button type="button" onClick={() => f.all()}>重试</button> : <button type="button" onClick={() => void f.choose().catch(app.fail)}>重新选择</button>}
  </div>)}</>
}
