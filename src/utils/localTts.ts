/* 本地 WASM TTS（Paradee v3 Aria 美音）—— 用于英文单词发音，替代有道 dictvoice。
 * 资源在 public/local-tts/（来自 website-downloader 项目的 easy-english/local-tts.mjs + paradee/，Apache-2.0）。
 * 纯浏览器内合成，不联网；合成结果按词缓存，失败时回退到传入的音频地址（有道）。
 */

type LocalTtsModule = {
  supported: boolean
  warm: () => Promise<boolean>
  synth: (text: string, opts?: { speed?: number }) => Promise<Float32Array | null>
}

let modulePromise: Promise<LocalTtsModule | null> | null = null
let ctx: AudioContext | null = null
const audioCache = new Map<string, Float32Array>()
const MAX_CACHE = 200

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

async function getAudio(text: string): Promise<Float32Array | null> {
  const hit = audioCache.get(text)
  if (hit) {
    audioCache.delete(text)
    audioCache.set(text, hit)
    return hit
  }
  const mod = await loadModule()
  if (!mod) return null
  const audio = await mod.synth(text, { speed: 1 })
  if (!audio || !audio.length) return null
  audioCache.set(text, audio)
  if (audioCache.size > MAX_CACHE) {
    const first = audioCache.keys().next()
    if (!first.done) audioCache.delete(first.value)
  }
  return audio
}

export function preloadLocalWord(text: string) {
  if (!isLocalTtsSupported() || !text) return
  primeLocalTts()
  if (!audioCache.has(text)) void getAudio(text).catch(() => undefined)
}

export type LocalPlayOptions = {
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
    return getAudio(str)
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
