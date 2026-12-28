# 本机协作引擎的入口与请求协议

面向桌面集成与模块开发。运行应用请先看[构建指南](../BUILDING.zh-CN.md)。桌面、工具与任务模块都由根项目的同一构建清单装配。

## 先分清调用者

| 入口 | 调用链与边界 |
| --- | --- |
| 完整桌面 | [主进程](../electron/main.cjs)载入桌面文件，绑定 [preload](../electron/preload.cjs) 与 [companion](../electron/companion.cjs)。协作请求须来自已绑定窗口的同一主框架，当前 URL 和入口都要匹配 |
| 环回开发页 | `npm run dev:electron` 启动 Vite 并加载本地 HTTP 页面。部分桌面服务可用于调试，完整引擎的文件页面绑定不会在此处建立 |
| 普通浏览器和嵌入网页 | 没有受信桌面主框架身份。不能把网页参数、模型回答或导入文档当成设备授权 |
| 独立宿主 | 编译后直接调用 `openEngine(options)`，或通过私有标准输入输出管道使用。由宿主负责配置能力、展示准确预览、等待用户选择并处理取消 |

[构建器](../scripts/compile-engine.cjs)将 [coreV2.ts](../src/lib/coreV2.ts) 和 [serviceAgent.ts](../src/lib/serviceAgent.ts) 编译至 `release/engine/`，再依清单放入 [engine.cjs](../scripts/engine.cjs) 和受信模块。脚本源目录没有完整运行布局。请使用编译后的入口。已安装应用从包内资源目录加载。

## 最小验证

在根目录安装依赖后运行下面两行。第二行向新建的临时引擎查询运行状态，用完关闭管道，不开档案或调度。

```powershell
npm run build:engine
'{"request":"probe","op":"runtime"}' | node release/engine/engine.cjs
```

管道每行一个 UTF-8 JSON 对象，等待上一条响应后再发送下一条。成功响应有 `id`、`ok`、`value`，失败有 `ok: false` 和 `error`。`request` 作为响应关联标识，截取前 60 个字符。普通请求串行，停止和忙时的窗口撤权有专门处理。不要把该管道暴露为公开 HTTP 接口。

模块方式适合需要控制生命周期的可信本机程序。下面是从根目录运行的 CommonJS 片段。

```js
const { openEngine } = require("./release/engine/engine.cjs")
async function inspectRuntime() {
  const engine = openEngine()
  try {
    return await engine.dispatch({ op: "runtime" })
  } finally {
    engine.close()
  }
}
inspectRuntime().then(console.log).catch(console.error)
```

`runtime` 查看当前模型进程的运行状态，冷启动没有模型说明属于正常情况。`status` 查看个人核心状态，可能包含用户内容。`machine` 探测设备、推理与训练条件和已知动作，会检查本机环境。探测成功不代表已授权或已试运行外部软件。

## 确认和中断

变更请求可能返回 `kind`、`preview`、`token` 和 `until`。展示这一次的对象、读写范围、目标及副作用。本人接受后才传 `confirm` 与当前令牌，放弃用 `discard`。核心和持续协作常见预览期限为 10 分钟，其他票据可能更短，始终使用实际返回值。若获得新的预览需再次核对。过期、上下文变化、切换档案或重启后重新请求，不回放旧确认。

[桌面宿主](../electron/companion.cjs)另行处理 `enableContinuity`、`grantSession`、`voice`、`pickFolder` 等操作。直接启动引擎不会创建 Electron 系统选择器。独立管道由启动参数规定能力，不能靠传入同名 JSON 字段扩大授权。

桌面内按 Ctrl + Shift + X 会中断工作、关闭语音和项目读取会话并清理本次设备授权。独立宿主使用 `stop` 中断后还应正确结束会话。停止不会自动撤回已写文件或第三方应用已经完成的操作。恢复调度前核对仍获准的任务。

## 定位问题

- 桌面能打开、引擎不可用时，确认启动的是本地文件构建，`release/engine/` 与应用产物来自同一份源码，且未处于私密或安全启动限制中。
- 需要持久工作时见[档案与调度](M22-Continuous.md)。程序与同步见[连接器](M22-Connected.md)，窗口交互见[协作操作](M22-Collaborative.md)。
- `npm run test:core` 覆盖核心模块选集。[引擎构建测试](../scripts/engine-build.test.cjs)检查构建逻辑，[桌面宿主测试](../scripts/desktopV3.test.cjs)检查确认与主框架边界。`npm run test:m22` 先运行 `test:m16`，再测画布、工坊、语音和工作流等模块，完整桌面检查入口是 `npm run check:desktop`。
