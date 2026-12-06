# 双底抠图台

同构图物件分别拍在两种已知纯色底片上，在线性色里反解每像素覆盖率和前景颜色，检查残差并导出透明 PNG。
另含**磨纹玻璃模式**：用黑底玻璃照与至少三组对齐的棚拍标定（裸底图 + 带玻璃图），逐像素复原磨纹玻璃双影的取样位置与比例，产出可重新打开的玻璃交件，并在任意同尺寸新底图（如文字海报）上预演，保证两道影的位置和深浅与原标定一致。

## 本地启动

需要 Node.js 20 或更高版本及 npm。Linux 可运行，界面采用原生 JavaScript、HTML、CSS，运行不需要安装第三方 npm 包（磨纹玻璃 CLI 的 PNG 编解码只用 Node 内置 `zlib`）。

```sh
npm run build
npm start
```

浏览器打开 `http://127.0.0.1:8080`。用 `PORT=8081 npm start` 可更换端口。

## 纯色双底流程（保留不变）

导入两张对齐实底图，分别填写底色并解算。将结果叠到第三种底色，切换透明度或残差视图，点选像素核查，再下载透明 PNG。

## 磨纹玻璃模式

### 规则与模型

- 输入：一张**黑底玻璃照**（给出每个成像像素自身的颜色 `A`）+ **至少三组**已经对齐的棚拍标定数据，每组含同尺寸的**裸底图** `B_k` 与**带玻璃图** `G_k`；所有图像同尺寸。
- 摄影师在底图内圈出**标定区**（网页上拖矩形或填坐标；CLI 支持矩形或高亮蒙版）。区内每个成像像素的候选底图位置只有**正上、正下、正左、正右各 1 像素**；标定区边缘的候选邻点仍从整张裸底图读取（因此标定区距图像边缘至少留 1 像素）。
- 每个成像像素**最多从两个候选位置**透过底图，各位置透过比例非负，并在所有标定组与三个颜色通道之间共用：

  `G[k,i,c] = A[i,c] + Σ_d w[i,d] · B[k, neighbor(i,d), c]`

- 解必须同时重现所有组的玻璃照；且**全白底**时每个通道不得超过满值：`A[i,c] + Σ_d w[i,d] ≤ 1`。
- 对每个标定像素，把四个候选位置在全部裸底图中的三通道读数排成四列（每列长度 `3×组数`）。若找不到三列线性无关的读数，该像素判为**标定不足**，报告坐标并提示补拍。
- 列秩充分后，枚举空集/单点/两点共 11 种支持，求非负、满足白帽约束的精确解释，折叠零权重位置后去重：
  - 恰有一组解释 → **唯一**，写入交件计划；
  - 零组合格解释 → **没有合格解释**（数据矛盾、对齐/线性化问题或违反满值约束）；
  - 两组及以上 → **仍有多种解释**，报告列出每组位置与比例。
- 标定区只要有一个像素不能唯一确定就**不能交件**；CLI 退出码为 2，并写出分类报告 JSON。

### 网页操作

`npm start` 后在页首切换到「磨纹玻璃模式」：导入黑底玻璃照与三组（可继续增加）标定对 → 在第一组裸底图上拖出标定区（或填坐标）→ 开始标定。报告区给出分类统计、终端风格报告和问题像素定位图（黄=需补拍，红=无合格解释，紫=多种解释）。通过后可：

- **导出玻璃交件** `glass-job-<宽>x<高>.glass.json`（内嵌黑底线性色与每像素两个方向+比例）；
- 用「重新打开交件」载入该文件；
- 选择任意**同尺寸新底图**（文字海报）即出预演：区内按恢复的实际取样位置和比例成像，区外原样显示新底图，并可下载预演 PNG。

### 命令行

```sh
# 标定（PNG 按 sRGB 解码并线性化；--pair 可重复，至少三组）
node tools/glass.js calibrate \
  --black out/glass-acceptance/black.png \
  --pair out/glass-acceptance/base0.png out/glass-acceptance/glass0.png \
  --pair out/glass-acceptance/base1.png out/glass-acceptance/glass1.png \
  --pair out/glass-acceptance/base2.png out/glass-acceptance/glass2.png \
  --region 4,4,23,15 \
  --job glass-job.glass.json --report glass-report.json --tol 0.005

# 重新打开交件查看计划
node tools/glass.js inspect --job glass-job.glass.json

# 在任意同尺寸新底图上预演并写出 PNG
node tools/glass.js preview --job glass-job.glass.json --base poster.png --out preview.png
```

`--region 左,上,右,下` 为含端点的整数矩形；也可用 `--region-mask mask.png`（红通道 >127 的高亮像素为标定区）。`--tol` 是线性光最大通道残差容差，CLI 默认 `0.005` 适配 8 位 PNG 量化；**无噪声线性数据验收**直接调用领域 API（默认容差 `1e-6`）。

### 领域 API（无噪声验收入口）

```js
import { calibrateGlass, buildGlassReport } from './domain/glass-model.js';
import { createGlassJob, serializeGlassJob, parseGlassJob, renderGlassPreviewRgba } from './domain/glass-job.js';

const result = calibrateGlass({
  black: { width, height, data: Float64Array /* 线性 RGB，长度 W*H*3 */ },
  sets: [ { base: {width,height,data}, glass: {width,height,data} }, /* ≥3 */ ],
  region: { left, top, right, bottom }, // 或 { mask: Uint8Array(W*H) }
});
if (!result.ok) { console.log(buildGlassReport(result)); /* 分类报告 */ }
const job = createGlassJob(result);          // 仅 ok 时可创建
const text = serializeGlassJob(job);          // 可重新打开的 .glass.json
const reopened = parseGlassJob(text);
const rgba = renderGlassPreviewRgba(reopened, newPosterImage); // 区外为新底图原样
```

字节 RGBA/RGB 图像（`{width,height,pixels}`，sRGB）会经 `domain/srgb.js` 的线性表自动转换。

## 业务演示与验收

```sh
npm run demo            # 原有纯色双底流程断言 + 磨纹玻璃全套无噪声验收（含 CLI 端到端）
npm test                # 仅磨纹玻璃无噪声验收（13 组断言，覆盖全部判定分支）
npm run glass:accept    # 同 npm test
npm run glass:demo      # 生成可读的合成海报场景到 examples/glass-demo/（交件、报告、预演、重建图）
```

`tools/glass-acceptance.js` 以无噪声线性数据验收：精确恢复 240 个像素的双影位置/比例（误差 ~1e-14）、新海报预演与全白满值约束、交件序列化重开、列秩不足/无合格解释/互补双解歧义三类失败、白帽淘汰、零权重折叠、输入校验，以及 CLI 经 PNG 标定→inspect→preview 的字节级一致和歧义退出码 2。

## 结构

`index.html` 加载 `ui/main.js`（页首可切换两种模式）。`domain/` 处理领域规则、状态及数值计算；`ui/` 处理交互、呈现及本地文件输入输出。Node.js 构建检查 JavaScript 模块并将网页复制到 `dist/`，静态服务提供这些文件。

| 流程 | 模块 |
| --- | --- |
| 纯色双底（原有） | `domain/srgb.js`、`alpha.js`、`foreground.js`、`solve-pixel.js`、`solve.js`、`composite.js`、`preview.js`、`encode.js` 等 |
| 磨纹玻璃标定与判定 | `domain/glass-model.js`（候选列、列秩、稀疏支持枚举、唯一性分类）、`domain/glass-report.js` |
| 玻璃交件与换底预演 | `domain/glass-job.js`（序列化/重开、按计划成像、RGBA 编码） |
| 磨纹玻璃网页模式 | `ui/glass-mode.js`、`index.html`、`style.css` |
| 磨纹玻璃 CLI / 验收 / 演示 | `tools/glass.js`、`tools/glass-acceptance.js`、`tools/glass-demo.js`、`tools/png-codec.js` |

更多规则和入口见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
