# 第一次核对源码

[文档目录](README.md) · [开发环境](../BUILDING.zh-CN.md) · [验收指南](SERVICE-ACCEPTANCE.md) · [提交约定](../CONTRIBUTING.md)

拿到一份咚豆源码后，可以先确认这份代码的版本、启动入口和可复现的示例，再选择需要验证的功能。下列操作都从项目根目录执行。

## 确认代码和环境

```sh
node --version
npm --version
node -p "require('./package.json').version"
npm run check:source
```

项目的运行要求以 [package.json](../package.json) 为准，推荐 Node.js 24。文档文件名中的模块编号与应用版本分开。若使用 Git 工作副本，再记录当前修订和改动范围。

```sh
git rev-parse --short HEAD
git status --short
npm run check:git
```

[源码检查](../scripts/check-source.cjs)识别必要文件、部分不应分发的路径与文本模式。普通模式遍历工作目录并跳过依赖、构建结果等目录。Git 模式按跟踪清单读取当前工作区文件。两种模式都不会替你审阅历史提交和截图内容。

## 不连接外部模型也能验证的路径

1. **源码与设计图。** 运行 `node scripts/verify-evidence.cjs --index`。解析到的节点与箭头应和[架构索引](ARCHITECTURE-AUDIT.md)一致。
2. **工作模块。** 安装依赖后运行 `npm run demo:cycle`。检查首次交付保持原文，采纳后出现两行，撤销后恢复四行。见[演示说明](SERVICE-CYCLE.md)。
3. **桌面界面。** Windows 上运行 `npm run start:electron`。从[小岛](HAVEN.md)打开「整理清单」，使用虚构材料核对拆行和去重。确认界面所选规则与输出一致。
4. **版本边界。** 运行 `node --test scripts/v4-receipt.test.cjs scripts/v4-choices.test.cjs`，确认旧设计和回执无法对新运行生效。

## 选择下一步

| 想核对的内容 | 检查入口 |
| --- | --- |
| 一次任务由哪个进程负责 | [系统架构](ARCHITECTURE.md) · [源码地图](../WORKSPACE.md) |
| 未改动的步骤是否少算一次 | [试算和复用](PREPARATION.md) · [计时口径](TIME-LOGIC.md) |
| 合成样例能证明什么 | [证据边界](ALIGNMENT.md) · [实验方向](RESEARCH-ENGINES.md) |
| 提交前要执行什么 | [验收命令](SERVICE-ACCEPTANCE.md) · [贡献指南](../CONTRIBUTING.md) |

分享复现结果时保留系统类型、应用版本、启动方式、合成输入和命令结果。个人目录、真实问题、模型文件和完整日志应留在本机。
