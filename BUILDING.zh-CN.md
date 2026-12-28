# 从源码运行咚豆

当前 [package.json](package.json) 声明 `dongbean@0.19.0-m37.1`、Node.js ≥ 22.12.0、Electron 45.8.2。建议使用与 [CI](.github/workflows/ci.yml) 相同的 Node.js 24 和 npm。桌面测试任务使用 Windows 和 Python 3.11。文件名里的 M22、M36、V4 和 V8 标识不同模块，不能据此选择安装包版本。

只预览网页可直接从下面的网页命令开始。要使用完整本机协作，请在 **Windows x64** 的本地可写目录中构建桌面版。以下命令均从根目录运行，示例使用 PowerShell。

## 启动与隔离

```powershell
node --version
npm --version
npm ci
```

首次安装通常需要取得 npm 包和 Electron 运行文件。保留根项目的安装脚本。仅做网页检查时可像 CI 一样在安装前设置 `ELECTRON_SKIP_BINARY_DOWNLOAD=1`，之后要运行桌面需清除该变量并重装依赖。

**网页**　执行 `npm run dev -- --host 127.0.0.1`，打开终端打印的地址。默认端口 5173。显式指定回环主机可限制监听范围。生产构建用 `npm run build`，然后用 `npm run preview -- --host 127.0.0.1` 预览。子路径托管可在构建进程设置 `VITE_BASE`。[Vite 配置](vite.config.ts) 为网页生成 PWA 资源。浏览器可打开界面，不能直接使用 Electron 档案、文件选择桥和操作系统工具。独立站点池服务也无法补上这些桌面接口。

**桌面**　[Windows 构建步骤](electron/buildWindowsV5.cjs) 使用 .NET Framework 4.x 的 64 位 C# 编译器、WPF 和 UI Automation 程序集。脚本固定了系统目录。以下两项应返回 True，也要核对脚本所列的其余引用。非 Windows 会跳过这一编译步骤。

```powershell
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
Test-Path (Join-Path $framework 'csc.exe')
Test-Path (Join-Path $framework 'WPF\UIAutomationClient.dll')
npm run start:electron
```

`start:electron` 先运行 `build:desktop`，再启动 Electron，默认使用当前账户的应用档案。若要从空白环境试用，将上面最后一行替换为以下两行。该临时档案会留在本地。

```powershell
npm run build:desktop
& .\node_modules\.bin\electron.cmd . "--user-data-dir=$env:TEMP\DongBean-$(New-Guid)"
```

[引擎构建器](scripts/compile-engine.cjs) 由 `npm run build:engine` 启动，编译 `core.cjs` 和 `serviceAgent.cjs`，按清单复制宿主文件并构建 Windows 助手，默认输出到 `release/engine/`。`build:desktop` 再执行 TypeScript 和桌面 Vite 构建，使用相对资源路径，不注册 PWA。网页、英文和桌面产物共用 `dist/`，切换目标应重新构建，避免并行写入。

`npm run dev:electron` 适合热更新界面。它需要本机 5173 端口空闲，既不重建引擎，也不会走 [main.cjs](electron/main.cjs) 中本地文件的 `companion.bind` 分支。排查本机能力请用本地桌面构建。英文脚本、语言覆盖范围见 [English regional build](src/en/README.md)。修改三维场景时还需按[小岛编译说明](tools/island-scene/README.md)重建已有的生成文件。

## 选择验证命令

| 命令 | 实际范围和前提 |
| --- | --- |
| `npm run check:source` | 扫描当前文件树，检查必要文件、私有目录、可疑凭据、许可与二进制。检查前移出本机模型等私有资产 |
| `npm run check:git` | 用 Git 跟踪清单选择文件。纯源码副本应使用上一项 |
| `npm run check:web` | 权限、抓取边界、发现、M37 对话、演进测试和双语网页构建 |
| `npm run check:desktop` | 重建桌面，运行架构、周期、工作区、核心、场景、反馈、模型、自适应、持续协助、平台、首页、任务资源和设置等测试。需要可启动 Electron 的环境 |
| `npm run check` | 按顺序执行源码、网页和桌面三项检查。不会生成安装包 |
| `npm test` | 独立的浏览、学习、知识、排序与演进等回归链，含 Electron 测试。不能替代上面的组合检查 |
| `npm run test:architecture` / `npm run test:v4` | 前者先编译引擎并运行 `v4-*.test.cjs`。后者串联 M16、M22、V2、V3 和 V4 的协作模块测试 |
| `npm run test:m24` / `npm run test:m37` | 前者重建引擎并测需求、场景、草稿和设置。后者仅测倾听和对话逻辑 |
| `npm run test:haven` / `npm run test:task-resources` / `npm run test:settings` | 先执行 `npm run build:desktop`。单跑这些脚本不会自动更新桌面产物 |

要复用 CI 的解释器选择，可在有 Python 3.11 的终端将 `(Get-Command python.exe).Source` 同时赋给 `$env:DONGBEAN_PYTHON` 与 `$env:DONGBEAN_DOC_PYTHON`。测试通过仅说明选定环境和用例的结果。真实模型、外部应用、显卡、音频设备和安装器应分别验收。

## 可选运行材料

根项目安装不会下载模型、离线 Python 包或语音权重。开发版在启动进程读取本机路径，建议把材料与源码分开保存。

| 配置 | 用途 |
| --- | --- |
| `DONGBEAN_PYTHON` | 本机推理、计算及训练的 Python 可执行文件。引擎还有项目虚拟环境的候选路径 |
| `DONGBEAN_DOC_PYTHON` | 文档导入与本机听写的 Python 可执行文件，需有对应依赖 |
| `DONGBEAN_MODEL` | 完整本地 Qwen 模型目录，含配置、分词和 safetensors 权重。桌面宿主若找到 `tools/companion/model/` 会优先传给引擎 |
| `tools/companion/audio-runtime/` 和 `tools/companion/whisper-base/` | 开发版离线听写使用的运行库和模型，详见[语音路径](docs/M37.md) |

[模型管理](docs/MODELS.md)说明本地模型与外部服务的选择。视频处理另见[媒体执行器](docs/V4-MEDIA.md)。本地桌面不保证所有请求都离线，具体取决于已授权的服务和外部资源。

## 独立站点池

[桌面服务](electron/desktopServices.cjs)启动[回环子进程](electron/localServer.cjs)，自动选端口，数据位于当前档案的 `browse-data`。启动抓取、每日抓取、实时预热和管理部署默认关闭。需要单独测试服务时，另开终端执行下面的本地示例。启动后可从另一终端检查 `http://127.0.0.1:8787/health`，用 Ctrl+C 停止。

```powershell
$env:BROWSE_BIND_HOST = '127.0.0.1'
$env:PORT = '8787'
$env:BROWSE_DATA_DIR = Join-Path $env:TEMP "DongBean-pool-$(New-Guid)"
$env:BROWSE_DAILY_CRAWL = '0'
$env:BROWSE_CRAWL_ON_START = '0'
$env:BROWSE_REALTIME_CRAWL = '0'
$env:BROWSE_REALTIME_WARM = '0'
$env:BROWSE_API_KEY = (New-Guid).ToString('N')
npm run browse:import
npm run browse:server
```

独立服务有自己的监听与调度配置，详见[服务端说明](server/README.md)。管理密钥只应保留在服务进程环境。远程部署会上传文件并请求重启服务，不属于本地构建或验证步骤。

## Windows 制品

- `npm run build:electron` 执行桌面构建并用 electron-builder 生成 Windows NSIS 和便携目标，输出到 `release/`。打包工具可能另需下载。资源清单不含完整 Python、模型和语音目录。
- `npm run dist:m37` 走[离线包流程](docs/M23.md)，需要另备运行材料、原生工具链及两个全新目录。先核对 [Python 运行包](docs/M23-Python.md)和[原生工具](docs/M22-Native.md)。没有匹配材料时仍可构建普通桌面版。

分发前应核对包内许可、签名状态及实际安装结果。不要把用户档案、密钥、构建缓存或本地运行材料提交到源码树。
