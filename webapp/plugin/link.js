// 会议网页里的 page.js 用不了插件接口，由这里替它收发
;(() => {
  // 同一个网页里可能再运行一次（刚装好、更新插件），先停掉上一份，不然声音会送两遍
  globalThis.cicadaMic?.abort()
  const { signal } = globalThis.cicadaMic = new AbortController()
  const listen = f => { chrome.runtime.onMessage.addListener(f); signal.addEventListener('abort', () => chrome.runtime.onMessage.removeListener(f)) }
  const tell = m => { if (chrome.runtime?.id) void chrome.runtime.sendMessage(m).catch(() => {}) }
  addEventListener('message', e => { if (e.source === window && e.data?.from === 'cicada-page') tell({ type: 'mic', mic: e.data.mic }) }, { signal })
  addEventListener('pagehide', () => tell({ type: 'mic', mic: 'none' }), { signal })
  listen(m => postMessage({ ...m, to: 'cicada-page' }, '*'))
  postMessage({ to: 'cicada-page', type: 'hello' }, '*')
})()
