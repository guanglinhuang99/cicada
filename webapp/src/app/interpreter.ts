import type { App } from './app.ts'
import { Mouth, type Order } from '../audio/speech.ts'
import { Spoken, wayOf, type Way, type Ways } from '../core/interpret.ts'
import type { Heard } from '../core/echo.ts'
import type { Line } from '../core/models.ts'
import { SITE } from './site.ts'
import { channel, VOICE_PAGE, type FromPage, type ToPage } from './voicepage.ts'

const LATE = 30
const MOST = 6
// 这个声音本来就念得慢（英文每分钟约 135 词），先提到平常说话的快慢，落后了再快一点
const speedFor = (late: number): number => (late < 4 ? 1.2 : late < 6 ? 1.35 : 1.5)

// 对方要听的英文由单独的声音页念，共享那一页时不会露出会议记录；给我听的中文在本页念
export class Interpreter {
  on: Ways = { out: false, in: false }
  page: 'closed' | 'locked' | 'open' = 'closed'
  lag: Partial<Record<Way, number>> = {}
  problem = ''
  private app: App
  private id: string
  private now: () => number
  private spoken = new Spoken()
  private line = channel()
  private tab?: Window | null
  private mouth?: Mouth
  private todo: Record<Way, { id: string; end: number }[]> = { out: [], in: [] }
  private busy: Record<Way, string | undefined> = { out: undefined, in: undefined }
  private saying = new Map<string, { way: Way; end: number; text: string }>()
  private ended = false

  constructor(app: App, id: string, now: () => number) {
    this.app = app; this.id = id; this.now = now
    this.line.onmessage = (e: MessageEvent<FromPage>) => this.heard(e.data)
    this.post({ type: 'hello' })
  }

  get active(): boolean { return this.on.out || this.on.in }
  private post(m: ToPage): void { this.line.postMessage(m) }

  private heard(m: FromPage): void {
    if (m.type === 'here') this.page = m.locked ? 'locked' : 'open'
    else if (m.type === 'gone') { this.page = 'closed'; this.free('out') }
    else if (m.type === 'soon') this.next(m.id)
    else if (m.type === 'began') this.began(m.id)
    else this.finished(m.id, m.problem)
    this.app.changed()
  }

  set(way: Way, on: boolean): void {
    this.on = { ...this.on, [way]: on }
    this.problem = ''
    if (way === 'out' && on && this.page === 'closed') this.openPage()
    if (way === 'in') { if (on) this.mouth = new Mouth(); else { this.mouth?.close(); this.mouth = undefined; this.free('in') } }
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
    } catch (e) { this.problem = (e as Error).message }
    this.next(id)
    this.app.changed()
  }

  private next(id: string): void {
    for (const way of ['out', 'in'] as const) if (this.busy[way] === id) this.free(way)
  }
  private free(way: Way): void { this.busy[way] = undefined; void this.go(way) }

  private say(way: Way, id: string, text: string, end: number): boolean {
    if (this.ended || !this.on[way] || (way === 'out' && this.page !== 'open')) return false
    const late = this.now() - end
    if (late > LATE) { this.problem = '翻译太慢，有一句没有念。'; return false }
    const order: Order = { text, lang: way === 'out' ? 'en' : 'zh', tone: this.app.settings.tone, speed: speedFor(late) }
    this.saying.set(id, { way, end, text })
    if (way === 'out') this.post({ type: 'say', id, config: SITE.tts, order })
    else void this.mouth?.say(SITE.tts, order, { began: () => this.began(id), soon: () => this.next(id) }).then(() => this.finished(id), e => this.finished(id, (e as Error).message))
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
    if (problem && !this.ended) this.problem = problem
    this.app.changed()
  }

  stop(): void {
    this.ended = true
    this.mouth?.close()
    this.post({ type: 'bye' })
    this.line.close()
  }
}
