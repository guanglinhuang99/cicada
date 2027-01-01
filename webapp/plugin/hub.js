// 喵记（site.js）和会议网页（link.js）之间的中转。状态放在 storage.session：后台会被浏览器随时停掉再叫醒
let line = Promise.resolve()
const state = chrome.storage.session.get().then(s => ({ on: undefined, sites: [], mics: {}, ...s }))
const turn = f => { line = line.then(async () => { const s = await state; await f(s) }).catch(e => console.warn(e)) }
const save = s => chrome.storage.session.set({ on: s.on ?? null, sites: s.sites, mics: s.mics })
const send = (tab, m, frameId) => chrome.tabs.sendMessage(tab, m, frameId === undefined ? {} : { frameId }).catch(() => {})
const frames = s => Object.keys(s.mics).map(k => k.split(':').map(Number))

function tell(s) {
  const all = Object.values(s.mics)
  const mic = all.includes('using') ? 'using' : all.includes('locked') ? 'locked' : 'idle'
  for (const tab of s.sites) void send(tab, { type: 'mic', mic })
}
const interpret = s => { for (const [tab, frame] of frames(s)) void send(tab, { type: 'on', on: s.on != null }, frame) }

chrome.runtime.onMessage.addListener((m, sender) => {
  const tab = sender.tab?.id
  if (tab === undefined) return
  const frame = `${tab}:${sender.frameId}`
  turn(async s => {
    if (m.type === 'pcm') { if (s.on === tab) for (const [t, f] of frames(s)) void send(t, m, f); return }
    if (m.type === 'hello') { if (!s.sites.includes(tab)) s.sites.push(tab); tell(s) }
    else if (m.type === 'on') { if (m.on ? s.on === tab : s.on !== tab) return; s.on = m.on ? tab : undefined; interpret(s) }
    else if (m.type === 'mic') {
      if (m.mic === 'none') delete s.mics[frame]
      else { s.mics[frame] = m.mic; void send(tab, { type: 'on', on: s.on != null }, sender.frameId) }
      tell(s)
    }
    await save(s)
  })
})

chrome.tabs.onRemoved.addListener(tab => turn(async s => {
  s.sites = s.sites.filter(t => t !== tab)
  for (const k of Object.keys(s.mics)) if (k.startsWith(`${tab}:`)) delete s.mics[k]
  if (s.on === tab) { s.on = undefined; interpret(s) }
  tell(s)
  await save(s)
}))

// 装好之前就开着的网页也要能用，不用刷新
chrome.runtime.onInstalled.addListener(async () => {
  for (const c of chrome.runtime.getManifest().content_scripts)
    for (const t of await chrome.tabs.query({ url: c.matches }))
      await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: !!c.all_frames }, files: c.js, world: c.world ?? 'ISOLATED' }).catch(() => {})
})
