# 双底抠图台

同构图物件分别拍在两种已知纯色底片上，在线性色里反解每像素覆盖率和前景颜色，检查残差并导出透明 PNG。

## 本地启动

需要 Node.js 20 或更高版本及 npm。Linux 可运行，界面采用原生 JavaScript、HTML、CSS，运行不需要安装第三方 npm 包。

```sh
npm run build
npm start
```

浏览器打开 `http://127.0.0.1:8080`。用 `PORT=8081 npm start` 可更换端口。

## 操作

导入两张对齐实底图，分别填写底色并解算。将结果叠到第三种底色，切换透明度或残差视图，点选像素核查，再下载透明 PNG。

## 业务演示

```sh
npm run demo
```

演示以小规模素材验证领域流程与错误处理。

## 滑轨快门合成验收

```sh
npm test
```

在双底抠图之外，`domain/fraction.js`、`domain/matting-chain.js`、`domain/rational-lp.js`、`domain/new-shutter.js`、`domain/proof-sheet.js` 用精确线性分数把两张纯色底旧片重建成瞬时商品的可行集合，再按新快门与滑轨新底合成样张，并区分旧片矛盾、新底缺测与颜色歧义；`domain/png.js` 提供无依赖 PNG 编码，`domain/srgb-exact.js` 沿用工作台的 sRGB 转换。更多规则和入口见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
