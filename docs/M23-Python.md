# 组装 Windows x64 便携 Python

[离线发行包](M23.md)使用独立的 `resources/python23`。普通开发时可用 `DONGBEAN_PYTHON` 和 `DONGBEAN_DOC_PYTHON` 指定本机解释器，详见[构建指南](../BUILDING.zh-CN.md)。两者用途不同，开发虚拟环境不能直接作为发行包的 `--python` 输入。

## 准备锁定材料

| 项目 | 选择依据 |
| --- | --- |
| 解释器 | CPython 3.11.9 官方 Windows x64 完整安装版，含脚本读取的标准库和 DLL |
| 本地运行库 | Microsoft.VC143.CRT 14.44.35112 x64 可再分发 DLL 目录，版本号与原生宿主编译器不同 |
| Python 包 | [requirements-python23.txt](../scripts/requirements-python23.txt)指定的 50 个 wheel。选用支持 Windows amd64 和 CPython 3.11 的构建。仅 Torch 从 PyTorch cu128 对应源准备 `2.11.0+cu128` |
| 文件核验 | [python23-lock.json](../scripts/python23-lock.json)按组件记录版本、文件数和摘要。仅版本号一致仍可能因构建来源不同而被拒绝 |

运行包包含推理、训练、系统信息与文档处理库。基础模型、语音识别运行库、Whisper 模型及个人适配器各自管理。不要从日常使用的环境整目录复制包、缓存或配置。

## 从离线 wheel 装配

以下示例在仓库根目录运行。假设已核实的材料位于相邻的 `seed` 目录，`python311` 对应完整安装目录，`wheelhouse` 存放离线 wheel，`Microsoft.VC143.CRT` 包含指定 DLL。把路径改为实际位置。使用新的构建环境和运行包输出目录。

```powershell
$env:DONGBEAN_BUILD_PYTHON = (Resolve-Path ..\seed\python311\python.exe).Path
$env:DONGBEAN_BUILD_CRT = (Resolve-Path ..\seed\Microsoft.VC143.CRT).Path
& $env:DONGBEAN_BUILD_PYTHON -I -m venv ..\build-python23
..\build-python23\Scripts\python.exe -I -m pip install --no-index --find-links ..\seed\wheelhouse --no-deps --only-binary=:all: -r .\scripts\requirements-python23.txt
$env:DONGBEAN_BUILD_SITE = (Resolve-Path ..\build-python23\Lib\site-packages).Path
node scripts/pack-python23.cjs ..\python23-runtime
node scripts/verify-python23.cjs ..\python23-runtime
```

逐条检查退出状态。全部成功后，完整包命令可传入 `--python ..\python23-runtime`。若已有经过校验的同版便携目录，可跳过装配，直接核验该目录。

[Node 装配入口](../scripts/pack-python23.cjs)以 `-I -B -S -X utf8` 调用[文件装配器](../scripts/pack-python23.py)。它按允许的目录读取 wheel 的 RECORD、文件长度与摘要，按组件比对锁文件，并对标准库与运行库做相同的来源约束。少数文档包若在指定环境中缺失，脚本还会到同一解释器的基础安装目录查找，仍需与锁匹配。失败时核对版本、wheel 构建、目录结构和链接，保留原锁作为核查依据。

## 核验与隔离范围

[校验器](../scripts/verify-python23.cjs)的 `verify(root)` 检查 `python23-files.json` 的固定摘要、目录内容和逐个文件的摘要，拒绝意外文件和链接。命令行还会执行 `run`，在临时目录中用随包解释器测试路径隔离、依赖导入、CPU 张量、系统信息、表格读写及 PDF、Word、演示文稿和图像初始化。该检查会运行实际二进制文件，请只对可信材料使用。测试禁用 GPU，不加载完整模型，也不验证训练或麦克风。

`python311._pth` 仅列出运行包根、`DLLs`、`Lib` 和 `Lib/site-packages`，未启用 `import site`。这限制 Python 模块查找范围，不提供系统级进程隔离。运行包内保留解释器许可、[组件声明](../scripts/python23-notices.txt)与允许的包许可文件。分发前需另行核查各组件的再分发条件。
