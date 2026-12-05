# ============================================================
# Windows 一键上传脚本：把本项目推送到你的 GitHub 公开仓库
# 用法：
#   1. 先在 GitHub 网页创建一个空仓库（不要勾选 README / License）
#   2. 在本目录打开 PowerShell，执行：
#        .\上传到GitHub-Windows.ps1 -Username 你的用户名 -Repo 仓库名
#      例：.\上传到GitHub-Windows.ps1 -Username zhangsan -Repo eda-layout-agent
# ============================================================

param(
    [Parameter(Mandatory=$true)][string]$Username,
    [string]$Repo = "eda-layout-agent"
)

$ErrorActionPreference = "Stop"

Write-Host "== 叠层感知的布局-布线联合优化 Agent · GitHub 上传 ==" -ForegroundColor Cyan
Write-Host "目标仓库: https://github.com/$Username/$Repo" -ForegroundColor Gray

# 1. 检查 git
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "未检测到 git，请先安装：https://git-scm.com/download/win" -ForegroundColor Red
    exit 1
}

# 2. 初始化仓库（若已有则复用）
if (-not (Test-Path ".git")) {
    git init
    git add .
    git -c user.name="EDA Agent" -c user.email="agent@example.com" commit -m "初始提交：叠层感知的布局-布线联合优化 Agent"
}

# 3. 配置远程
$remoteUrl = "https://github.com/$Username/$Repo.git"
git remote remove origin 2>$null
git remote add origin $remoteUrl

Write-Host "`n远程地址已配置: $remoteUrl" -ForegroundColor Green
Write-Host "`n== 现在需要在 GitHub 完成授权 ==" -ForegroundColor Yellow
Write-Host "方式 A（推荐，gh CLI）："
Write-Host "  gh auth login"
Write-Host "  然后执行：git push -u origin main"
Write-Host "`n方式 B（Personal Access Token）："
Write-Host "  1. GitHub → Settings → Developer settings → Personal access tokens → Tokens(classic)"
Write-Host "  2. Generate new token，勾选 repo 权限"
Write-Host "  3. 执行下面命令（把 TOKEN 换成你的令牌）："
Write-Host "     git push -u origin `"https://<你的用户名>:<TOKEN>@github.com/$Username/$Repo.git`""
Write-Host "`n正在尝试用 gh 推送..."

# 4. 尝试 gh 推送；失败则提示手动
if (Get-Command gh -ErrorAction SilentlyContinue) {
    gh auth status 2>$null
    if ($LASTEXITCODE -eq 0) {
        git branch -M main
        git push -u origin main
        Write-Host "`n✅ 上传成功！仓库地址: https://github.com/$Username/$Repo" -ForegroundColor Green
    } else {
        Write-Host "`ngh 未登录，请按上面方式 A 或 B 手动推送。" -ForegroundColor Yellow
    }
} else {
    Write-Host "`n未安装 gh，请按上面方式 B 手动推送，或安装 gh：https://cli.github.com" -ForegroundColor Yellow
}
