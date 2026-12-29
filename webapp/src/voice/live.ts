import { assign, dot, MIXED, type Diarized, type Win } from './cluster.ts'
import { Turns } from './turns.ts'

const FIRST = 3
const AGAIN = 6
const SHARE = 0.05
const STRANGE = 0.36
const STRANGE_SECONDS = 2
const RECENT = 30

export class LiveVoices {
  wins: Win[] = []
  turns: Turns
  private centroids: Float32Array[] = []
  private ids = new Map<number, number>()
  private fresh = 0
  private strange = 0
  private total = 0

  constructor(turns = new Turns()) { this.turns = turns }

  add(wins: Win[]): void {
    for (const w of wins) {
      let i = this.wins.length
      while (i > 0 && this.wins[i - 1].start > w.start) i--
      this.wins.splice(i, 0, w)
      const seconds = w.end - w.start
      this.fresh += seconds
      this.total += seconds
      if (this.centroids.length && this.turns.mixed(w.start, w.end) < MIXED && Math.max(...this.centroids.map(c => dot(c, w.v))) < STRANGE) this.strange += seconds
    }
  }

  get due(): boolean { return this.total >= FIRST && (!this.centroids.length || this.strange >= STRANGE_SECONDS || this.fresh >= Math.max(AGAIN, this.total * SHARE)) }

  begin(): void { this.fresh = 0; this.strange = 0 }
  settle(d: Diarized, ids: Map<number, number>): void { this.centroids = d.centroids; this.ids = ids }
  merge(from: number, into: number): void { for (const [k, v] of this.ids) if (v === from) this.ids.set(k, into) }

  at(since: number): (t: number) => number | undefined {
    let i = this.wins.length
    while (i > 0 && this.wins[i - 1].end > since - RECENT) i--
    const { at } = assign(this.wins.slice(i), this.centroids, this.turns)
    return t => { const k = at(t); return k === undefined ? undefined : this.ids.get(k) }
  }
}
