/* 共享本地 TTS（Paradee v3，纯浏览器内 WASM 合成，不联网）
 *
 * 用法:
 *   import { supported, prime, speak, stop } from '/easy-english/local-tts.mjs';
 *   prime();                                  // 用户点击时同步调用，解锁 AudioContext
 *   const result = await speak('hello', { speed: 0.95 });
 *   // result: 'played' | 'cancelled' | 'failed'
 *
 * 只在第一次 speak() 时懒加载模型（运行时+模型约 2MB），模块本身很轻。
 * 只提供美式英语；不支持 WebAssembly/AudioContext 或本地加载失败时返回 'failed'，
 * 由调用方决定是否回退到 speechSynthesis。
 */

export const supported = typeof window !== 'undefined' && !!window.WebAssembly &&
  !!(window.AudioContext || window.webkitAudioContext);

export const SAMPLE_RATE = 24000;

let enginePromise = null;
let audioCtx = null;
let currentSource = null;
let activeFinish = null;
let active = 0;

function ensureCtx() {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AC();
  return audioCtx;
}

function loadEngine() {
  if (!enginePromise) {
    enginePromise = import('./paradee/paradee.mjs')
      .then((m) => m.loadParadee({ model: 'v3' }))
      .catch((err) => { enginePromise = null; throw err; });
  }
  return enginePromise;
}

let warmPromise = null;
/* 空闲预热模型（约 1.4MB）：首屏不阻塞，等孩子读完标题/开始读正文时已就绪，
 * 第一次点喇叭不用等下载 + WASM 编译。省流模式或 2G 不预热。 */
export function warm() {
  if (!supported) return Promise.resolve(false);
  if (warmPromise) return warmPromise;
  warmPromise = loadEngine().then(function () { return true; }, function () {
    warmPromise = null;
    return false;
  });
  return warmPromise;
}

/* 只合成不播放：返回 24kHz mono Float32Array，失败/不支持返回 null。
 * 给需要自己管理队列/暂停/高亮的页面用（如 ebook-reader 句子级播放器）；
 * 与 speak() 共用 enginePromise，不创建/占用共享 AudioContext。 */
export function synth(text, opts) {
  if (!supported) return Promise.resolve(null);
  const str = String(text == null ? '' : text).trim();
  if (!str) return Promise.resolve(null);
  const speed = opts && typeof opts.speed === 'number' ? opts.speed : 0.95;
  return loadEngine().then(function (tts) {
    return tts.synth(str, { speed });
  }).then(function (audio) {
    return audio && audio.length ? audio : null;
  }).catch(function () { return null; });
}

/* 必须在用户点击/触摸的事件回调里同步调用一次：
 * iOS 只允许在用户手势里启动 AudioContext，否则第一次失败回退到本地 TTS 时
 * 会创建出 suspended 的上下文，点了没声音。只解锁上下文，不加载模型。 */
export function prime() {
  if (!supported) return false;
  try {
    const ctx = ensureCtx();
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    return true;
  } catch (e) {
    return false;
  }
}

export function stop() {
  active++;
  // 先取出 currentSource 再结束 Promise：finish('cancelled') 会把 currentSource
  // 清空，若顺序反了 src 永远是 null，上一段音频不会被真正 stop，会出现两个喇叭同时播。
  const src = currentSource;
  currentSource = null;
  const finish = activeFinish;
  activeFinish = null;
  if (src) {
    try { src.onended = null; src.stop(); } catch (e) {}
  }
  if (finish) finish('cancelled');
}

export function speak(text, opts) {
  if (!supported) return Promise.resolve('failed');
  const str = String(text == null ? '' : text).trim();
  if (!str) return Promise.resolve('failed');
  let ctx;
  try { ctx = ensureCtx(); } catch (e) { return Promise.resolve('failed'); }
  stop();
  const token = ++active;
  try {
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  } catch (e) {}
  const speed = opts && typeof opts.speed === 'number' ? opts.speed : 0.95;
  return loadEngine().then((tts) => {
    if (token !== active) return 'cancelled';
    return tts.synth(str, { speed }).then((audio) => {
      if (token !== active) return 'cancelled';
      if (!audio || !audio.length) return 'failed';
      const buf = ctx.createBuffer(1, audio.length, tts.sampleRate || 24000);
      buf.getChannelData(0).set(audio);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      currentSource = src;
      return new Promise((resolve) => {
        let finished = false;
        const finish = (res) => {
          if (finished) return;
          finished = true;
          if (activeFinish === abort) activeFinish = null;
          if (currentSource === src) currentSource = null;
          resolve(res);
        };
        const abort = (res) => finish(res);
        activeFinish = abort;
        src.onended = () => finish(token === active ? 'played' : 'cancelled');
        try { src.start(); } catch (e) { finish('failed'); }
      });
    }, () => 'failed');
  }).catch(() => 'failed');
}

/* 自动预热：模块被页面预加载后，用户首次 pointerdown 或页面空闲 ~0.9s 时开始拉模型，
 * 不阻塞首屏；若用户在此之前已点喇叭，speak() 与 warm() 共用同一个 enginePromise。 */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  var scheduleWarm = function () {
    if (!supported) return;
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(String(conn.effectiveType || '')))) return;
    var started = false;
    var kick = function () {
      if (started) return;
      started = true;
      try { warm(); } catch (e) {}
    };
    window.addEventListener('pointerdown', kick, { once: true, passive: true });
    if (window.requestIdleCallback) window.requestIdleCallback(kick, { timeout: 1800 });
    else setTimeout(kick, 900);
  };
  scheduleWarm();
}
