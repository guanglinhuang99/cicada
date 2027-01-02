import { log } from '../core/log.ts'
import type { App } from './app.ts'
import { Mouth, type Order } from '../audio/speech.ts'
import { Spoken, wayOf, type Way, type Ways } from '../core/interpret.ts'
import type { Heard } from '../core/echo.ts'
import type { Line } from '../core/models.ts'
import { Cable, findCable, type Found } from './cable.ts'
import { Plugin } from './plugin.ts'
import { SITE } from './site.ts'
import { channel, VOICE_PAGE, type FromPage, type ToPage } from './voicepage.ts'

const LATE = 30
const MOST = 6
// 这个声音本来就念得慢（英文每分钟约 135 词），先提到平常说话的快慢，落后了再快一点
const speedFor = (late: number): number => (late < 4 ? 1.2 : late < 6 ? 1.35 : 1.5)

// 对方要听的英文由单独的声音页念，共享那一页时不会露出会议记录；给我听的中文在本页念。
// 装了喵记麦克风插件、会议又在用它时，英文直接送进会议，不用共享声音页；
// 会议软件不在浏览器里时，装了虚拟声卡也一样
export class Interpreter {
  on: Ways = { out: false, in: false }
  page: 'closed' | 'locked' | 'open' = 'closed'
  lag: Partial<Record<Way, number>> = {}
  problem = ''
  readonly plugin: Plugin
  cable?: Found
  private app: App
  private moved: () => void
  private mic: () => MediaStream | undefined
  private wire?: Cable
  private id: string
  private now: () => number
  private spoken = new Spoken()
  private line = channel()
  private tab?: Window | null
  private mouths: Partial<Record<Way, Mouth>> = {}
  private todo: Record<Way, { id: string; end: number }[]> = { out: [], in: [] }
  private busy: Record<Way, string | undefined> = { out: undefined, in: undefined }
  private saying = new Map<string, { way: Way; end: number; text: string }>()
  private ended = false

  constructor(app: App, id: string, now: () => number, moved: () => void, mic: () => MediaStream | undefined) {
    this.app = app; this.id = id; this.now = now; this.moved = moved; this.mic = mic
    navigator.mediaDevices?.addEventListener('devicechange', this.look)
    this.line.onmessage = (e: MessageEvent<FromPage>) => this.heard(e.data)
    this.post({ type: 'hello' })
    this.plugin = new Plugin(() => { moved(); this.app.changed() })
  }

  get active(): boolean { return this.on.out || this.on.in }
  get piped(): boolean { return this.plugin.mic === 'using' }
  // 念的声音会不会从这台电脑放出来
  get aloud(): boolean { return this.on.in || (this.on.out && this.route === 'page') }
  // 英文从哪里送给对方
  get route(): 'plugin' | 'page' | 'cable' | undefined { return this.piped ? 'plugin' : this.page !== 'closed' ? 'page' : this.cable ? 'cable' : undefined }

  look = async (): Promise<void> => {
    const found = findCable(await navigator.mediaDevices.enumerateDevices())
    if (this.ended || found?.id === this.cable?.id) return
    this.cable = found
    this.rewire()
    if (this.on.out) this.voice()
    this.app.changed()
  }

  // 用过一次虚拟声卡后，每场会都先把平时的麦克风传过去，会议软件里就不用来回换
  private rewire(): void {
    this.wire?.close()
    this.wire = this.cable && this.app.settings.cable ? new Cable(this.cable) : undefined
    this.wire?.quiet(this.on.out)
    this.carry()
  }
  carry(): void { this.wire?.mic(this.mic()) }
  private voice(): void { this.mouths.out?.close(); this.mouths.out = new Mouth(this.cable?.id) }
  private post(m: ToPage): void { this.line.postMessage(m) }

  private heard(m: FromPage): void {
    if (m.type === 'here') this.page = m.locked ? 'locked' : 'open'
    else if (m.type === 'gone') { this.page = 'closed'; this.free('out') }
    else if (m.type === 'soon') this.next(m.id)
    else if (m.type === 'began') this.began(m.id)
    else this.finished(m.id, m.problem)
    if (m.type === 'here' || m.type === 'gone') this.moved()
    this.app.changed()
  }

  set(way: Way, on: boolean): void {
    this.on = { ...this.on, [way]: on }
    this.problem = ''
    if (way === 'out') this.plugin.turn(on)
    if (way === 'out' && on && !this.route && this.plugin.mic === 'none') this.openPage()
    if (way === 'out' && on && this.route === 'cable' && !this.wire) { this.app.set({ cable: true }); this.rewire() }
    if (way === 'out') this.wire?.quiet(on)
    if (way === 'out' && on) this.voice()
    else if (on) this.mouths[way] = new Mouth()
    else { this.mouths[way]?.close(); delete this.mouths[way]; this.free(way) }
    this.app.changed()
  }

  openPage(): void {
    this.tab = window.open(`${location.pathname}${VOICE_PAGE}`, 'cicada-voice')
    if (!this.tab) this.problem = '浏览器拦住了新页面，请在地址栏里允许弹出窗口，再点一次。'
    this.app.changed()
  }

  echo(p: Heard): boolean { return this.spoken.echo(p) }

  take(l: Line, end: number): boolean {
    const way = wayOf(l, this.on)
    if (!way) return false
    this.todo[way].push({ id: l.id, end })
    void this.go(way)
    return true
  }

  // 一段还在念时，后面说的先攒着，念得差不多了合在一起译，句子更完整，也不会越落越远
  private async go(way: Way): Promise<void> {
    if (this.busy[way] || this.ended || !this.todo[way].length) return
    const batch = this.todo[way].splice(0, MOST)
    const [{ id, end }] = batch
    this.busy[way] = id
    try {
      const text = await this.app.interpret(this.id, batch.map(b => b.id), way)
      if (text && this.say(way, id, text, end)) return
    } catch (e) { log.bad(e, '同声传译'); this.problem = (e as Error).message }
    this.next(id)
    this.app.changed()
  }

  private next(id: string): void {
    for (const way of ['out', 'in'] as const) if (this.busy[way] === id) this.free(way)
  }
  private free(way: Way): void { this.busy[way] = undefined; void this.go(way) }

  private say(way: Way, id: string, text: string, end: number): boolean {
    if (this.ended || !this.on[way] || (way === 'out' && (!this.route || (this.route === 'page' && this.page !== 'open')))) return false
    const late = this.now() - end
    if (late > LATE) { this.problem = '翻译太慢，有一句没有念。'; log.bad(this.problem, '同声传译'); return false }
    const order: Order = { text, lang: way === 'out' ? 'en' : 'zh', tone: this.app.settings.tone, speed: speedFor(late) }
    this.saying.set(id, { way, end, text })
    if (way === 'out' && this.route === 'page') this.post({ type: 'say', id, config: SITE.tts, order })
    else void this.mouths[way]?.say(SITE.tts, order, { pipe: way === 'out' && this.piped ? (pcm, rate) => this.plugin.send(pcm, rate) : undefined, began: () => this.began(id), soon: () => this.next(id) }).then(() => this.finished(id), e => this.finished(id, (e as Error).message))
    return true
  }

  private began(id: string): void {
    const w = this.saying.get(id)
    if (!w) return
    this.lag[w.way] = Math.max(0, this.now() - w.end)
    this.problem = ''
    this.spoken.began(id, w.text, this.now())
    this.app.changed()
  }

  private finished(id: string, problem?: string): void {
    this.saying.delete(id)
    this.spoken.ended(id, this.now())
    this.next(id)
    if (problem && !this.ended) { log.bad(problem, '朗读'); this.problem = problem }
    this.app.changed()
  }

  stop(): void {
    this.ended = true
    navigator.mediaDevices?.removeEventListener('devicechange', this.look)
    if (this.wire) this.app.say(`请把会议软件的麦克风从“${this.cable?.mic}”换回平时的，不然对方听不到你`)
    this.wire?.close()
    for (const m of Object.values(this.mouths)) m.close()
    this.plugin.close()
    this.post({ type: 'bye' })
    this.line.close()
  }
}
