import { createRoot } from 'react-dom/client'
import { app } from './app/app.ts'
import { App, Guard } from './ui/App.tsx'
import { VoicePage } from './ui/VoicePage.tsx'
import { VOICE_PAGE } from './app/voicepage.ts'
import { watchMemory } from './app/memory.ts'
import { log } from './core/log.ts'
import './ui/style.css'

addEventListener('error', e => { if (e.error || e.message) log.bad(e.error ?? e.message, '页面出错') })
addEventListener('unhandledrejection', e => log.bad(e.reason, '页面出错'))

const offline = import.meta.env.PROD && 'serviceWorker' in navigator

async function updated(): Promise<boolean> {
  const reg = await Promise.race([navigator.serviceWorker.getRegistration(), new Promise<undefined>(ok => setTimeout(ok, 1000))])
  if (!reg?.waiting || !navigator.serviceWorker.controller) return false
  const held = await navigator.locks.query()
  if (held.held?.some(l => l.name?.startsWith('cicada-'))) return false
  const moved = new Promise<void>(ok => navigator.serviceWorker.addEventListener('controllerchange', () => ok(), { once: true }))
  reg.waiting.postMessage('update')
  await Promise.race([moved, new Promise(ok => setTimeout(ok, 3000))])
  if (Date.now() - Number(sessionStorage.updated ?? 0) < 10000) return false
  sessionStorage.updated = String(Date.now())
  location.reload()
  return true
}

const idle = (): boolean => !app.live && !app.jobs.size && !app.translatingCount && !app.selected && !document.querySelector('input:focus,textarea:focus,dialog[open]')

async function install(): Promise<void> {
  const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
  const renew = () => { if (reg.waiting && idle() && (performance.now() < 60000 || document.hidden)) void updated().catch(() => {}) }
  const watch = () => reg.installing?.addEventListener('statechange', renew)
  watch()
  reg.addEventListener('updatefound', watch)
  document.addEventListener('visibilitychange', () => { if (document.hidden) renew(); else void reg.update().catch(() => {}) })
  if (self.crossOriginIsolated || sessionStorage.isolated) return
  await navigator.serviceWorker.ready
  const go = () => { if (idle()) { sessionStorage.isolated = '1'; location.reload() } }
  if (navigator.serviceWorker.controller) go()
  else navigator.serviceWorker.addEventListener('controllerchange', go, { once: true })
}

const voice = location.hash === VOICE_PAGE
createRoot(document.getElementById('root')!).render(<Guard>{voice ? <VoicePage /> : <App />}</Guard>)
if (!voice) void (async () => {
  if (offline && await updated().catch(() => false)) return
  await app.start()
  watchMemory(() => !!app.live || app.jobs.size > 0)
  if (offline) void install().catch(() => {})
})()
if (navigator.webdriver) (globalThis as Record<string, unknown>).cicada = app
