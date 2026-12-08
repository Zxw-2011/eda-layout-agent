# Benchmark 报告

> 作品版本 `1.0.0` ｜ 工程 `tests/fixtures/board.sample.json` ｜ 种子 42 ｜ 生成 2026-12-08 12:19:06
> 数据来源：Mock 确定性模型（沙箱/CI 验证链路，非赛事实测证据）

## B. 量化指标对比（基线 vs 优化后）

| 指标 | 基线 | 优化后 | 改善 |
|---|---|---|---|
| DRC 违规数 | 12 | 2 | ↓ 83.33% |
| 总线长 | 4200 mil | 2730 mil | ↓ 35% |
| 布通率 | 82 % | 96 % | ↑ 14 % |
| 阻抗达标率 | 60 % | 100 % | ↑ 40 % |

## 验收判定

| 检查项 | 标准 | 实测 | 结果 |
|---|---|---|---|
| DRC 违规下降 | ≥ 50% | 83.33% | 通过 |
| 总线长下降 | ≥ 10% | 35% | 通过 |
| 布通率 | ≥ 95% | 96% | 通过 |
| 阻抗达标率 | 100% | 100% | 通过 |

**结论：验收通过**

## 规划与优化明细

- 叠层：4 层，对称=true，层序 SIG / GND / GND / SIG
- 层间介质：0.533 mm（20.997 mil）
- 网络类：USB_DP 目标90Ω 实测90Ω 误差0% 线宽11.82mil；USB_DM 目标90Ω 实测90Ω 误差0% 线宽11.82mil；VCC_3V3 目标50Ω 实测50Ω 误差0% 线宽7.64mil；CLK_12M 目标50Ω 实测50Ω 误差0% 线宽37.94mil
- 优化代价：950.00 → 617.51（下降 35.00%）
- 优化元件数：5

## 复现命令

```bash
npm install          # 本项目零运行时依赖，可跳过
node tools/benchmark.mjs --board tests/fixtures/board.sample.json
npm test             # 全部单元测试
```

> 真实 EDA 复验：在本地桌面客户端运行 `node src/index.js --board <path-to-.eprj3>`，
> 将 DRC / 网表统计按 --metrics 文件格式存为 JSON，再执行 `node tools/benchmark.mjs --metrics <json>`。

`#嘉立创EDA AI生态热身赛`
