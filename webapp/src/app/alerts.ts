import { platform } from '../audio/capture.ts'

export interface Trouble { key: 'stalled' | 'unsaved' | 'share' | 'mic' | 'quiet' | 'failed' | 'away'; text: string }

// 有些问题一会儿就好，过了这么多秒还在才提醒
const AFTER: Partial<Record<Trouble['key'], number>> = { quiet: 30, away: 15 }

export const canAlert = 'Notification' in globalThis && platform() !== 'mobile'
export const permission = (): NotificationPermission => (canAlert ? Notification.permission : 'denied')
export const allowAlerts = async (): Promise<boolean> => canAlert && await Notification.requestPermission() === 'granted'

// 开会时人多半在会议软件里，看不到喵记的页面。每个问题出现一次只提醒一次，好了就收起来
export class Alerts {
  private since = new Map<string, number>()
  private shown = new Map<string, Notification | undefined>()

  update(list: Trouble[], on: boolean, now = Date.now()): void {
    for (const key of [...this.since.keys()]) if (!list.some(t => t.key === key)) { this.since.delete(key); this.shown.get(key)?.close(); this.shown.delete(key) }
    for (const t of list) {
      if (!this.since.has(t.key)) this.since.set(t.key, now)
      if (this.shown.has(t.key) || now - this.since.get(t.key)! < (AFTER[t.key] ?? 0) * 1000) continue
      this.shown.set(t.key, on && permission() === 'granted' && !document.hasFocus() ? this.show(t) : undefined)
    }
  }

  // 提示音会被录进整个系统的声音里，所以不响
  private show(t: Trouble): Notification {
    const n = new Notification('喵记', { body: t.text, tag: `miuji-${t.key}`, icon: './icon-192.png', silent: true, requireInteraction: true })
    n.onclick = () => { window.focus(); n.close() }
    return n
  }

  stop(): void { this.update([], false) }
}
