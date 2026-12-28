# 小岛场景开发

[World.js](World.js) 是三维模块的入口。[Garden.js](Garden.js) 和 [Props.js](Props.js) 分别负责地形植被和可交互物件，[Scenery.js](Scenery.js) 处理布景并提供独立预览，[Cottage.js](Cottage.js) 定义小屋。角色的姿态和外观由宿主传入，可追到 [beanModel.ts](../../src/platform/beanModel.ts)。

## 何时重编

应用直接动态导入仓库里的 [islandCore.js](../../src/platform/islandCore.js)。正常运行主应用无需在本目录装包。改动本目录的场景源码、升级 Three.js 或缺少生成文件时，在仓库根目录执行以下命令。已安装根依赖可略过第一行。

```powershell
npm ci
npm ci --prefix tools/island-scene --ignore-scripts
node tools/island-scene/compile.cjs
npm run build:desktop
```

[compile.cjs](compile.cjs) 使用根目录的 esbuild 和子项目[锁文件](package-lock.json)中的 Three.js 0.170.0，生成适用于浏览器的 ES2022 ESM，并将 Three.js 许可证写入文件头。主项目的构建脚本不会自动重跑这一步。只看网页时最后一行可换成 `npm run build`。改动导出或回调参数需同步更新 [islandCore.d.ts](../../src/platform/islandCore.d.ts)，并复核 [Three.js 许可](../../LICENSES/three-MIT.txt)。

## 同一场景的两种宿主

- 当前首页经 [Haven](../../src/platform/Haven.tsx) 挂载 [HavenWorld](../../src/platform/HavenWorld.tsx)。物件标识对应六类任务。拖动期间引擎更新坐标表，释放时宿主接收变化。完成布置后首页把手选列表和坐标写入本地偏好，取消则恢复上次保存值。探索时展示的工具不等于保存的桌面。
- [IslandWorld](../../src/platform/IslandWorld.tsx) 是 [Desk36](../../src/space/Desk36.tsx) 的工作区视图，传入的是组件列表。它按工作区 ID 在内存中保留位置，刷新后不可依赖。不要用这套行为推断首页是否保存成功。

两者均通过 `createWorld` 接收场景实例。宿主决定任务切换、保存和权限。布景编辑器还可以用 `createPreview` 单独绘制预览。卸载时调用 `dispose()`，清理动画、监听器、观察器和图形资源。

## 交互检查

画布获得焦点后用方向键或 WASD 移动，回车或空格接近最近的物件。检查点地面、拖动视角、滚轮缩放、布置时拖动物件及重置。普通模式重置视角，编辑模式还会恢复物件默认位置。切到后台后检查动画暂停，返回前台检查交互恢复。再核对减少动态效果、键盘按钮和 WebGL 不可用时的轻量入口。

完成桌面构建后可运行 [首页冒烟测试](../../scripts/haven-smoke.cjs) `npm run test:haven`。实际显卡上的渲染、触摸手势与图形上下文丢失仍需单独检查。
