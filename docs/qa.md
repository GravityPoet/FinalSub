# QA 验收指南

## 构建验证命令

```bash
# 前端构建
cd "$(git rev-parse --show-toplevel)" && npm run build

# Rust 测试
cd "$(git rev-parse --show-toplevel)/src-tauri" && cargo fmt --check && cargo test --lib

# Clippy lint
cd "$(git rev-parse --show-toplevel)/src-tauri" && cargo clippy --all-targets --all-features -- -D warnings

# macOS Universal 完整打包（含签名验证）
cd "$(git rev-parse --show-toplevel)" && npm run build:universal
```

`build:universal` 会在构建前清掉旧残留，并在成功、失败或可捕获中断后删除 `target` 内的构建 `.app`，只保留 DMG；`target/.metadata_never_index` 是构建期间的第二道防线。需要检查 App 内容时应挂载 DMG，不得把第二个 `FinalSub.app` 长期留在仓库。

## UI 截图验收

### 启动开发服务器

```bash
cd "$(git rev-parse --show-toplevel)" && npm run dev -- --host 127.0.0.1 --port 5173
```

说明：Vite 浏览器预览启用开发 mock，可用于 UI 排布、路由、表单状态和响应式 QA；它不能替代 Tauri native API 验收，文件权限、系统 dialog、事件、sidecar、签名和系统打开文件必须用 Tauri smoke 或打包产物验证。

### 检查 10 个主要页面

| 路由 | 截图命令（Playwright） |
|------|----------------------|
| `/` | `page.goto('http://127.0.0.1:5173/')` |
| `/tasks` | `page.goto('http://127.0.0.1:5173/tasks')` |
| `/models` | `page.goto('http://127.0.0.1:5173/models')` |
| `/translation` | `page.goto('http://127.0.0.1:5173/translation')` |
| `/proofread` | `page.goto('http://127.0.0.1:5173/proofread')` |
| `/subtitle-merge` | `page.goto('http://127.0.0.1:5173/subtitle-merge')` |
| `/dubbing` | `page.goto('http://127.0.0.1:5173/dubbing')` |
| `/voices` | `page.goto('http://127.0.0.1:5173/voices')` |
| `/logs` | `page.goto('http://127.0.0.1:5173/logs')` |
| `/settings` | `page.goto('http://127.0.0.1:5173/settings')` |

### 响应式验收

| 视口 | 宽度 | 检查项 |
|------|------|--------|
| 桌面 | 1280px | 无文本重叠，侧边栏 220px |
| 中窗 | 900px | 无横向滚动；任务队列的文件名看得全，进度轨道挪到文件名下面 |
| 窄窗 | 390px / 360px（最小宽度） | 无横向滚动；底部导航可用，主按钮不裁切，空监视器的按钮不压到字幕预览 |

### 验收标准

- [ ] 中文界面，无英文骨架文案
- [ ] 10 个主要页面均可从侧栏直接进入（窄窗在底部导航和“更多”里）
- [ ] 1280px 无横向溢出
- [ ] 390px 无横向滚动
- [ ] 当前路由高亮正确
- [ ] 深色/浅色模式切换正常；浅色下空画面区是白底，没有整块黑色，示例字幕照样看得清
- [ ] 快速命令从窗口根节点打开，桌面/移动端命令标题不换行且无侧栏裁切
- [ ] 侧栏底部和“设置 → 通用”都能切换明暗，两处状态一致
- [ ] 任务动态位于窗口工具栏右侧，与页面操作按钮之间有分隔，不重叠
- [ ] 光只出现在玻璃边缘、间隙、侧栏、工具栏和分栏列表；正文卡片是实底，玻璃上的文字在光最亮时对比度仍不低于 4.5:1
- [ ] 系统开启“减弱动态效果”时光场静止；窗口失焦或长时间不操作后光场停止刷新，这期间布局变了玻璃底也跟着换位置；没有 WebGL2 时退回静态玻璃，文字和按钮照常可读

### Tauri Smoke 验收

```bash
cd "$(git rev-parse --show-toplevel)" && npm run tauri dev
```

| 场景 | 操作 | 成功判据 |
|------|------|----------|
| 首页启动 | 打开 Tauri dev app | 窗口出来时界面已经画好，深色下也不闪白；不出现“FFmpeg 不可用”提示；控制台无 Tauri invoke/listen/dialog 错误 |
| 本地画面 | 分别用选文件、粘贴路径、选文件夹带进视频，再重启应用 | 监视器都放得出画面和声音；重启后恢复的素材、“最近校对”里的视频仍能播放，没打开过的文件不能播放 |
| 没选翻译服务 | 不选服务就打开译文轨道 | 开始前就在轨道和工具栏提示“没选翻译服务”，点一下能去选 |
| 继续校对 | 校对页点“最近校对”里的继续 | 只有一个文件且字幕已配好时直接进编辑；没保存的改动还在 |
| 队列里带修改放行 | 从队列打开校对，改一行不提交就回队列，再点“通过并继续”；批量通过也试一次 | 该任务写着“有没提交的修改”；放行后接着跑的是改过的字幕；删除这种任务前会提醒修改也会一起删 |
| 队列字幕是最新的 | 打开校对但不改，回队列删掉或放行这个任务，再点“字幕校对” | 回到校对首页，不停在旧字幕上；任务重跑后再打开，看到新字幕并能正常保存 |
| 配音接成片 | 带原视频配好全部句子，点“去合成视频” | 自动存一份 `<字幕名>.finalsub-dub.wav`（重名时编号，不覆盖），合成页已带上视频、字幕和配音 |
| 仅翻译 | 拖入一个字幕文件 | 自动切到字幕流程：不要求识别模型，译文轨道锁定开启，成片轨道说明为什么不能开 |
| 仅翻译输入格式 | 选择 `.srt`、`.vtt`、`.ass`、`.lrc` | 任务创建前端可通过；后端不拒绝支持格式 |
| 模型页 | 打开模型管理 | 已下载和可下载分开列；可下载列表下面写明下载来源，以及安装前核对大小和 SHA-256 |
| 任务队列 | 打开任务队列 | 已有任务可加载；日志弹层可打开；打开文件/文件夹失败时不崩溃 |
| 视频合成 | 选择视频、字幕、可选配音与输出路径 | 系统 dialog 正常；硬/软字幕结构清楚；软字幕或双音轨自动使用 MKV；视频 metadata 能加载；预览/合成错误可见 |
| 设置 | 改任意一项；导入/导出配置、更改模型位置 | 改了就生效，没有保存按钮，重启后仍在；导入和恢复默认可撤销；系统 dialog 正常 |

## 翻译 Provider 真实 API 验收矩阵

测试入口：Tauri app → 翻译管理 → 选择 provider → 填写 endpoint / model / secret → 点击“试翻译”。测试文本固定为 `Hello, how are you?`，源语言 `en`，目标语言 `zh`。真实 API 结果需要记录 provider、模型、区域、请求时间、HTTP 状态、返回文本摘要和失败错误；禁止用浏览器 mock 或单元测试结果替代真实 API 证据。

| Provider ID | 类型 | 必填密钥字段 | Endpoint / Model 要求 | 通过判据 |
|-------------|------|--------------|------------------------|----------|
| `baidu` | API | `appId`, `secretKey` | 不需要 endpoint/model | 返回中文译文；签名/鉴权错误可明确显示 |
| `google` | API | `apiKey` | 不需要 endpoint/model | 返回中文译文；quota/key 错误可明确显示 |
| `aliyun` | API | `accessKeyId`, `accessKeySecret` | 不需要 endpoint/model | 返回中文译文；鉴权/地域错误可明确显示 |
| `volc` | API | `accessKeyId`, `accessKeySecret` | 不需要 endpoint/model | 返回中文译文；鉴权错误可明确显示 |
| `doubao` | API | `apiKey` | endpoint 默认 `https://ark.cn-beijing.volces.com/api/v3`；必须填写可用模型 | 返回中文译文；模型不存在错误可明确显示 |
| `niutrans` | API | `apiKey` | 不需要 endpoint/model | 返回中文译文；key 错误可明确显示 |
| `tencent` | API | `secretId`, `secretKey`, `region` | 不需要 endpoint/model | 返回中文译文；region/签名错误可明确显示 |
| `xunfei` | API | `appId`, `apiKey`, `apiSecret` | 不需要 endpoint/model | 返回中文译文；鉴权错误可明确显示 |
| `deeplx` | API | 无 | 必须填写可访问 endpoint | 返回中文译文；endpoint 不通错误可明确显示 |
| `azure` | API | `apiKey`, `region` | endpoint 默认 `https://api.cognitive.microsofttranslator.com` | 返回中文译文；region/key 错误可明确显示 |
| `ollama` | AI | 无 | endpoint 默认 `http://localhost:11434/api/generate`；必须填写本机已拉取模型 | 返回中文译文；本机服务未启动/模型不存在错误可明确显示 |
| `deepseek` | AI | `apiKey` | endpoint 默认 `https://api.deepseek.com/v1`；必须填写模型 | 返回中文译文；模型/key 错误可明确显示 |
| `azureopenai` | AI | `apiKey`, `apiVersion` | 必须填写 Azure OpenAI endpoint 和 deployment/model | 返回中文译文；deployment/apiVersion 错误可明确显示 |
| `deerapi` | AI | `apiKey` | endpoint 默认 `https://api.deerapi.com/v1`；必须填写模型 | 返回中文译文；模型/key 错误可明确显示 |
| `gemini` | AI | `apiKey` | endpoint 默认 `https://generativelanguage.googleapis.com`；必须填写模型 | 返回中文译文；模型/key 错误可明确显示 |
| `siliconflow` | AI | `apiKey` | endpoint 默认 `https://api.siliconflow.cn/v1`；必须填写模型 | 返回中文译文；模型/key 错误可明确显示 |
| `qwen` | AI | `apiKey` | endpoint 默认 `https://dashscope.aliyuncs.com/compatible-mode/v1`；必须填写模型 | 返回中文译文；模型/key 错误可明确显示 |
| `custom-openai` | AI | `apiKey` | 必须填写 OpenAI-compatible endpoint 和模型 | 返回中文译文；endpoint/model/key 错误可明确显示 |

## 翻译对齐与术语表验收

| 场景 | 操作 | 通过判据 |
|------|------|----------|
| 动态 Schema | 用 2–3 条字幕启动 AI 翻译，并在测试 endpoint 记录请求体 | `required` 仅含当前批次 ID，顶层与 `{src,tr}` 均禁止额外字段 |
| 结构化输出降级 | endpoint 依次拒绝 `json_schema`、`json_object` | 请求自动降级到普通文本模式，任务仍能解析提示词约定的 JSON |
| 回声错位 | 返回正确 ID，但把第二条 `src` 放到第一条 | 相似度校验标记错位；大面积异常整批重试一次，小面积异常只补翻问题条目 |
| 局部失败 | 定点补翻连续返回无效结构 | 该行写入显式失败标记，校对页把它计入失败项而不是完成项 |
| 术语优先级 | 启用两个包含同一原文的术语表并调整顺序 | 重复的词逐行标出，并提示条数；仅采用优先级更高的译法，任务日志不记录术语正文 |
| 命中最小化 | 术语表包含命中与未命中条目 | 发给 AI 的术语数据只含当前批次命中的条目，最多 100 条 |
| 导入导出 | 导入带引号、逗号和备注的 CSV，再导出 | 条目完整、重复原文更新而不重复追加；TXT 的 Tab、`=>`、`->`、`→`、`=` 分隔可识别 |

## 视频合成验收

```bash
# 使用应用自带 FFmpeg 生成真实媒体夹具，并验收软字幕+双音轨与硬字幕+智能混音
cd "$(git rev-parse --show-toplevel)/src-tauri" && \
  FINALSUB_COMPOSE_MEDIA_E2E=1 cargo test --lib \
  core::audio::tests::compose_real_media_fixture_when_enabled -- --nocapture
```

| 场景 | 操作 | 通过判据 |
|------|------|----------|
| 既有硬烧回归 | 不添加配音，选择硬字幕 | 生成的参数与引入 compose 前逐参数一致 |
| 软字幕 MKV | 选择软字幕，填写语言与轨道名称 | 视频/原声均 stream copy；MKV 含 1 条可开关字幕轨及正确 metadata |
| 替换原声 | 添加配音并选择“替换原声” | 成品只含配音；视频仅在硬字幕时重编码 |
| 智能混音 | 添加配音并选择“智能混音” | `sidechaincompress` 在配音出声时压低原声，再合成为单音轨；无原声音轨时 UI 禁用 |
| 双音轨 | 添加配音并选择“双音轨” | 自动使用 MKV；原音轨 stream copy，新增配音单独编码 AAC，并可在播放器切换 |
| 内置样式完整应用 | 在字幕合成页依次选择 9 款内置样式 | 字体、字号、粗细、字距、颜色、描边、阴影、底框、位置、边距与双语排法整组切换；样式卡画的是当前画面，预览立即跟着变 |
| 字号 | 单语、双语、横屏、竖屏各把字号从 16 拉到 120 | 每一格都有变化；同一个数字占画面高度的比例一样，预览和成片对得上 |
| 旧样式兼容 | 打开以前保存的预设、合成草稿和字幕文件 | 看起来和以前一样大，数字换算成新的尺度 |
| 个人样式生命周期 | 调整样式后保存两项，更新、上移/下移、尝试重复名并删除一项 | 成功状态明确、顺序持久；重复名被拦截；删除提示说明历史任务使用快照且不受影响 |
| 新任务复用 | 新建任务开启“成品视频”，选择个人样式，再切到软字幕后切回硬字幕 | 个人样式可选；往返不丢选择；创建请求携带完整样式快照，之后修改预设不改变任务 |
| 响应式 | 1200×800 与 390×844 切换硬/软字幕及音轨模式 | 无横向溢出；软字幕时隐藏无效的硬字幕样式区；控制台 0 error |

## 签名验证

```bash
# 已安装唯一 App 的签名有效性
codesign --verify --deep --strict --verbose=4 \
  "/Applications/FinalSub.app"

# Gatekeeper（预期 rejected，未做 notarization）
spctl -a -vvv -t exec \
  "/Applications/FinalSub.app"
```

正式外发证据不得只包含 ad-hoc 签名。至少补齐：

- [ ] GUI E2E 或 Tauri smoke 截图/日志
- [ ] Apple Silicon 实机验证
- [ ] Intel / x86_64 实机或 Universal 构建验证
- [ ] Developer ID 签名验证
- [ ] notarization 提交与 `spctl` 通过证据
- [ ] 安装包 `.sha256`

## 产物检查

```bash
# DMG 大小
du -sh "src-tauri/target/universal-apple-darwin/release/bundle/dmg/FinalSub_<version>_universal.dmg"

# 构建 App 已真实清理
test -z "$(find src-tauri/target -type d -path '*/bundle/macos/FinalSub.app' -prune -print)"
```

发布打包、覆盖安装、平台产物深度验收和历史踩坑记录见 [Release SOP](release-sop.md)。

## 2026-10-05 审查修复回归（1.0.14）

- `npm run test:subtitle-document`：验证 ASS 原文档字节保持、样式/标签编辑与拆分、VTT 元数据、LRC offset。
- 校对导入临时字幕，编辑当前行后立即撤销/重做；经侧栏、快捷键、刷新、退出/重开后核对草稿。保存原文件时验证恢复副本与外部修改冲突，双文件第二项写入失败必须回滚第一项。
- 390px 窗口加载校对列表与编辑器，主按钮不裁切；1200×700 展开工具后设置和日志可滚动到达。
- 键盘操作导出格式与简繁菜单（方向键、Enter、Escape）；音色弹窗打开后焦点进入、Tab 循环、Escape 关闭并恢复焦点。
- 快速命令筛选视频后仍显示和执行 ⌘9；不显示 ⌘10。
- 浏览器故障夹具：`/settings?qa=settings-load-error` 显示可重试错误；点击侧栏设置清除夹具参数，再点击重试恢复表单；也可验证“恢复默认并保留旧配置”。后端回归必须确认损坏配置副本完整、健康配置不被重置。该夹具仅在开发 mock 中生效。
- 视频合成选择素材、模式和输出，切页/刷新后恢复；运行中从任务动态回到进度/取消，成功后打开成品和所在目录。安装版必须实跑并解码 MP4/MKV。
- Parakeet 分别核对模型权重和运行环境；准备环境后用固定 WAV 在离线缓存运行。标准源、清华镜像和阿里云镜像的离线缓存均可复用；网络错误不要求修改用户代理/DNS 设置。
- 无视频/暂停时显示当前行，实际播放且命中该行时显示播放中；离开校对页暂停视频。

## 2026-12-23 新界面回归（1.0.17）

界面检查和 README 截图都以浅色外观为准，深色只确认没有被带坏。

- 外观：清空本地数据后首次打开是浅色；手动选过深色或跟随系统的，重启后保持原选择。
- 切页：系统“显示滚动条”设为“始终”时逐页切换，左右分栏不抖动、不闪滚动条。无头 Chrome 默认带 `--hide-scrollbars`，要用 `ignoreDefaultArgs: ["--hide-scrollbars"]` 启动才测得到这类问题。
- 外文界面：切到英文和日文，页面里不出现中文的模型名、音色名和进度文字；首页五条轨道名在 700、1280、1728 三种宽度下都完整显示；`<html lang>` 跟着界面语言变。
- 改时间：校对页点一条字幕的开始或结束时间，输入框不盖住原文和译文；700、1280、1728 三种宽度各看一次。
- 配音音色：把译文语言换成英文、日文，首页和配音页默认换成会说这种语言的音色，手动选过的不会被改掉；音色有口音时给出小字说明，完全不会说时配音轨道显示“不会说…”，但不拦截开工。
- 更新提示：有新版本时，首页横幅和“设置 → 通用”显示发布说明里对应语言那一段的开头（日文界面用英文），不出现标题和“Revision”字样。发布说明因此必须保留 `## English` 和 `## 中文` 两个大段，并各以一段介绍开头。

## 2026-12-25 换页、字幕样式与 VoxCPM2 回归（1.0.18 之后）

- 换页：连续点左侧菜单，旧页面一直留到新页面准备好才换，中间不闪空白，也没有入场动画。
- 字幕样式：见上面“视频合成验收”里的内置样式、字号和旧样式兼容三项。
- VoxCPM2：电脑上有模型和 mlx-audio 环境时，模型管理页写出 Python 的位置并给出“允许使用”。点之前，“我的音色”、配音工作台和新建任务都说要先允许，不说“没有模型”，也没有启动过那个 Python；点之后可以试听、整批配音和一条龙。选“不再使用这个文件夹”，回到要先允许的样子。
- VoxCPM2 是唯一的配音模型、又还没建过音色时，新建任务里打开配音，提示的是“新建音色”，不是“去下载模型”。
- 没有 mlx-audio 环境时，模型管理页说明缺的是运行环境，不提供“允许使用”。

开发 mock 的健康质量报告只用于界面回归，规则正确性仍由 Rust 测试和安装版 IPC 验证。
