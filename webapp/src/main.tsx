import { createRoot } from 'react-dom/client'
import { app } from './app/app.ts'
import { App, Guard } from './ui/App.tsx'
import './ui/style.css'

async function offline(): Promise<boolean> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return false
  const first = !navigator.serviceWorker.controller
  const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
  const held = await navigator.locks.query()
  if (reg.waiting && !first && !held.held?.some(l => l.name?.startsWith('cicada-'))) {
    const moved = new Promise<void>(ok => navigator.serviceWorker.addEventListener('controllerchange', () => ok(), { once: true }))
    reg.waiting.postMessage('update')
    await Promise.race([moved, new Promise(ok => setTimeout(ok, 3000))])
    if (!sessionStorage.updated) { sessionStorage.updated = '1'; location.reload(); return true }
  }
  if (!self.crossOriginIsolated && !sessionStorage.isolated) {
    void navigator.serviceWorker.ready.then(() => {
      const go = () => { if (!app.live && !app.jobs.size && !app.selected && !document.querySelector('input:focus,textarea:focus')) { sessionStorage.isolated = '1'; location.reload() } }
      if (navigator.serviceWorker.controller) go()
      else navigator.serviceWorker.addEventListener('controllerchange', go, { once: true })
    })
  }
  return false
}

createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)
void (async () => { if (await offline().catch(() => false)) return; await app.start() })()
if (navigator.webdriver) (globalThis as Record<string, unknown>).cicada = app
