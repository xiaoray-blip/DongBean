# 可选的 Windows 媒体执行器

首页「播放器」提供影音任务入口。本页所说的 FFmpeg 是「外部程序」里的处理工具，供指定动作生成报告和媒体结果。播放、[麦克风听写](M37.md)和引导朗读各有自己的实现。普通构建与[完整离线包](M23.md)都不会帮用户安装 FFmpeg。

## 输入与交付

[连接器](../electron/connectorsV5.cjs)每次只收一份材料。宿主解析输入后，经固定参数和管道向已核验的程序传送数据。界面不能向动作追加路径、命令行开关、任意滤镜或网络地址。

| 「外部程序」动作 | 接受的材料 | 结果 |
| --- | --- | --- |
| 数据图表 `chart` | 数值表，或两列标签与数值 | PNG 图表 |
| 视频 `movie` | 同上，按输入顺序绘制 | MP4 图表动画 |
| 音频 `audio` | 支持的 PCM WAV，或 40 至 4000 Hz 的频率值 | 16 kHz 单声道 WAV |
| 波形图 `waveform` | 支持的 PCM WAV | PNG 波形 |

文本使用 UTF-8，最多 65,536 字节。数列限 1 至 128 个有限值，百分数和普通数值不能混用，频率不接受百分号。WAV 需为 16 位 PCM，8 至 48 kHz，单声道或双声道，同时满足 90 秒与 8 MiB 上限。这里没有通用视频编辑器或任意媒体转码入口。

## 选择并验证程序

1. 在完整桌面端启用本机加密档案，进入「外部程序」的「会话授权」。勾选所需动作。如果要读取外部文件或新建报告，分别申请相应权限。
2. 固定安装路径由连接器核对指定版本。使用独立文件时，在「自选程序版本」勾选 FFmpeg，再点「向系统申请」，通过系统选择器选定 `ffmpeg.exe`，检查路径和动作后确认。重新申请会替换本次会话原有权限。
3. 选定动作，点「用合成样例验证兼容性」。[便携执行器](../electron/portableV6.cjs)按文件身份、摘要及依赖核验，支持清单中记录的 n4.3.2-160 和 9.0.2 对应字节版本。文件名或版本字符串相同不足以通过。自选文件失效时不会自动换成固定安装。
4. 选择材料，再核对本轮执行与输出。授权范围或文件身份有变时先重新选择并验证。使用结束后可「撤销本次会话授权」。

## 从已有离线 wheel 准备 9.0.2

[准备脚本](../scripts/prepare-ffmpeg.py)对应 PyPI 的 imageio-ffmpeg 0.8.2 Windows amd64 wheel。请通过可信来源另行取得并核验使用及分发条件。脚本仅读取本机文件，不联网、不安装 wheel、不修改 PATH。下表是源码固定值，摘要匹配只能确认字节一致。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `imageio_ffmpeg-0.8.2-py3-none-win_amd64.whl` | 38,893,844 | `c5d528e1daa9c17c71d7a600c31e1a0983ca739a20dd014159b2b7431b0b1ea7` |
| `imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v9.0.2.exe` | 105,423,872 | `3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec` |

在仓库根目录使用 PowerShell 和 Python 3.11，示例把材料放在源码树外。两个路径都要解析为本机绝对路径。

```powershell
$wheel = (Resolve-Path -LiteralPath '..\offline\imageio_ffmpeg-0.8.2-py3-none-win_amd64.whl').Path
$media = Join-Path $env:TEMP ('media-' + (New-Guid).ToString('N'))
python -B scripts/prepare-ffmpeg.py $wheel $media
if ($LASTEXITCODE) { throw '请核对输入与输出目录' }
```

返回 0 后可选择 `$media` 下的 `ffmpeg.exe`。准备失败返回 1，目标文件已存在返回 2，不会覆盖原文件。

## 验证的两种范围

`node --test scripts/portableV6.test.cjs` 覆盖程序选择、错误文件、依赖变化与授权控制，部分用例限定 Windows。[整组实机验证](../scripts/verify-portable.cjs)需要根依赖、已构建引擎和受支持的 Node、Git、7-Zip、FFmpeg。以下命令会实际运行程序处理合成样例，宜在专用测试环境使用。

```powershell
npm run build:engine
if ($LASTEXITCODE) { throw '引擎构建失败' }
node scripts/verify-portable.cjs release/engine --ffmpeg (Join-Path $media 'ffmpeg.exe')
```

可另用 `--node`、`--git` 和 `--sevenZip` 指定匹配的程序文件。脚本先检查七种动作，再验证语法、差异、图表和归档组合。存在引擎入口时还核对 TSV、Markdown、MP4、WAV、PNG 与 ZIP 的交付顺序。其他执行器缺失也会造成整组失败，先看失败的动作名称。该脚本不验证真实用户素材、办公账号或发布流程。
