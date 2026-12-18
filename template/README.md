# 书源工程模板（template）

通用的 Legado 书源工程骨架：`src/` 按「一个字段一个文件」组织，`build.mjs` 装配成可导入的书源 JSON，`unbuild.mjs` 可把成品书源反向拆回骨架。

- 从零写源：先改 `src/meta.json` 与各规则字段，再 `node build.mjs`。
- 已有书源：`node unbuild.mjs <书源.json> --verify`，拆完立即回环比对。
- 字段表对齐官方实体全集：`SearchRule` / `ExploreRule` / `BookInfoRule` / `TocRule` / `ContentRule` / `ReviewRule`（依据官方实体源码 `raw/legado-E/entities/rule/*.kt` 与「阅读书源规则查询知识库」的字段表）。

本目录不做行号级拆分（不绑定某一份原件）。需要「逐字节还原某成品 + 大段 body 按行切块」时，按以下 `CORE` / `CONTENT` 约定自行扩展：

- `layout.mjs`：`CORE = [{ file, from, to }]` 记录 `jsLib` 各段的 1-based 行区间；`CONTENT = { segments: [{ file, from, to }], assets: [{ var, file, line, pre }] }` 记录 `ruleContent.content`（去掉 `@js:\n`）的正文分段与 `var X = 'base64';` 资产行。
- `unbuild`：按行号切片写入 `src/core/` 与 `src/content/`，资产行 base64 解码为明文；各段行号须完整覆盖、互不重叠，拼回后与原件逐字节比对。
- `build`：`jsLib` 按 `CORE` 顺序 `join('\n')`；`content` 由正文段拼接、资产重新编码后插回 `line` 位置，再套 `@js:\n`。

## 一、快速开始

```bash
cp -r template projects/我的书源
cd projects/我的书源

# 1. 改元数据
$EDITOR src/meta.json

# 2. 写规则（示例）
#    src/rules/search/index.mjs          → export const bookList = "$.data[*]";
#    src/rules/search/bookList.js        → 需要长 JS 时再建，写 @js 裸代码
#    src/rules/toc/chapterList.js        → 或继续用 index.mjs 里的选择器
#    src/shell/searchUrl.js              → 可写 @js: 裸代码体、裸 URL 或 /path（从零写源自动识别 raw）
#    src/shell/loginUi.js                → 登录界面 JS：末尾 JSON.stringify(res)

# 3. 装配 + 语法门禁 + 检查
npm run build                         # 等同 node build.mjs
npm run check                         # 类型/占位/兼容性/凭据扫描

# 4. 可选：用调试器跑冒烟流程
$EDITOR src/debug.json                # 填 keyword 等
npm run smoke

# 5. 可选：从成品书源反向拆解
node unbuild.mjs path/to/bookSource.json --verify
```

也可以从 forge 仓库直接初始化：

```bash
node bin/legado-forge.mjs init projects/我的书源
cd projects/我的书源
npm run scaffold -- --refresh
npm run build
```

### 轻量模式（推荐给简单小说源 / L1 工程）

```bash
node bin/legado-forge.mjs init projects/我的书源 --minimal
cd projects/我的书源
# 只编辑：
#   src/meta.json
#   src/shell/searchUrl.js
#   src/rules/{search,bookinfo,toc,content}/index.mjs
npm run build
npm run check
```

`--minimal` 只生成：

- 核心脚本：`build.mjs` / `layout.mjs` / `unbuild.mjs` / `scaffold.mjs` / `smoke.mjs` / `package.json` / `.gitignore`
- `src/meta.json`、`src/build.json`、`src/shell/searchUrl.js`
- `src/rules/{search,bookinfo,toc,content}/index.mjs`，只含 `text/both` 字段

不会生成 `wrappers.json`、`jslib.js`、`optional/`、`explore/`、`review/`、空 `.js` 原子或 `debug.json`。以后需要完整能力时运行：

```bash
npm run scaffold -- --refresh
```

会补齐六组规则骨架、`wrappers.json`、`jsLib`、`optional/`、`debug.json` 等，并保留已有字段值。`build.mjs` 对缺失的规则组 `index.mjs` 按空模块处理。

`node scaffold.mjs [--refresh]` 可随时补齐缺失的骨架文件（只创建、不覆盖已有内容）；`--refresh` 会向已有 `index.mjs` 追加缺失的 `text/both` 字段导出。

## 二、目录结构

```
template/
├── package.json      # 项目脚本：build / check / unbuild / scaffold / smoke
├── .gitignore        # 忽略 dist/、node_modules/、src/secrets.local.json
├── layout.mjs        # 单一真源：规范键序 / 六组完整字段 / 缺省约定 / 顶层代码文件表
├── build.mjs         # src → dist（跳过未启用字段 + 语法门禁 + --check / --verify / --out / --no-gate）
├── unbuild.mjs       # 成品 → src（支持多书源 --index / --list；输出格式记 build.json）
├── scaffold.mjs      # 补齐缺失骨架，不覆盖；--refresh 追加缺失字段导出
├── smoke.mjs         # 读取 src/debug.json，调用 rule-debugger --project . --flow
├── src/
│   ├── meta.json     # 普通元字段（null = 不输出）
│   ├── build.json    # 输出格式：file / indent / newline / topOrder / ruleOrder
│   ├── debug.json    # 冒烟配置：keyword / bookIndex / chapterIndex / offline / strictApi
│   ├── jslib.js      # jsLib 裸代码（整体一个文件；也可改用 jslib/ 目录）
│   ├── jslib/        # 可选：*.js 按文件名排序拼接（jslib.js 非占位时优先）
│   ├── secrets.local.json # 可选：本地凭据，已被 .gitignore 忽略
│   ├── wrappers.json # 包装模式清单（unbuild 生成；从零写源可保持 {}）
│   ├── optional/     # coverDecodeJs.js / loginCheckJs.js（顶层纯 JS）
│   ├── shell/        # searchUrl.js / exploreUrl.js / loginUrl.js / loginUi.js
│   │                 # + comment.txt（bookSourceComment）/ header.js（header）
│   └── rules/
│       ├── search/   #   index.mjs（需要长 JS 时再建 bookList.js）
│       ├── explore/  #   index.mjs（需要长 JS 时再建 bookList.js）
│       ├── bookinfo/ #   index.mjs（需要长 JS 时再建 init.js）
│       ├── toc/      #   index.mjs + formatJs.js preUpdateJs.js（chapterList 可按需建 .js）
│       ├── content/  #   index.mjs + callBackJs.js webJs.js imageDecode.js（content 可按需建 .js）
│       └── review/   #   仅 index.mjs
└── dist/             # 产物
```

## 二·补、输出格式（src/build.json）

Legado 导出通常是「字母序 + 2 空格缩进 + 末尾换行」，模板以此为默认；真实成品常不守规范，`unbuild` 会把差异写进 `src/build.json`：

| 键 | 含义 | 缺省 |
|---|---|---|
| `file` | 输出路径（相对工程根） | `dist/<bookSourceName>.json` |
| `indent` | JSON 缩进空格数 | `2` |
| `compact` | 输出单行紧凑 JSON（`unbuild` 自动探测） | `false` |
| `newline` | 末尾是否补换行 | `true` |
| `escapeSlash` | 字符串中的 `/` 输出为 `\/`（兼容 PHP `json_encode` 风格） | `false` |
| `topOrder` | 顶层键序（非字母序时记录完整数组） | `layout.TOP_KEYS` |
| `ruleOrder` | 单个规则对象的字段序（非字母序时按键记录） | 各组规范字段序 |

例：fq-hg-mini 的 `{"indent":1,"newline":false,"topOrder":[…],"ruleOrder":{"ruleBookInfo":[…]},…}`；fanq-max 只记 `{"newline":false,"file":"dist/番茄maxv1.8.json"}`。`unbuild` 只在值偏离缺省时写键，`build` 校验顶层键序与 `topOrder` 完全一致。

`bookSourceComment` / `header` 是长文本，落 `src/shell/comment.txt` / `src/shell/header.js`（保存**完整字段值**，`@js:` 前缀原样保留）；文件缺失时回退 `meta.json` 同名字段。

## 三、字段落盘约定

| 类型 | 位置 | 内容 |
|---|---|---|
| 纯代码字段（`callBackJs` / `webJs` / `imageDecode` / `formatJs` / `preUpdateJs`） | `<组>/<字段>.js` | **裸代码**，无包装、无模板字符串，可直接 `node --check` |
| 双形态字段（`bookList` / `chapterList` / `init` / `content`） | `<字段>.js` **或** `index.mjs` | 写了 `.js` 就按 `@js` 裸代码装配；否则取 `index.mjs` 里的完整规则文本（选择器 / JSONPath / 手写 `@js:`、`<js>` 串） |
| 字符串字段（选择器 / JSONPath / URL） | `<组>/index.mjs` | `export const x = "…";`，保存**完整规则文本**（也可直接写 `"@js:\n…"`） |
| 顶层 URL / 登录壳 | `src/shell/*` | searchUrl / exploreUrl 默认写 **`@js:` 裸代码体**；从零写源时也允许直接写裸 URL、`/path`、`{{}}` 模板或 JSON 数组，`build` 会自动按 raw 输出；已有 `@js:`/`<js>` 前缀会原样保留；`loginUrl` 写纯 JS 函数库；`loginUi` 写 JS 体 |
| `bookSourceComment` / `header` | `src/shell/comment.txt` / `src/shell/header.js` | comment 纯文本原样；header 若为 JS 载荷写**裸代码体**，包装记入 `wrappers.json`（构建复原）；从零编写时纯 JSON 原样输出、裸 JS 自动套 `@js:` |
| `loginUi` | `src/shell/loginUi.js` | **`@js:` 体**，末尾返回 `JSON.stringify(res)`（syiism 范式）；固定 JSON 也在这里返回 |
| 顶层纯 JS | `src/optional/*.js` | 裸代码 |

未启用：

- 字符串字段：`null`。
- 代码字段：文件内容为 `// 未启用：替换本行后参与构建`。
- 空文件同样视为未启用。
- build **不写空串、不写 null 键**；规则对象整组全空时省略（`ruleSearch` / `ruleToc` / `ruleContent` 例外，会输出 `{}` 占位）。

`src/wrappers.json` 只记录**规则代码原子**的实际包装（`@js:` / `<js>…</js>` + 尾部选择器），例如：

```json
{
  "ruleSearch.bookList": { "mode": "js", "lead": "<js>\n", "suffix": "ul li" },
  "ruleContent.content": { "mode": "@js", "lead": "@js:\n" }
}
```

从零写源时保持 `{}` 即可：`.js` 原子默认按 `@js` 装配；纯 JS 字段按其本性输出裸代码。
壳字段的包装由 wrappers 复原，以**裸代码落文件**（避免 IDE 把 `@js:` / `<js>` 标红）：

| 键 | 裸文件 | wrappers 条目示例 |
|---|---|---|
| `searchUrl` / `exploreUrl` | `src/shell/searchUrl.js` = `function(){…}` | `{"mode":"@js","lead":"@js:\n"}` |
| `loginUi` | `src/shell/loginUi.js` = `var res=[];…` | `{"mode":"@js","lead":"@js:\n"}` |
| `header`（JS 载荷时） | `src/shell/header.js` = `var …;` | `{"mode":"@js","lead":"@js:\n"}` |

`wrappers.json` 由 unbuild 自动识别写入；从零写源时用上表默认值即可。裸 URL、纯 JSON、纯文本壳不记 wrappers，文件即完整值；即使文件带末尾换行，build 在自动识别路径也会去掉单个结尾换行，避免污染字段值。

`loginUi` 只写一个 `src/shell/loginUi.js`（build 自动加 `@js:` 前缀）：

```js
// src/shell/loginUi.js
let res = [];
res.push({ name: '账号', type: 'text', action: '' });
res.push({ name: '密码', type: 'text', action: '' });
res.push({ name: '登录', type: 'button', action: 'login()' });
JSON.stringify(res);
```

固定 JSON 不需要额外文件，直接在 JS 里返回：`JSON.stringify([{ name: '账号', type: 'text', action: '' }]);`。`action` 填 `loginUrl` 中已定义的函数名；文件为空或只有注释时视为未启用。

## 四、完整规则字段表

| 规则对象 | 字段（`·js` = 纯代码原子；`·js?` = 双形态，.js 优先否则取 index.mjs） |
|---|---|
| `ruleSearch` | `bookList·js?` `name` `author` `intro` `kind` `lastChapter` `updateTime` `bookUrl` `coverUrl` `wordCount` `checkKeyWord` |
| `ruleExplore` | `bookList·js?` `name` `author` `intro` `kind` `lastChapter` `updateTime` `bookUrl` `coverUrl` `wordCount` |
| `ruleBookInfo` | `init·js?` `name` `author` `intro·js?` `kind` `lastChapter` `updateTime` `coverUrl` `tocUrl` `wordCount` `canReName` `downloadUrls` |
| `ruleToc` | `chapterList·js?` `chapterName` `chapterUrl` `nextTocUrl` `isVolume` `isVip` `isPay` `updateTime` `preUpdateJs·js` `formatJs·js` |
| `ruleContent` | `content·js?` `title` `subContent` `nextContentUrl` `webJs·js` `sourceRegex` `replaceRegex` `imageStyle` `imageDecode·js` `payAction` `callBackJs·js` |
| `ruleReview` | `reviewUrl` `avatarRule` `contentRule` `postTimeRule` `reviewQuoteUrl` `voteUpUrl` `voteDownUrl` `postReviewUrl` `postQuoteUrl` `deleteUrl` |

顶层另有 `coverDecodeJs` / `loginCheckJs` 两个纯 JS 字段（`src/optional/`）。

## 五、构建与校验

```bash
node scaffold.mjs                  # 补齐缺失骨架
node scaffold.mjs --refresh        # 追加已有 index.mjs 缺失的字段导出
node build.mjs                     # 装配 dist/<bookSourceName>.json（或 build.json.file）
node build.mjs --check             # 额外做类型/占位/兼容性/凭据检查
node build.mjs --out out.json      # 指定输出
node build.mjs --verify ref.json   # 与目标逐字节比对
node build.mjs --no-gate           # 跳过语法门禁（仅用于复现带语法错误的原始成品）
node unbuild.mjs src.json          # 反向拆解
node unbuild.mjs src.json --verify # 拆完立即回环
node unbuild.mjs sources.json --list        # 列出多书源条目
node unbuild.mjs sources.json --index 1     # 拆解第 2 个书源
npm run smoke                      # 按 src/debug.json 跑调试器五环节流程
```

门禁：

1. **语法**：jsLib、顶层纯 JS、登录壳代码、全部已启用规则代码体逐个 `new Function` 编译（不执行）；`loginUi.js` 同样编译；`loginUrl` 为裸 URL 时跳过。裸选择器字段不编译。`both` / `code` 的 `.js` 文件若为空或仅注释，视为未启用。
2. **包装**：`@js:` / `<js>…</js>` / 裸值三种形态由 `wrappers.json` + layout 默认值复原；`header` 从零编写时 JSON 原样输出、裸 JS 自动套 `@js:`。
3. **键序**：顶层与规则字段按 `build.json` 的 `topOrder` / `ruleOrder` 输出；未记录时用 Legado 字母序。`build` 会校验 `topOrder` 无重复、无未登记字段。
4. **回环**：`unbuild` 接受任意顶层键序、单行紧凑/2~N 空格缩进、有/无尾换行、转义斜杠 `\/`，并把差异记入 `build.json`；每次拆解会清理过期 `file` / `ruleOrder` 配置。`--verify` 只比较产物字节；多书源输入需 `--index` 选择并跳过整文件回环。
5. **检查（`--check`）**：校验 `meta.json` 字段类型/范围、发布占位值、规则完整性、疑似硬编码凭据、残留占位符；对箭头函数、`let/const`、模板字符串、可选链等可能不受旧版 Rhino 支持的语法给出 warning（不阻断）。
6. **占位注入**：构建期支持 `{{ENV:变量名}}` 与 `{{SECRET:键名}}`；`SECRET` 从 `src/secrets.local.json` 读取，缺失时构建失败，`src/secrets.local.json` 默认不入库。
7. **jsLib 拆分**：`src/jslib.js` 非占位时优先；否则拼接 `src/jslib/*.js`（按文件名排序，必要时自动补换行）。

## 六、模板自检

> 以下为模板对真实书源的验证记录；相关书源工程不在本仓库。

- 红果短剧漫剧（540,049 字符）：`@js:`、`<js>…ul li`、`<js>…$[*]`、裸 `callBackJs` 混合形态 → 逐字节回环。
- syiism 聚合（303,554 字符，`loginUi` 为真实 `@js:` 长脚本）→ 逐字节回环；该源后续也用本模板维护。
- 六个真实工程迁移（2026-10-30，全部 `unbuild --verify` 后两次构建同 sha256）：

| 工程 | 成品字符 | build.json 非默认项 | 备注 |
|---|---|---|---|
| `fq-hg-mini` | 167,082 | `indent:1` / `newline:false` / 非字母序 `topOrder` / 3 组 `ruleOrder` | 构建期设备注入改用原仓库的 `scripts/inject-sessions.mjs` |
| `fq-hg` | 174,754 | 无（全默认） | 10 段 core 合并为单 jsLib |
| `fanq-max` | 218,583 | `newline:false` + `file` | `nextContentUrl` 尾随空格由 wrapper 复原 |
| `qq-read` | 500,592 | `newline:false` + `file` | `header`→shell、`loginCheckJs`→optional |
| `rrssk` | 22,548 | `file` | `<js>` exploreUrl/init/chapterList |
| `stv` | 341,021 | `indent:1` / `newline:false` / `file` | 测试改读新 src 路径 |

- 从零填写冒烟：`searchUrl` 写裸 URL、`exploreUrl` 写 `@js:`、`bookList`/`chapterList` 分别用字符串选择器与 `.js` 原子——产物均按预期形态输出。
- `loginUi` 单文件冒烟：`loginUi.js` 写 JS → 产物为 `@js:` 体并逐字节回环；遇到原始 JSON 的成品 → unbuild 记为 `wrappers.mode='raw'`，仍在同一文件内逐字节回环。
- 空骨架 `build` 可产出含 `ruleSearch` / `ruleToc` / `ruleContent` 空对象的最小 JSON。
- 所有代码原子 `node --check` 通过。

## 七、注意事项

1. 模板不内置任何站点签名/凭据；真实源请把设备常量、Cookie 放进 `src/jslib.js` / `src/jslib/` 或 `src/meta.json` 的 `header`，发布前脱敏或改用 `{{ENV:...}}` / `{{SECRET:...}}` 注入。
2. `jsLib` 可用单文件 `src/jslib.js` 或目录 `src/jslib/*.js`（按文件名排序拼接）；需要按行分段维护时，仍可按文首的 `CORE` / `CONTENT` 约定扩展 `layout.mjs`、`build.mjs`、`unbuild.mjs`。
3. `unbuild` 会清空 `src/{shell,optional,rules}` 并按输入重建；不要把手工改动留在这三个目录外又期望它保留。
4. 发布前改 `lastUpdateTime`（`src/meta.json`），`bookSourceName` 决定产物文件名；`npm run check` 会提示占位值、疑似凭据与 Rhino 语法风险。
5. `src/debug.json` 只用于 `npm run smoke`；`smoke.mjs` 默认寻找相邻的 `legado-source-forge/rule-debugger`，也可通过 `LEGADO_FORGE_HOME` 或 `LEGADO_DEBUGGER` 指定。
