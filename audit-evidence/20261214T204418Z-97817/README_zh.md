<h2 align="center">🌐 <a href="./README.md">English Version — Read in English</a></h2>

<div align="center">
  <img src="./src-tauri/icons/app-icon-source.png" alt="FinalSub 应用图标" width="88" height="88" />
  <h1>FinalSub</h1>
  <p>
    <strong>面向 macOS 的本地优先 AI 字幕、双语翻译与声音克隆配音工作站——基于 Rust 与 Tauri 2 原生打造，告别按分钟计费的 SaaS 订阅与繁琐的 Python 环境折腾。</strong>
  </p>
  <p>
    <a href="https://github.com/GravityPoet/FinalSub/releases/latest"><img src="https://img.shields.io/github/v/release/GravityPoet/FinalSub?label=Release&color=7C3AED&style=flat-square" alt="最新版本" /></a>
    <a href="https://github.com/GravityPoet/FinalSub/actions/workflows/quality.yml"><img src="https://img.shields.io/github/actions/workflow/status/GravityPoet/FinalSub/quality.yml?branch=main&label=CI&style=flat-square" alt="CI 状态" /></a>
    <a href="#60-秒快速上手"><img src="https://img.shields.io/badge/macOS_12%2B-Apple_Silicon-111827?style=flat-square&logo=apple&logoColor=white" alt="macOS 12+ Apple Silicon" /></a>
  </p>
  <p>
    <a href="https://github.com/GravityPoet/FinalSub/releases/latest"><strong>⬇️ 下载 macOS v1.0.15（Apple Silicon）</strong></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#赞助支持与商业咨询"><strong>☕ 赞助支持与商业咨询</strong></a>
  </p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/proofread-zh-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/proofread-zh-light.webp" />
    <img src="./docs/screenshots/proofread-zh-dark.webp" alt="FinalSub 视频联动双语字幕校对工作台界面" width="100%" />
  </picture>
  <br />
  <em>视频联动双语校对工作台——实时画面字幕同步、毫秒级时间轴编辑与自动质量巡检。</em>
</p>

---

## 为什么做 FinalSub

做一条带双语字幕和配音的视频，现在大多只有两种憋屈选择：要么用在线 SaaS 平台，按分钟持续扣费，还得把未公开素材整段上传给第三方服务器；要么自己折腾开源脚本，在 Python、Conda、CMake、FFmpeg 报错里耗掉大半天，最后依然要在转写、翻译、配音、剪辑四套软件之间来回倒腾文件。

**FinalSub 把整条字幕与配音后期链路收进一个约 45 MB 的原生桌面应用。** 内置已签名的 `Whisper.cpp`（Metal GPU 加速）与静态 `FFmpeg` 侧载程序，模型准备好后可完全离线跑完转写、翻译、校对、配音和压制；需要云端速度或特定音色时，再按任务自由切换云端引擎。

| 关注维度 | FinalSub | 命令行脚本 / 开源拼装 | 在线 SaaS 字幕平台 |
| :--- | :--- | :--- | :--- |
| **长期成本** | **应用免费，本地处理零按量计费**（调用本机 GPU 与 Ollama；云端接口完全自选） | 代码免费，但配环境与排错时间极高 | 持续月费 + 按分钟超额计费 |
| **上手门槛** | **拖入应用程序、首次确认即用**（内置 `whisper-cli`、`ffmpeg`、Silero VAD；支持应用内签名更新） | 需手动装 Python、Conda、Homebrew、FFmpeg 与各类依赖 | 注册即用，但受限于上传带宽与导出额度 |
| **隐私边界** | **本地优先留在设备端**；云端 ASR/TTS 必须显式授权上传 | 配置正确时可本地运行 | 原始音视频默认上传至外部服务器 |
| **字幕对齐质量** | **严格 JSON 结构锁 + 多术语库注入 + 局部偏离自动重试** | 常见丢行、串轴、译文错位，靠人工返工 | 质量不一，低档套餐常缺专业术语控制 |
| **流程完整度** | **一站闭环：** 转写 → 翻译 → 校对 → 配音 → 视频压制 | 拆散在 3–5 个脚本和剪辑软件之间 | 常把翻译、声音克隆、视频压制拆开加价 |

> **什么情况暂不建议选 FinalSub：** 如果你现在就需要 **Intel Mac、Windows 或 Linux 的现成安装包**（当前公开预构建渠道仅提供 macOS 12+ Apple Silicon 版本，其余平台需自行从源码构建）；如果你要求**零弹窗的 Apple 公证企业分发包**（当前版本使用固定自签名证书，首次安装新 DMG 需手动点一次“仍要打开”）；或者你需要浏览器端多人实时协作剪辑。

---

## 三个决定下载的核心卖点

### 1. 零按量计费的本地 AI 引擎矩阵（Apple Silicon 深度优化）
**模型下载完成后即可断网运行，把每分钟的 SaaS 账单直接归零。** 本地语音转写内置支持 Metal GPU 加速的 `Whisper.cpp` v1.9.6，并集成 `sherpa-onnx` 原生引擎：**免 Python 的 Parakeet TDT 0.6B V3（25 种语言）**、**SenseVoice**、**Paraformer**、**Qwen3-ASR** 以及针对 20 余种中文方言优化的 **FireRedASR2**。翻译层深度支持本地 **Ollama**（DeepSeek、Qwen 等零 API 费用），本地配音采用崩溃隔离的独立 worker 进程运行 **Kokoro**（103 音色）、**VITS**（174 说话人）与 **ZipVoice**（中英零样本声音克隆）。需要云端能力时，可按需接入 8 种云端 ASR 协议、19 个翻译服务商（含免费自动兜底）和 5 种云端 TTS 协议（含 ElevenLabs 与火山引擎豆包语音 V3）。

### 2. 防错位双语翻译与视频联动校对工作台
**告别大模型翻译常见的丢行、串轴和专有名词前后不一。** FinalSub 通过严格的 JSON Schema 锁定字幕行号，自动匹配最多 64 套术语表（上限 10,000 条词条）并将上下文术语注入提示词，结合原文回声检测，只针对异常字幕块自动重试修复，不再整份报废。校对台提供视频与时间轴实时联动、整数毫秒级精度编辑、自动质量巡检、OpenCC 简繁及地区用词转换，以及写回前自动保留恢复副本；双语导出默认输出兼容 B 站的真换行 `SRT`（同时支持 `VTT`、`ASS/SSA`、`LRC` 与 `TXT`）。

### 3. 可断点续跑的万行 AI 配音与演播室级 FFmpeg 合成
**从生肉视频或已有字幕出发，一条队列直接交付配音成片。** 单个可恢复配音会话支持最多 10,000 条字幕，重启后保留已完成行、不重跑整片；支持逐行改词与独立换声线、导入导出 `.svoice` 个人音色档案，并通过 FFmpeg `atempo` 自动把配音收进时间槽（超 1.5 倍速自动标黄待确认）。最终合成使用内置静态 FFmpeg，支持**人声配音自动压低原声（侧链闪避）**、可视化 ASS 字幕样式预设、无损软字幕 `MKV` 或高画质硬字幕 `MP4`、VideoToolbox 硬件 H.264 编码（失败自动回退 CPU）、任务防休眠，以及字幕与配音双审核闸门。

| 新建任务工作台 | 可恢复 AI 配音工作台 |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/home-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/home-zh-light.webp" /><img src="./docs/screenshots/home-zh-dark.webp" alt="FinalSub 三步新建字幕与翻译任务工作台" width="100%" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/dubbing-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/dubbing-zh-light.webp" /><img src="./docs/screenshots/dubbing-zh-dark.webp" alt="FinalSub 配音工作台，展示画面对照、时间槽对齐与行级音色覆盖" width="100%" /></picture> |
| *三步明确交付目标，本地引擎就绪状态一目了然，支持一键试做片段。* | *逐行合成、时间槽自动对齐、行级换音色与联动画面对照。* |

---

## 60 秒快速上手

**前置要求：** macOS 12+（Apple Silicon / `arm64`），应用本体约 45 MB（加上你自选的本地模型空间）。内置原生引擎无需安装 Python、Conda 或 Homebrew（仅在主动选用 Parakeet MLX V2 时需要 `uv`）。

1. **下载并核对校验和** — 前往 [最新 Release 页面](https://github.com/GravityPoet/FinalSub/releases/latest) 下载 `FinalSub-1.0.15-macos-arm64-self-signed.dmg` 与同名 `.sha256` 文件，在终端验证完整性：

```bash
cd ~/Downloads
shasum -a 256 -c FinalSub-1.0.15-macos-arm64-self-signed.dmg.sha256
```

预期输出：

```text
FinalSub-1.0.15-macos-arm64-self-signed.dmg: OK
```

2. **拖入安装并完成首次确认** — 打开 DMG，将 `FinalSub.app` 拖入“应用程序”。在 Apple Developer ID 公证上线前，每个新下载的 DMG 首次打开时需在 **系统设置 → 隐私与安全性 → 安全性** 中点击 **仍要打开**（完整步骤与固定证书指纹见[自签名 macOS 安装说明](./docs/macos-self-signed-install.md)）。自 v1.0.12 起，后续版本已支持应用内签名更新，点击“安装并重启”即可自动完成验签替换。
3. **启动首个任务** — 将视频、音频或已有字幕拖进 FinalSub，选择 **生成并翻译**（或 **仅生成字幕** / **仅翻译**），确认语言与模型后点击 **开始处理**。

> **常见卡点一键处理：** 若下载模型时网络受阻，可在 **设置** 中配置镜像站或 HTTP/HTTPS 代理，应用会自动重试并校验固定 SHA-256 摘要；首次启动被拦截时请按 Apple 官方流程点“仍要打开”，切勿安装任何根证书或关闭 Gatekeeper。

---

## 谁最适合立即上手

- **B 站 / YouTube 创作者与课程讲师** — 用可保存的任务配方与字幕样式预设批量产出中英双语字幕和配音成片，不再为高额 SaaS 按量账单买单。
- **重视数据隐私的团队与专业人士** — 商业访谈、内部会议、法律取证或未发布产品演示全程留在本地处理，零强制云端上传。
- **字幕组与本地化重度用户** — 把术语库、质量巡检、万行断点续跑配音和自定义音色统一收进持久队列，彻底摆脱多工具来回倒文件的低效流程。

---

## 赞助支持与商业咨询

FinalSub 核心客户端免费下载、本地无时长限制。持续维护零依赖静态侧载程序、跟进 Whisper/sherpa-onnx/FFmpeg 升级以及购置正式代码签名基础设施，需要长期工程投入与持续费用。

如果 FinalSub 帮你省下了持续的 SaaS 订阅费或大量手工后期时间，欢迎赞助支持项目持续演进。**你的赞助将直接推进三项关键落地：**

- **Apple Developer ID 签名与官方公证** — 彻底消除 macOS 首次启动的手动放行提示；
- **Windows 与 Linux 正式签名公开版** — 把已在 CI 完成安装与运行验证的 NSIS `.exe`、`.AppImage` 与 `.deb` 推向公开 Release；
- **本地 AI 引擎持续更新** — 保持 Whisper.cpp、Parakeet、Kokoro/ZipVoice 与 FFmpeg 侧载长期可用与安全校验。

| PayPal 赞助 | 微信赞助 |
| :---: | :---: |
| <img src="./docs/sponsors/paypal.jpg" width="210" alt="通过 PayPal 赞助 FinalSub" /> | <img src="./docs/sponsors/wechat_pay.jpg" width="210" alt="通过微信赞助 FinalSub" /> |

**需要闭源商业授权（免除 AGPL-3.0 传染义务）、团队部署或优先技术支持？** 请联系 gravitypoet&#64;icloud.com，或在 [GitHub Issues](https://github.com/GravityPoet/FinalSub/issues) 提交你的平台与使用场景。

---

## 隐私边界、密钥安全与许可说明

- **清晰的数据边界：** 本地 ASR、Ollama 翻译与本地 TTS 全程在本机内存与磁盘完成，不上传音视频或字幕；使用云端 ASR/TTS 前必须由你主动开启上传授权（云端 ASR 会先在本地用 Silero VAD v5.1.2 切分语音段）；可选错误遥测默认关闭。
- **免反复弹窗的本地加密凭据库：** macOS 将 API Key 存入仅当前用户可读的应用私有 `XChaCha20-Poly1305` 加密库（使用 `OsRng` 随机密钥与 Nonce），避免系统钥匙串反复弹窗；Windows 与 Linux 使用系统原生凭据服务；明文密钥永不回传前端、永不写入日志。
- **开源许可与上游致敬：** FinalSub 公开源码基于 **[AGPL-3.0](./LICENSE)** 开源。如需闭源集成（免除 AGPL-3.0 传染义务），请联系 gravitypoet&#64;icloud.com。随附的独立 FFmpeg 侧载程序未与主程序链接，以独立子进程形式原样分发并遵循 **GPL-2.0-or-later**（macOS）/ **GPL-3.0-or-later**（Windows/Linux），详见 [FFmpeg 许可与来源说明](./src-tauri/licenses/ffmpeg-NOTICE.md)。项目早期架构灵感源自开源项目 [SmartSub（妙幕）](https://github.com/buxuku/SmartSub)（MIT 协议，Copyright © 2024 Lin Xiaodong），完整第三方依赖声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

---

## 进阶参考

<details>
<summary><strong>完整引擎、服务商与格式支持清单</strong></summary>

- **本地语音转写（6 类模型 + 自定义 CLI）：** `Whisper.cpp` v1.9.6（Large V3 Turbo / Large V3 / Medium / Small，Metal GPU 加速）、`Parakeet TDT 0.6B V3`（25 种语言，免 Python 原生 `sherpa-onnx 2.0.3`）、`Parakeet TDT 0.6B V2`（可选 `uv` 走 MLX 优先）、`SenseVoice Small`（中/英/日/韩/粤）、`Paraformer Zh Int8`、`Qwen3-ASR 0.6B Int8`、`FireRedASR2 CTC Int8`（中英与 20 余种中文方言），以及自定义识别 CLI 命令。
- **云端语音转写（8 种协议，按需开启）：** OpenAI 兼容、ElevenLabs、Deepgram、Gladia、火山引擎、腾讯云、阿里云、讯飞。
- **字幕翻译（19 个内置服务商，支持 21 种目标语言 / 22 种源语言选项）：** 本地 `Ollama`、免费自动兜底（`auto-free`）、DeepSeek、Gemini、通义千问、豆包翻译、Azure OpenAI、硅基流动、DeerAPI、自定义 OpenAI 兼容、Google、DeepLX、微软翻译、百度翻译、阿里云翻译、火山翻译、腾讯翻译、讯飞翻译、小牛翻译。
- **本地配音（3 个模型，崩溃隔离独立 worker）：** `Kokoro 多语 v1.1`（中英 103 音色，24 kHz）、`VITS AIShell3`（中文 174 说话人，8 kHz）、`ZipVoice distill zh/en`（中英零样本声音克隆，24 kHz）。
- **云端配音（5 种协议，按需开启）：** OpenAI 兼容、Azure Speech、ElevenLabs（支持即时声音复刻）、火山引擎豆包语音 V3（支持声音复刻）、Edge TTS（免 Key 免费试用通道，非商用提示）。
- **字幕与音视频格式：** 支持导入导出 `SRT`、`VTT`、`ASS/SSA`、`LRC`；支持导出 `TXT`；支持硬字幕 `MP4`、软字幕 `MKV`、`WAV`/`MP3` 配音导出及 `.svoice` v1 个人音色档案。

</details>

<details>
<summary><strong>从源码构建（AGPL-3.0 · macOS / Intel / Windows / Linux）</strong></summary>

完整开发、侧载构建与验收说明见 [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) 与 [docs/tts-dubbing.md](./docs/tts-dubbing.md)。

**前置环境：** Node.js 22+、Rust stable 工具链，以及对应平台的 Tauri 2 构建依赖（macOS 需 Xcode Command Line Tools；Linux 需 WebKitGTK 与 libdbus/libkeyutils 开发包）。

```bash
git clone https://github.com/GravityPoet/FinalSub.git
cd FinalSub
npm ci
npm run build
```

构建原生 Apple Silicon macOS 应用包或运行 Rust 单元测试：

```bash
npm run build:arm64
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

</details>

<details>
<summary><strong>架构与核心技术栈</strong></summary>

- **桌面端内核：** [Tauri 2](https://tauri.app/) + Rust（`tokio`、`reqwest` + `rustls`、`chacha20poly1305`、`opencc-fmmseg`、`keepawake`）
- **前端界面：** [React 19](https://react.dev/) + TypeScript + Tailwind CSS 4 + 中/英/日三语界面
- **内置原生运行时：** [Whisper.cpp](https://github.com/ggml-org/whisper.cpp) `v1.9.6` + [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) `2.0.3` + Silero VAD `v5.1.2` + 静态 [FFmpeg](https://ffmpeg.org/)（arm64 `7.1.1` / x86_64 `8.0`）

</details>

---

<p align="center">
  <a href="https://github.com/GravityPoet/FinalSub/releases/latest"><strong>⬇️ 立即下载 FinalSub v1.0.15（macOS Apple Silicon）</strong></a>
</p>
