# 第三方组件与随附声明

[English](THIRD_PARTY_NOTICES.en.md) · [项目许可](LICENSE) · [分发说明](LEGAL.md)

本清单按材料进入项目的方式整理。完整版本号以对应锁文件及实际构建结果为准。请保留源码树中的原始声明。

## 随源码提供

| 材料 | 来源与位置 | 需要保留的说明 |
| --- | --- | --- |
| 沿用的早期代码 | 历史 Dongni 部分 | [原 MIT 声明](LICENSES/legacy-dongni-MIT.txt)，适用于原始部分 |
| 3D 场景 | [场景源码和重建说明](tools/island-scene/README.md)、[场景锁文件](tools/island-scene/package-lock.json)和[预打包模块](src/platform/islandCore.js) | 模块中包括 Three.js 0.170.0。保留 [Three.js MIT 声明](LICENSES/three-MIT.txt) |
| 界面媒体 | `src/platform` 下场景图 `city`、`dawn`、`islet`、`moon`、`studio`、`windmill`，声音 `finish`、`forest`、`pick`、`turn`，短片 `intro.webm`，以及[站点图标](public/favicon.svg) | 项目美术素材中含生成式工具辅助制作的内容。保留来源信息，分发替换素材时另列授权 |
| 项目截图 | [小岛](docs/images/island.png)和[清单工具](docs/images/list-tool.png)取自桌面构建，使用临时档案和示例数据 | 供项目首页和文档使用，默认桌面安装包不包含这两张截图 |
| 技术插图 | [技术报告](docs/SERVICE-CYCLE.md)中的五张示意图根据项目架构与实现绘制 | 供 GitHub 文档展示，默认桌面安装包不包含这些图 |
| 站点与工具资料 | [静态站点目录](public/browse-sites/)及应用内的链接和说明 | 产品名、网站、内容和外部软件归各自权利人管理，链接不赋予再分发许可 |

## 安装或构建时引入

- [根清单](package.json)和[锁文件](package-lock.json)列出 React、React DOM、Electron、Vite 及其他依赖。随桌面运行时引入的 Chromium 和其他二进制组件，需要按安装内容保留上游许可和通知。
- [Python 版本锁](scripts/python23-lock.json)、[安装清单](scripts/requirements-python23.txt)和[组件声明](scripts/python23-notices.txt)用于另行准备的运行环境。逐项核对 CPython、PyTorch、CUDA 组件及文档解析库。PyMuPDF 的 AGPL 或商业许可见组件声明。
- 源码包不附 Python 解释器、已安装依赖目录、基础模型、语音模型、私人适配器或另行下载的模型资源。

## 打包时核对

`package.json` 的 `build.extraResources` 列出了 `LICENSE.dongbean.txt`、`LICENSES` 和本说明的复制规则。请在每个实际目标中检查这些文件及上游自带的许可文件。另加的模型、系统库、原生工具和媒体需要单独记录版本及授权范围。
