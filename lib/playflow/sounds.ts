let sharedCtx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!sharedCtx) {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (AudioCtor) sharedCtx = new AudioCtor()
  }
  if (sharedCtx && sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {})
  }
  return sharedCtx
}

function beep(freq: number, durationMs: number, type: OscillatorType = 'sine', gainVal = 0.08) {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, ctx.currentTime)
    gain.gain.setValueAtTime(gainVal, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationMs / 1000)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + durationMs / 1000)
  } catch {
    // ignore audio context errors
  }
}

export const playFlowSounds = {
  dice: (enabled: boolean) => {
    if (!enabled) return
    beep(360, 50, 'triangle', 0.07)
    setTimeout(() => beep(480, 60, 'triangle', 0.07), 55)
  },
  move: (enabled: boolean) => {
    if (!enabled) return
    beep(540, 75, 'sine', 0.07)
  },
  capture: (enabled: boolean) => {
    if (!enabled) return
    beep(620, 80, 'sawtooth', 0.08)
    setTimeout(() => beep(280, 140, 'sawtooth', 0.08), 85)
  },
  home: (enabled: boolean) => {
    if (!enabled) return
    beep(523, 90, 'sine', 0.08)
    setTimeout(() => beep(659, 90, 'sine', 0.08), 90)
    setTimeout(() => beep(784, 150, 'sine', 0.08), 180)
  },
  win: (enabled: boolean) => {
    if (!enabled) return
    ;[523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => beep(f, 160, 'triangle', 0.09), i * 110)
    })
  },
  notify: (enabled: boolean) => {
    if (!enabled) return
    beep(660, 90, 'sine', 0.06)
  },
}
