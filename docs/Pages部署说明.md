# GitHub Pages 在线演示页部署说明

## 它是什么

把 `extension/dev/preview.html`（真实扩展面板 + mock 数据）发布成公开网页。评审无需安装嘉立创 EDA、
无需配 API Key，点开链接就能体验「叠层阻抗 / 布局优化 / DRC 体检 / 多模型配置」交互。

> ⚠️ 页面内数据是 **mock 演示数据**，用于展示交互与算法行为，不是赛事实测证据。
> 赛事实测证据以 `docs/benchmark-报告.md`（真实 `--metrics` 注入版）与
> `docs/模型兼容性实测.md`（真实调用版）为准。

## 启用步骤（一次性）

1. 打开仓库 `https://github.com/Zxw-2011/eda-layout-agent` → **Settings**
2. 左侧 **Pages** → Build and deployment → Source 选 **GitHub Actions**
3. 确认 `.github/workflows/pages.yml` 已推送到 `main` 分支
4. 推送后自动构建部署；也可在 Actions 页手动点 **Deploy Pages** → **Run workflow**
5. 部署完成后地址：`https://Zxw-2011.github.io/eda-layout-agent/`

## 本地预览（不需要 GitHub）

```bash
node tools/build-pages.mjs     # 生成 site/index.html
python3 -m http.server 8080 --directory site
# 浏览器打开 http://localhost:8080
```

## 维护约定

- **只改 `extension/dev/preview.html`**，它是唯一数据源。
- `tools/build-pages.mjs` 自动生成 `site/index.html`，不要手改生成物。
- 每次 push 到 `main` 会自动重建，无需手动同步。

## CI 徽章（README 顶部）

```markdown
[![CI](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/ci.yml)
[![Pages](https://github.com/Zxw-2011/eda-layout-agent/actions/workflows/pages.yml/badge.svg)](https://Zxw-2011.github.io/eda-layout-agent/)
```

`#嘉立创EDA AI生态热身赛`
