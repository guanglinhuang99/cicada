import { log } from '../core/log.ts'
import workletUrl from './capture.worklet.ts?worker&url'

export type Source = 'app' | 'system' | 'tab'
export interface TrackInfo { label: string; surface?: string; rate?: number; channels?: number; tracks: number }
export interface Block { mic: Float32Array; remote: Float32Array }

export class CaptureError extends Error {
  kind: 'denied' | 'cancelled' | 'silent-source' | 'widened' | 'missing' | 'unsupported' | 'other'
  constructor(kind: CaptureError['kind'], message: string) { super(message); this.kind = kind }
}

export const platform = (): 'windows' | 'mac' | 'mobile' | 'other' => {
  const ua = navigator.userAgent
  return /Android|iPhone|iPad|Mobile/.test(ua) ? 'mobile' : /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'mac' : 'other'
}

export const MAC_SOUND_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

export function browserInfo(): { name: string; version: number; chromium: boolean } {
  const ua = navigator.userAgent
  const m = /(Edg|OPR|Chrome|Firefox)\/(\d+)/.exec(ua.includes('Edg/') ? ua.slice(ua.indexOf('Edg/')) : ua)
  if (m) return { name: { Edg: 'Edge', OPR: 'Opera', Chrome: 'Chrome', Firefox: 'Firefox' }[m[1]] ?? m[1], version: Number(m[2]), chromium: /Chrome\//.test(ua) }
  const s = /Version\/(\d+).*Safari/.exec(ua)
  return { name: s ? 'Safari' : '未知浏览器', version: Number(s?.[1] ?? 0), chromium: false }
}

export function support(): { mic: boolean; share: boolean; windowAudio: boolean; secure: boolean } {
  const b = browserInfo()
  const share = !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices && platform() !== 'mobile'
  return { secure: isSecureContext, mic: !!navigator.mediaDevices?.getUserMedia, share, windowAudio: share && b.chromium && b.version >= 141 }
}

export function soundSwitch(source: Source): string {
  if (browserInfo().name === 'Edge') return { app: '打开下方的「同时共享应用音频」开关（默认是关的）', system: '打开下方的「共享时包含系统音频」开关（默认是关的）', tab: '打开下方的声音开关' }[source]
  return `打开下方的「${{ app: '同时分享窗口音频', system: '同时分享系统音频', tab: '同时分享标签页音频' }[source]}」开关`
}

// 只要声音，但每秒 1 帧时 Chrome 常等不到第一帧画面，报“Timeout starting video source”，共享就开不了
const FPS = 5

function shareOptions(source: Source): DisplayMediaStreamOptions {
  const surface = { app: 'window', system: 'monitor', tab: 'browser' }[source]
  const options: object = {
    video: { displaySurface: surface, frameRate: { max: FPS }, width: { max: 320 }, height: { max: 240 } },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
    selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude',
    ...(source === 'app' ? { windowAudio: 'window', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude' } : source === 'system' ? { windowAudio: 'system', systemAudio: 'include', monitorTypeSurfaces: 'include' } : { systemAudio: 'exclude', monitorTypeSurfaces: 'exclude' }),
  }
  return options as DisplayMediaStreamOptions
}

export const stopAll = (s?: MediaStream): void => s?.getTracks().forEach(t => t.stop())

export function describe(s?: MediaStream): TrackInfo | undefined {
  const a = s?.getAudioTracks()[0]
  if (!s || !a) return undefined
  const set = a.getSettings()
  return { label: a.label, surface: s.getVideoTracks()[0]?.getSettings().displaySurface, rate: set.sampleRate, channels: set.channelCount, tracks: s.getAudioTracks().length }
}

export async function share(source: Source): Promise<MediaStream> {
  if (!support().share) throw new CaptureError('unsupported', platform() === 'mobile' ? '手机浏览器不能采集其他应用的声音，可以用麦克风录现场会议。' : '这个浏览器不能采集其他应用的声音，请用新版 Chrome 或 Edge。')
  let s: MediaStream
  try { s = await navigator.mediaDevices.getDisplayMedia(shareOptions(source)) } catch (e) {
    const name = (e as Error).name
    log.bad(e, '共享没有打开')
    if (name === 'NotAllowedError') throw new CaptureError('cancelled', '没有选择要采集的声音。' + (platform() === 'mac' ? '如果系统提示没有权限，请在「系统设置 › 隐私与安全性 › 录屏与系统录音」里允许浏览器。' : ''))
    if (name === 'NotReadableError') throw new CaptureError('other', '系统没有让浏览器取得声音。请重启浏览器后再试；公司电脑可能有管理策略限制。')
    throw new CaptureError('other', `浏览器没有开始共享，请再试一次。（${(e as Error).message}）`)
  }
  const surface = s.getVideoTracks()[0]?.getSettings().displaySurface
  if (source !== 'system' && surface === 'monitor') { stopAll(s); throw new CaptureError('widened', '你选了整个屏幕，会录到电脑上所有的声音。请重新选择单个窗口；确实要录全部声音时，请改选「整个系统的声音」。') }
  const a = s.getAudioTracks()[0]
  if (!a) {
    stopAll(s)
    const old = source === 'app' && !support().windowAudio
    const how = { app: old ? '这个浏览器版本还不能单独采集应用窗口的声音，请升级 Chrome 或 Edge 到 141 以上，或改选「整个系统的声音」。' : `请重新选择，在浏览器弹出的分享窗口里选中会议软件的窗口，并${soundSwitch('app')}。Windows 需要 Windows 11，macOS 需要 14.2 以上；不满足时可以改选「整个系统的声音」。`, system: `请重新选择整个屏幕，并${soundSwitch('system')}。`, tab: `请重新选择标签页，并${soundSwitch('tab')}。` }[source]
    throw new CaptureError('silent-source', '共享里没有声音。' + how)
  }
  for (const v of s.getVideoTracks()) v.enabled = false
  return s
}

export interface MicOptions { deviceId?: string; echo: boolean; noise: boolean; gain: boolean }

export async function openMic(o: MicOptions): Promise<MediaStream> {
  if (!support().mic) throw new CaptureError('unsupported', isSecureContext ? '这个浏览器不能使用麦克风。' : '当前网址不能使用麦克风，请换用 https:// 开头的网址打开。')
  const get = (deviceId?: string) => navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: o.echo, noiseSuppression: o.noise, autoGainControl: o.gain } })
  try { return await get(o.deviceId) } catch (e) {
    const name = (e as Error).name
    if (o.deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) return openMic({ ...o, deviceId: undefined })
    log.bad(e, '麦克风没有打开')
    if (name === 'NotAllowedError') throw new CaptureError('denied', '浏览器没有麦克风权限。请点地址栏左侧的图标，把麦克风改成「允许」，再试一次。')
    if (name === 'NotFoundError') throw new CaptureError('missing', '没有找到麦克风。请接上麦克风后再试。')
    if (name === 'NotReadableError') throw new CaptureError('other', '麦克风被其他程序占用，或系统不允许浏览器使用。')
    throw new CaptureError('other', `麦克风打不开：${(e as Error).message}`)
  }
}

export const microphones = async (): Promise<MediaDeviceInfo[]> => (await navigator.mediaDevices?.enumerateDevices() ?? []).filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications')

export class Capture {
  private ctx: AudioContext
  private node!: AudioWorkletNode
  private inputs: { stream?: MediaStream; node?: MediaStreamAudioSourceNode }[] = [{}, {}]
  onBlock?: (b: Block) => void
  onEnded?: (which: 'mic' | 'remote') => void

  private constructor(ctx: AudioContext) { this.ctx = ctx }

  static async create(): Promise<Capture> {
    const ctx = new AudioContext({ latencyHint: 'playback' })
    const c = new Capture(ctx)
    try {
      await ctx.audioWorklet.addModule(workletUrl)
      c.node = new AudioWorkletNode(ctx, 'cicada-capture', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] })
      const mute = ctx.createGain()
      mute.gain.value = 0
      c.node.connect(mute).connect(ctx.destination)
      c.node.port.onmessage = (ev: MessageEvent<Block>) => c.onBlock?.(ev.data)
      if (ctx.state === 'suspended') await ctx.resume()
      ctx.onstatechange = () => { if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') void ctx.resume().catch(() => {}) }
    } catch (e) { void ctx.close(); throw e }
    return c
  }

  get rate(): number { return this.ctx.sampleRate }
  stream(which: 'mic' | 'remote'): MediaStream | undefined { return this.inputs[which === 'mic' ? 0 : 1].stream }

  attach(which: 'mic' | 'remote', stream: MediaStream): void {
    this.detach(which)
    const k = which === 'mic' ? 0 : 1
    const node = this.ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
    node.connect(this.node, 0, k)
    this.inputs[k] = { stream, node }
    for (const t of stream.getTracks()) t.addEventListener('ended', () => { if (this.inputs[k].stream === stream) { this.detach(which); this.onEnded?.(which) } })
  }

  detach(which: 'mic' | 'remote'): void {
    const k = which === 'mic' ? 0 : 1
    const { stream, node } = this.inputs[k]
    this.inputs[k] = {}
    node?.disconnect()
    stopAll(stream)
  }

  mute(which: 'mic' | 'remote', on: boolean): void { this.stream(which)?.getAudioTracks().forEach(t => { t.enabled = !on }) }

  async resume(): Promise<void> { if (this.ctx.state !== 'closed') await this.ctx.resume() }

  // 换一套采集时，把还开着的麦克风和共享交出去，不用再请人授权一次
  leave(): { mic?: MediaStream; remote?: MediaStream } {
    const [mic, remote] = this.inputs.map(i => i.stream)
    for (const i of this.inputs) i.node?.disconnect()
    this.inputs = [{}, {}]
    this.onBlock = undefined
    void this.ctx.close().catch(() => {})
    return { mic, remote }
  }

  async stop(): Promise<void> {
    this.detach('mic')
    this.detach('remote')
    this.onBlock = undefined
    if (this.ctx.state !== 'closed') await this.ctx.close()
  }
}

export function level(pcm: Float32Array): number {
  let s = 0
  for (const v of pcm) s += v * v
  return Math.sqrt(s / Math.max(1, pcm.length))
}
export const meter = (rms: number): number => Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-7) + 60) / 50))
export const AUDIBLE = 0.003
