import { createRoot } from 'react-dom/client'
import { app } from './app/app.ts'
import { App, Guard } from './ui/App.tsx'
import './ui/style.css'

const offline = import.meta.env.PROD && 'serviceWorker' in navigator

async function updated(): Promise<boolean> {
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg?.waiting || !navigator.serviceWorker.controller) return false
  const held = await navigator.locks.query()
  if (held.held?.some(l => l.name?.startsWith('cicada-'))) return false
  const moved = new Promise<void>(ok => navigator.serviceWorker.addEventListener('controllerchange', () => ok(), { once: true }))
  reg.waiting.postMessage('update')
  await Promise.race([moved, new Promise(ok => setTimeout(ok, 3000))])
  if (sessionStorage.updated) return false
  sessionStorage.updated = '1'
  location.reload()
  return true
}

async function install(started: Promise<void>): Promise<void> {
  await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
  if (self.crossOriginIsolated || sessionStorage.isolated) return
  await navigator.serviceWorker.ready
  await started
  const go = () => { if (!app.live && !app.jobs.size && !app.selected && !document.querySelector('input:focus,textarea:focus')) { sessionStorage.isolated = '1'; location.reload() } }
  if (navigator.serviceWorker.controller) go()
  else navigator.serviceWorker.addEventListener('controllerchange', go, { once: true })
}

createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)
void (async () => {
  if (offline && await updated().catch(() => false)) return
  const started = app.start()
  if (offline) void install(started).catch(() => {})
})()
if (navigator.webdriver) (globalThis as Record<string, unknown>).cicada = app
