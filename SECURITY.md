# 安全问题报告与运行边界

[English](SECURITY.en.md) · [隐私设置](PRIVACY.md) · [普通问题反馈](CONTRIBUTING.md) · [源码验收](docs/SERVICE-ACCEPTANCE.md)

## 私下报告

如果在未同意时出现文件访问、联网、训练、外发或跨档案读取，请停止相关操作。保留本地最小记录，先不要在公开 Issue、PR、截图、视频或 CI 日志里贴出材料。

1. 若仓库已开启私密报告，请用 **Security → Report a vulnerability**。按钮的可用条件见 [GitHub 私密报告说明](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)。
2. 若没有入口，使用维护者已公布的私密渠道。找不到渠道时，只请求建立联系，暂不发送事件详情。本仓库没有指定公开收件地址、响应时限或支持分支清单。
3. 使用合成数据描述应用版本、提交号、操作系统、入口、授权状态、预期边界与实际影响。注明现象是否能在新档案重现。不要附真实样本、令牌、数据库、会话文件、完整日志、模型目录或私有站点地址。
4. 若凭据可能已经泄露，按对应提供方的流程撤销并更换，检查访问记录。删除一条消息或一个文件不会自动撤回已发出的内容。

## 运行前应知道的边界

| 范围 | 当前实现 | 使用时要确认 |
| --- | --- | --- |
| 入口与会话 | [主进程](electron/main.cjs)为主窗口启用沙箱、上下文隔离并关闭渲染器 Node 集成。[本地服务](electron/localServer.cjs)将权限绑定到可信页面 | 仅运行可信源码。桌面开发地址与本地文件入口的宿主绑定不同 |
| 采集与隐私 | [权限合并](src/lib/networkConsent.ts)按修订号处理多窗口开关。[个人入口](src/platform/PlatformRoot.tsx)在私密模式下暂停个人工作区 | 查找、代理、前台情境、反馈与模型授权分别核对 |
| 预计算与执行 | [提前计算](src/lib/service/cycle/precompute.ts)准备候选。[桌面确认](electron/companion.cjs)另行判断当前任务、会话和授权 | 预计算命中不能代替本次文件写入、外部调用或模型切换需要的确认 |
| 中止与超时 | [请求等待](src/lib/service/cycle/limits.ts)在截止后拒收迟到值。主界面响应 **Ctrl + Shift + X** 请求停止 | 已经写出的文件、已经提交的外部操作仍要核对。结果未知时先查状态，避免重复写入 |
| 模型与训练 | [训练控制](electron/trainingLifecycle.cjs)区分训练、对照和激活。实验使用范围与工作空间数据权限分开 | 只加载可信模型及运行环境，检查使用的端点、资料范围、评估和回退条件 |
| 独立站点池 | [HTTP 边界](server/lib/httpBoundary.mjs)区分监听地址、访问策略与路由角色 | 默认使用本机回环。扩展到其他设备前按[部署说明](server/README.md)检查访问范围和密钥管理 |

## 提交修复前

- 在隔离档案中写出明确的允许与拒绝结果，例如确认前取消、旧档案的迟到回执、新版本无法复用旧准备结果。避免将真实事故材料加入测试。
- 按范围运行 `npm run test:privacy`、`npm run test:crawl-policy`、`npm run test:cycle` 或 `npm run test:auto-review`。附上仍未验证的平台和条件。
- 用 `npm run check:source`、`npm run check:git` 复查分发目录和跟踪路径。见[扫描规则](scripts/check-source.cjs)。检查器跳过指定媒体的内容，无法证明压缩包、历史提交、第三方组件或本机资料绝对安全。发布前另行核对实际文件和作者元数据。
