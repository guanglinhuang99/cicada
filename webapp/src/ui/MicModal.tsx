import { useState } from 'react'
import { Modal } from './bits.tsx'

const edge = /Edg\//.test(navigator.userAgent)
const PAGE = edge ? 'edge://extensions' : 'chrome://extensions'

export function MicModal({ ready, onClose }: { ready: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <Modal title="安装喵记麦克风" onClose={onClose}>
      <p className="body">装上这个浏览器插件，念出来的英文会直接从麦克风传给对方，不用共享声音页。只适用于在浏览器里开的会，电脑上装的会议软件用不了。</p>
      {ready ? <p className="body"><b>插件装好了，还差一步：</b>到会议网页的麦克风设置里，选“喵记麦克风”。没开同声传译时，它就是你平时的麦克风。</p> : <ol className="install">
        <li><span>下载后先解压，把解压出来的文件夹放到“文档”这类平时不会删的地方</span><a className="button primary" href={`${import.meta.env.BASE_URL}miuji-mic.zip`} download>下载</a></li>
        <li><span>复制 <code>{PAGE}</code>，粘贴到浏览器最上面的地址栏打开，再打开{edge ? '“开发人员模式”' : '右上角的“开发者模式”'}</span><button type="button" onClick={() => void navigator.clipboard.writeText(PAGE).then(() => setCopied(true))}>{copied ? '已复制' : '复制地址'}</button></li>
        <li><span>点“{edge ? '加载解压缩的扩展' : '加载未打包的扩展程序'}”，选中解压出来的整个文件夹</span></li>
      </ol>}
      <footer><button type="button" className={ready ? 'primary' : ''} onClick={onClose}>{ready ? '知道了' : '关闭'}</button></footer>
    </Modal>
  )
}
