# AdOps Copilot · AI 投流副驾

开源、零后端、严格只读的跨平台浏览器原生 AI 投流副驾（Chrome / Edge MV3 侧边栏扩展）。  
支持 **Windows / macOS / Linux**，直接安装在正版浏览器侧边栏，自带任意 OpenAI 兼容 API Key（BYOK）即可开箱使用，**普通用户无需安装 Node.js 或配置本地服务**。

---

## 适用范围与运行环境

| 项目 | 说明 |
| --- | --- |
| 操作系统 | Windows 10 / 11、macOS、Linux |
| 浏览器 | Google Chrome（114+）、Microsoft Edge（114+） |
| 默认即用平台 | **巨量本地推**（内置 v2 全量只读配方，免开大屏静默拉数）、**巨量千川** |
| 扩展接入平台 | **小红书聚光、抖音来客 / EOS、腾讯广告**等任意网页端投放后台（打开页面点击侧栏顶部 `+ 接入 <域名>` 即可自动学习） |
| 支持的大模型 | DeepSeek、硅基流动（SiliconFlow）、OpenRouter、火山方舟、OpenAI、OneAPI / NewAPI 等任意 OpenAI 兼容接口 |
| 安全级别 | **100% 严格只读**（代码层硬拦截全部写操作，只看数与给建议，永不误改线上出价/预算/计划） |

---

## 核心功能

1. **浏览器侧边栏原生对话，多户同屏切换**
   - 顶栏自动识别当前浏览器里已打开的全部投放后台标签页，支持一键切户或跨户对比。
   - 不堆砌写死的平台 KPI 卡片，由大模型按你的提问实时调取数据，用精简表格与人话直接给出诊断结论和动作建议。
   - 支持浅色/深色主题、流式思考进度提示、智能锁滚（往上翻历史不会被新消息拽回底部）、单条回复一键复制 Markdown。

2. **免开直播大屏，后台静默全拉（巨量本地推 v2 配方）**
   - 只需留着账户任意一个后台页，扩展即可后台并发静默拉齐**直播全域 + 门店全域**双口径总览、在投计划列表（预算、目标 ROI、一键起量消耗等）。
   - 自动级联拉取在播主力直播间的**实时在线人数、GPM、人均停留、曝光→进房→点击→成交漏斗**，无需手动打开或切换大屏页面。

3. **后台静默自学习，适配新平台与接口改版**
   - 内置 `inspect_network`（网络接口录制，含 POST 请求体）与 `silent_explore_url`（后台无感打开子页探测，抓完自动关闭，不抢前台焦点）。
   - 遇到新投放后台或平台接口升级时，AI 自动发现最优只读接口并调用 `save_recipe` 永久沉淀为本地取数配方。

4. **分户独立定时巡检（支持 0 额度静音监控）**
   - 每个打开的广告户可独立配置巡检模式与周期（`5m / 10m / 15m / 30m`）：
     - **`关`**：仅手动提问或点「立即巡检」时分析；
     - **`仅异常`**（推荐，省额度不刷屏）：后台按周期 **0 Token** 静默拉数并维护边际基线，仅当本地规则检测到**边际 ROI 跌穿 / 计划预算消耗 ≥ 90% 撞顶 / 直播间在线骤降或卡顿 / 消耗停滞**时，才唤醒大模型分析并弹系统告警通知；
     - **`全分析`**：按周期定时输出完整盘面诊断。
   - 也可以直接在对话里下指令，例如：「只给品牌户开每 5 分钟仅异常告警，其他户都关掉」。

5. **内置重型投流知识库 + 三层记忆 + 跨天归档**
   - 内置 9 份结构化实战投流手册（巨量本地推 01–07 全套实战 SOP + 巨量千川 / 小红书聚光投流框架，共 47 章节 / 83.8 KB），AI 按需检索精读。
   - 三层持久化记忆（`global` 全局纪律 / `platform:*` 平台规律 / `account:*` 单户偏好），支持在「记忆与配方」面板随时查看、编辑或删除。
   - 跨自然日（北京时间）自动将昨日对话归档进历史记录，新一天自动开启干净会话，同时支持 AI 通过 `search_history` 随时翻查往日复盘记录。

6. **全模型兼容 + 思考程度可调**
   - 输入栏右上角支持快捷切换思考档位（`默认 / 关 / 低 / 中 / 高`），对不支持 `reasoning_effort` 参数的模型自动降级重试，不会报 400 中断。
   - 遇到代理或第三方中转站偶发网络瞬断 / 429 / 5xx 时，自动退避重试最多 2 次。

---

## 30 秒快速安装（Windows / macOS / Linux 通用）

> 无需安装任何开发环境，直接加载扩展文件夹即可。

### 第一步：获取插件目录
任选以下一种方式：
- **方式 A（推荐）**：打开本仓库右侧 [Releases](../../releases)，下载最新版 `adops-copilot-v1.0.0-chrome.zip` 并解压，得到 `adops-copilot-extension` 文件夹；
- **方式 B**：直接点击本仓库绿色的 **Code → Download ZIP**（或 `git clone`），解压后使用其中的 `extension` 文件夹（已预编译好，可直接加载）。

### 第二步：加载到 Chrome 或 Edge
- **Google Chrome**：
  1. 地址栏输入 `chrome://extensions/` 回车；
  2. 打开右上角 **「开发者模式」**；
  3. 点击左上角 **「加载已解压的扩展程序」**，选中刚才解压出来的插件文件夹（包含 `manifest.json` 的那一层）。
- **Microsoft Edge（Windows 自带）**：
  1. 地址栏输入 `edge://extensions/` 回车；
  2. 打开左下角 **「开发人员模式」**；
  3. 点击 **「加载解压缩的扩展」**，选中插件文件夹。

> 建议点浏览器右上角的「拼图」图标，将 **AdOps Copilot · AI 投流副驾** 固定到工具栏，点图标即可展开/收起右侧侧边栏。

### 第三步：配置大模型 API Key
1. 点开扩展侧边栏，点击右上角 **「设置」**；
2. 点击快捷预设按钮，或手动填写任意兼容 OpenAI 格式的 **API Base URL** 与 **API Key**；
3. 点击 **「刷新列表」** 自动拉取可用模型（或手动输入模型名），点 **「测试连接」** 确认绿字通过；
4. 点击 **「保存设置」**。

常见平台填入参考：

| 平台 | API Base URL | 常用模型示例 |
| --- | --- | --- |
| DeepSeek 官方 | `https://api.deepseek.com/v1` | `deepseek-chat`、`deepseek-reasoner` |
| 硅基流动 SiliconFlow | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3`、`Qwen/Qwen3-235B-A22B` |
| OpenRouter | `https://openrouter.ai/api/v1` | `anthropic/claude-sonnet-4`、`google/gemini-2.5-pro` |
| 火山方舟（豆包） | `https://ark.cn-beijing.volces.com/api/v3` | 填你的推理接入点 ID（`ep-...`）或模型 ID |
| OpenAI / 兼容中转站 | `https://你的域名/v1` | 填对应平台提供的模型 ID |

---

## 日常实战怎么问（直接照抄）

- **全盘诊断**：`帮我看下现在各户的实时消耗、边际 ROI 和在播直播间大屏情况，有风险直接标出来`
- **专项排障**：`这个户刚才半小时消耗掉得很快，帮我查下是计划预算撞顶了还是直播间承接掉线了`
- **记住操盘纪律**：`记住：品牌户晚 8 点后以稳盈利为主，不再盲目降价放量`
- **语音/自然语言配巡检**：`只给 A 户开每 5 分钟仅异常告警，B 户 15 分钟全分析，其他户都关掉`
- **接入新后台**：打开小红书聚光 / 抖音来客等页面 → 点侧栏顶部 **`+ 接入 <域名>`** → 发一句 `帮我探索这个后台的核心数据接口并沉淀成配方`

---

## 安全与隐私边界

- **双端硬拦截写操作**：[page-hook.js](./extension/page-hook.js) 与 [recipe-engine.js](./src/core/recipe-engine.js) 同时校验所有接口请求——仅允许同源 `GET` 及白名单查询类 `POST`（如 `get / list / query / stat / board`），**硬拦截一切 `create / update / edit / set / pause / delete / boost / raise / submit` 写动词**。
- **纯本地存储，零中心服务器**：你的 API Key、对话记录、投流记忆、取数配方全部只保存在你本机浏览器的 `chrome.storage.local` 中，不会上传至任何第三方中转服务器；实时请求只直连你在设置中填写的 LLM API。
- **最小化权限作用域**：内容脚本只注入默认的广告投放域名与你手动点击 `+ 接入` 授权的站点，不采集任何其他普通网页。

---

## 常见问题（FAQ）

**1. Windows 下 Microsoft Edge 或 Chrome 会有兼容问题吗？**  
不会。本扩展采用标准 Chrome Manifest V3 架构，不依赖任何操作系统原生组件，Windows / macOS / Linux 上的 Chrome 与 Edge 行为完全一致。

**2. 填完 API 后点「刷新列表」没拉出模型怎么办？**  
部分中转站未开放 `/v1/models` 接口或使用了独立路径。可以直接在「模型名称」输入框手填模型 ID，再点「测试连接」验证；只要「测试连接」提示成功即可正常对话。

**3. 为什么「仅异常」巡检不怎么耗 API 额度？**  
「仅异常」模式定时跑配方采数和异常判断完全在浏览器本地完成（0 Token 消耗），只有真正触发 ROI 跌穿、计划撞顶或直播间卡顿异常时才会调用一次大模型生成告警诊断。

**4. 如何更新到新版本？**  
下载新版压缩包覆盖原解压目录，再到 `chrome://extensions/`（或 `edge://extensions/`）点击该扩展卡片上的 **刷新图标** 即可，原有 API Key、记忆与配方不会丢失。

---

## 开发者构建与自定义知识库

仅修改源码或扩充知识库时需要 **Node.js 20+**（零外部 npm 依赖，无需 `npm install`）：

```bash
# 1. 修改 src/core/ 或 knowledge/ 后重新编译 extension/core/ 与图标
npm run build

# 2. 运行核心模块单元测试（Windows / macOS / Linux 通用）
npm test

# 3. 运行真实 Chrome / Edge MV3 端到端测试（本地模拟 SSE 工具调用）
npm run test:e2e

# 4. 打包跨平台 Release 压缩包（输出到 dist/）
npm run pack
```

**扩展你自己的投流知识库**：往 `knowledge/<平台目录>/` 下放入任意 `.md` 操盘手册（按 `#` / `##` / `###` 划分章节），运行 `npm run build` 即可自动编译进扩展，供 AI 在对话中自动检索精读。更多开发细节请见 [贡献与开发指南](./docs/CONTRIBUTING.md)。

---

## 项目结构

```text
adops-copilot/
├── extension/              # 可直接加载到 Chrome / Edge 的 MV3 扩展目录
│   ├── manifest.json       # 扩展清单
│   ├── background.js       # Service Worker：Agent 工具循环、分户调度、静默后台探索
│   ├── content.js          # 隔离世界桥接与结构化表格/正文读取
│   ├── page-hook.js        # MAIN 世界网络录制（含 POST body）与只读查询执行器
│   ├── sidepanel.{html,css,js} # 侧边栏界面与交互逻辑
│   └── core/               # 由 npm run build 编译生成的 ESM 内核
├── src/core/               # 单一源码目录（纯 JS，零外部依赖）
│   ├── agent-core.js       # 流式 OpenAI SSE + Tool Calling + 瞬断重试 + 思考档位降级
│   ├── recipe-engine.js    # 19 位长整数精度保护 + 安全查询 POST + 两阶段级联配方
│   ├── patrol-policy.js    # 分户独立巡检调度与 0 额度本地异常检测器
│   ├── knowledge.js        # 三层知识动态装配器
│   ├── knowledge-store.js  # 内置投流知识库检索器
│   ├── session-memory.js   # 长会话滚动摘要、跨天自动归档与历史回溯
│   └── markdown-safe.js    # 防 XSS 的 GFM Markdown 渲染器
├── knowledge/              # 可自由扩充的中文投流知识库（Markdown）
├── docs/                   # 开发者与贡献文档
├── scripts/                # 零依赖编译与跨平台打包脚本
└── tests/                  # 核心单测 + 真 Chrome MV3 E2E 测试
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎二次开发与提交 PR。
