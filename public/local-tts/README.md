# local-tts

本地 WASM 语音合成，英文发音统一走这里，替代有道 `dictvoice` 与系统语音。

- **美音（Aria）**：`local-tts.mjs` + `paradee/`，来自 `website-downloader` 项目的 `easy-english/local-tts.mjs` + `easy-english/paradee/`（Apache-2.0，模型权重亦为 Apache-2.0）。
- **英音（Bryony）**：`pv/` + `voices/bryony-78e91f50.pdn`，来自同一项目的 `ebook-reader/tts/`（Apache-2.0；其中 `pv/frontend/espeak.mjs` + `phonemizer.js` 内含 eSpeak NG，GPL-3.0-or-later，与本仓库 GPL-3.0 兼容）。
- 完整许可清单见 `paradee/LICENSES.md`、`pv/LICENSES.md`、`VOICES-LICENSES.md`。
- 入口：`src/utils/localTts.ts`（懒加载模型，按「声音+文本」缓存合成结果，用 Web Audio 播放并支持音量/语速；失败回退有道音频）。
