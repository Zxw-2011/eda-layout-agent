#!/usr/bin/env bash
# 一键复现（Unix: Linux / macOS）——赛事要求"评委可复现"
# 用法：git clone 后，在仓库根目录执行  bash reproduce.sh
set -euo pipefail
echo "============================================"
echo " 叠层感知布局-布线联合优化 Agent · 一键复现"
echo "============================================"
echo

node_major=$(node -v 2>/dev/null | sed 's/v\([0-9]*\).*/\1/' || echo 0)
if [ "${node_major:-0}" -lt 20 ]; then
  echo "✗ 需要 Node.js >= 20（当前：$(node -v 2>/dev/null || echo 未安装)）"
  exit 1
fi
echo "✓ Node.js $(node -v)"

echo
echo "[1/7] 全量测试..."
npm test
echo
echo "[2/7] Mock 端到端演示（规划→优化→事务→复验）..."
npm run demo:mock
echo
echo "[3/7] Benchmark 报告..."
npm run bench
echo
echo "[4/7] 多模型兼容性离线自测（不计赛事加分）..."
npm run compat:mock
echo
echo "[5/7] AI 评审核验报告..."
npm run verify:package
echo
echo "[6/7] 在线演示页构建..."
npm run pages:build
echo
echo "[7/7] 完成。产物："
echo "  - docs/核验报告.md          （逐项核验 + 测试证据）"
echo "  - docs/benchmark-报告.md     （量化指标）"
echo "  - docs/模型兼容性实测.md     （mock 自测，不计分）"
echo "  - site/index.html           （在线演示页）"
echo
echo "提示：真实 EDA 验证 / 多模型实测 / 演示视频需在本地桌面客户端完成，"
echo "      详见 01-开电脑后-AI任务单.md（迁移包内）。"
