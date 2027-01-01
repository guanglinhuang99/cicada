// 虚拟声卡：往它的“扬声器”放声音，会议软件就能从它的“麦克风”听到。Mac 是 BlackHole，Windows 是 VB-CABLE
const NAME = /BlackHole|\bCABLE (?:Input|Output)\b|VB-?Cable/i
export interface Found { id: string; mic: string }
type Device = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>

export const isCable = (label: string): boolean => NAME.test(label)
const plain = (label: string): string => label.replace(/\s*\((?:Virtual|VB-Audio[^)]*)\)$/i, '')

export function findCable(all: Device[]): Found | undefined {
  const named = all.filter(d => d.deviceId !== 'default' && d.deviceId !== 'communications' && isCable(d.label))
  const out = named.find(d => d.kind === 'audiooutput')
  const mic = named.find(d => d.kind === 'audioinput')
  return out && mic && { id: out.deviceId, mic: plain(mic.label) }
}

// 没开同声传译时把平时的麦克风原样传过去，开了就停，只留念的英文
export class Cable {
  readonly found: Found
  private ctx: AudioContext
  private gain: GainNode
  private own?: MediaStreamTrack

  constructor(found: Found) {
    this.found = found
    this.ctx = new AudioContext({ sinkId: found.id, latencyHint: 'interactive' } as AudioContextOptions)
    this.gain = this.ctx.createGain()
    this.gain.connect(this.ctx.destination)
  }

  // 在喵记里关掉录音，不该让会议里也没声音，所以另拿一份
  mic(stream?: MediaStream): void {
    this.own?.stop()
    this.own = stream?.getAudioTracks()[0]?.clone()
    if (!this.own) return
    this.own.enabled = true
    this.ctx.createMediaStreamSource(new MediaStream([this.own])).connect(this.gain)
  }

  quiet(on: boolean): void { this.gain.gain.setTargetAtTime(on ? 0 : 1, this.ctx.currentTime, 0.02) }
  close(): void { this.own?.stop(); void this.ctx.close().catch(() => {}) }
}
