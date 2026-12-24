<h2 align="center">🌐 <a href="./README_zh.md">中文用户：点击查看中文版 README</a></h2>

<div align="center">
  <img src="./src-tauri/icons/app-icon-source.png" alt="FinalSub App Icon" width="88" height="88" />
  <h1>FinalSub</h1>
  <p>
    <strong>Local-first macOS studio for AI subtitles, bilingual translation, and voice-cloned dubbing—built with Rust &amp; Tauri 2 so you skip per-minute SaaS bills and Python setup.</strong>
  </p>
  <p>
    <a href="https://github.com/GravityPoet/FinalSub/releases/latest"><img src="https://img.shields.io/github/v/release/GravityPoet/FinalSub?label=Release&color=7C3AED&style=flat-square" alt="Latest Release" /></a>
    <a href="https://github.com/GravityPoet/FinalSub/actions/workflows/quality.yml"><img src="https://img.shields.io/github/actions/workflow/status/GravityPoet/FinalSub/quality.yml?branch=main&label=CI&style=flat-square" alt="CI Status" /></a>
    <a href="#quick-start"><img src="https://img.shields.io/badge/macOS_12%2B-Apple_Silicon-111827?style=flat-square&logo=apple&logoColor=white" alt="macOS 12+ Apple Silicon" /></a>
  </p>
  <p>
    <a href="https://github.com/GravityPoet/FinalSub/releases/latest"><strong>⬇️ Download v1.0.18 for macOS (Apple Silicon)</strong></a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#sponsor-finalsub"><strong>☕ Sponsor &amp; Priority Support</strong></a>
  </p>
</div>

<p align="center">
  <img src="./docs/screenshots/home-en-light.webp" alt="FinalSub New Task screen: a video preview above five tracks for source, subtitles, translation, dubbing, and final video, with settings for the selected track on the right" width="100%" />
  <br />
  <em>One source, five tracks: switch on the subtitles, translation, dubbing, or final video you need.</em>
</p>

---

## Why FinalSub Exists

Subtitling and dubbing videos today forces an ugly trade-off. Online SaaS studios charge per minute and demand you upload unreleased footage to third-party servers, while open-source scripts trap you in Python, Conda, CMake, and FFmpeg dependency hell—still leaving you juggling four separate apps from transcription to final render.

**FinalSub collapses the entire post-production chain into one native desktop app with a ~48 MB download.** Bundled `Whisper.cpp` (Metal GPU) and static `FFmpeg` sidecars let you transcribe, translate, proofread, dub, and export on your own machine—offline once models are ready, with opt-in cloud engines whenever you need them.

| What Matters | FinalSub | DIY CLI & Python Scripts | Online SaaS Subtitle Tools |
| :--- | :--- | :--- | :--- |
| **Ongoing Cost** | **Free app; zero local API metering** (use local GPU + Ollama; pay only for optional cloud APIs you choose) | Free code, high maintenance & debugging time | Recurring monthly subscriptions & per-minute overage fees |
| **Setup Friction** | **Drag to Applications, approve once, run** (bundled `whisper-cli`, `ffmpeg`, Silero VAD; signed in-app updates) | Install Python, Conda, Homebrew, FFmpeg, model loaders | Fast start, locked into browser uploads & exports |
| **Data Privacy** | **Local-first on your Mac**; cloud ASR/TTS require explicit upload consent | Local if configured right | Footage uploaded to external servers by default |
| **Subtitle Reliability** | **JSON-locked batches + multi-glossary hints + targeted partial retries** | Frequent line drops, timestamp drift, manual SRT fixes | Varies; limited glossary control on lower tiers |
| **Workflow Scope** | **One app:** ASR → Translation → Proofread → AI Dubbing → FFmpeg Export | Stitched across 3–5 separate scripts & video editors | Often splits translation, voice cloning, and video rendering into separate add-ons |

> **When NOT to use FinalSub:** Skip the prebuilt download for now if you need a ready-to-click installer for **Intel Mac, Windows, or Linux** (public prebuilt releases currently target macOS 12+ Apple Silicon; other platforms require building from source), if you need **Apple-notarized zero-prompt enterprise deployment** immediately (the current channel uses a pinned self-signed certificate), or if you need real-time multi-user cloud editing in a browser.

---

## Three Killer Capabilities

### 1. Local AI Studio with Zero Per-Minute Metering
**Run speech recognition, translation, and voice synthesis directly on Apple Silicon—offline after downloading models.** FinalSub bundles Metal-accelerated `Whisper.cpp` v1.9.6 alongside native `sherpa-onnx` engines including zero-Python **Parakeet TDT 0.6B V3 (25 languages)**, **SenseVoice**, **Paraformer**, **Qwen3-ASR**, and **FireRedASR2** (20+ Chinese dialects). Pair them with local **Ollama** for free LLM translation and crash-isolated local TTS workers (**Kokoro** 103 voices, **VITS** 174 speakers, **ZipVoice** zero-shot Chinese/English voice cloning). Need cloud scale on a tight deadline? Switch per task to 8 cloud ASR protocols, 19 translation providers (including free auto-fallback), or 5 cloud TTS engines (including ElevenLabs & Volcengine Doubao V3).

### 2. Sync-Locked Bilingual Translation & Visual Proofreading
**Stop fixing broken timestamps and inconsistent names after LLM hallucinations.** FinalSub locks cue indices with strict JSON schemas, sends cues in spoken order together with the lines around them, injects context-matched terms from up to 64 custom glossaries (10,000 entries), checks source-echo similarity, and retries only drifted cues instead of discarding whole files. Review results in a timeline-linked video proofreader with integer-millisecond precision, built-in quality checks that also point out speech with no subtitle, OpenCC Simplified/Traditional conversion, automatic backup recovery, and Bilibili-safe bilingual `SRT` defaults (plus `VTT`, `ASS/SSA`, `LRC`, and `TXT`).

### 3. Resumable AI Dubbing & Studio FFmpeg Composition
**Go from raw footage—or an existing subtitle file—to a dubbed, styled video master in one queue.** Generate and align up to 10,000 cues per resumable session with a voice for each speaker, per-line voice overrides, reusable `.svoice` voice profiles, and automatic `atempo` timing fit (flagging cues over 1.5× for review). Export directly through bundled static FFmpeg with **sidechain auto-ducking** under voiceovers, visual ASS subtitle style presets, lossless soft-muxed `MKV` or hard-burned `MP4`, VideoToolbox hardware H.264 with automatic CPU fallback, idle-sleep prevention, and optional human review gates before dubbing or final render.

| Video-Linked Bilingual Proofreading | Resumable Line-by-Line AI Dubbing |
| :---: | :---: |
| <img src="./docs/screenshots/proofread-en-light.webp" alt="FinalSub proofreading screen: source and translation edited line by line, with the synced picture and subtitle checks on the right" width="100%" /> | <img src="./docs/screenshots/dubbing-en-light.webp" alt="FinalSub dubbing workbench: each line shows who says it and how long it takes to speak, with the synced picture and a voice for each speaker on the right" width="100%" /> |
| *Edit source and translation side by side while the picture follows; lines that are too long or too fast to read are flagged for you.* | *Give each speaker their own voice, see how long every line takes to speak, and fix the ones that run over.* |

---

## Quick Start

**Prerequisites:** macOS 12+ on Apple Silicon (`arm64`), a ~48 MB download that takes about 120 MB once installed, plus disk space for the local models you choose. No Python, Conda, or Homebrew required for bundled native engines (optional `uv` only if you enable Parakeet MLX V2).

1. **Download & verify integrity** — grab `FinalSub-1.0.18-macos-arm64-self-signed.dmg` and its matching `.sha256` file from the [Latest Release](https://github.com/GravityPoet/FinalSub/releases/latest), then verify in Terminal:

```bash
cd ~/Downloads
shasum -a 256 -c FinalSub-1.0.18-macos-arm64-self-signed.dmg.sha256
```

Expected output:

```text
FinalSub-1.0.18-macos-arm64-self-signed.dmg: OK
```

2. **Install & approve once** — open the DMG, drag `FinalSub.app` into `/Applications`, and launch it. Because Apple Developer ID notarization is pending, macOS prompts once per fresh DMG install: click **Open Anyway** under **System Settings → Privacy & Security → Security** (full steps & pinned certificate fingerprint in [Self-Signed macOS Install Guide](./docs/macos-self-signed-install.md)). Starting with v1.0.12, future releases update inside the app via signed **Install & Restart**.
3. **Run your first project** — drop a video, audio, or subtitle file into FinalSub. Five tracks sit under the picture: **Source, Subtitles, Translation, Dubbing, and Final video**. Switch on the ones you want and click a track to adjust it on the right, then click **Start processing** (or press `⌘↩`). Turn on **Pause to proofread** or **Pause to listen** if you want the task to stop there for your approval.

> **Common quick fix:** If an official model host is unreachable, FinalSub switches to a mirror automatically and verifies pinned SHA-256 checksums before installation. If downloads still stall, enter an HTTP/HTTPS proxy under **Translation → Backup & network** and try again. Never disable Gatekeeper or install third-party root certificates.

---

## Who Gets the Most Out of FinalSub

- **YouTube, Bilibili & Course Creators** — Localize long videos into bilingual subtitles or dubbed tracks every week using saved presets and subtitle styles, without watching per-minute SaaS credits evaporate.
- **Privacy-First Professionals & Teams** — Process confidential interviews, legal recordings, product briefings, and unreleased demos strictly on-device with zero mandatory uploads.
- **Localization & Dubbing Power Users** — Replace fragile multi-tool scripts with a persistent queue, dual human review gates, terminology glossaries, and 10,000-cue resumable dubbing sessions.

---

## Sponsor FinalSub

FinalSub is free to download and run locally—no paywalls, no artificial minute caps. Maintaining static multi-engine sidecars, upgrading Whisper/sherpa-onnx/FFmpeg, and shipping signed cross-platform builds requires sustained engineering time and paid signing infrastructure.

If FinalSub saves you recurring SaaS bills or hours of manual editing every month, consider sponsoring development. **Sponsorship directly funds three concrete milestones:**

- **Apple Developer ID & Notarization** — removing the first-launch macOS Gatekeeper approval prompt;
- **Public Signed Windows & Linux Releases** — shipping the CI-validated NSIS `.exe`, `.AppImage`, and `.deb` installers to public Releases;
- **Continuous Local Engine Maintenance** — keeping Whisper.cpp, Parakeet, Kokoro/ZipVoice, and FFmpeg sidecars current and verified.

| PayPal | WeChat Sponsor |
| :---: | :---: |
| <img src="./docs/sponsors/paypal.jpg" width="210" alt="Sponsor FinalSub via PayPal" /> | <img src="./docs/sponsors/wechat_pay.jpg" width="210" alt="Sponsor FinalSub via WeChat Pay" /> |

**Need closed-source commercial licensing (AGPL-3.0 exemption), team onboarding, or priority support?** Contact Entropyhalo&#64;proton.me or open a request on [GitHub Issues](https://github.com/GravityPoet/FinalSub/issues) with your platform and workflow details.

---

## Privacy, Security & Licensing

- **Explicit Data Boundaries:** Local ASR, Ollama translation, local TTS, and telling speakers apart keep all media and text on your Mac, and voiceprints are never saved. Cloud ASR/TTS require explicit upload consent; Cloud ASR chunks audio locally via bundled Silero VAD v5.1.2 before uploading speech segments. Optional crash telemetry is disabled by default.
- **Prompt-Free Encrypted Secrets:** On macOS, API keys live in an app-private `XChaCha20-Poly1305` encrypted vault (`OsRng` CSPRNG, owner-only permissions) so you are not nagged by repeated system password popups. Windows and Linux use their native OS credential stores. Plaintext secrets are never returned to the frontend or logged.
- **Licensing & Credits:** FinalSub's public application source code is open source under **[AGPL-3.0](./LICENSE)**. For closed-source integration without AGPL-3.0 copyleft obligations, contact Entropyhalo&#64;proton.me. Bundled standalone FFmpeg sidecars are distributed unmodified via subprocess aggregation under **GPL-2.0-or-later** (macOS) / **GPL-3.0-or-later** (Windows/Linux)—see [FFmpeg License Notice](./src-tauri/licenses/ffmpeg-NOTICE.md). Early architectural inspiration came from [SmartSub](https://github.com/buxuku/SmartSub) (MIT License, Copyright © 2024 Lin Xiaodong); full dependency notices live in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

---

## Deep Reference

<details>
<summary><strong>Full Engine, Provider & Format Matrix</strong></summary>

- **Local ASR (6 model families + Custom CLI):** `Whisper.cpp` v1.9.6 (Large V3 Turbo, Large V3, Medium, Small — Metal GPU), `Parakeet TDT 0.6B V3` (25 languages, native zero-Python `sherpa-onnx 2.0.3`), `Parakeet TDT 0.6B V2` (MLX-first via optional `uv`), `SenseVoice Small` (zh/en/ja/ko/yue), `Paraformer Zh Int8`, `Qwen3-ASR 0.6B Int8`, `FireRedASR2 CTC Int8` (zh/en/Cantonese + 20+ Chinese dialects), plus Custom CLI Command.
- **Cloud ASR (8 protocols, opt-in):** OpenAI-compatible, ElevenLabs, Deepgram, Gladia, Volcengine, Tencent Cloud, Alibaba Cloud, iFlytek.
- **Translation (19 providers, 21 target languages / 22 source options):** Local `Ollama`, Free Auto-Fallback (`auto-free`), DeepSeek, Gemini, Qwen, Doubao, Azure OpenAI, SiliconFlow, DeerAPI, Custom OpenAI-compatible, Google, DeepLX, Microsoft Azure, Baidu, Alibaba Cloud, Volcengine, Tencent Cloud, iFlytek, NiuTrans.
- **Local TTS (3 models, crash-isolated workers):** `Kokoro multi-lang v1.1` (zh/en, 103 voices, 24 kHz), `VITS AIShell3` (zh, 174 speakers, 8 kHz), `ZipVoice distill zh/en` (zero-shot voice cloning, 24 kHz).
- **Cloud TTS (5 protocols, opt-in):** OpenAI-compatible (including OpenAI Realtime), Azure Speech, ElevenLabs (with Instant Voice Cloning), Volcengine Doubao V3 (with voice cloning), Edge TTS (no-key free trial; non-commercial notice).
- **Subtitle & Output Formats:** Import/export `SRT`, `VTT`, `ASS/SSA`, `LRC`; export `TXT`; hard-burned `MP4` / soft-muxed `MKV`; `WAV` / `MP3` dubbed audio; `.svoice` v1 voice profiles.

</details>

<details>
<summary><strong>Build from Source (AGPL-3.0 · macOS, Intel, Windows &amp; Linux)</strong></summary>

For full development, sidecar, and verification workflows see [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) and [docs/tts-dubbing.md](./docs/tts-dubbing.md).

**Prerequisites:** Node.js 22+, Rust stable toolchain, and platform Tauri 2 prerequisites (Xcode Command Line Tools on macOS; WebKitGTK + libdbus/libkeyutils dev packages on Linux).

```bash
git clone https://github.com/GravityPoet/FinalSub.git
cd FinalSub
npm ci
npm run build
```

Run a native Apple Silicon macOS build or verify Rust tests:

```bash
npm run build:arm64
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

</details>

<details>
<summary><strong>Architecture &amp; Core Tech Stack</strong></summary>

- **Desktop Core:** [Tauri 2](https://tauri.app/) + Rust (`tokio`, `reqwest` with `rustls`, `chacha20poly1305`, `opencc-fmmseg`, `keepawake`)
- **Frontend UI:** [React 19](https://react.dev/) + TypeScript + Tailwind CSS 4 + trilingual interface (Chinese, English, Japanese) + light and dark appearance
- **Bundled Native Runtimes:** [Whisper.cpp](https://github.com/ggml-org/whisper.cpp) `v1.9.6` + [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) `2.0.3` + Silero VAD `v5.1.2` + static [FFmpeg](https://ffmpeg.org/) (`7.1.1` arm64 / `8.0` x86_64)

</details>

---

<p align="center">
  <a href="https://github.com/GravityPoet/FinalSub/releases/latest"><strong>⬇️ Download FinalSub v1.0.18 for macOS (Apple Silicon)</strong></a>
</p>
