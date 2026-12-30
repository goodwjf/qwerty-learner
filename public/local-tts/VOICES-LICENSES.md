# ebook-reader 可选朗读音色（Everly / Trevor）· 许可与署名

本目录下的 `pv/` 运行时与 `voices/*.pdn.gz` 声音文件均自托管自 MesmerTools 的 Paradee/Phonon 发布包，全部为 **Apache-2.0**：

- 引擎与 JavaScript（`pv/`、`pdn` WebAssembly）：Apache-2.0
- 词典（misaki-lite / us_gold / us_silver，来自 `paradee/v2` 前端）：Apache-2.0
- 生词兜底 `pv/frontend/espeak.mjs` + `pv/frontend/phonemizer.js`：`phonemizer@1.2.1`（Apache-2.0），其中 bundling 的 eSpeak NG 为 **GPL-3.0-or-later**；已改为本地引用（不再请求 jsDelivr）
- `voices/everly-a3a06359.pdn.gz`、`voices/trevor-44423ad1.pdn.gz`：Phonon-31m-en 的语音学生模型（`gradium/phonon-31m-en` 与 `gradium/phonon-voices`，均为 Apache-2.0），由 MesmerTools 训练并发布
  - 界面显示名对应（仅为便于记忆改名，源文件与许可沿用原名）：`everly-*` → **Willow**，`trevor-*` → **Leo**；默认 `Heart`（Paradee v3）→ **Aria**
  - `bryony-78e91f50.pdn.gz`：**Bryony**（英式女声，仅 weekly 查词英式发音自动安装使用，不在 ebook-reader 音色列表展示）

## 声音文件说明（原文摘要）

- `everly-*` / `trevor-*`：the voice of the same name，learned from Phonon-31m-en speaking with that voice from `gradium/phonon-voices` (revision 0ee17205)，源与模型均为 Apache-2.0。
- Phonon-31m-en is by Gradium and builds on Kyutai's Pocket TTS and the Mimi codec.
- The voices are synthetic. Don't use them to impersonate a real person or to mislead listeners about who is speaking.

保留上方署名与 Apache-2.0 许可声明（https://www.apache.org/licenses/LICENSE-2.0）。
