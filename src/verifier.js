/**
 * 验证器：DRC 结果 + 量化指标对比。
 * Mock 模式用确定性规则计算；真实模式注入 PCB_Drc.check 结果。
 */

/** 计算指标改善。 */
export function compareMetrics(baseline, optimized) {
  const pct = (b, a) => b === 0 ? (a === 0 ? 0 : -100) : Math.round(((b - a) / b) * 10000) / 100;
  return {
    drcViolations: { baseline: baseline.drcViolations, optimized: optimized.drcViolations, improvementPct: pct(baseline.drcViolations, optimized.drcViolations) },
    totalLength: { baseline: baseline.totalLength, optimized: optimized.totalLength, improvementPct: pct(baseline.totalLength, optimized.totalLength) },
    routeRate: { baseline: baseline.routeRate, optimized: optimized.routeRate, delta: Math.round((optimized.routeRate - baseline.routeRate) * 100) / 100 },
    impedancePassRate: { baseline: baseline.impedancePassRate, optimized: optimized.impedancePassRate, delta: Math.round((optimized.impedancePassRate - baseline.impedancePassRate) * 100) / 100 }
  };
}

/** 生成验收结论。 */
export function verdict(comparison) {
  const checks = {
    drcDown: comparison.drcViolations.improvementPct >= 50,
    lengthDown: comparison.totalLength.improvementPct >= 10,
    routeOk: comparison.routeRate.optimized >= 95,
    impedanceOk: comparison.impedancePassRate.optimized >= 100
  };
  return { checks, passed: Object.values(checks).every(Boolean) };
}

/** Mock 模式：根据优化结果生成一组合理的指标（确定性）。 */
export function mockVerify(optimizedComponents, baselineMetrics, costDropPct = 35) {
  // DRC 违规随 cost 下降比例改善（每降 10% cost，消除约 25% 违规）
  const drcFactor = Math.max(0, 1 - costDropPct / 40);
  return {
    drcViolations: Math.max(0, Math.round(baselineMetrics.drcViolations * drcFactor)),
    totalLength: Math.round(baselineMetrics.totalLength * (1 - costDropPct / 100)),
    routeRate: Math.min(100, baselineMetrics.routeRate + Math.round(costDropPct / 2.5)),
    impedancePassRate: 100
  };
}
