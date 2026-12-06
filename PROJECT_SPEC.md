# 双底抠图台产品规格

同构图物件分别拍在两种已知纯色底片上，在线性色里反解每像素覆盖率和前景颜色，检查残差并导出透明 PNG。

## 操作和规则

导入两张对齐实底图，分别填写底色并解算。将结果叠到第三种底色，切换透明度或残差视图，点选像素核查，再下载透明 PNG。

两张图均须不透明、同尺寸且各边不超过 1024 像素。在线性 sRGB 中用底色差向量投影测算透明度，借两张图的均值恢复前景色。用输入图与重建图的六个通道值计算每像素均方根残差。底色太接近会拒绝求解，输入发生变化时清除旧解。模型要求同一像素的前景在两次合成间保持一致。

## 运行结构

`index.html` 加载 `ui/main.js`。`domain/` 处理领域规则、状态及数值计算。`ui/` 处理交互、呈现及本地文件输入输出。Node.js 构建检查 JavaScript 模块并将网页复制到 `dist/`，静态服务提供这些文件。业务演示调用与页面相同的领域实现。

| 流程 | 正常结果 | 边界行为 | 模块 |
| --- | --- | --- | --- |
| 照片配对 | 验证像素尺寸形状与颜色可求解性 | 尺寸不同、透明或底色近似时拒绝 | `ui/image-import.js`、`domain/input-pair.js`、`domain/conditioning.js` |
| 线性色反演 | 估计覆盖度和未预乘前景色 | 零覆盖时返回透明黑 | `domain/srgb.js`、`domain/alpha.js`、`domain/foreground.js`、`domain/solve-pixel.js` |
| 像素诊断 | 定位残差超阈值点并查看其透明度 | 异常实底像素触发高残差 | `domain/composite.js`、`domain/residual.js`、`domain/diagnostics.js`、`domain/probe.js` |
| 换底及透明图 | 预览生成独立色图，导出使用透明 RGBA | 改变输入或求解失败时禁用导出 | `domain/preview.js`、`domain/encode.js`、`ui/export.js`、`ui/result-state.js` |

## 磨纹玻璃模式（新增）

给一块有双影的磨纹玻璃更换背景（如文字海报），要求换底后两道影的位置和深浅与原标定一致。网页页首「磨纹玻璃模式」与命令行 `tools/glass.js` 共用同一套 `domain/glass-model.js` / `domain/glass-job.js` 实现；原有纯色双底流程与入口保持不变。

### 输入与几何

- 一张黑底玻璃照（同尺寸，给出每个成像像素自身的线性颜色 `A`）。
- 至少三组已对齐的棚拍标定数据，每组含同尺寸裸底图 `B_k` 与带玻璃图 `G_k`；全部图像同尺寸，线性色空间与纯色流程一致（8 位 sRGB 输入经 `srgb.js` 线性化）。
- 摄影师在底图内圈出标定区：网页拖矩形或填 `left,top,right,bottom`（含端点），CLI 还支持高亮蒙版。区内每个成像像素的候选底图位置固定为正上、正下、正左、正右各 1 像素；标定区边缘的邻点仍从整张裸底图读取，因此区域须距图像边缘至少 1 像素，越界直接报出像素与方向。

### 模型与约束

对区内像素 `i`：`G[k,i,c] = A[i,c] + Σ_d w[i,d]·B[k,n_d(i),c]`，其中 `n_d(i)` 是四个正交邻点之一。`w[i,d] ≥ 0`，最多两个位置为正，且权重在所有标定组 `k` 与三通道 `c` 间共用。合格解释还须满足全白底满值约束 `A[i,c] + Σ_d w[i,d] ≤ 1`（等价 `Σw ≤ 1 − max_c A[i,c]`），保证任意同尺寸新底图（线性通道 ≤1）预演都不超满值。

### 判定顺序与交件闸门

1. **列秩闸门**：把四个候选位置各自在全部裸底图中的三通道读数排成四列（每列长 `3×组数`）；若四列中找不到三列线性无关（相对主元容差 `1e-9`），该像素记 `insufficient`，报告坐标并提示补拍差异更大的标定组。
2. **解释枚举**：列秩充分时枚举空集、4 个单点、6 个两点共 11 种支持，用正规方程求最小二乘权重并核对全部 `3K` 个观测的最大通道残差（无噪声线性默认容差 `1e-6`）、非负性与白帽约束；把数值零权重折叠后按（位置集合，权重）去重——零权重位置不参与区分。
3. **唯一性分类**：恰 1 组合格解释为 `unique` 并恢复实际取样位置与比例；0 组为 `noExplanation`（没有合格解释）；≥2 组为 `ambiguous`（仍有多种解释，报告列出每组位置与比例）。
4. 标定区只要有一个像素非 `unique`，整体 `ok=false`，**不能交件**：CLI `calibrate` 退出码 2、只写分类报告 JSON 不写交件；网页禁用导出并在定位图上按类着色。

### 交件与预演

- 交件为单个可重新打开的 `.glass.json`（`format: matte-pair-glass-job` v1）：宽高、标定区、黑底线性色（Float32 base64）、每像素两个方向码（`255` 为空槽）与两个比例（Float32 base64）、统计与元信息；`parseGlassJob` 可在浏览器与 Node 重新打开。
- `renderGlassPreview` / `renderGlassPreviewRgba` 在任意同尺寸新底图上：区内按恢复计划 `A + 两处加权邻点采样` 成像，区外（及无计划像素）逐像素原样显示新底图；尺寸不一致直接拒绝。
- CLI：`calibrate`（`--black`、可重复 `--pair base glass`、`--region` 或 `--region-mask`、`--job`、`--report`、`--tol`/`--rank-tol`；PNG 路径默认残差容差 `0.005`）、`inspect`、`preview`。

### 无噪声验收

`tools/glass-acceptance.js`（由 `npm test` 与 `npm run demo` 执行）以无噪声线性数据验收：240 像素随机双影的位置/比例精确恢复（权重误差 ~1e-14）、新海报（含全白带）预演与真值一致且不超满值、区外原样、交件往返与 PNG/RGBA 字节一致；并构造同色底（列秩 1→需补拍）、单点矛盾（无合格解释）、高黑值白帽淘汰、秩 3 互补双解（正上+正右 vs 正下+正左→多种解释）、秩 3 单贡献零权重折叠唯一、输入校验，以及 CLI PNG 端到端成功与歧义退出码 2。`tools/glass-demo.js` 生成 `examples/glass-demo/` 可读海报场景与样例交件/预演图。

| 磨纹玻璃流程 | 正常结果 | 边界行为 | 模块 |
| --- | --- | --- | --- |
| 标定素材与区域 | 校验组数≥3、同尺寸、区域与邻点边界 | 组数不足、尺寸不一致、区域越界时拒绝并中文报错 | `domain/glass-model.js`（`asLinearImage`、`normalizeRegion`、`calibrateGlass`）、`tools/glass.js`、`ui/glass-mode.js` |
| 列秩检验 | 四列中存在三列线性无关 | 找不到三列独立 → 像素定位 + 提示补拍（`insufficient`） | `domain/glass-model.js`（`columnRank`、`buildPixelColumns`） |
| 稀疏解释与唯一性 | 枚举≤2 支持，恢复位置与共用比例 | 无合格解释 / 多种解释分别归类，任一不唯一即拒交件 | `domain/glass-model.js`（`analyzePixel`、`GLASS_STATUS`）、`domain/glass-report.js` |
| 交件重开与换底预演 | 导出 `.glass.json`，任意同尺寸新底图区内成像、区外原样 | 标定未过禁止建交件；新底图尺寸不符拒绝；全白底不超满值 | `domain/glass-job.js`、`ui/glass-mode.js`、`tools/glass.js`、`tools/png-codec.js` |
