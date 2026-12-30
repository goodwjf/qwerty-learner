/* 本地 WASM TTS —— 英文发音统一走这里，替代有道 dictvoice / 系统语音。
 * 美音：Paradee v3 Aria（public/local-tts/local-tts.mjs + paradee/）
 * 英音：Bryony（public/local-tts/pv/ + voices/bryony-*.pdn.gz）
 * 资源均来自 website-downloader 项目（Apache-2.0，见 public/local-tts/ 下 LICENSES）。
 * 纯浏览器内合成，不联网；合成结果按 声音+文本 缓存，失败时回退到传入的音频地址（有道）。
 */

type LocalTtsModule = {
  supported: boolean
  warm: () => Promise<boolean>
  synth: (text: string, opts?: { speed?: number }) => Promise<Float32Array | null>
}

type PvVoice = {
  synth: (text: string, opts?: { speed?: number }) => Promise<Float32Array | null>
}

type PvModule = {
  loadParadee: (opts: {
    model: Uint8Array
    base: string
    lexicon?: string
    espeakUrl?: string
    join?: { gapScale?: number; leadKeepS?: number }
  }) => Promise<PvVoice>
}

export type LocalVoice = 'us' | 'uk'

let modulePromise: Promise<LocalTtsModule | null> | null = null
let pvPromise: Promise<PvVoice | null> | null = null
let ctx: AudioContext | null = null
const audioCache = new Map<string, Float32Array>()
const MAX_CACHE = 200
/** Bryony 的音量补偿（tts.mjs 里 gainDb: 0.1） */
const PV_GAIN = Math.pow(10, 0.1 / 20)

type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | undefined {
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return w.AudioContext || w.webkitAudioContext
}

export function isLocalTtsSupported(): boolean {
  return typeof window !== 'undefined' && !!window.WebAssembly && !!audioContextCtor()
}

function loadModule(): Promise<LocalTtsModule | null> {
  if (!modulePromise) {
    const url = new URL(`${import.meta.env.BASE_URL}local-tts/local-tts.mjs`, document.baseURI).href
    modulePromise = import(/* @vite-ignore */ url)
      .then((mod) => mod as LocalTtsModule)
      .catch(() => {
        modulePromise = null
        return null
      })
  }
  return modulePromise
}

function loadPvVoice(): Promise<PvVoice | null> {
  if (pvPromise) return pvPromise
  pvPromise = (async () => {
    const base = new URL(`${import.meta.env.BASE_URL}local-tts/pv/`, document.baseURI).href
    const mod = (await import(/* @vite-ignore */ new URL('pv.mjs', base).href)) as PvModule
    const voiceUrl = new URL(`${import.meta.env.BASE_URL}local-tts/voices/bryony-78e91f50.pdn`, document.baseURI).href
    const res = await fetch(voiceUrl)
    if (!res.ok) return null
    const ab = await res.arrayBuffer()
    const tts = await mod.loadParadee({
      model: new Uint8Array(ab),
      base,
      lexicon: 'full',
      espeakUrl: './frontend/espeak.mjs',
      join: { gapScale: 0.75, leadKeepS: 0.02 },
    })
    return {
      synth: async (text: string, opts?: { speed?: number }) => {
        const audio = await tts.synth(text, opts)
        if (!audio || !audio.length) return null
        const out = new Float32Array(audio.length)
        for (let i = 0; i < audio.length; i++) {
          const v = audio[i] * PV_GAIN
          out[i] = v > 1 ? 1 : v < -1 ? -1 : v
        }
        return out
      },
    }
  })().catch(() => {
    pvPromise = null
    return null
  })
  return pvPromise
}

function ensureCtx(): AudioContext | null {
  if (ctx) return ctx
  try {
    const AC = audioContextCtor()
    if (!AC) return null
    ctx = new AC()
  } catch (e) {
    return null
  }
  return ctx
}

export function primeLocalTts() {
  if (!isLocalTtsSupported()) return
  const c = ensureCtx()
  if (c && c.state === 'suspended') c.resume().catch(() => undefined)
  void loadModule()
    .then((mod) => mod && mod.warm().catch(() => false))
    .catch(() => undefined)
}

async function synthUs(text: string): Promise<Float32Array | null> {
  const mod = await loadModule()
  if (!mod) return null
  return mod.synth(text, { speed: 1 }).catch(() => null)
}

async function synthUk(text: string): Promise<Float32Array | null> {
  const pv = await loadPvVoice()
  if (!pv) return null
  return pv.synth(text, { speed: 1 }).catch(() => null)
}

async function getAudio(text: string, voice: LocalVoice): Promise<Float32Array | null> {
  const key = `${voice}:${text}`
  const hit = audioCache.get(key)
  if (hit) {
    audioCache.delete(key)
    audioCache.set(key, hit)
    return hit
  }
  let audio: Float32Array | null = null
  if (voice === 'uk') audio = await synthUk(text)
  // 英音未就绪 / 失败时退回美音 Aria，仍然用本地 TTS
  if (!audio) audio = await synthUs(text)
  if (!audio || !audio.length) return null
  audioCache.set(key, audio)
  if (audioCache.size > MAX_CACHE) {
    const first = audioCache.keys().next()
    if (!first.done) audioCache.delete(first.value)
  }
  return audio
}

export function preloadLocalWord(text: string, voice: LocalVoice = 'us') {
  if (!isLocalTtsSupported() || !text) return
  primeLocalTts()
  const key = `${voice}:${text}`
  if (!audioCache.has(key)) void getAudio(text, voice).catch(() => undefined)
}

export type LocalPlayOptions = {
  voice?: LocalVoice
  volume?: number
  rate?: number
  /** 本地合成失败时回退的音频地址（有道 dictvoice） */
  fallbackSrc?: string
}

export type LocalPlayResult = 'played' | 'cancelled' | 'failed'

export function createLocalTtsPlayer() {
  let seq = 0
  let stopCurrent: (() => void) | null = null

  function stop() {
    seq += 1
    const fn = stopCurrent
    stopCurrent = null
    if (fn) fn()
  }

  function playFallback(src: string, opts: LocalPlayOptions, mySeq: number): Promise<LocalPlayResult> {
    return new Promise((resolve) => {
      if (!src) return resolve('failed')
      const audio = new Audio()
      let done = false
      const finish = (res: LocalPlayResult) => {
        if (done) return
        done = true
        audio.onended = audio.onerror = null
        try {
          audio.pause()
        } catch (e) {
          /* ignore */
        }
        if (stopCurrent === cancel) stopCurrent = null
        resolve(res)
      }
      const cancel = () => finish('cancelled')
      stopCurrent = cancel
      audio.preload = 'auto'
      audio.volume = Math.max(0, Math.min(1, opts.volume ?? 1))
      audio.playbackRate = Math.max(0.25, Math.min(4, opts.rate ?? 1))
      audio.onended = () => finish(mySeq === seq ? 'played' : 'cancelled')
      audio.onerror = () => finish('failed')
      audio.src = src
      audio.play().catch(() => finish('failed'))
    })
  }

  function play(text: string, opts: LocalPlayOptions = {}): Promise<LocalPlayResult> {
    stop()
    const mySeq = ++seq
    const str = String(text || '').trim()
    if (!str) return Promise.resolve('failed')
    const fallback = () => (opts.fallbackSrc ? playFallback(opts.fallbackSrc, opts, mySeq) : Promise.resolve('failed' as LocalPlayResult))
    if (!isLocalTtsSupported()) return fallback()
    const c = ensureCtx()
    if (!c) return fallback()
    if (c.state === 'suspended') c.resume().catch(() => undefined)
    return getAudio(str, opts.voice ?? 'us')
      .then((audio) => {
        if (mySeq !== seq) return 'cancelled' as LocalPlayResult
        if (!audio || !audio.length) return fallback()
        const buffer = c.createBuffer(1, audio.length, 24000)
        buffer.getChannelData(0).set(audio)
        const source = c.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = Math.max(0.25, Math.min(4, opts.rate ?? 1))
        const gain = c.createGain()
        gain.gain.value = Math.max(0, Math.min(1, opts.volume ?? 1))
        source.connect(gain)
        gain.connect(c.destination)
        return new Promise<LocalPlayResult>((resolve) => {
          let done = false
          const finish = (res: LocalPlayResult) => {
            if (done) return
            done = true
            source.onended = null
            if (stopCurrent === cancel) stopCurrent = null
            resolve(res)
          }
          const cancel = () => {
            try {
              source.onended = null
              source.stop()
            } catch (e) {
              /* ignore */
            }
            finish('cancelled')
          }
          stopCurrent = cancel
          source.onended = () => finish(mySeq === seq ? 'played' : 'cancelled')
          try {
            source.start()
          } catch (e) {
            finish('failed')
          }
        })
      })
      .catch(() => (mySeq !== seq ? 'cancelled' : fallback()))
  }

  return { play, stop }
}

// 首次按键/点击时解锁 AudioContext 并预热模型（与 local-tts.mjs 的自动预热一致）
if (typeof window !== 'undefined') {
  const unlock = () => {
    primeLocalTts()
    window.removeEventListener('pointerdown', unlock, true)
    window.removeEventListener('keydown', unlock, true)
  }
  window.addEventListener('pointerdown', unlock, true)
  window.addEventListener('keydown', unlock, true)
}
