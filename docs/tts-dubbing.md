# TTS 与配音工作台实现说明

本文对应 FinalSub 当前主线的 TTS、个人音色、配音工作台与任务流水线实现。它只记录已经由源码和测试验证的边界。

## 模型与服务分类

模型管理页先按运行位置分成两类，再按任务类型分组：

- **本地模型**：文件位于本机，ASR 与 TTS 都可离线运行。
- **云端服务**：只保存 API endpoint、服务参数和显式上传授权，不下载模型。
- **本地 ASR**：Whisper、Parakeet、SenseVoice、Paraformer、Qwen3-ASR、FireRedASR2。
- **本地 TTS**：Kokoro、VITS、ZipVoice，以及用户自己准备的 VoxCPM2（只支持 Apple 芯片的 Mac）。
- **云端 ASR / TTS**：分别维护独立实例和授权，不把服务商模型伪装成本地文件。

本地 TTS 默认受管根目录为 `~/Tools/Local-LLM/tts-models`。列表命令也会有限深度扫描配置目录及 `~/Tools/Local-LLM` 的常见子目录；发现完整模型时直接登记其规范化绝对路径，不复制文件。取消外部登记只删除路径引用，绝不删除源目录。

| 模型 | 必需文件摘要 | 特性 |
|---|---|---|
| Kokoro multi-lang v1.1 | `model.int8.onnx`、`voices.bin`、词典、tokens、espeak 数据 | 中英、103 个音色、24 kHz |
| VITS AIShell3 | `model.onnx`、`tokens.txt`、`lexicon.txt` | 中文、174 个说话人、8 kHz |
| ZipVoice distill zh/en | encoder、decoder、tokens、词典、espeak 数据、`vocos_24khz.onnx` | 中英零样本克隆、24 kHz |
| VoxCPM2（MLX 版） | `model.safetensors`、`config.json`、`tokenizer.json`、`tokenizer_config.json`，另需 mlx-audio 环境 | 30 种语言零样本克隆、48 kHz；不由应用下载 |

ZipVoice 的 `vocos_24khz.onnx` 是官方独立声码器工件，不在主模型压缩包内。界面因此分别提供“获取模型包”和“获取声码器”，并要求将两者放入同一模型目录。

## 本地与云端合成

本地 TTS 由与主应用同一签名、同一可执行文件启动的独立 worker 子进程创建 sherpa-onnx `OfflineTts`。管理器按需启动最多三个 worker 槽位；单个原生推理进程异常退出不会带崩界面进程。合成请求包含文本、音色、语速与绝对 WAV 输出路径；产物先写同目录临时文件，再原子替换目标。取消信号会传入生成回调。

ZipVoice 额外要求：

- 参考音频必须是存在的绝对 WAV 路径；
- 文件不超过 64 MB，时长不超过 30 秒；
- 参考文本必须逐字对应，不超过 4,000 字节；
- 当前工作台提供 4 步“标准”和 8 步“高质量”两个档位。

云端 TTS 当前支持 OpenAI-compatible、Azure Speech、ElevenLabs、火山引擎豆包语音与 Edge TTS 免费试用档：

- endpoint 只允许 HTTP(S)，禁用 redirects，拒绝 URL 内嵌账号密码；
- API Key 使用 `provider id + endpoint + field` 绑定；macOS 写入应用私有加密存储，Windows / Linux 使用系统凭据服务；
- 未勾选文本上传授权时，后端拒绝合成；
- 音频响应最多 64 MB，错误体最多 16 KB 并移除控制字符；
- 返回音频统一转换为 24 kHz 单声道 PCM WAV，再进入时间轴层。
- OpenAI 的 `/audio/speech` 模型（`tts-1`、`tts-1-hd`、`gpt-4o-mini-tts`）在 2027-01-06 停用（[官方停用表](https://developers.openai.com/api/docs/deprecations)）。模型名以 `gpt-realtime` 开头时改走 Realtime WebSocket，地址、密钥、超时、取消、禁止重定向和 64 MB 上限都和原来一样，语速最快 1.5×；念出来的文字会和字幕核对，不一致就重念一次，仍不一致则报错。其他模型仍走 `/audio/speech`。
- 模型到了停用日，应用会换成官方推荐的替代并提示一次；只认官方地址，停用日之前不动用户的选择。名单在 `src-tauri/src/core/retired_models.rs`。
- 火山引擎豆包使用固定官方 V3 单向流式 HTTP Endpoint、`X-Api-Key`、`X-Api-Resource-Id` 与请求 ID；`seed-tts-2.0`、`seed-tts-1.0`、`seed-tts-1.0-concurr` 由实例显式选择，chunked JSON 中的 base64 裸 PCM 直接拼接并写 WAV 头，协议归一化阶段不启动 FFmpeg。语速以 `speech_rate` 原生映射到 `[-50, 100]`；`S_` 开头音色自动路由到 `seed-icl-2.0`。
- 豆包单行合成采用 1,000 个 Unicode 字符的保守前置上限；超限会在联网前明确要求拆分，避免把长文本请求耗到默认超时。
- 豆包实例是单例，API Key 仍按固定 Endpoint 绑定本地凭据存储；界面明确区分豆包语音 Key 与火山方舟推理 Key，资源版本/音色错配、鉴权失败和并发限流会给出定向提示。官方接口参考：[单向流式语音合成 HTTP](https://www.volcengine.com/docs/6561/2528925)。
- Edge TTS 不需要 API Key 或模型下载，语言区域可从 voice ID 推断；它使用固定版本的 kothok-edge-tts 访问 Microsoft Edge Read Aloud 非公开 WebSocket，仅作为不承诺稳定性的试用通道。请求同样受超时、取消和 64 MB 音频上限保护，断供错误会引导切换本地模型或 OpenAI 兼容服务。
- Edge 通道明确标记为在线文本上传；公开或商业发布应优先使用本地模型或 Azure 等服务条款清晰的接口，FinalSub 不把 Edge Read Aloud 当作稳定的商用 API。

## VoxCPM2：借用用户自己的环境

VoxCPM2（[MLX 版](https://huggingface.co/mlx-community/VoxCPM2-8bit)）要靠 mlx-audio 运行。FinalSub 不内置、不下载、不安装它们：电脑上已经有这个模型时才在列表里出现，也只支持 Apple 芯片的 Mac。

- **认模型**：四个必需文件之外，`config.json` 还要写明是 `voxcpm2`。别的 MLX 语音模型文件名一模一样，只看文件名会认错。
- **找 Python**：只看配音模型目录、它的上一层、`~/Tools/Local-LLM`、模型文件夹的上面两层，以及这些地方的下一层，找名叫 `.venv` 或 `venv`、装着 mlx-audio 的环境。个人文件夹本身和磁盘根部不翻；模型文件夹自己里面的不算，免得运行跟着模型一起下载来的程序。
- **先同意才运行**：找到以后状态是 `needs-consent`，模型管理页写出这个 Python 的完整位置，用户点了“允许使用”才变成 `ready`。`allow_tts_python` 只接受刚刚找到的那一个；允许过的真实位置记在 `tts/models.json` 的 `allowed_python`。它还在就一直用它，不在了要重新问；“不再使用这个文件夹”连许可一起收回，并停掉正在运行的进程。
- **怎么运行**：用 `python -I -B -u -c` 启动内置的 `src-tauri/src/core/tts/voxcpm_worker.py`，和其他本地模型用同一套 JSON 协议，取消时直接结束进程。`-I` 不受环境变量和当前目录影响，`-B` 不往用户的环境里写缓存；模型库的联网下载一律关掉。
- **占内存**：同一时间只开一个、一句一句念，最多约占 6 GB。一批念完马上释放；只试听一句的，闲置两分钟后释放。
- **把关**：语速、录音和输出路径沿用其他本地模型的检查，一次最多 500 个字；只听录音，不需要逐字文本。模型偶尔收不住尾或漏念，按字数判断念完整没有，最多念三次；首尾静音和过长的停顿会裁掉。
- **不改动用户的文件**：它永远算外部文件夹，就算正好放在受管目录里，“删除模型”也会拒绝。

## 受管下载与生命周期

本地 TTS 的“应用内下载”只针对固定目录中的三个官方模型条目：Kokoro、VITS AIShell3 和 ZipVoice。模型管理页先扫描本机；已经登记且文件完整的外部目录显示“直接复用”，不会因为进入页面或切换任务而重新下载。云端服务页只配置 endpoint、密钥和上传授权，永远不进入本地模型下载流程。

受管下载器具备以下边界：

- 先尝试可用镜像，再回退官方 GitHub Release；主包和 ZipVoice 独立 vocoder 都使用固定文件大小与 SHA-256 校验。
- 下载写入 `.part` 文件，支持中断后续传；取消只保留可续传工件，不会把半成品登记为可用模型。
- 校验通过后在临时 staging 目录安全解包，拒绝路径穿越、链接、设备、FIFO、重复条目、异常条目数量和过大解包体积。
- 所有必需文件检查通过后才原子替换目标目录；安装失败会保留上一份完整模型。
- ZipVoice 的 `vocos_24khz.onnx` 单独下载、校验并与主包一起安装，缺少任一工件都不会显示为 ready。
- 按人配音用的声纹模型走同一套下载、续传、镜像和校验流程，放在同一个模型目录的 `speaker-voiceprint/` 里。
- “删除模型”只删除应用受管目录；外部目录只能“取消登记”，源文件始终保留。正在下载或合成时，后端拒绝删除以避免竞态。

## 可恢复配音会话

会话文件位于应用配置目录的 `tts/dubbing-sessions/<uuid>/session.json`，每行产物位于同会话的 `cues/`。字幕最多 20 MB、2,000 行；支持 SRT、VTT、ASS/SSA 与 LRC。

每行完成后立即原子保存。重启恢复时：

- 上次停在 `synthesizing` 的行回到 `pending`；
- 只有 WAV 丢失的行会回到 `pending`，其它已完成行保留；
- 字幕内容改变或源文件消失会标记 `source_changed`；
- 用户界面只在 localStorage 保存最近会话 ID，完整数据仍由 Rust 后端持久化。

工作台可直接编辑单行字幕文本，也可为该行指定独立音色或恢复使用全局音色。任一字段变化后，后端只删除该会话固定 `cues/<index>.wav` 产物，清空最终导出引用并将该行回退到 `pending`；其他已完成行保留。重新生成某一行、接受加速同样会让旧的导出作废；任务停在“配音确认”时，放行前会先按当前各行重新导出，成片不会用到旧音频。整体声音不再写进每一行：没单独指定音色的行始终跟随当前整体声音，旧会话打开时自动按这个规则兼容。会话 ID、行索引、文本长度和音色 ID 均在 Rust 信任边界重新校验，不信任前端状态。

带原视频的会话全部配好后，主按钮是“去合成视频”：还没导出过，或改动后没再导出，就先在字幕旁边存一份 `<字幕名>.finalsub-dub.wav`（重名时编号，不覆盖），再带着视频、字幕和配音打开合成页。只想要音频时，从更多菜单导出 WAV 或 MP3。

双语字幕默认只念译文，另一种语言只留在字幕里；在“念哪种语言”里可以换一种或都念，换了以后已生成的声音要重做。上下各是什么语言按文字判断，拆不准的那一句整句照念，不会漏字。旧会话保持原来的念法。

时间轴决策规则：

1. 非重叠字幕可借用到下一句开始前的静音间隙。
2. 原字幕存在重叠时使用各自原始时间窗，并在最终混音中保留重叠。
3. 合成音频略长时使用 FFmpeg `atempo` 收进时间槽。
4. 需要超过 1.5× 才能放入的行进入 `overlong`，必须由用户显式接受。
5. 导出时每行按原始 `start_ms` 延迟，多路通过 `amix` 混合并加 limiter，支持 WAV 与 MP3。

应用更新安装会检查 TTS 控制句柄；生成、对齐或导出进行中时不会重启替换应用。

## 按人配音

视频里不止一个人说话时，可以先听一遍原声、分清每句是谁说的，再让每个人用各自的声音。全程在本机处理，代码在 `src-tauri/src/core/speakers/`（分人）和 `src-tauri/src/core/tts/casting.rs`（配声音）。

1. **每句一个声纹。** 用 CAM++ 中英双语模型（28 MB，第一次用时下载），只听字幕时间内、Silero VAD 判为有人说话的部分；一句最多听 8 秒，不到 0.5 秒的算不出声纹，跟着离它最近的那句。
2. **归成几个人。** 从最像的开始两两合并。不知道人数时，先并到平均相似度低于 0.5 为止，总共没说几句的不单独算一个人；再拿每一堆的平均声纹比一遍，把同一个人散开的几堆并回来：话少的像到 0.5 就行，两边都说满一分钟的要像到 0.7。说好了人数，就从合并过程里挑出最能说明声音的那几堆，不会为了凑数把一个人拆成两半。
3. **猜男声女声。** 取每个人音高的中位数，以 150 Hz 为界；量到的太少就不猜。
4. **配声音。** 说得最多、男女又对得上的人用整体声音，其他人从同一种语言的音色里挑，尽量男配男、女配女，不重样。每个声音来源各记一份，换模型再换回来不用重配；在线服务有哪些音色本机不知道，由用户自己填编号。

一句话用谁的声音，优先级是：单独指定的 > 说话人的 > 整体的。改了归属或换了声音后，只有实际声音变了的句子要重做：每句的 `audio_voice` 记着这段音频是用哪个声音念的。

边界：

- 声纹只留在内存里，不写到硬盘；会话文件只记“第几个人”、男声女声和音色编号。
- 声纹模型固定大小和 SHA-256，每次使用前都重新核对：文件不对会让 sherpa-onnx 直接结束整个应用。上游 2026-11-19 重新导出过这个文件，更早的版本句子长短不同时声纹会飘（[sherpa-onnx#4237](https://github.com/k2-fsa/sherpa-onnx/pull/4237)），不能混用。
- 任务流水线里由 `PipelineDubbingConfig.by_speaker` 控制，默认关闭；`people` 是人数，空着就自动判断。分人失败时任务停在配音这一步并说明原因，不会悄悄改用一个声音念完。只翻译字幕的任务没有原声，在线配音和只有一个声音的模型没有别的声音可挑，都不启用。
- 只有字幕没有视频、或视频没有声音时不能分人，界面会说明。

## 个人音色与任务流水线

“我的音色”支持麦克风录音，也可以从音频、视频里选一段（应用会先转成 WAV；后端只认 WAV、最长 30 秒、最大 64 MB），经过时长、大小、格式和用户授权确认后保存为持久音色实体。保存后可以让它先念一句试听，再决定用不用；云端音色的试听由对方按其规则计费。音色可重命名、删除、在配音工作台复用，并可按 SmartSub `.svoice` v1 结构导入导出；外部输入的名称、文本、格式和路径均在 Rust 边界校验。本机音色保存参考音频和逐字文本，由 ZipVoice 或 VoxCPM2 来念，两个都有时在配音工作台里选；普通本地 TTS 音色只保存模型/voice ID 引用。

新建任务可以把配音和最终视频设为交付目标。`PipelineConfig` 会持久保存所选本地模型或云 TTS provider、音色、语速、ZipVoice 参考信息、字幕/配音审核闸门、字幕封装方式、音轨模式和编码模式。执行时：

1. 字幕写出后保存产物路径，可选停在字幕校对。
2. 审核通过后直接复用该字幕创建或恢复配音会话，逐行完成的 WAV 不会重做。
3. 配音音轨写出后可选停在配音确认。
4. 再次批准后进入 FFmpeg compose；硬件编码失败会删除不完整产物并自动用 CPU 重试。
5. 暂停、重启或失败后从当前节点及已有会话/产物继续，不重新上传媒体。

仅翻译任务如需配音或成片，输入必须是 SRT/VTT/ASS/LRC；TXT 没有时间轴会在建任务前被拒绝。成片目标要求视频输入，替换/混音/新增音轨要求同时开启配音目标。

## 当前仍需真实环境验收

- ZipVoice、Kokoro 与 VITS 已进入独立 worker 进程池；自动化测试覆盖协议、崩溃隔离与并发槽位，正式发布前仍需用真实模型做音质、语速和 A/B 听感验收。
- ElevenLabs IVC、豆包声音复刻、云端音色找回与显式远端删除均已接入。豆包找回会先查询远端槽位状态，只有校验成功才写入本地；真实账号、付费额度与服务商地域差异不进入离线 CI，发布前需做 smoke test。
- TTS 产品调用链已经闭环；剩余发布边界是正式平台签名、公证与公开更新链验证，不再是缺功能。

## 最小验收

```bash
cd "$(git rev-parse --show-toplevel)" && npm run build
cd "$(git rev-parse --show-toplevel)/src-tauri" && cargo fmt --check && cargo test --lib core::tts && cargo clippy --all-targets --all-features -- -D warnings
```

受管下载的官方资产布局验收（不改变默认测试的离线性质）可用真实 Release 工件显式运行：

```bash
cd "$(git rev-parse --show-toplevel)/src-tauri"
FINALSUB_TTS_VITS_ARCHIVE=/path/to/vits.tar.bz2 \
  cargo test --lib core::tts::download::tests::official_vits_archive_installs_with_real_release_layout -- --ignored
FINALSUB_TTS_ZIPVOICE_ARCHIVE=/path/to/zipvoice.tar.bz2 \
FINALSUB_TTS_VOCODER=/path/to/vocos_24khz.onnx \
  cargo test --lib core::tts::download::tests::official_zipvoice_archive_installs_with_vocoder -- --ignored
```

VoxCPM2 的真实念字验收（要有模型、mlx-audio 环境和一段不超过 30 秒的 WAV 录音）：

```bash
cd "$(git rev-parse --show-toplevel)/src-tauri"
FINALSUB_VOXCPM_REFERENCE=/path/to/short.wav \
  cargo test --lib core::tts::worker::tests::voxcpm_speaks_with_the_model_on_this_mac -- --ignored
```

Edge TTS 的真实在线验收（会访问 Microsoft Edge Read Aloud 试用通道，并需要本机 FFmpeg）：

```bash
cd "$(git rev-parse --show-toplevel)"
FINALSUB_EDGE_FFMPEG="$(command -v ffmpeg)" \
  cargo test --manifest-path src-tauri/Cargo.toml --lib \
  core::tts::providers::tests::edge_provider_real_synthesis_writes_pcm_wav -- --ignored
```
真实付费云服务与本地 TTS 模型仍需在具备相应账号/模型的机器上做最终音质 E2E；单元测试与 FFmpeg 混音冒烟不能替代该验收。
