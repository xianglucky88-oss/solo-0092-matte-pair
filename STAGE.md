# 双底台 · 多板位编排解算（stage 子系统）

在原「两张已知纯色底反解」工具之上，本目录新增 `domain/stage-*.js` 实现题目所述的
**多互换背板、候选色卡、统一增益、全解释确认、预演与无解回退** 完整闭环。
业务演示 `tools/stage-demo.js` 与命令行 `tools/stage-cli.js` 调用同一套领域实现；
`npm run demo` 末尾自动执行全部场景断言。

## 规则到实现的对应

| 题目规则 | 实现 |
| --- | --- |
| 两张对齐照片、各自圈出互不重叠板位 | `stage-model.js` `rasterizeSlots` / `buildOverlayRegions`（矩形/多边形光栅化，叠加两图切分得到原子区域） |
| 每板位给候选色卡编号与已知线性色值 | 实例 `cards` 目录 + `slots[].candidates`；`validateInstance` 校验 |
| 同一色卡在同一张照片只能占一个板位 | `stage-assign.js` 回溯枚举板位→色卡的**单射**指派 |
| 空底见证像素 | 每槽 `witnesses[{x,y}]`；`stage-gain.js` 把每个像素/通道的 `|m/g−c|≤ε` 转成增益区间 |
| 灰阶见证块 + 各自正增益允许范围 + 全图同一增益 | `grayBlocks[].standard`、`photos[].gainRange`；灰阶约束与空底约束求交得到每指派的增益区间 |
| 线性单通道绝对误差验收（灰阶/空底/商品同一 ε） | `instance.tolerance`，所有判定共用 |
| 商品像素用两图各自板位色卡、共用一份 α 与合法 F，越界不得截回 | `stage-pixel.js`：三通道 α 可行区间精确求交 + 解析反解分类；`foregroundOutOfRange`/`coverageOutOfRange` 直接判失败，无 clamp 放行 |
| 完整解释须同时满足两图全部编号、增益、像素条件 | `stage-solve.js`：照片指派解 × 增益联合搜索 × 全部商品像素可行性扫描 |
| 所有完整解释在某区域给出同一对色卡编号才确认 | `solveStage` 汇总每叠加区域的 `(card1,card2)` 集合，唯一则 `confirmed` |
| 用同一份完整解释恢复已确认区，其余标待补拍 | 选残差最小的一份解释 `E*` 统一恢复；`stage-render.js` 出棋盘预演图（琥珀斜纹=待补拍，青/品红框=两套错开板位） |
| 商品覆盖全部确认才可下载透明稿 | `result.exportAllowed`；`buildConfirmedDraft` 只保留 `confirmedMask` 像素 |
| 无完整解释时保留上一次可交付结果并指出冲突 | `stage-diagnose.js` 输出曝光/空底/商品三类冲突；演示用 `out/stage/last-good/` 保留并校验哈希，各无解场景写 `fallback.json` |
| 原登记可保留但不能替未确认区定案 | `instance.originalRegistration` 原样进报告；确认只来自全解释色卡对交集 |

## 运行

```sh
npm run stage        # 生成 5 个端到端场景与 out/stage/ 产物并跑断言
npm run demo         # 原工具断言 + stage 全部场景
npm run build        # 语法检查并把 domain/ui 复制到 dist/
```

命令行解算真实实例包（JSON 注解 + PNG 照片 + 白色商品掩码）：

```sh
node tools/stage-cli.js --instance examples/stage-confirmed/instance.json \
  --out examples/stage-confirmed/stage-out
npm run stage:cli -- --instance examples/stage-confirmed/instance.json
```

示例包由 `domain/stage-fixture.js` 的确定性素材生成：220×160 两图、
4+4 块错开边界板位、7 张色卡（含一张与松绿仅差 1.5% 的近色卡）、
3 块灰阶、每板位 6–10 个自动选址的空底见证、5824 个商品像素
（花瓶主体 + 右侧吊牌，含抗锯齿边与量化）。

## 演示的五个场景与结论

1. `01-confirmed`：唯一完整解释（指派与真值一致，恢复增益 ≈1.0015/0.9728，
   最大通道残差 0.0042 ≤ ε=0.015），8 个板位区域色卡对全一致，
   `transparent-draft.png` 5824 个 alpha>0 像素，登记为 `last-good`。
2. `02-ambiguous`：近色卡使照片1 P1_C 存在 K_GREEN / K_NEAR_GREEN 两份
   都满足全部见证与商品像素的完整解释；R4/R5（896 像素）色卡对不一致 →
   待补拍、`exportAllowed=false`；核心 4928 像素用同一份解释恢复。
3. `03-infeasible-gain`：照片1 允许增益改成 [1.3,1.5]，灰阶块要求
   [0.984,1.026] 等区间，交集为空 → 点名 GY_D/GY_M/GY_L，保留 last-good。
4. `04-infeasible-assign`：P1_A 候选撤下真卡后，8 个空底见证对剩余候选
   全部超差且无单射 → 定位板位 P1_A。
5. `05-infeasible-gamut`：吊牌像素被写成反解 F_R≈2.55 的矛盾观测，
   求解器判定 `foregroundOutOfRange` 且不截回 → R5 无完整解释，
   诊断给出坐标与越界色，last-good 哈希不变。

## 实例 JSON 最小结构

```json
{
  "width": 220, "height": 160, "tolerance": 0.015,
  "cards": [{ "id": "K1", "linear": [0.05, 0.12, 0.2] }],
  "productMaskFile": "product-mask.png",
  "photos": [{
    "id": "P1",
    "imageFile": "photo-1.png",
    "gainRange": { "min": 0.9, "max": 1.1 },
    "slots": [{
      "id": "S1",
      "rect": { "x": 0, "y": 16, "w": 64, "h": 128 },
      "candidates": ["K1", "K2"],
      "witnesses": [{ "x": 10, "y": 26 }]
    }],
    "grayBlocks": [{ "id": "G1", "rect": { "x": 8, "y": 146, "w": 16, "h": 8 }, "standard": [0.16, 0.16, 0.16] }]
  }]
}
```

编程入口：`import { solveStage, buildConfirmedDraft } from './domain/stage-solve.js'`；
传入带 `image: { width, height, pixels: Uint8ClampedArray }` 与
`productMask: Uint8Array` 的实例即可，返回 `status / explanations / regions /
exportAllowed / matteRgba / confirmedMask / conflicts`。
