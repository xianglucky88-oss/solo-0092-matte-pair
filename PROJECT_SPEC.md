# 双底抠图台产品规格

同构图物件分别拍在两种已知纯色底片上，在线性色里反解每像素覆盖率和前景颜色，检查残差并导出透明 PNG。

## 操作和规则

导入两张对齐实底图，分别填写底色并解算。将结果叠到第三种底色，切换透明度或残差视图，点选像素核查，再下载透明 PNG。

两张图均须不透明、同尺寸且各边不超过 1024 像素。在线性 sRGB 中用底色差向量投影测算透明度，借两张图的均值恢复前景色。用输入图与重建图的六个通道值计算每像素均方根残差。底色太接近会拒绝求解，输入发生变化时清除旧解。模型要求同一像素的前景在两次合成间保持一致。

## 运行结构

`index.html` 加载 `ui/main.js`，继续提供原来的纯色双底入口。`reshoot.html` 加载 `ui/reshoot-main.js`，提供一次补拍选板与实底预览流程。`domain/` 处理领域规则、状态及数值计算。`ui/` 处理交互、呈现及本地文件输入输出。Node.js 构建检查 JavaScript 模块并将网页复制到 `dist/`，静态服务提供这些文件。业务演示调用与页面相同的领域实现。

| 流程 | 正常结果 | 边界行为 | 模块 |
| --- | --- | --- | --- |
| 照片配对 | 验证像素尺寸形状与颜色可求解性 | 尺寸不同、透明或底色近似时拒绝 | `ui/image-import.js`、`domain/input-pair.js`、`domain/conditioning.js` |
| 线性色反演 | 估计覆盖度和未预乘前景色 | 零覆盖时返回透明黑 | `domain/srgb.js`、`domain/alpha.js`、`domain/foreground.js`、`domain/solve-pixel.js` |
| 像素诊断 | 定位残差超阈值点并查看其透明度 | 异常实底像素触发高残差 | `domain/composite.js`、`domain/residual.js`、`domain/diagnostics.js`、`domain/probe.js` |
| 换底及透明图 | 预览生成独立色图，导出使用透明 RGBA | 改变输入或求解失败时禁用导出 | `domain/preview.js`、`domain/encode.js`、`ui/export.js`、`ui/result-state.js` |
| 一次补拍选板 | 枚举首拍全部解释与可能档号，按最坏通道范围推荐候选板 | 候选少于两块、边界非法或分数同序时按登记顺序处理 | `domain/reshoot-case.js`、`domain/reshoot-interval.js`、`domain/reshoot-planner.js`、`ui/reshoot-main.js` |
| 实际档位回收出稿 | 用确认板和实际三通道档号收缩 t 区间，全部满足限值后按中点生成实底 RGBA/PNG | 档号冲突标无解；范围超限标仍不确定并禁止出稿 | `domain/reshoot-recovery.js`、`domain/reshoot.js`、`ui/reshoot-main.js`、`tools/reshoot-acceptance.js` |
