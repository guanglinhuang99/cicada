import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny'
import { RATE, Resampler } from './resample.ts'

const WHOLE_LIMIT = 300e6

export async function decode(file: Blob, onPcm: (pcm: Float32Array<ArrayBuffer>, done: number) => Promise<void> | void, signal?: AbortSignal): Promise<void> {
  const stopped = () => { if (signal?.aborted) throw new DOMException('已取消', 'AbortError') }
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => null)
    if (track && await track.canDecode()) {
      const total = await track.computeDuration()
      let re: Resampler | undefined
      let rate = 0
      let heard = 0
      for await (const s of new AudioSampleSink(track).samples()) {
        stopped()
        if (!re || rate !== s.sampleRate) { rate = s.sampleRate; re = new Resampler(rate) }
        const n = s.numberOfFrames
        const mono = new Float32Array(n)
        const plane = new Float32Array(n)
        for (let c = 0; c < s.numberOfChannels; c++) { s.copyTo(plane, { planeIndex: c, format: 'f32-planar' }); for (let i = 0; i < n; i++) mono[i] += plane[i] / s.numberOfChannels }
        s.close()
        heard += n / rate
        const out = re.push(mono)
        if (out.length) await onPcm(out, total ? Math.min(1, heard / total) : 0)
      }
      if (re) await onPcm(re.flush(), 1)
      if (heard) return
    }
  } finally { input.dispose() }
  if (file.size > WHOLE_LIMIT) throw new Error('这个文件的格式浏览器打不开。请先转成 M4A、MP3 或 WAV 再导入。')
  let audio: AudioBuffer
  try { audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer()) } catch { throw new Error('这个文件里没有可以识别的声音，或格式浏览器打不开。支持 WAV、MP3、M4A、AAC、WebM、OGG。') }
  const step = RATE * 10
  for (let at = 0; at < audio.length; at += step) {
    stopped()
    const n = Math.min(step, audio.length - at)
    const mono = new Float32Array(n)
    for (let c = 0; c < audio.numberOfChannels; c++) { const d = audio.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[at + i] / audio.numberOfChannels }
    await onPcm(mono, (at + n) / audio.length)
  }
}
