@echo off
chcp 65001 >nul
REM 一键复现（Windows）——赛事要求"评委可复现"
REM 用法：git clone 后，在仓库根目录双击本文件或执行  reproduce.bat
echo ============================================
echo  叠层感知布局-布线联合优化 Agent - 一键复现
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [X] 未找到 Node.js，请先安装 Node.js 20 或以上：https://nodejs.org
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -v') do set NODE_MAJOR=%%v
set NODE_MAJOR=%NODE_MAJOR:v=%
if %NODE_MAJOR% LSS 20 (
  echo [X] 需要 Node.js 20 或以上（当前：%NODE_MAJOR%）
  exit /b 1
)
echo [OK] Node.js 版本检查通过

echo.
echo [1/7] 全量测试...
call npm test
if errorlevel 1 goto :fail
echo.
echo [2/7] Mock 端到端演示...
call npm run demo:mock
if errorlevel 1 goto :fail
echo.
echo [3/7] Benchmark 报告...
call npm run bench
if errorlevel 1 goto :fail
echo.
echo [4/7] 多模型兼容性离线自测（不计赛事加分）...
call npm run compat:mock
if errorlevel 1 goto :fail
echo.
echo [5/7] AI 评审核验报告...
call npm run verify:package
if errorlevel 1 goto :fail
echo.
echo [6/7] 在线演示页构建...
call npm run pages:build
if errorlevel 1 goto :fail
echo.
echo [7/7] 完成！产物：
echo   - docs\核验报告.md         （逐项核验 + 测试证据）
echo   - docs\benchmark-报告.md    （量化指标）
echo   - docs\模型兼容性实测.md    （mock 自测，不计分）
echo   - site\index.html          （在线演示页）
echo.
echo 提示：真实 EDA 验证 / 多模型实测 / 演示视频需在本地桌面客户端完成，
echo       详见迁移包内 01-开电脑后-AI任务单.md
exit /b 0

:fail
echo.
echo [X] 复现中断：上一步失败。请把报错原文发给 AI 诊断。
exit /b 1
