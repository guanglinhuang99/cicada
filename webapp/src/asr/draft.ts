import type { AsrEvent, Word } from './types.ts'

const SHOWN = 120

export class Draft {
  private said: Word[] = []
  private tail: Word[] = []
  until: number

  constructor(until: number) { this.until = until }

  add(events: AsrEvent[]): void {
    for (const e of events) {
      if (e.type === 'commit') this.said = this.fresh([...this.said, ...e.words]).slice(-SHOWN)
      else if (e.type === 'partial') this.tail = e.words
    }
  }

  settle(until: number): void { this.until = Math.max(this.until, until); this.said = this.fresh(this.said) }
  get words(): Word[] { return this.fresh([...this.said, ...this.tail]).slice(-SHOWN) }

  private fresh(ws: Word[]): Word[] { return ws.filter(w => (w.start + w.end) / 2 > this.until) }
}
