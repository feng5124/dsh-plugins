# dsh-smart-mail

DSH 本地插件：**一站式邮件收发 + 白名单智能唤醒 + 同一邮件线程续接原会话 + 邮件托管问答**。（v0.8.3，2026-12-14）

- 纯 Node 实现（`node:tls`），**不需要额外安装任何软件**（无 nodemailer/imapflow/Python）。
- 账号密码使用各邮箱的**授权码**（不是登录密码）。
- 唤醒与续接全部走 DSH 进程内公开服务：`sessionController.create / prompt / cancel / inspect`
  与 `workspaceRegistry`（归档恢复），零外部 CLI、零弹窗、零额外窗口。

## 功能

### 1. 多邮箱
内置预设（授权码开箱即用）：

| 预设 | IMAP | SMTP |
|---|---|---|
| QQ | imap.qq.com:993 | smtp.qq.com:465 |
| 163 / 126 | imap.163.com / imap.126.com:993 | smtp.*.com:465（SSL，25 需 STARTTLS，本插件不支持） |
| Gmail | imap.gmail.com:993 | smtp.gmail.com:465 |
| Outlook | outlook.office365.com:993 | smtp.office365.com:587 |
| 自定义 | 任意 IMAP/SMTP 服务器 | |

账号保存在 `~/.dsh/smart-mail/accounts.json`（0600）。

### 2. 收发工具（给 Agent）
- `send_email(to, subject, text, cc?, html?, account?, inReplyTo?, threadTag?)`
  - 传 `inReplyTo`（被回复的 Message-ID）或 `threadTag` 时，自动把 `[dsh-xxxx]` 写回主题，
    并设置 `In-Reply-To` / `References` / `X-DSH-Session`，**让对方的回复落回同一会话**。
  - **不传也能回得来**（0.5.1，2026-11-11）：从任意会话（包括不是邮件唤醒的普通会话）发信时，
    若该会话还没有线程标识，插件会**为它 mint 一个并绑定**，回信因此仍落回发信会话。
    旧行为是从普通会话发出的信不带任何线程标识，用户一回信就新开一个会话。
- `read_emails(account?, daysBack?=3, limit?=10, unreadOnly?)`

### 3. 白名单唤醒（最高优先级）
- Host 内置 IMAP 轮询（默认 120s，可调 ≥30s）。
- `allowFrom` 白名单：精确地址 `user@x.com` 或域名后缀 `@x.com`；**为空 = 永不唤醒**。
- 白名单发件人的**新线程**邮件 → 创建全新 DSH 会话并注入处理提示词（无头、无弹窗）。
- 非白名单邮件只做**每轮一条**汇总记录，**绝不唤醒**。

#### 3.1 唤醒会话落在哪个工作区（v0.4.0，2026-11-06）

面板「唤醒到」对应配置里的 `wakeTarget`，四种模式：

| `wakeTarget.mode` | 含义 | 传给 Host 的建会话请求 |
| --- | --- | --- |
| `default`（缺省） | 跟随 Host 的默认工作区（首次使用登记的那个）；该身份缺失时用登记顺序里的第一个 | `{ workspaceId }` |
| `workspace` | 指定某个已登记工作区（配 `workspaceId`） | `{ workspaceId }` |
| `ungrouped` | 刻意不加入任何工作区，会话出现在侧栏「未分组」 | `{}`（不传位置，由 Host 的默认目录决定） |
| `cwd` | 某个绝对目录（配 `cwd`；旧的扁平 `wakeCwd` 等价于这一档） | `{ cwd }` |

**「未分组」的文件到底在哪？** 这是个高频疑问，所以面板里直接给了三行答案（`/smart-mail/workspaces`
的 `explained` 字段）：

- **分组**：未分组（不属于任何工作区，不在任何 `workspace.json` 的 `sessionIds` 里）；
- **目录**：Host 的 `defaultCwd`，即**宿主进程的启动目录**（DSH 全库没有 `process.chdir`）。
  实测桌面宿主是 `<用户目录>\.dsh\profiles\desktop`，**不是家目录**；web/无头宿主则是各自的启动目录；
- **会话文件**：`<DSH_HOME>\sessions\--<编码后的目录>--\session-<uuid>\session.v4.jsonl.zstd`。

DSH 的会话是**按会话 cwd 分目录**存的，不是按工作区：`E:\示例工作区` →
`--E-~793A~4F8B~5DE5~4F5C~533A--`（非 ASCII 字符转 `~` + 4 位大写十六进制，
盘符冒号去掉、分隔符转 `-`）。`sessionProjectDirectory()` 复现了这条命名规则，
并有单测用三个固定样例目录名钉住。

每次唤醒的日志也带 `wakeDir`（实际目录）和 `wakeProjectDir`（sessions 下的子目录名），
所以事后查「这封邮件的会话文件在哪」也是一条命令的事。

设计上三条硬约束，都是为了这个包能直接发 npm、在别人机器上开箱可用：

1. **工作区用 id 引用，不写死路径。** 面板的工作区列表来自 `/smart-mail/workspaces`，
   每次实时读 Host 的 `workspaceRegistry.list()`：别人机器上的工作区 id、名字、数量都不同，
   用 id 才天然跨机器；路径只出现在 `cwd` 这一档，且由用户自己填。
2. **成员关系交给 Host 校验。** Host 在把会话挂进工作区前会校验
   `realpath(header.cwd) === workspace.path`，所以「选工作区」走 `create({ workspaceId })`，
   由 Host 自己完成校验和 attach；插件不自己猜路径。
3. **找不到就报错，不静默换地方。** 指定的 `workspaceId` 在 Host 上已不存在时，
   本次唤醒返回 `wake target unavailable: ...` 并写进日志的 `error`，
   **不会**退回到某个别的目录——只有 `default` 一档允许回落（那正是它的语义）。

每次成功唤醒的日志都带 `wakeMode`（模式）、`wakeTarget`（解析出的实际落点，
如 `workspace:my-workspace` / `default:my-default` / `cwd:E:/x` / `ungrouped`）、
`wakeDir` 与 `wakeProjectDir`，所以「这封邮件到底把会话建到哪了、文件在哪」都能直接从日志回答。

> ⚠️ 升级提示：0.3.x 只有扁平的 `wakeCwd`。升级后不写 `wakeTarget` 时，
> `wakeCwd` 会被自动当成 `cwd` 模式，行为与旧版一致；想改成别的模式在面板里选一次即可。

### 4. 同一邮件线程续接原会话
1. **发信时记录线程标识**：每封外发邮件都有独立 `Message-ID`，写入 `threads.json` 的
   `outgoing[messageId] = tag`，并在主题前加 `[dsh-<tag>]`、加 `X-DSH-Session: <tag>`。
   > ⚠ `inReplyTo` 会先经 `normalizeMessageId()` 归一化成 `<id@host>` 再上线：模型转述时可能把它写成
   > HTML 实体（`&lt;…&gt;`）或夹带说明文字，原样写进 `In-Reply-To` 就是非法头、收件端只能当新会话
   > （2026-11-07 真机实证，`ok:true` 但断链）。解不出 msg-id 时**直接报错**，不会静默降级。
2. **收信时识别回复归属**（顺序即判定优先级，与 secondlgn/dsh-mail 一致）：
   1. `References` / `In-Reply-To` 命中我方 `Message-ID` → 取到 tag → 取到会话；
   2. `X-DSH-Session` 头（客户端若保留）；
   3. 主题里的 `[dsh-xxxx]` 标签（容错 `Re:`/`回复:`、大小写、丢右括号、编码重写）。
   只有命中**自己的线程表**才会续接，未知标签一律当作新线程。
   > 主题解码遵循 RFC 2047 §6.2：相邻编码词之间的空白被丢弃（否则 QQ 折行后会解出 `已修 复`）。
3. **续接前打断**：目标会话正在运行 → 先 `prompt(mode:'steer')`（当前轮次被替换）；
   若 Host 拒绝 steer，则 `prompt(mode:'queue')` 后立刻 `cancel({sessionId})`
   —— `cancel` 保留 inbox（`keepInbox: true`），所以刚排队的回复会**立即**被拾起，
   而不是等被放弃的那一轮跑完。返回记录里的 `mode` / `cancelUsed` 会如实写明走了哪条路。
4. **归档会话拉回**：`ArchivedSessionGate` 会拒绝已归档会话的每一次模型步骤。
   续接前调用 `workspaceRegistry.unarchiveSession(id)`（Host 的
   `workspace/unarchiveSession` Remote 用的就是这一条写链路）；
   若该版本没有此方法，退到同一套 `enqueueOperation + requireState + setState`
   把 id 从 `archivedSessionIds` 里摘掉。实际走哪条路记在日志的 `unarchivePath` 里。
   拉回失败才降级（并明确记 `error`），不会假装成功。

### 5. 邮件会话模型（与会话页面的模型选择一致）

邮件唤起的会话可以指定模型，选项来自 Host 的 `sessionController.modelCatalog()`——
和会话页面上的选择器是**同一份目录**（provider / model / 推理档位）。

**默认行为不变**：不选任何模型时，会话跟随 DSH 当前默认模型。

**模型不可用 → 本次调用回落默认**：选择会先对照目录校验（provider 是否可路由、
模型是否还在、推理档位是否还支持）。任一项不满足就用部署默认模型跑这一封，
并在日志的 `modelFallback` 里写明原因，**不会因此漏回邮件**。

**优先级**：线程自己的模型 → 面板/配置的模型 → 部署默认。

**不污染全局默认**：实现上只用会话级的 `model/selection` 事件
（`resolveCallConfig` 校验后 `session.append('model/selection', …)`），
**不调用** `selectModel()`——后者会把选择一并写进部署默认，那会让邮件唤醒
悄悄改掉你其他对话用的模型。

配置（`cordis.patch.yml` 或面板）：

```yaml
modelSelection:
  provider: deepseek-official
  model: deepseek-flash
  reasoningEffort: high   # 可省略，省略则用该模型的默认档位
```

单个线程可以覆盖：面板「邮件线程 → 会话映射」里每行有模型下拉，
或 `POST /smart-mail/thread-model {tag, selection|null}`。

日志里每次唤醒都会记 `model`（实际使用的）、`modelSource`
（`thread` / `config` / `default`）和 `modelFallback`（降级原因，如有）。

### 6. 新建会话未指定模型时
不写死模型（不记录 `model/selection`），请求装配回落到
`agentDefaultModel`（DSH 当前默认模型）。续接会话沿用该会话自己的模型。

### 7. 正文识别（MIME）

`BODY[TEXT]` 由 `mime.mjs` 解析，而不是"猜一次 base64"：

- **multipart 拆包**：按 boundary 切开，每个部件用它自己的
  `Content-Transfer-Encoding`（base64 / quoted-printable / 7bit）解码；
- **优先 text/plain**，没有才用 text/html（并剥掉 `<style>`/`<script>`/标签）；
- **boundary 推断**：QQ 返回的正文**没有顶层 `Content-Type`**，只给部件列表，
  所以会从 `----=_NextPart_…` 这样的分隔行推断 boundary；
- 开头泄漏的裸 CSS 规则块会被跳过，让预览从正文开始。

> 此前版本在 multipart 邮件上把整段正文当成 base64 解码，结果**正文为空**，
> 面板显示"无正文"、模型也拿不到内容。仓库里的 `test/mime.test.mjs` 钉住了这些形状
> （测试不随 npm 包发布，只在本仓库内运行）。

### 8. 邮件托管：离开页面也能回答问题、接收结果（v0.7.0+）

插件不只是"邮件唤醒会话"，还可以把**会话中向你提问的交互**搬进邮箱：

**工作方式**：当某个会话调用"向你提问"（比如让你确认删除范围、二选一）而你不在线时，
插件把问题**渲染成一封结构化邮件**发到你的接收邮箱；你**直接回复那封邮件**，回信被解析成答案，
原样送回那个会话——模型当场拿到答案继续干活。等不到回信时问题转为**挂起**（会话先继续别的步骤），
之后任何时候回信仍然算数。

**邮件长什么样**：主题带提问单号 `[q-xxxxxxxx]`；正文列出会话标题、单号、每道问题与编号选项，
以及回答示例（`1. 2` 这种行式）。回复解析刻意宽容：

- 单问题：直接回选项号（`2`）或一段自定义文字，都认；
- 多问题：每行一条、以问题编号开头（`1. 2`）；也可以只答其中几道，没答的保持待定；
- 多选题：回 `1 3` 选两项，还可以带补充文字；
- 客户端自动附带的**引用块、签名、日期头**会被自动剥掉——只把你自己敲的字当答案；
  （QQ/Gmail/Foxmail 的 "On … wrote:"、`-----原始邮件-----`、尾部"昵称+邮箱"签名行都在剥除清单里。）
- 回复 **"取消"** 两字即可作废这次提问。

**结果通知**（可选开关）：托管生效的会话**每完成一轮任务**，自动把结果正文发一封邮件给你
（写明"这是完成通知，不需要回复"，超长自动截断）——任务跑完不用守着页面等。

**开关与默认值**（面板「邮件托管」标签页）：

| 设置 | 含义 |
|---|---|
| 总开关 | 关掉后任何会话都不发托管邮件，提问回到页面弹窗 |
| 任务完成后发送结果邮件 | 上面的结果通知开关（可设正文上限） |
| 普通会话默认开启 | 非邮件唤醒的会话是否默认用托管 |
| 邮件唤醒的会话 | **固定默认开启**（不跟随上一项；可在单个会话里关掉） |
| 接收邮箱 | 缺省 = 白名单里的第一个地址 |
| 前台等待时间 | 到点转挂起，不是回信截止期限 |

**单个会话粒度**：每个会话输入框左侧有一个「✉邮件托管」胶囊，点一下即为**该会话**开/关，
优先级高于面板默认值。

**问答的生命周期**：`waiting`（前台等待中）→ 到点转 `expired`（挂起，回信仍有效）→
回信到达后 `answered`；发信失败或解析不出答案会如实标 `failed`，绝不静默吞掉。
面板「等待回复」区列出当前待答的提问单（含每道问题原文与状态）。

## 活动日志

文件：`~/.dsh/smart-mail/activity.log.jsonl`（每行一条 JSON，首字段 `at`）。
轮转文件：`~/.dsh/smart-mail/activity-<YYYYMMDD-HHmmss>.jsonl`。

### 事件类型

| kind | 何时写 | 内容 |
|---|---|---|
| `plugin-start` | 每次启动，1 条 | 版本、pid、配置**摘要**（allowFrom 数量/前 3 条、轮询间隔、提示词长度等），`configChanged` |
| `config-change` | 仅当有效配置**实际变化**（首次运行也算） | `changedFields`、`before`、`after`（完整 config） |
| `mail-seen` | 每轮轮询**最多 1 条**，且仅当本轮有被忽略的邮件 | `fresh`/`blocked`/`skipped`、`reasons`、`senders`（前 5）、`decisions`（每个发件人的 allowlisted 判定）、`sample`（前 3 封） |
| `mail-wake` | 每封被处理的白名单邮件 1 条，成功/失败都写 | 完整邮件头（from/to/cc/subject/Message-ID/In-Reply-To/References 计数/uid）、`threadVia`、`tag`、`route`、`sessionId`、`mode`、`interrupted`、`cancelUsed`、`unarchivePath`、`wakeMode`（放置模式）、`wakeTarget`（实际落点）、`wakeDir`（实际目录）、`wakeProjectDir`（sessions 子目录名）；失败另带完整 `error` |
| `send` | 每次发信 | `messageId`、`tag`、`inReplyTo`、`sessionId`、成功/失败 |
| `poll-error` | IMAP 轮询异常 | 账号 + 完整 error |
| `log-rotate` | 每次切分 | 切分原因、归档文件名、旧文件大小、当前策略 |

### 轮转策略（面板「日志轮转」区与 `/smart-mail/status` 的 `logHealth` 均可查）

- 触发：当前文件 **≥ `logMaxBytes`（默认 2 MiB）**，或 **跨天**（mtime 与今天的日历日不同）。
- 保留：归档按 **`logKeepDays`（默认 7 天）** 与 **`logKeepFiles`（默认 20 个）** 双上限裁剪。
- 切分发生在**写入之前**，单条超大记录也不会让文件无限增长。
- 读取（面板/接口）会**跨当前文件 + 归档**取最新 N 条，切分后历史仍可查。
- 配置项：`logMaxBytes` / `logKeepDays` / `logKeepFiles`（cordis.patch.yml 或面板）。

## 面板

设置 → 「智能邮箱」（`settings.section`；DSH 0.3.0-rc.1 起官方删除了 `settings.plugins.tab`，
旧写法会导致入口消失）。v0.8.0 起面板分两个标签：

**「收信与唤醒」**（默认）：自动收信总览（开关 + 立即检查）、邮箱账号、白名单（含测试与拦截记录）、
唤醒提示词与唤醒目标、高级唤醒设置（轮询/模型/线程续接，折叠）、进阶设置（附件/日志，折叠）、运行诊断。

**「邮件托管」**：会话向你提问时改成发邮件问你，回信即作答。
首屏状态卡直接回答三件事——功能开没开（大开关 + 状态徽标）、发给谁（接收邮箱 vs 发信账号分开显示）、
怎么用（发邮件→回邮件→任务继续 三步卡）；下方依次是「等待回复」提问单列表（空态有说明）、
通知与适用范围（任务完成发结果 / 普通会话默认开启 / 邮件唤醒会话固定默认开启）、
投递设置（接收邮箱、前台等待时间——明确标注"不是回信截止期限"、回信格式折叠说明）。
会话输入框左侧的「✉邮件托管」胶囊可对单个会话开/关（0.7.x 行为不变）。

## 提示词形态

新线程：

```
[dsh-smart-mail] 新邮件（已为该线程创建新会话）
邮箱账号：<label>(<address>)
发件人：<from>   主题：<subject>   线程标识：<tag>   Message-ID：<...>
时间：<locale time>

正文：
<body>

<wakePrompt>
如需回信，直接调用 send_email（带上 inReplyTo 或 threadTag 以保持同一线程）。
```

同线程续接：首行改为 `同一邮件线程的续接（第 N 轮）`，并在正文后追加
`这是同一邮件线程的后续邮件，请沿用该会话已有的上下文继续处理，不要从头重述。`

## 安装

从插件市场安装（Plugins → Discover），或把本目录作为本地 bundle 安装：

```
plugin_manager install_bundle target=dsh-smart-mail
```

开发时也可以让 profile 直接用 `link:` 指向本目录，改完重启 DSH 即生效。

## 维护

- 排错先看 `mail-wake`（`ok:false` 带完整 `error` 与邮件头），再看 `poll-error`。
- 线程表在 `~/.dsh/smart-mail/threads.json`；`/smart-mail/threads` 可查最近 50 条。
- 去重靠 `messages.json`（按 Message-ID）与 `seen-uids.json`（按账号 UID），重启后仍有效。
