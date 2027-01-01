import { useState } from 'react'
import { SITE } from '../app/site.ts'
import { platform } from '../audio/capture.ts'
import { Modal, Segmented } from './bits.tsx'

const edge = /Edg\//.test(navigator.userAgent)
const PAGE = edge ? 'edge://extensions' : 'chrome://extensions'
const mac = platform() === 'mac'

function Browser({ ready }: { ready: boolean }) {
  const [copied, setCopied] = useState(false)
  if (ready) return <p className="body"><b>插件装好了，还差一步：</b>到会议网页的麦克风设置里，选“喵记麦克风”。没开同声传译时，它就是你平时的麦克风。</p>
  return (
    <ol className="install">
      <li><span>下载喵记麦克风插件，先解压，把解压出来的文件夹放到“文档”这类平时不会删的地方</span><a className="button primary" href={`${import.meta.env.BASE_URL}miuji-mic.zip`} download>下载</a></li>
      <li><span>复制 <code>{PAGE}</code>，粘贴到浏览器最上面的地址栏打开，再打开{edge ? '“开发人员模式”' : '右上角的“开发者模式”'}</span><button type="button" onClick={() => void navigator.clipboard.writeText(PAGE).then(() => setCopied(true))}>{copied ? '已复制' : '复制地址'}</button></li>
      <li><span>点“{edge ? '加载解压缩的扩展' : '加载未打包的扩展程序'}”，选中解压出来的整个文件夹</span></li>
    </ol>
  )
}

function Software({ cable }: { cable?: string }) {
  if (cable) return <p className="body"><b>虚拟声卡装好了，还差一步：</b>在 Teams 或 Webex 的音频设置里，把麦克风选成“{cable}”。</p>
  return (
    <ol className="install">
      <li><span>{mac ? '安装免费的虚拟声卡 BlackHole 2ch，安装时要输这台电脑的密码' : '安装免费的虚拟声卡 VB-CABLE：下载后先解压，右键点 VBCABLE_Setup_x64，选“以管理员身份运行”。公司电脑可能要请 IT 来装'}</span><a className="button primary" href={mac ? 'https://existential.audio/blackhole/' : 'https://vb-audio.com/Cable/'} target="_blank" rel="noreferrer">打开下载页</a></li>
      <li><span>重启电脑。{mac ? '' : '如果听不到声音，点屏幕右下角的喇叭，把扬声器改回平时用的'}</span></li>
      <li><span>用喵记开会时，在 Teams 或 Webex 的音频设置里，把麦克风选成“{mac ? 'BlackHole 2ch' : 'CABLE Output'}”，扬声器不用改</span></li>
    </ol>
  )
}

export function MicModal({ plugin, cable, onClose }: { plugin: boolean; cable?: string; onClose: () => void }) {
  const [where, setWhere] = useState<'software' | 'browser'>('software')
  const ready = where === 'software' ? !!cable : plugin
  return (
    <Modal title="让对方从麦克风听英文" onClose={onClose}>
      <p className="body">装好后不用再共享声音：开着同声传译，对方听到英文；关掉，对方听到你自己的声音。</p>
      {SITE.mic && <Segmented label="会在哪里开" value={where} options={[['software', 'Teams、Webex 等软件'], ['browser', '在浏览器里开会']]} onChange={setWhere} />}
      {where === 'software' ? <Software cable={cable} /> : <Browser ready={plugin} />}
      {where === 'software' && <p className="help">不用喵记时，要把会议软件的麦克风换回平时的，不然对方听不到你。</p>}
      <footer><button type="button" className={ready ? 'primary' : ''} onClick={onClose}>{ready ? '知道了' : '关闭'}</button></footer>
    </Modal>
  )
}
