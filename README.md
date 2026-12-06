# 会员空间平台 · 会后问卷填写页（微信原生 + TypeScript + TDesign）

会后问卷填写页 `pages/survey/fill?event_id=` 的完整实现：四种题型（单选 / 多选 / 评分 / 文本，评分含 star5 与 nps 两种样式）、五种 `state` 分支视图、500ms 防抖草稿暂存与恢复、必填校验红框与滚动定位、服务端 422 逐题错误映射。

> 仓库内所有数据（活动、题目、选项、意见文本、演示用户）均为虚构，不含任何真实企业、个人信息或客户名称。

## 目录结构

```
.
├── app.json / app.ts / app.wxss / sitemap.json     小程序入口
├── pages/survey/fill.{json,wxml,wxss,ts}           填写页（组织与渲染）
├── components/
│   ├── q-single/   t-radio-group + t-radio
│   ├── q-multi/    t-checkbox-group + t-checkbox（达 max_select 后其余禁用）
│   ├── q-rating/   scale=star5 用 t-rate；scale=nps 用 0–10 横向数字按钮
│   ├── q-text/     t-textarea + 实时字数
│   └── shared.wxss 题头 / 必填标 / 红框红底错误态
├── utils/
│   ├── draft.ts     草稿 key / 校验和 / 读写清洗
│   ├── draft-writer.ts 500ms 防抖写入器（storage 与定时器可注入）
│   ├── progress.ts  「已答 N / 共 M 题」计数
│   ├── validate.ts  必填校验、多选上限、422 解析与逐题错误映射
│   ├── state.ts     五种 state 的文案与 X 月 X 日 格式化
│   ├── answers.ts   作答合并 / 提交体构造 / 清错
│   └── submit.ts    提交结果归约 + 防重复点击锁
├── api/survey.ts   GET /api/mini/events/{id}/survey、POST .../submit（当前 mock）
├── mock/data.ts    虚构问卷与五种 state 的演示入口
├── tests/          vitest 单测（49 条，含 6 条滚动定位）
├── scripts/
│   ├── ac-states.mts  场景表：把纯函数套到 docs/fixtures/*.json 上打印结果
│   └── selfcheck.mjs  一条命令跑完单测 + 场景表，结果写 docs/checks/selfcheck.log
└── docs/
    ├── screenshots/  13 张模拟器截图
    ├── fixtures/     9 份最小场景数据（五种 state、答案、422 响应体）
    └── checks/       ac-states.log / test-run.log / selfcheck.log
```

## 环境与依赖

- 微信开发者工具（稳定版，基础库 3.6.5），TypeScript 编译插件 `useCompilerPlugins: ["typescript"]`
- Node.js ≥ 18（实测 v26.13.1 / npm 11.20.0）
- 运行期依赖：`tdesign-miniprogram@^1.18.0`（`npm install` 后在开发者工具执行一次「工具 → 构建 npm」，会生成 `miniprogram_npm/`；该目录 1191 个文件 / 1.46 MB，属构建产物，已随 `node_modules/` 一并写进 `.gitignore`，不入库）
- 开发期依赖：`vitest@^2.1.9`、`typescript@^5.5.4`、`miniprogram-api-typings@^3.12.2`

## 安装与运行

```bash
npm install          # 只装测试与类型依赖
npm test             # 49 条单测
npm run test:reporter# 同上，verbose 输出每条用例名
npm run typecheck    # tsc --noEmit，页面/组件/工具/测试全量类型检查
npm run selfcheck    # 单测 + 场景表，任一失败 exit 1（无需微信开发者工具）
```

在微信开发者工具里运行：

1. `npm install`（装 `tdesign-miniprogram` 等依赖）。
2. 微信开发者工具 → 导入本目录。`project.config.json` 中 `appid` 是占位值 `touristappid`，用自己的测试号调试时在「详情 → 基本信息」里改 appid，或本地新建 `project.private.config.json` 覆盖（该文件已在 `.gitignore` 中，不会入库）。
3. 工具菜单 →「工具 → 构建 npm」，生成 `miniprogram_npm/`（TDesign 组件与 `usingComponents` 里的 `tdesign-miniprogram/*` 路径依赖它）。
4. 编译后默认页面即 `pages/survey/fill`，用「演示入口」一节的 query 进入各状态。

## 测试结果

`npm test`（vitest run）实测末行：

```
 Test Files  5 passed (5)
      Tests  49 passed (49)
   Start at  04:28:45
   Duration  11.99s (transform 1.09s, setup 0ms, collect 1.76s, tests 139ms, environment 3ms, prepare 1.57s)
```

`npm run typecheck` 无任何输出（0 error）。`npm run selfcheck` 两条均为 `[ok]`、exit 0，完整输出见 `docs/checks/selfcheck.log`。

用例分布：

| 文件 | 条数 | 覆盖 |
| --- | --- | --- |
| `tests/draft.test.ts` | 15 | AC2：落盘/恢复、key 含 event+user 且两段带长度前缀不串稿、提交后清除、脏草稿兜底、AC2-5 499/500ms 防抖边界、flush/cancel、wx 适配层、AC2-8…12 篡改草稿逐题清洗与校验和；AC6-1/6-2：key 路径分隔符清洗、长度前缀不碰撞与超长截断 |
| `tests/validate.test.ts` | 15 | AC3：多选上限禁用与反选腾位（AC3-1…6）；AC4：422 标准体 / FastAPI `loc` 体（含 loc 下标反查）、脏数据丢弃、必填校验与 0 分算已答 |
| `tests/submit.test.ts` | 9 | AC4：204 成功、422 带题号映射与首错题号、422 无题号不误标、非本问卷题号丢弃、网络异常；防重复点击；提交体只含已作答 |
| `tests/progress.test.ts` | 4 | 进度计数：0/5、按题型计数（含 0 分与空白串）、5/5、`isAnswered` 边界 |
| `tests/scroll.test.ts` | 6 | AC4：`toScrollDeps` 用 `createSelectorQuery` + `selectViewport().scrollOffset()` 真 API 换算绝对坐标；已完整可见则不滚；既在视口下方、高于视口、`pageTop` 为负各自夹取；量不到元素不滚 |

单测全部通过注入的 mock 与假定时器驱动，不依赖微信运行时：

```ts
const storage = createMockStorage();            // tests/helpers/mock-storage.ts
const timers = createFakeTimers();              // now/setTimer/clearTimer/advance/pendingCount
const writer = createDraftWriter({ storage, eventId: 'evt-1', userId: 'u-1', setTimer: timers.setTimer, clearTimer: timers.clearTimer, now: timers.now });
writer.schedule({ q1: 'a' }); // ×5，窗口内只落最后一版
timers.advance(500);
expect(storage.writes).toHaveLength(1);
```

## 演示入口（模拟器里直接改 query）

| event_id | 呈现 | 对应 AC |
| --- | --- | --- |
| `evt-demo-001` | 正常问卷，5 题（star5 / nps / 单选 / 多选 max_select=2 / 文本 max_length=200） | AC1、AC3 |
| `evt-demo-filled` | 同上，页面用一组虚构答案自动作答（走与手工作答完全相同的 `writeAnswer` 路径） | AC1、AC3、AC2 |
| `evt-demo-422` | 同上，提交恒回 422，逐题错误标红并滚动到第一道错题 | AC4 |
| `evt-demo-noecheckin` | `not_eligible`：「签到后才能填写问卷」 | AC5 |
| `evt-demo-notopen` | `not_open`：「问卷将于 12 月 20 日 开放」 | AC5 |
| `evt-demo-closed` | `closed`：「问卷已截止」 | AC5 |
| `evt-demo-submitted` | `submitted`：「感谢你的反馈」 | AC5 |
| `evt-demo-unknown` | 未知活动 → 「问卷不存在或已下线」空态 | — |

演示入口用单一 query 参数（而非 `a=1&b=2`）是刻意的：`&` 在命令行/分享链路里容易被截断，页面在 `onLoad` 里把 `evt-demo-filled` / `evt-demo-422` 换算成基础问卷 + 演示模式。生产接入时删掉 `applyDemoAnswers()` 与两个常量即可，页面其余逻辑不受影响。

## 接口对接点

```
GET  /api/mini/events/{id}/survey         -> 200 Survey | 404
POST /api/mini/events/{id}/survey/submit  -> 204 | 422 { errors: [{ question_id, message }] }
```

`Survey` 形状（`typings/survey.ts`）：

```ts
type SurveyState = 'available' | 'not_eligible' | 'not_open' | 'closed' | 'submitted';
interface Survey { event_id: string; title: string; intro?: string; state: SurveyState; open_at?: string; questions: SurveyQuestion[]; }
interface SurveyQuestion { id: string; title: string; type: 'single'|'multi'|'rating'|'text'; required: boolean; options?: {key,label}[]; max_select?: number; scale?: 'star5'|'nps'; max_length?: number; placeholder?: string; }
```

切到真实接口只改 `api/survey.ts` 的两个函数（`API_MODE` 由 `'mock'` 改成 `'http'`，在 `fetchSurvey` / `submitSurvey` 里发 `wx.request` 并把结果包成同样的 `Survey` / `SubmitResult`），页面与四个题型组件零改动。422 的解析同时兼容 `{errors:[...]}`、`{detail:[...]}`、`{detail:{errors:[...]}}` 与 FastAPI 的 `{detail:[{loc:[...],msg}]}`（取 `loc` 末段作题号）。

## 关键实现说明

1. **草稿 key 与索引体都只存摘要**：`survey_draft:v<schema>:<len>:<event 摘要>:<len>:<user 摘要>`，两段摘要各出 16 位十六进制、各带长度前缀，边界可判定；索引 JSON 里的归属字段同为摘要（`event_tag` / `user_tag`），本机 storage 拷走也读不出「谁参加过哪场活动」。同一台设备切换账号或多场活动仍不会串稿；`version` 与 `schema` 同时写进 key 前缀和记录体，任一处对不上都按无草稿处理。两段 id 都来自 query/登录态，属外部输入，先过 `safeSeg()` 只留字母数字与 `-` `_`、超长截断到 64 字符、空则退化为 `anon`，避免 `../../etc/passwd` 这类值进入 storage key 或把 key 撑爆。
2. **草稿只存本题答案**，不含手机号/姓名等个人信息；读回时先验记录校验和，再按题目 schema 逐题清洗（评分须 0–5 / 0–10 整数，单选值须在选项集合内，多选须为合法选项且不超 `max_select`，文本不超 `max_length`，题号 1–64 字），任何一项不符即丢弃，清洗后为空视为无草稿；提交成功即 `clearDraft`，用户也可在小程序设置里清缓存。
3. **摘要不加盐、也不当加密用**：16 位是两段 FNV-1a（原串 + 长度加盐串）拼接，唯一目的是让明文标识不落盘；它由 id 确定性算出，同一用户换设备仍能恢复草稿。方案不持有任何密钥，前端不做加密，服务端密钥一律只从环境变量读。
4. **500ms 防抖 + 离场兜底**：`utils/draft-writer.ts` 的 `createDraftWriter().schedule()` 合并窗口内连续作答；`onHide` / `onUnload` 调 `flush()`，保证在防抖窗口内退出也不丢稿。提交成功后 `clearDraft()` 并 `cancel()`。
5. **多选上限**：`isOptionDisabled()` 只禁用「未选中且已达 `max_select`」的选项，已选项永远可点，否则无法反选；组件另有 `onChange` 兜底回退并 `triggerEvent('overflow')`。
6. **422 逐题错误**：`reduceSubmitResult()` 把提交结果归约为 `success` / `invalid`（逐题文案 + 首错锚点）/ `error`（整体提示）。无题号或题号不属于本问卷时降级为整体提示，绝不误标到别的题。
7. **滚动定位走官方 API**：小程序没有 URL 锚点滚动，`utils/scroll.ts` 的 `toScrollDeps()` 把 `createSelectorQuery().select('#q-<id>').boundingClientRect()` 与 `selectViewport().scrollOffset()` 一起 `exec()` 成 Promise，在适配层把**视口坐标 + 当前滚动量**换算成页面绝对坐标（`pageTop`）；`scrollToQuestion()` 只做纯判断：目标已完整可见（`pageTop - scrollTop >= 12` 且下沿不越过 `viewportHeight - 24`）就不打断阅读，否则滚到 `pageTop - 12`（负值夹 0）。页面锚点 `<view id="q-{{q.id}}">` 在页面树里，组件内部节点 id 与它不在同一棵树，因此不能省掉这层包壳。
8. **防重复点击**：`acquireSubmitLock()` 在 `submitting` 或已成功时直接丢弃，提交按钮同时绑 `loading` 与 `disabled`。
9. **归属校验比摘要**：`loadDraft()` 用 `userTag(safeSeg(id))` 重算摘要后与 `index.event_tag` / `index.user_tag` 比对，索引体里没有明文 id 可读；同一个非法 id 前后仍落到同一条记录。

## 截图清单（`docs/screenshots/`，模拟器 428×927）

| 文件 | 内容 | AC |
| --- | --- | --- |
| `01-type-rating-star5.jpg` | star5 评分（4.0 分）+ NPS 已选 8 + 进度「已答 5 / 共 5 题」 | AC1 |
| `02-type-rating-nps.jpg` | nps 评分 0–10 横向数字按钮，选中 8，两端图例 | AC1 |
| `03-type-single.jpg` | 单选三选项，已选「供应链协同」 | AC1 |
| `04-type-multi-limit.jpg` | 多选已选 2/2，其余两项灰化不可选 | AC1、AC3 |
| `05-type-text-counter.jpg` | 文本题 + 「已输入 16 / 200 字」+ 提交按钮 + 草稿提示 | AC1 |
| `06-state-not-eligible.jpg` | 「签到后才能填写问卷」 | AC5 |
| `07-state-not-open.jpg` | 「问卷将于 12 月 20 日 开放」 | AC5 |
| `08-state-closed.jpg` | 「问卷已截止」 | AC5 |
| `09-state-submitted.jpg` | 「感谢你的反馈」 | AC5 |
| `10-422-per-question-errors.jpg` | 422 逐题错误：q_topic / q_needs 红框 + 逐题文案 + 已滚到首错 | AC4 |
| `11-required-missing.jpg` | 未填必答：四题红框 + 「此题为必答题」 | — |
| `12-draft-restored.jpg` | 退出再进入：答案恢复 + footer「已恢复上次草稿」 | AC2 |
| `13-submit-success.jpg` | 提交成功后切感谢视图 | AC2 |

逐条 AC 的实测值见 `docs/checks/ac-states.log`；`npm test` / `npm run typecheck` 的完整输出见 `docs/checks/test-run.log`。

## 许可

仅用于本次交付验收，示例数据可自由替换。
