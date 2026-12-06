# 离线可验证边界

本仓库把「能离线判定的」与「必须靠微信开发者工具/真机的」分开写清楚，不做笼统的“全离线可验证”表述。

## 离线可复算（`npm install` 后五条命令，无需开发者工具）

| 命令 | 覆盖 | 依赖 |
|---|---|---|
| `npm test` | 纯逻辑层：多选上限、草稿读写与超预算降级、422 归约与文案清洗、滚动定位、提交结果归约、NPS 整数约束、题型分支表 | vitest + 仓库源码 |
| `npm run typecheck` | 全部 `*.ts`（含 `pages/`、`components/`、`utils/`、`api/`、`mock/`、`typings/`、`tests/`） | tsc + miniprogram-api-typings |
| `npm run wxml-check` | WXML 结构：标签闭合、`wx:if/elif/else` 归属、`bind:x` 的 handler 必须在同名 `.ts` 定义、`<q-*>` 四件套、题型全覆盖 | 纯 node，读仓库文件 |
| `npm run render-cases` | 分支表：题型 → 组件 + 行号、多选置灰表、阻塞状态表、错误态样式是否定义 | 纯 node + `utils/render.ts` |
| `npm run selfcheck` | 上述的汇总场景表 | 同 test |

`utils/render.ts` 的 `parseBranches/planTypes/branchType/uncovered` 是这些表与 `tests/render.test.ts` 共用的同一份实现，脚本不自带第二套解析逻辑。

## 不在离线范围内（需要微信开发者工具 / 真机）

1. **WXML/WXSS 的真实渲染结果**：布局、`t-checkbox` 等 TDesign 组件的最终外观、字体与安全区适配。
2. **基础库行为**：`wx.setStorage` 的真实配额与序列化、`wx.pageScrollTo` 的滚动动画、`triggerEvent` 的事件时序。
3. **页面生命周期**：`onHide`/`onUnload` 触发 `flush()` 的真实时机。

上述三项由 `docs/screenshots/` 的真机截图取证（`01`–`10`，文件名与方案 AC 表对应），截图是渲染证据，逻辑结论仍以上表五条命令为准。

## 复现步骤

```
git clone https://github.com/liaoyuqing/clawhunt-2253-survey-fill
cd clawhunt-2253-survey-fill
npm install
npm test && npm run typecheck && npm run wxml-check && npm run render-cases && npm run selfcheck
```
