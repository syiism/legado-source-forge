# Legado 书源 JS 规则调试器

零依赖、纯 Node CLI 的离线/联网调试器：从成品书源或 template 工程里取出**单条规则**（`@js:` / `<js>…</js>` 原子、`{{}}` 模板、JSONPath 字段或 URL 规则），在带 Legado 同名绑定的沙箱里执行，输出日志、网络调用、变量变更与返回值。

- 内置零依赖 HTML 选择器引擎：支持 `@CSS:`、Legado 默认 `class./tag./id./text./children`、`@` 链、`||/&&/%%` 与常见 jsoup CSS 伪类；XPath 显式报 `UNSUPPORTED_SELECTOR`。JSONPath 覆盖常用子集。`--flow` 可自动跑搜索 → 详情 → 目录 → 正文，含 `replaceRegex` 与 `nextContentUrl` 翻页；发现页、登录、多页目录仍不做。
- 默认真实联网；`--offline` / `--cassette` 可切到确定性回放。
- 与真机调试脚本互补：`scripts/legado-debug.py`（在原 `legado-work` 仓库）验证真机全链路，本工具验证单条规则/单步 URL。

## 快速开始

```bash
# 1. 取 searchUrl 的 JS 原子，产出带请求选项的 URL（工程默认在 ./projects/）
node rule-debugger/bin/legado-debug.mjs --project projects/光遇聚合 \
     --rule searchUrl --key 斗破苍穹

# 1b. 直接跟进 searchUrl（相对 URL 用 bookSourceUrl 解析）并把响应交给 bookList
node rule-debugger/bin/legado-debug.mjs --project projects/光遇聚合 \
     --rule searchUrl --follow --key 斗破苍穹 --rule bookList

# 1c. 五环节自动流转：默认第 1 本搜索结果、第 1 章
node rule-debugger/bin/legado-debug.mjs --project projects/光遇聚合 \
     --key 斗破苍穹 --flow --book-index 0 --chapter-index 0

# 2. 大 jsLib 工程（24 万字符）加载 + exploreUrl 求值
node rule-debugger/bin/legado-debug.mjs --project projects/stv \
     --rule exploreUrl --json --max-chars 500

# 3. 不联网：给 bookList 喂 hex 编码的 result，用 cassette 回放上游响应
node rule-debugger/bin/legado-debug.mjs --project projects/光遇聚合 \
     --rule search.bookList \
     --result @rule-debugger/test/fixtures/gy-search.hex \
     --cassette rule-debugger/test/fixtures/gy-search.cassette.json

# 4. 直接跑一段 JS，读上一步输出
node rule-debugger/bin/legado-debug.mjs --source projects/stv/dist/STV.json \
     --js "java.md5Encode('abc')" --json
```

> 书源工程默认放在本仓库 `./projects/`（已 gitignore）；上面只是示例，可按实际工程名替换。只想在本仓库内试跑时：

```bash
node rule-debugger/bin/legado-debug.mjs \
     --source rule-debugger/test/fixtures/mini-source.json \
     --rule searchUrl --key abc --offline --json
```

## CLI 契约

```
node rule-debugger/bin/legado-debug.mjs [--source <dist.json> | --project <dir>] \
     (--rule <field> ... | --js <code> | --js-file <f> | --flow) [options]
```

### 来源

| 参数 | 说明 |
|------|------|
| `--source <json>` | 成品书源；JSON 数组取首条 |
| `--project <dir>` | 调 `<dir>/build.mjs --out <tmp>` 构建后加载；门禁因 `{{}}` 失败时自动用 `--no-gate` 重试，报告 `build.warnings` 可见 |
| `--no-gate` | 跳过构建的 `new Function` 语法门禁（含模板占位符的合法工程） |

### 步骤与字段

`--rule` 可重复，按顺序串联，共享 jsLib / 变量 / 缓存 / cookie。第 N 步的 `result` 默认取第 N-1 步输出，可用 `--result` 覆盖。`--js` / `--js-file` 直接注入代码，同样参与串联。

字段写法：

| 写法 | 解析为 |
|------|--------|
| `searchUrl` / `exploreUrl` / `jsLib` … | 顶层字段 |
| `search.bookList` / `bookinfo.init` / `toc.chapterList` / `content.content` | `ruleSearch.bookList` 等 |
| `ruleSearch.bookList` | 全称 |
| `bookList` / `name` … | 默认 `ruleSearch.*` |

### 自动流程

| 参数 | 说明 |
|------|------|
| `--flow` | 自动执行：搜索 → bookList → 选书 → 搜索字段 → 详情 → init/详情字段 → 目录 → 选章 → 章节字段 → 正文 fetch → 正文规则 |
| `--book-index <n>` | 搜索结果下标，0 起，默认 0；也可写在 `--flow` 之后作该步专属 |
| `--chapter-index <n>` | 目录下标，0 起，默认 0 |
| `--result <text\|@file>` | 给 `--flow` 时作为搜索响应体，跳过 searchUrl 请求（便于离线喂 fixture） |

流程行为对齐 Legado 的主干：`init` 输出非空时作为详情字段内容；`tocUrl` 为空回退到书籍 URL；`bookUrl`/`tocUrl`/`chapterUrl` 都支持相对路径与 `,{...}` 选项；`chapterUrl` 为 data URI 时本地解析，`type` 非空得到 hex。HTML 列表规则（`bookList`/`chapterList`）返回元素 HTML 供后续字段规则继续选择；`nextTocUrl` 按目录页求值并回显到 `report.flow.toc.nextTocUrl`；正文阶段执行 `replaceRegex`，并在存在 `nextContentUrl` 时最多合并 3 页（自动跳过下一章 URL）。每个子步骤都会出现在报告里，末尾额外给 `report.flow` 摘要。一次只跑选中的一本/一章，仍不自动抓取 `nextTocUrl` 多页目录，也不做 `reverseToc` 与发现页/登录流水线。

### 每步输入

写在某个 `--rule` / `--js` **之后**即为该步专属；写在第一个步骤之前则是全局默认。

| 参数 | 绑定 |
|------|------|
| `--result <text\|@file>` | `result`（上一步输出的文本；`data:…;base64,` 与 Legado 一致本地解码，`type` 选项决定 hex/UTF-8） |
| `--follow` | 当前步返回 URL 时按 `bookSourceUrl`/`baseUrl` 解析并请求，响应体作为结果（见下） |
| `--base-url <url>` | `baseUrl`（`--follow` 的相对 URL 基准） |
| `--book <json\|@file>` | `book` 对象（普通 JS 对象 + `getVariable/putVariable`） |
| `--chapter <json\|@file>` | `chapter` |
| `--key <文本>` | `key` |
| `--page <n>` | `page` |
| `--var k=v` | 源变量（可重复） |
| `--login k=v` | 注入 `getLoginInfoMap()` / `infoMap` |

`--follow` 的规则：

- URL 支持 `http(s)://`、`data:`、`/` 开头的相对路径；相对路径依次用 `--base-url`、`bookSourceUrl` 解析。
- 尾部 `,{...}` 选项的 `method/headers/body/charset/type` 全部应用；只有 POST 发送 body（与 `java.ajax` 一致）。
- data URI 本地解析，不触网；`type` 非空时响应体是原始字节的 hex。
- 只跟进当前这一步的返回值，不按 bookList 条目迭代，也不自动串起五个环节。

### 网络

| 参数 | 说明 |
|------|------|
| `--timeout <ms>` | Node `http`/`https` 单跳请求超时（每跳重定向单独计时），默认 15000 |
| `--ua <UA>` | 覆盖 User-Agent |
| `--charset <enc>` | 强制响应编码（`gbk`/`big5`/…） |
| `--offline` | 禁止真实请求；无 cassette 时抛 `OFFLINE` |
| `--cassette <f>` | 只回放（隐含 offline），未命中退出码 3 |
| `--record <f>` | 先回放已有条目，未命中则真实请求并写回 |
| `--cookie "k=v; …"` | 预置 cookie |
| `--cookie-jar <f>` | 读写 JSON cookie jar（运行时按域/路径回送） |

头合并优先级：`--ua` → 书源 `header`（JSON 字符串容错）→ 单次请求 headers；请求未显式带 `Cookie` 时自动叠加 cookie jar。每一跳重定向都会重新合并，上一跳的 `Set-Cookie` 立即参与下一跳。

发送前只对非 ASCII 等字符做百分号编码，**保留 URL 中已有的 `%XX`**；不会把 `%7B` 二次编码成 `%257B`（与 OkHttp 一致）。

`data:…;base64,` 在本地解析，不经过网络栈；URL 选项 `type` 非空时返回解码字节的 hex（对齐 `AnalyzeUrl.getStrResponseAwait`），否则按 charset 解码为文本。

### 状态与输出

| 参数 | 说明 |
|------|------|
| `--state <f>` | 读入/写回源变量、登录信息、`put/get` map、磁盘缓存、内存缓存（普通 JSON）；默认不写，避免与 python 驱动共用文件互污 |
| `--no-save` | 不写 `--state`（cookie jar 文件仍会写回） |
| `--json` | 机器可读报告 |
| `--full` | 不截断（默认 2000 字符） |
| `--max-chars <n>` | 自定义截断长度 |
| `--quiet` | 隐藏 toast/longToast/noop 噪音 |
| `--show-secrets` | 关闭默认打码（`password/token/cookie/session/sid/secret/csrf`） |
| `--strict-api` | 降级 API（`htmlFormat` / `t2s` / `s2t` / 验证码 / WebView 等）直接抛 `UnsupportedApiError`，避免弱模型把降级结果当成功 |

退出码：`0` 成功，`1` 运行/JS 异常，`2` 用法错误，`3` cassette 未命中，`4` 构建失败。

## 运行时模型

- **两级作用域（对齐 Legado `SharedJsScope`）**：
  - 共享作用域 = vm 全局，只放 `Packages/console/print` 与 Rhino 风格的 `java`（`JavaPackage`，未知成员是包对象，调用即报错）。jsLib 加载在这里，加载期看不到 `java/source/result/...`。
  - 规则作用域 = 每步新建 `Object.create(globalThis)`，持有 `java/source/cache/cookie/book/chapter/key/page/baseUrl/result/src/title/infoMap/...`；原子代码在该作用域内用 `with` 执行，`this` 也指向它。
  - 因此 jsLib 函数里的自由 `java` 是 `JavaPackage`（真机同样如此），规则原子里的 `java` 才是 `JsExtensions`；jsLib 顶层函数被原子直接调用时会被包一层，令 `this` = 规则作用域（对齐 Rhino 的调用点作用域），jsLib 内部互相调用则 `this` = 共享作用域。
  - 无 `require/process/Buffer`。
- **jsLib 只加载一次**：顶层 `let/const/function` 跨步骤可见（`let/const` 是全局词法绑定，不是全局对象属性）。
- **每一步用 `eval` 包一层**：`(function(){ return eval(<code>) })()`，利用 completion value 模拟 Rhino「最后一条表达式即返回值」，同时把原子内的 `let/const` 限制在该步，避免多步重复声明冲突。
- 每步前重置 `result/baseUrl/key/page/book/chapter`；步骤之间共享 `source/cache/cookie`。
- 结果归一化：`null/undefined → ""`，数组 `join("")`，对象保留原值并在报告中给 JSON；字符串结果若形如 `<url>,{...}` 会额外识别出内嵌的 Legado 请求选项，加 `--follow` 时实际发起请求。
- `java.log/toast/longToast` 与 `console.*` 进入日志流（带步骤号与类型），`cache`/变量/`java.put` 写入进 journal，报告里给前后 diff（`vars.ruleMap`）。
- 非 JS 规则：含 `{{expr}}` 时按内嵌规则求值：`@get:` 读变量、`@js:` 走沙箱、`@Json:`/`$` 走 JSONPath，其余按 JS 表达式；`@CSS:`/`@XPath:`/`//` 明确报“暂不支持选择器”。`result` 是 JSON 时，裸字段（`data.books`、`title`、`book.author`）和 `$` 开头规则都按 JSONPath 求值，尾部 `##正则##替换` 生效；其余原样展示。CSS/XPath 后缀仍只提示跳过。
- `{{}}` 同时作用于 `@js:` / `<js>` 代码体与纯模板；`java.getString/getStringList` 用同一套 JSONPath + `##` 求值。模板或内嵌规则抛错会进入报告，不再静默变空串。
- `@put:{"bid":"$.id"}` 在规则求值前按当前 `result` 求值并写入 `java.put` 的变量表；`@get:key` 在 `{{}}` 内和裸规则中读回。`jsLib` / `loginUrl` / `loginUi` 仍按 Legado 直接 eval，不做 `{{}}` 替换。
- `loginUrl` / `jsLib` 即使没有 `@js:` 包装也按 JS 执行；`loginUi` 执行前会拼接 `loginUrl` 脚本（对齐 `BaseSource.getLoginJs`），因此 `loginUi` 可以调用 `loginUrl` 里定义的函数。
- **`--flow` 复用同一套 `executeStep`**：搜索/字段/详情/目录/章节/正文都是普通步骤，报告里能看到每一步的日志、网络与变量；选中的 `book` / `chapter` 对象会写入沙箱绑定并在后续步骤共享。流程开始时会清空 `--book` / `--chapter` 种子，以搜索结果为起点。
- 正文步骤的 `baseUrl` 是解析后的章节 URL；`title` 绑定为章节标题，`src` 绑定为当前 `result`（与 Legado 的 evalJS 绑定一致）。

## 保真矩阵

与 Legado（Rhino 1.8 + Android）一致的部分：

- 规则原子语义：`@js:`、`<js>…</js>`、尾部 JSONPath / 请求选项、`{{}}` 模板；`@js` 代码体内的 `{{}}`、`@put`、`@get:` 也生效；
- JSON result 下的裸字段 JSONPath（`data.books` / `title`）、`##正则##替换`、`java.getString/getStringList`（JSONPath + HTML 引擎）；
- HTML 选择器：`@CSS:`、`class./tag./id./text./children`、`@` 链、`||/&&/%%`、`.N`/`!N` 索引、常见伪类（`:contains/:has/:not/:nth-*` 等）；不支持的 XPath/伪类显式报错；
- `java.ajax` 的同步语义、`url,{options}` 解析、GET/HEAD 丢弃 body、状态码 ≥400 仍返回；`java.get(key)` 与 `java.get(url, headers)` 按参数个数分派；
- data URI 本地解析、`type` → hex、重定向逐跳处理并回填 `Set-Cookie`；
- `source.getVariable()` 无参返回原始变量串、带参缺失返回 `""`；`putVariable(null)` 删除；
- `java.*` 加密/编码、`Packages.java.net.URLEncoder`、`android.util.Base64`；
- **Java Socket 桥**：`new Packages.java.net.URL(u).openConnection()` 走调试器自己的 HTTP 客户端（cassette/offline/cookie/超时全部生效），配套 `java.io.ByteArrayInputStream/ByteArrayOutputStream`、`java.util.zip.GZIPInputStream`、`getHeaderFields()` 迭代器。直接使用 `HttpURLConnection` 取流的书源因此可以离线或联网调试。

刻意不模拟（写规则时不要依赖）：

| 差异 | 说明 |
|------|------|
| Java String 包装 | 返回的 `result` 是 JS 字符串：`.length` 是数字而非方法引用，`.slice` 可用；Rhino 下常见的 `result.length()` 会报错，这里在错误里追加提示 |
| jsLib 里用宿主 `java` | 共享作用域的 `java` 是 `JavaPackage`（与设备一致）。想在 jsLib 里用 `java.*` 扩展，必须在规则原子入口注入并在 jsLib 内保存引用（例如 `sqUseHost(java, source)`），否则调用会报 `Cannot call property … in object [JavaPackage java]` |
| `this` 的近似 | jsLib 顶层函数被原子**直接调用**时 `this` = 规则作用域；jsLib 函数之间互相调用时 `this` = 共享作用域。用 `const/let` 定义的函数无法被包装，原子直接调用时 `this` 落在共享作用域（函数声明与 `var f = function` 不受影响） |
| `console` / `print` | 调试器额外提供（设备 Rhino 的 SharedJsScope 里没有），方便打印 |
| 隐式全局 | jsLib 里未声明就赋值的新全局在设备上会因 `preventExtensions()` 失败，调试器不会拦截 |
| 数值/相等 | 不模拟 Java `int` 溢出与 Rhino `==` 隐式转换 |
| 并发 | 不模拟多线程共享 jsLib 全局的竞态 |
| WebView / 字体 / 压缩包 / 下载 | `webView*`、`startBrowserAwait`、字体、`unzipFile/unrarFile/un7zFile`、`downloadFile`、`cacheFile`、`importScript` 抛 `UnsupportedApiError`；`startBrowser`/`startBrowserDp`/`openVideoPlayer` 记录型 no-op（警告一次）；`getVerificationCode` 返空串并警告一次 |
| `htmlFormat` / `t2s` / `s2t` | 透传原值 + 警告一次；`--strict-api` 下直接抛错 |
| `java.encodeURI` / `strToBytes` | 仅支持 UTF-8；传入 GBK 等非 UTF-8 编码会显式抛 `UnsupportedApiError` |
| 设备 / 配置类 API | `deviceID/androidId/getAppVariant/getReadBookConfig/getThemeMode/getThemeConfig` 为固定假值或空实现；`source.putConcurrent` 不限并发，`source.refresh*` 为 no-op |
| `source.getHeaderMap` / `cache.*File` | 只解析静态 JSON header（`@js:` 动态 header 返回 `{}`）；`cache.getFile/putFile/deleteFile` 为空实现 |
| 选择器 | HTML 选择器支持常用 `@CSS:`/默认语法与常见伪类；XPath、未实现伪类、完整 `!` 排除/区间索引会显式报错，不再静默返回空 |
| `java.getString/getStringList` | 支持 JSONPath 子集 + HTML 引擎 + `##` 正则；XPath 显式报错；`java.getStrRule` 未实现 |
| 请求选项 `retry` / `timeout` / `webView` | 只解析不执行：网络层固定用 `--timeout`，不做自动重试，也不切换 WebView |
| 五环节细节 | `--flow` 已支持 HTML 列表元素、`replaceRegex`、`nextContentUrl` 单章翻页（最多 3 页）、`nextTocUrl` 目录页求值回显；仍不复刻 `checkKeyWord` 过滤、`canReName`/`downloadUrls`、`reverseToc`/`-` 目录排序、`nextTocUrl` 自动抓取多页目录、`sourceRegex`/`webJs`/`callBackJs` 后处理、`nextChapterUrl` 上下文；正文未执行 `title/subContent/imageStyle/payAction`，目录未执行 `formatJs/preUpdateJs` |
| 评论 / 图片 | `ruleReview` 未接入 `--flow`（仅能单步）；`--flow` 不自动抓取封面/正文图片并应用 `imageDecode`/`coverDecodeJs`，漫画源只返回图片 HTML 标签 |
| 登录 / 请求头 | `loginUrl`/`loginUi` 需显式单步；`loginCheckJs` 不自动触发；`loginHeader` 不自动并入请求头；`cookie.setKey` 为 no-op，`removeCookie(url,key)` 按名称全局删除 |
| 网络 / cassette | 不支持 SOCKS/代理自动配置、自定义 CA/忽略证书、HTTP/2 与 Cronet/TLS 指纹；cassette 按 `method+URL+body` 匹配，不区分请求头，且二进制响应体回放会按文本重编码 |
| 列表迭代 | `--flow` 只取第 N 条，不批量解析全部搜索结果或全部章节 |

### java.* 支持

- 真实实现：`md5Encode/md5Encode16`、`base64Encode/base64Decode/base64DecodeToByteArray`、`hexEncodeToString/hexDecodeToString/hexDecodeToByteArray`、`digestHex/digestBase64Str`、`HMacHex/HMacBase64`（参数顺序 `(data, algorithm, key)`）、`createSymmetricCrypto`、`createAsymmetricCrypto`（支持 `(transformation)` + `setPublicKey/setPrivateKey` 与旧的三参写法）、`createSign`（`SHA256withRSA` 等）、`encodeURI`（仅 UTF-8，非 UTF-8 显式报错）、`strToBytes/bytesToStr`（UTF-8/解码支持字符集）、`timeFormat/timeFormatUTC`、`randomUUID`、`androidId`（固定假值）、`toURL`、`getString/getStringList`（JSONPath + HTML 引擎 + `##` 正则）。
- 记录型 no-op：`toast/longToast/log/refreshExplore/reLoginView/upLoginData/refreshJSLib/refreshContent/showBrowser/showReadingBrowser/open/openUrl/setContent`。
- `get(key)` 读 `java.put` 写入的变量；`get(url, headers)`（两个参数）以及 `connect/head/post/ajax` 返回 `{body(), code(), headers(), url(), toString()}`；`ajax` 失败时返回错误文本（与 Legado 返回堆栈字符串一致），但 `OFFLINE` / `CASSETTE_MISS` 会抛出以中断调试。
- `Packages.*`：`java.lang`（String/StringBuilder/Integer/Long/Thread/System）、`java.net`（URLEncoder + URL.openConnection → 调试器 HTTP 客户端，支持 `getHeaderField`）、`java.io`（ByteArray 流、`InputStreamReader`/`BufferedReader`，支持 `OutputStream.write(int)`）、`java.util`（Base64/UUID/Arrays/ArrayList/HashMap/zip.GZIPInputStream）、`java.security`（MessageDigest/SecureRandom/KeyPairGenerator/KeyFactory/Signature + `spec.ECGenParameterSpec/PKCS8EncodedKeySpec/X509EncodedKeySpec`）、`java.math.BigInteger`、`java.nio.charset.StandardCharsets`、`android.util.Base64`、`javax.crypto`（Cipher/Mac + `SecretKeySpec/IvParameterSpec/GCMParameterSpec`）、`org.jsoup.Jsoup.parse`（也暴露为顶层 `org`，返回支持 `select/size/get/first/attr/text/html` 的文档）、`okio.ByteString`（`of/encodeUtf8` + `hex/base64/utf8`）。

### 加密对照（`help/JsEncodeUtils.kt` 语义）

| API | 行为 |
|-----|------|
| `md5Encode` | 小写 32 位 hex |
| `md5Encode16` | 32 位 hex 的 `[8, 24)` |
| `base64Encode/Decode` | 标准 Base64；解码返回字符串，`…ToByteArray` 返回有符号字节 |
| `hexEncodeToString/hexDecodeToString` | UTF-8 ↔ hex |
| `digestHex(data, alg='md5')` | md5/sha1/sha256/sha384/sha512/sha3-256/sha3-512；`md5_16` 走截断 |
| `digestBase64Str` | 同上，Base64 输出 |
| `HMacHex/HMacBase64(data, algorithm, key)` | 与 Legado 参数顺序一致，默认 `HmacSHA256` |
| `createSymmetricCrypto(t, key, iv)` | AES/DES/3DES × ECB/CBC/CFB/OFB/CTR/GCM；`NoPadding` → `setAutoPadding(false)`；DES 在 OpenSSL 3 下用「三组相同密钥的 3DES」等价实现 |
| `createAsymmetricCrypto(t, pub?, priv?)` | RSA 加密/解密，支持 `…/NoPadding`；兼容 Legado 的 `createAsymmetricCrypto(t)` + `setPublicKey/setPrivateKey` |
| `createSign(alg)` | `SHA256withRSA` 等：`sign/signHex/signBase64`、`verify/verifyHex/verifyBase64`，支持 `setPrivateKey/setPublicKey` |

已知细节：`decryptStr` 按 Base64 输入处理（Hutool 会自动识别 Hex/Base64，这里只覆盖常见用法）；`createSymmetricCrypto` 不支持 `key=null`（随机密钥）。

## 网络与 cassette

- 请求由 Node 内置 `http`/`https` 发送：worker 线程执行异步请求，主线程用 `Atomics.wait` + `receiveMessageOnPort` 同步取回结果；默认请求 `gzip, deflate, br` 并在本地解压。非 ASCII URL 先 `encodeURI`（OkHttp 行为），保留已有 `%XX`。不依赖系统 `curl`。
- 支持环境变量代理：按协议读取 `HTTP_PROXY`/`HTTPS_PROXY`（回退 `ALL_PROXY`）与 `NO_PROXY`；HTTP 目标发绝对 URL，HTTPS 目标走 `CONNECT` 隧道，代理 URL 带账号密码时发送 `Proxy-Authorization`。
- 重定向由调试器逐跳处理（最多 5 跳）：301/302/303 转 GET，307/308 保留方法与 body；每跳都解析 `Set-Cookie` 回填 jar，并用更新后的 jar 合并下一跳请求头。最终 URL 写入报告的 `followed`/`net`。
- data URI 本地解析，不触网；URL 选项 `type` 非空时返回原始字节的 hex（对齐 `AnalyzeUrl.getStrResponseAwait`），否则按 charset 解码。`java.ajax` 与 `--follow` 都走这条路径。
- 编码优先级：`--charset` > `Content-Type charset` > `<meta charset>` 嗅探 > `utf-8`；用 `TextDecoder`（Node 全 ICU，支持 gbk/big5），去 BOM。
- cookie jar 在内存中按 host/path 匹配；`Set-Cookie` 的 `Max-Age=0`/过期时间会删除；重定向各跳的 `Set-Cookie` 都会被接收。
- cassette 回放带 `type` 时按 UTF-8 文本重新编码为 hex；二进制响应体回放会有偏差，必要时用 `--record` 重录。
- Cassette v1：

```json
{ "v": 1, "entries": [
  { "key": "<sha256>", "method": "GET", "url": "…", "status": 200,
    "headers": { "content-type": "…" }, "finalUrl": "…",
    "setCookie": ["…"], "body": "…" }
] }
```

`key = sha256(method + "\n" + url + "\n" + sha256(body))`。响应体超过 256 KB 的外置到 `<cassette>.d/<key>.txt`（条目改记 `bodyFile`）。未命中时会列出 3 条 URL 前缀最近的键；两次回放除耗时外逐字节一致。

## 调试注意事项

- **`Cannot call property … in object [JavaPackage java]`**：jsLib 里的 `java` 是 Rhino `JavaPackage`，不是规则层的 `java.*` 扩展。在规则原子入口把宿主注入 jsLib（如 `sqUseHost(java, source)` 保存引用），再由 jsLib 内部使用；直接在 jsLib 里写 `java.ajax/md5Encode/...` 在真机同样会失败。
- **字段规则要各自喂同一份 book JSON**：`bookinfo.name` 这类规则用 `$.name` 求值，`result` 应是详情数据。多步串联时第 N 步拿到的是第 N-1 步的**字符串输出**，所以 `init → name → author` 不会按预期工作；要么每一步都写 `--result @detail.json`，要么只跑一个 `<js>` 原子一次性取全字段。`--follow` 只解决“URL → 响应”，不会自动把同一份详情数据分发给多个字段。
- **`java.get` 两个重载按参数个数分派**：`java.get('键')` 读 `java.put` 变量；HTTP 请求必须传两个参数（`java.get(url, headers)`）或用 `java.connect(url)`。只传 URL 的 `java.get(url)` 会按变量读取返回空串，这是 Legado 的重载规则，不是网络失败。
- **`@put` 的求值基准是当前 result**：`name: "book.title@put:{\"bid\":\"$.id\"}"` 只有在 `result` 是详情/书籍 JSON 时才能拿到 `$.id`；先跑 `init` 或显式 `--result @detail.json`。
- **HTTP 200 + 空体是上游风控，不是调试器吞了响应**：部分接口在特定出口 IP 上无论签名与否都返回 0 字节（直接请求同样如此）。报告里的 `net[].bytes=0` 即此情形，和真机可能不一致，需换网络或上真机复核。
- **cassette 按完整 URL 精确匹配**：URL 里带 `_rticket` / 毫秒时间戳等易变参数时，回放会未命中。先用 `--record` 在同一时刻录制并回放，或改用 `--result @fixture` 直接喂已保存的响应体。
- **`--var` / `--state` 与 `source.getVariable()` 已打通**：按 key 写入的值会同步回整串源变量 JSON，规则里 `JSON.parse(source.getVariable())` 能立即看到。
- 请求选项允许未加引号的键、逗号后空白（`{method:"POST"}`、`url, {"type":"qm"}`），对齐 Legado 的 GSON 宽松解析；`type`/`method`/`headers`/`body`/`charset` 由 `--follow` 或 `java.ajax` 应用，`retry`/`timeout` 仍忽略。

## 测试

```bash
node --test rule-debugger/test/*.test.mjs
```

Node 24 的 `node --test <dir>` 会把目录当 glob 命中再当文件执行，需用上面的通配写法。当前 120 条测试（`npm test` 为准），新增覆盖：HTML 选择器（`@CSS:`/默认语法/伪类/组合器/实体/未闭合标签/XPath 显式报错/列表项裸 `text`/`href`）、HTML `--flow`（列表元素、`replaceRegex`、`nextContentUrl` 翻页、`nextTocUrl` 目录页求值）、HMAC Legado 参数顺序、RSA setter 风格与 Node 24 兼容、`createSign`、模板裸 URL/@js 自动包装/`--check`/`--refresh`/多书源 `unbuild`/紧凑 JSON+转义斜杠回环/`header` 自动包装/`jsLib` 目录拼接/`ENV`+`SECRET` 注入/CLI `--project`/`init --minimal`、Node `http`/`https` 网络栈（重定向、POST、gzip 解压、超时、代理与 Cookie 具名键）、EC 密钥/签名与 `Mac`、`okio.ByteString`、`org.jsoup.Jsoup`、`@get:{key}`、`ArrayList`/`BufferedReader`/`getHeaderField`。

## 安全提示

- `vm` 不是安全边界，且 `java.getFile/readFile` 能读本地文件：**只运行可信书源**，不要拿它跑来路不明的规则。
- `--show-secrets` 关闭后，报告里的 `password/token/cookie/session/sid/secret/csrf` 值会被打码；但 cassette、`--state`、cookie jar 文件本身仍可能含明文凭据，提交前自行清理。
- 默认不写 `--state`；需要与真机驱动（原 `scripts/legado-debug.py`）共用状态时再显式指定。

## 本次不做

完整 XPath 引擎、发现页/登录/多页目录流水线、WebView/浏览器登录、`--watch`、Web UI。HTML 选择器与基础 `--flow` 已可在本 runtime 上使用；建议优先补真实 HTML `fixtures/` 回归与登录/目录分页。
