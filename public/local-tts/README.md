# local-tts

本地 WASM 语音合成（Paradee v3，Aria 美音），用于英文单词发音，替代有道 `dictvoice`。

- `local-tts.mjs`、`paradee/` 来自 `website-downloader` 项目的 `easy-english/local-tts.mjs` + `easy-english/paradee/`（Apache-2.0，模型权重亦为 Apache-2.0）。
- 完整许可清单见 `paradee/LICENSES.md`；本目录内容按 Apache-2.0 使用。
- 入口：`src/utils/localTts.ts`（懒加载 `local-tts.mjs`，用 `synth()` 合成后经 Web Audio 播放；失败回退有道音频）。
