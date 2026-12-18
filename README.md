# Legado 书源工坊（legado-source-forge）

写源、修源用的两个独立工具，零 npm 依赖，只要求 Node.js：

| 目录 | 作用 | 入口 |
|------|------|------|
| [`template/`](template/README.md) | 书源工程骨架：一个字段一个文件，`build` / `unbuild` 双向逐字节回环 | `node build.mjs` |
| [`rule-debugger/`](rule-debugger/README.md) | 规则调试器：Legado 同名绑定 + 沙箱 + 真网/离线 cassette，支持单条规则与五环节自动流转 | `node rule-debugger/bin/legado-debug.mjs` |

典型工作流：

```
成品书源 ──unbuild──▶ template 工程 ──build──▶ 成品书源
                          │
                          └── rule-debugger 调单条规则 / 单步 URL ──▶ 真机全链路（原 legado-work 仓库的 scripts/legado-debug.py）
```

`rule-debugger` 的 `--project` 直接消费 template 骨架：它调用工程的 `build.mjs --out <tmp>`，不污染工程目录。含 `{{}}` 占位符的 `@js` 规则若被语法门禁拦截，会自动改用 `--no-gate` 重试，并在报告 `build.warnings` 里注明。

近期已补齐（详见 [`rule-debugger/README.md`](rule-debugger/README.md)）：

- `@js` 代码内的 `{{$.id}}`、模板内的规则/JS 双分支求值，`@put` / `@get:` 动作；
- JSON result 下的裸字段 JSONPath（`data.books`、`title`、`book.author`）与 `##正则##替换`；
- `java.get(key)` / `java.get(url, headers)` 重载，新增 `java.getString/getStringList`；
- 联网改用 Node 内置 `http`/`https`（worker 线程同步封装），支持 `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`、`gzip`/`deflate`/`br` 自动解压、逐跳重定向与 `Set-Cookie` 回填，不依赖 `curl`；
- 运行时绑定补齐 Cookie 具名 `getKey/getCookie`、`@get:{key}`，以及 `Packages.java.util.ArrayList`、`java.io.InputStreamReader/BufferedReader`、`URLConnection.getHeaderField`、`org.jsoup.Jsoup.parse`、`okio.ByteString` 等；
- `--follow`：把规则返回的 `url,{options}` 按 `bookSourceUrl/baseUrl` 解析并发请求，响应体进入下一步；
- `--flow`：自动串联搜索 → 详情 → 目录 → 正文，默认第 1 本搜索结果、第 1 章，可用 `--book-index` / `--chapter-index` 选择；
- data URI 本地解析、`{"type":...}` 返回 hex、重定向链内 `Set-Cookie` 立即生效；
- HTML 选择器引擎：`@CSS:`、默认 `class./tag./id./text./children`、`@` 链式选择器、`||/&&/%%` 组合、索引后缀与常见 jsoup CSS 伪类；`@XPath:`/`//` 显式报 `UNSUPPORTED_SELECTOR` 而非静默返回空；
- `--flow` 支持 HTML 列表元素、`replaceRegex` 后处理、`nextContentUrl` 正文翻页（最多 3 页且不跟下一章）；
- HMAC 参数顺序对齐 Legado，RSA 兼容 Node 24，`createAsymmetricCrypto` 支持 setter 风格，`createSign` 支持 SHA256withRSA 等签名校验；
- 模板从零写源时自动识别裸 URL/JSON 与已带 `@js:` 的值，不再重复包装；解析后的 `.js` 原子若仅含注释视为未启用；`header` 支持 JSON 原样与裸 JS 自动 `@js:`。
- 模板新增 `build --check`（meta 类型/范围、占位值、规则完整性、疑似凭据、Rhino 语法 warning）；`unbuild` 支持多书源 `--list` / `--index`、紧凑单行 JSON 与 `\/` 转义格式回环，并清理过期 `build.json` 配置；`scaffold --refresh` 追加缺失字段；`jsLib` 可按 `src/jslib/*.js` 排序拼接；支持 `{{ENV:...}}` / `{{SECRET:...}}` 构建期注入与 `npm run smoke` 冒烟入口。
- `bin/legado-forge.mjs` 补齐 `init`（完整工程或 `--minimal` 轻量工程）与 `build/unbuild/scaffold --project <dir>` 工程作用域，不再误构建仓库内模板；轻量工程只含四组常用规则字段，之后可用 `scaffold --refresh` 扩展为完整骨架。

## 快速开始

```bash
# 1. 从模板起一个新工程
cp -r template ../我的书源
cd ../我的书源
node build.mjs                       # → dist/<bookSourceName>.json

# 2. 用自带 fixture 离线试跑调试器
cd ../legado-source-forge
node rule-debugger/bin/legado-debug.mjs \
     --source rule-debugger/test/fixtures/mini-source.json \
     --rule searchUrl --key abc --offline --json

# 3. 调已有工程（示例假设相邻目录有 legado-work）
node rule-debugger/bin/legado-debug.mjs \
     --project ../legado-work/work/stv --rule exploreUrl

# 4. URL 规则跟进（相对 URL 用 bookSourceUrl 解析）
node rule-debugger/bin/legado-debug.mjs \
     --project ../legado-work/work/光遇聚合 \
     --rule searchUrl --follow --key 斗破苍穹 --rule bookList

# 5. 五环节自动流转（默认第 1 本、第 1 章）
node rule-debugger/bin/legado-debug.mjs \
     --project ../legado-work/work/光遇聚合 \
     --key 斗破苍穹 --flow --book-index 0 --chapter-index 0
```

## 环境

- Node.js 20.11+（测试用到 `import.meta.dirname`；Node 20/22/24 均支持）。
- 调试器联网使用 Node 内置 `http`/`https`（worker 线程同步封装），支持 `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` 环境变量代理，不依赖系统 `curl`；`--offline` / `--cassette` 不触网。
- 测试：`npm test` 或 `node --test rule-debugger/test/*.test.mjs`（Node 24 的 `node --test <dir>` 会把目录当文件执行，需用通配）。
- 命令入口：`node bin/legado-forge.mjs <init|build|unbuild|scaffold|debug|test>`；`init <dir> [--minimal]` 支持轻量工程；`build/unbuild/scaffold` 默认操作当前含 `src/` 的工程，也可用 `--project <dir>` 指定，未指定且当前目录无工程时回退仓库内 `template/`。
- 模板工程脚本：`npm run build / check / unbuild / scaffold / smoke`；`src/debug.json` 配置冒烟关键词/索引，`smoke.mjs` 可经 `LEGADO_FORGE_HOME` 或 `LEGADO_DEBUGGER` 定位调试器。

## 边界

- 覆盖「单条规则 + 单步 URL 跟进 + 搜索→详情→目录→正文自动流转」；HTML 选择器支持 `@CSS:` 与 Legado 默认语法子集，XPath 会明确报错；发现页流水线、登录流水线、多页目录自动合并、WebView、Web UI 尚未提供。
- 不支持的 CSS 伪类或 XPath 会抛 `UNSUPPORTED_SELECTOR`，不会静默返回空；`--strict-api` 可让降级 API（`htmlFormat/t2s/s2t/验证码/WebView` 等）直接报错。
- JSON result 的裸字段按 JSONPath 求值，`##正则##替换` 对 JSON/JS/HTML/纯文本结果生效。
- `url,{...}` 请求选项在加 `--follow` 时按 `method/body/headers/charset/type` 应用；规则选项 `retry/timeout` 尚未接入请求层，网络层使用默认单跳超时（默认 15s）。
- `template` 不内置任何站点签名或凭据；从零写源时 `searchUrl` / `exploreUrl` 的裸 URL、路径、`{{}}` 模板或 JSON 数组会自动按 raw 输出。

## 剩余缺口（规则解析与调试）

> 下表的「现状」列列出当前已具备的能力，「待做 / 缺口」列才是尚未完成项；网络栈已切换为 Node 内置 `http`/`https`，不再依赖 curl。

当前覆盖单条规则、单步 URL 跟进、五环节自动流转与常用运行时绑定；以下按「解析 → 流程 → 机制 → 体验」列出剩余缺口，越靠前的越适合先做：

### 规则解析

| 能力 | 现状 | 待做 |
|------|------|------|
| CSS / Jsoup | `@CSS:`、`class./tag./id./text./children`、`@` 链、`||/&&/%%`、常见伪类（`:contains/:has/:not/:nth-*` 等）可用；`!` 排除索引有限支持 | 完整 Legado 索引区间 `[a:b:c]`、`!` 规则级排除、`@CSS:` 全量 jsoup 伪类 |
| XPath | `@XPath:` / `//` / `/...` 显式报 `UNSUPPORTED_SELECTOR` | 接真实 XPath 引擎（建议可选依赖，不自研半成品） |
| 正则 | JSON/JS/HTML/纯文本结果均执行 `##正则##替换`；`@` 正则后缀有限 | `replaceRegex` 的 JS 形态已支持；继续核对边界 |
| JSONPath | `$.a.b` / 裸 `a.b` / `[n]` / `[*]` | 递归 `..`、切片 `[a:b]`、过滤 `[?()]`、`$..*` |
| 内嵌规则 | `{{}}` 规则/JS 双分支求值；`@put`、`@get:` 生效；`{{@CSS:...}}` 可用 | 嵌套复杂表达式、`@get:` 之外的规则参数 |
| 脚本 API | `java.getString/getStringList` 支持 JSONPath + HTML 引擎；`@get:{key}` 支持花括号；`createSign` 已实现；HMAC/RSA/EC 签名、`javax.crypto.Mac`、`Cipher`（AES-ECB/CBC 等）、`java.util.ArrayList`、`java.io.InputStreamReader/BufferedReader`、`URLConnection.getHeaderField`、`org.jsoup.Jsoup.parse`、`okio.ByteString` 均可用 | 完整 `Packages.*` 与 `getStrRule` |

### 流程调试

| 能力 | 现状 | 待做 |
|------|------|------|
| 五环节串联 | `--flow` 自动跑 `searchUrl → bookList → bookinfo → toc → content`；HTML 列表按元素返回；`replaceRegex` 后处理 | 发现页、登录、`reverseToc` 排序、`checkKeyWord` 过滤 |
| 字段规则喂参 | `--flow` 自动把选中书/章喂给字段规则；单步模式仍可手动 `--result` | 搜索结果全部字段的完整 SearchBook 语义 |
| 发现页 | 只跑 `exploreUrl` 单步 | 解析分类行 → 跑对应 `bookList`，处理分页与多行聚合 |
| `bookUrl/tocUrl` 链路 | `--flow` 自动解引用；`nextContentUrl` 正文翻页已支持（最多 3 页，防跟下一章）；`nextTocUrl` 按目录页求值并记入摘要；`--follow` 可单步跟进 | `nextTocUrl` 自动抓取并合并多页目录、完整分页配置 |
| 登录链路 | 只执行 `loginUrl` / `loginUi` 单段 | `loginCheckJs` 触发、`getVerificationCode`、登录态在后续请求中回放 |

### 机制能力与剩余缺口

| 机制 | 现状 | 缺口 |
|------|------|------|
| 规则级请求选项 | `--follow` 应用 `method/body/headers/charset/type`；网络层有默认单跳超时 | 规则选项中的 `retry/timeout` 尚未进入请求层 |
| 选择器求值 | `java.getString/getStringList` 支持 JSONPath + HTML 引擎 + `##` 正则；XPath 显式报错 | `java.getStrRule` 与完整 Packages/XPath |
| 五环节上下文 | `--flow` 自动选书/章并贯通 `book/chapter`；`--follow` 跟进单条 URL | 一次只跑选中的一本/一章，不批量迭代列表；不做 `reverseToc` 排序 |
| 登录检查 | 只执行 `loginUrl` / `loginUi` | `loginCheckJs` 不触发，验证码与 WebView cookie 无回传 |
| WebView / 浏览器 | `startBrowser` 记录型 no-op，`startBrowserAwait` 抛错 | 页面等待、JS 注入、cookie 回传、返回值缺失 |
| 网络高级特性 | **已完成** Node 内置 `http`/`https`（worker 同步调用）、环境变量代理、gzip/deflate/br、逐跳重定向、data URI 本地解析、`type` → hex；默认单跳超时 | 无 Cronet/TLS 指纹；规则级 `retry/timeout` 未应用 |
| Cookie | 内存 jar + 显式文件；具名 `getKey/getCookie` 已支持；重定向链内 `Set-Cookie` 已回填 | 无 public suffix / 域名策略细化，跨运行依赖 `--cookie-jar` |
| 缓存 / 变量 | 内存 TTL；raw 与 key 已同步；`--state` 可显式持久化变量/缓存（默认不写） | 未接入 Legado 原生缓存目录，跨进程默认不自动共享 |
| Rhino 保真 | 已知差异见调试器 README | Java String 方法语义、`int` 溢出、`==` 隐式转换、跨线程 jsLib 竞态 |
| cassette | 完整 URL 精确匹配 | 无易变参数归一化（`_rticket`、时间戳），签名 URL 易未命中 |
| WebJs / 定时回调 | 不执行 | WebView 内的 `webJs` 轮询、`setTimeout` / Promise 链无法复现 |
| 字体 / 压缩 / 下载 | 抛错或透传 | 字体反爬、`unzipFile`、`downloadFile`、`cacheFile` |

### 调试体验

- `--flow` 已支持「选中一条搜索结果 → 直接跑详情/目录/正文」，HTML 站点可通过 `@CSS:`/默认选择器进入搜索结果与章节列表；仍只取选中的一本/一章。
- `--watch` 规则热重载、断点/单步、变量快照对比。
- 与 `scripts/legado-debug.py` 共用状态的显式开关（当前默认不写，避免互相污染）。
- 编辑器集成（VSCode 任务/诊断）暂不在计划内。

## 安全

- 调试器的 `vm` 不是安全边界，且 `java.getFile` 能读本地文件：**只运行可信书源**。
- cassette、`--state`、cookie jar 可能含明文凭据；提交或分享前自行清理。
- 报告默认对 `password/token/cookie/session/sid/secret/csrf` 打码，`--show-secrets` 才会显示原值。

## 来源

`template/` 与 `rule-debugger/` 从 `legado-work` 仓库拆分而来，现为独立仓库；知识库与真实书源工程仍留在该独立仓库，本仓库只收录可复用工具与少量示例工程。按行切块的实现约定见 `template/README.md` 文首。

## 许可

[MIT](LICENSE) © 2026 syiism
