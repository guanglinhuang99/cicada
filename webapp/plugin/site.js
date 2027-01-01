// 在喵记的网页里：把念出来的英文和开关交给 hub，把会议那边的状态告诉喵记
;(() => {
  // 同一个网页里可能再运行一次（刚装好、更新插件），先停掉上一份，不然声音会送两遍
  globalThis.cicadaMic?.abort()
  const { signal } = globalThis.cicadaMic = new AbortController()
  const listen = f => { chrome.runtime.onMessage.addListener(f); signal.addEventListener('abort', () => chrome.runtime.onMessage.removeListener(f)) }
  const say = m => postMessage({ from: 'cicada-mic', ...m }, location.origin)
  const tell = m => { if (chrome.runtime?.id) void chrome.runtime.sendMessage(m).catch(() => {}) }

  function base64(pcm) {
    const b = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    let s = ''
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
    return btoa(s)
  }

  addEventListener('message', e => {
    if (e.source !== window || e.data?.to !== 'cicada-mic') return
    const { type, on, pcm, rate } = e.data
    if (type === 'hello') tell({ type })
    else if (type === 'on') tell({ type, on })
    else if (type === 'pcm') tell({ type, pcm: base64(pcm), rate })
  }, { signal })
  addEventListener('pagehide', () => tell({ type: 'on', on: false }), { signal })
  listen(m => { if (m.type === 'mic') say(m) })
  tell({ type: 'on', on: false })
  tell({ type: 'hello' })
  say({ type: 'here' })
})()
