// 在会议网页里：麦克风列表里多一个“喵记麦克风”。平时把真麦克风原样传过去，同声传译时换成喵记念的英文
(() => {
  const ID = 'c1cada0000000000000000000000000000000000000000000000000000000001'
  const GROUP = 'c1cada0000000000000000000000000000000000000000000000000000000002'
  const NAME = '喵记麦克风'
  const LEAD = 0.05
  const md = navigator.mediaDevices
  if (!md || window.cicadaMic) return
  Object.defineProperty(window, 'cicadaMic', { value: true })
  const proto = MediaDevices.prototype
  const real = { get: proto.getUserMedia, list: proto.enumerateDevices }

  let ctx, voice, at = 0, on = false, last
  const mics = new Set()

  const report = () => postMessage({ from: 'cicada-page', mic: !mics.size ? 'none' : ctx.state === 'running' ? 'using' : 'locked' }, '*')
  const swap = () => { for (const { mine } of mics) mine.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.02); voice?.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.02) }
  const wake = () => { if (ctx && ctx.state !== 'running') void ctx.resume() }
  for (const k of ['pointerdown', 'keydown']) addEventListener(k, wake, true)

  function start() {
    if (ctx) return
    ctx = new AudioContext({ sinkId: { type: 'none' } })
    voice = ctx.createGain()
    voice.gain.value = on ? 1 : 0
    ctx.onstatechange = report
  }

  addEventListener('message', e => {
    const m = e.data
    if (e.source !== window || m?.to !== 'cicada-page') return
    if (m.type === 'hello') { if (mics.size) report() }
    else if (m.type === 'on') { on = m.on; swap() }
    else if (m.type === 'pcm' && ctx?.state === 'running' && mics.size) {
      const b = Uint8Array.from(atob(m.pcm), c => c.charCodeAt(0))
      const pcm = Float32Array.from(new Int16Array(b.buffer), x => x / 32768)
      const buffer = ctx.createBuffer(1, pcm.length, m.rate)
      buffer.copyToChannel(pcm, 0)
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.connect(voice)
      at = Math.max(at, ctx.currentTime + LEAD)
      node.start(at)
      at += buffer.duration
    }
  })

  function dress(track, below, mine, asked) {
    const held = { track, mine }
    const own = (k, v) => Object.defineProperty(track, k, { configurable: true, ...v })
    const settings = () => ({ ...below.getSettings(), deviceId: ID, groupId: GROUP })
    const end = () => { if (mics.delete(held)) { if (![...mics].some(x => x.mine === mine)) { below.stop(); mine.disconnect() } report() } }
    const { stop, clone } = track
    own('label', { get: () => NAME })
    own('getSettings', { value: settings })
    own('getCapabilities', { value: () => ({ ...below.getCapabilities(), deviceId: ID, groupId: GROUP }) })
    own('getConstraints', { value: () => asked })
    own('applyConstraints', { value: async c => { const { deviceId: _, ...rest } = c ?? {}; await below.applyConstraints(rest); asked = { ...c } } })
    own('stop', { value: () => { stop.call(track); end() } })
    own('clone', { value: () => dress(clone.call(track), below, mine, asked) })
    below.addEventListener('ended', () => { stop.call(track); end(); track.dispatchEvent(new Event('ended')) })
    mics.add(held)
    return track
  }

  const ids = d => (d == null ? [] : typeof d === 'string' ? [d] : Array.isArray(d) ? d : [d.exact, d.ideal].flat().filter(Boolean))
  const wanted = a => (a && typeof a === 'object' ? [...ids(a.deviceId), a.mandatory?.sourceId, ...(a.optional ?? []).map(o => o.sourceId)] : [])

  async function get(c) {
    const audio = c?.audio
    if (!wanted(audio).includes(ID)) {
      const s = await real.get.call(this, c)
      last = s.getAudioTracks()[0]?.getSettings().deviceId ?? last
      return s
    }
    const { deviceId: _, groupId: __, mandatory, optional, ...rest } = audio
    const plain = mandatory || optional ? { mandatory: { ...mandatory, sourceId: undefined }, optional: (optional ?? []).filter(o => !o.sourceId) } : rest
    if (plain.mandatory) delete plain.mandatory.sourceId
    else if (last) plain.deviceId = { ideal: last }
    const s = await real.get.call(this, { ...c, audio: plain })
    start()
    wake()
    const [below] = s.getAudioTracks()
    const out = ctx.createMediaStreamDestination()
    const mine = ctx.createGain()
    mine.gain.value = on ? 0 : 1
    ctx.createMediaStreamSource(new MediaStream([below])).connect(mine).connect(out)
    voice.connect(out)
    const track = dress(out.stream.getAudioTracks()[0], below, mine, audio)
    report()
    return new MediaStream([track, ...s.getVideoTracks()])
  }

  async function list() {
    const all = await real.list.call(this)
    const inputs = all.filter(d => d.kind === 'audioinput')
    // 还没允许用麦克风时，浏览器不给名字，这时也不加，免得网页以为已经允许了
    if (!inputs.some(d => d.label)) return all
    const info = { deviceId: ID, groupId: GROUP, kind: 'audioinput', label: NAME }
    const mic = Object.create(InputDeviceInfo.prototype, Object.fromEntries([...Object.entries(info), ['toJSON', () => info], ['getCapabilities', () => ({ deviceId: ID, groupId: GROUP })]].map(([k, value]) => [k, { value, enumerable: true }])))
    return [...all.slice(0, all.lastIndexOf(inputs.at(-1)) + 1), mic, ...all.slice(all.lastIndexOf(inputs.at(-1)) + 1)]
  }

  const put = (o, k, value) => Object.defineProperty(o, k, { configurable: true, enumerable: true, writable: true, value })
  put(proto, 'getUserMedia', function getUserMedia(c) { return get.call(this, c) })
  put(proto, 'enumerateDevices', function enumerateDevices() { return list.call(this) })
  const old = Navigator.prototype.webkitGetUserMedia
  if (old) put(Navigator.prototype, 'webkitGetUserMedia', function webkitGetUserMedia(c, ok, bad) { if (wanted(c?.audio).includes(ID)) get.call(md, c).then(ok, bad); else old.call(this, c, ok, bad) })
  md.dispatchEvent(new Event('devicechange'))
})()
