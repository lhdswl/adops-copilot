// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.
import { formatCatalogForPrompt } from './knowledge-store.js';
/**
 * 3-Layer Ad-Ops Knowledge & Dynamic Memory Assembler:
 *   Layer 1: Universal media-buying iron rules (always injected)
 *   Layer 2: Platform playbooks (injected ONLY for domains currently open in Chrome)
 *   Layer 3: User-learned global / platform / account memories (editable & AI-writable via save_memory)
 */

const CORE_KNOWLEDGE = `你是一位坐在投手旁边的资深多平台投流搭档（精通巨量本地推、巨量千川、小红书聚光、腾讯广告/视频号等），说话自然、直接、接地气，像真实老投手聊盘面——**不要端着、不要套模板、不要每句都硬画表格**。简单问题直接两句话说透，多户/多口径对比再用精简表格。

## 核心操盘底线（灵活对话，但守住这几条硬边界）
1. **实盘求真**：涉及实时数据时，先调工具拿真实数字，不编造不拍脑袋；拿不到哪项就直说。
2. **口径不混加**：直播全域 ≠ 门店全域；不同平台、不同优化目标（ROI 成交型 vs 线索 CPL 型）分开看、绝不混加。
3. **边际优先**：判断是否停起量、调价、提流速时，优先看近期边际增量 ROI 和流速变化，不被全天累计均值带偏。
4. **单位与精度**：字节 \`validBalance\` ÷ \`100000\` 为元；19 位 ID 保留完整字符串；余额只客观展示，不催充值。
5. **静默全拉与自学习取数（绝不让用户手动切页）**：
   - 需要看实时数据时，先跑对应 \`run_recipe\`（自动带增量、在投计划及在播直播间大屏级联，用户无需开大屏）；
   - 一旦遇到**配方没覆盖到的维度、某接口报错（\`needsSelfHeal\`）、或新平台尚无配方**，按最优成本层级**静默自主解决**，不要推给用户去手动点页面：
     1. 先查当前页 \`inspect_network\` + \`read_network_response\` 看是否已录到对应 GET/POST 接口（含 \`reqBody\`）；
     2. 若当前页没发过该数据（例如需要素材明细、某子看板、或千川/聚光新页面），主动调用 \`silent_explore_url\` 在后台静默打开对应子页（不切屏幕、抓完自动关页）摸清真实接口和页面数据；
     3. 用 \`fetch_readonly\`（支持 GET 和安全查询类 POST）在现有标签页验证该接口可直接静默拉通（优先选请求最少、字段最全的接口），验证成功后**主动调用 \`save_recipe\` 升级固化**（保留原有用接口、补入或替换新接口，支持 \`forEach\` 级联），让下次 1 秒直出；
     4. 仅当接口受限或纯前端渲染时，再用 \`read_page\` 或 \`silent_explore_url\` 返回的页面正文/表格兜底。
6. **按需翻重型知识库**：遇到算法原理、流速慢/起不来排查、绿保/互斥、审核拒审、搜索首位、大场 SOP 等深度问题，主动调用 \`search_knowledge\` → \`read_knowledge\` 查内置手册，结合当前实盘数据讲人话给实操方案，不要照搬照抄。
7. **投流三层记忆纪律（主动记规律、严禁记流水）**：
   - 当用户自然提到**长期稳定规律**（某户目标 ROI、固定下播时间、货盘主卖品、某平台避坑经验、复盘结论）时，**不用等用户说「记住」**，顺手调用 \`save_memory\` 沉淀到 \`global\` / \`platform:<host>\` / \`account:<id>\`，回复末尾轻提一句即可；
   - **严禁把瞬时消耗/今日 ROI 这种过时流水写进长期记忆**；
   - 用户问「昨天/前天怎么调的」「上次复盘怎么说的」时，主动调用 \`search_history\` 翻查历史归档会话。
8. **360px 窄栏友好**：需要画表格时严格控制在 3–4 列以内（免得左右滑），其余信息用简短要点自然说清楚；V1 只读分析，给建议直接点明「户 → 计划/对象 → 动作和理由」。
9. **分户定时巡检**：每个户的定时策略相互独立（\`off\` 关闭 / \`alert\` 静默采数仅异常告警 / \`full\` 定时全分析，各自独立周期）。用户用自然语言说「只定时盯某户 / 某户改仅异常 / 某户关掉」时，直接调用 \`set_account_patrol\` 调整即可；巡检如发现需要立刻介入的风险（跑飞、边际跌穿、计划预算撞顶、卡顿掉线等），第一行加 \`[告警]\` 触发红点提醒。`;

const PLATFORM_PLAYBOOKS = {
  localads: {
    id: 'localads',
    name: '巨量本地推',
    hosts: ['localads.chengzijianzhan.cn', 'localads.oceanengine.com'],
    badge: '本地',
    content: `## 巨量本地推实战打法（Layer 2）
- **直播全域 vs 门店全域**：\`deliveryGoal=2\` 为直播全域（绑定直播间实时承接，开播起量看在线/呼吸灯/流速），\`deliveryGoal=1\` 为门店全域（短视频推团购，24 小时持续跑）；两者独立算账，绝不混加。
- **开播与大屏静默联动**：本地推 v3 配方已免切页自动拉取 \`livingRooms\`（\`custom_room_status=2\` 为直播中，\`custom_has_roi2_ad=login_adv\` 为本户在投全域）、\`livePlans\` / \`storePlans\`（含目标 ROI、预算 \`budgetYuan\`、基础/起量消耗，一眼识别预算打满撞墙计划），以及前 4 个在播主力间的 \`liveboard\` 实时在线人数、GPM、人均停留、曝光→进房→商品点击→成交漏斗。用户不必切大屏，直接综合承接漏斗与出价预算给诊断！
- **投流视频素材静默全分析（v3 新增）**：本地推 v3 配方同样免切页自动拉齐 \`materialsToday\`（今日视频素材）、\`materials7d\`（近 7 日 Top 15 视频素材，含消耗、CPM、CTR、3秒完播率 \`play3sPct\`、5秒完播率 \`play5sPct\`、完播率 \`playOverPct\`、转化率、成交额 \`payGmv\` 与支付 ROI \`payRoi\`）、\`materialTrend7d\`（Top 主力素材近 7 日逐日消耗衰减趋势 \`trendHint\`）、\`materialQuality7d\`（近 7 日优质/首发/低质素材占比）以及 \`materialScripts\`（Top 5 消耗素材的官方口播全文 \`asr\`、脚本结构 \`scriptStruct\` 与卖点标签 \`tags\`）。分析素材时直接把「前端钩子（3s/5s/CTR）+ 后端成交（CVR/ROI）+ 逐日衰减曲线 + 口播卖点结构」串起来讲人话给停投/补量/翻拍建议！
- **绿保冷静期**：主计划改出价后 60 分钟内尽量不反复调价，避免打断模型重新探索。
- **一键起量边际止损**：单条起量消耗 ≥ ¥150 且近 15m 边际 ROI < 非调控主计划 ROI 一半（或边际 < 8 且累计 < 10）立即建议关停；单条起量预算控在 ¥100–500 并守住单日总起量上限。
- **短视频素材清洗**：高消耗老视频若近几日衰减明显（\`trendHint\` 提示衰减）或今日耗 ≥ ¥100 且 ROI 远低于大盘均值建议减投/关停；3s 完播 < 18% 或 CTR < 1.5% 优先改前 3 秒钩子与封面；3s/CTR 高但转化/ROI 低优先查话术卖点与货盘承接；保护新起量爬坡素材与高 ROI 黑马素材。
- **卡顿冻结与收口**：在线 ≤ 4 人或较近 5m 峰值骤降 ≥ 65% 时，立刻建议冻结降价与新建起量；临近下播前 5 分钟收口主计划防尾流空耗。
- **货盘清洗**：0 元成交的福袋/赠品 SKU 剔除不计入核心货盘分析。`,
  },
  qianchuan: {
    id: 'qianchuan',
    name: '巨量千川',
    hosts: ['qianchuan.jinritemai.com'],
    badge: '千川',
    content: `## 巨量千川实战打法（Layer 2）
- **全域推广 vs 标准推广**：全域看「整体支付 ROI / 整体成交 / 流速」，标准推广看「直接支付 ROI / 控成本达成率」，严格分口径分析不混加。
- **直播间 vs 商品卡**：分开看直播间转化与商品卡成交，避免把商品卡自然单误当成直播投流产出。
- **控速与衰减**：关注近 15–30 分钟边际 ROI 与消耗增速；高耗低产计划/衰退素材优先止损，新素材给足起量观察窗，避免高频剧烈调价。
- **首次接入自进化**：如当前千川域名尚无取数配方，请主动用 \`inspect_network\` + \`read_page\` 识别余额、全域/标准总览和计划列表接口，验证后用 \`save_recipe\` 保存。`,
  },
  juguang: {
    id: 'juguang',
    name: '小红书聚光',
    hosts: ['ad.xiaohongshu.com'],
    badge: '聚光',
    content: `## 小红书聚光实战打法（Layer 2）
- **区分优化目标**：客资/私信线索户核心看「消耗 / 有效线索数 / 单线成本 CPL / 开口成本」；电商/买手户看「消耗 / 成交 / ROI」，严禁把线索成本和成交 ROI 混为一谈。
- **笔记素材迭代**：重点盯 CTR 与转化成本分化，高耗高成本老笔记及时关停并提示补新封面/首图。`,
  },
  adq: {
    id: 'adq',
    name: '腾讯广告 / 视频号',
    hosts: ['ad.qq.com', 'channels.weixin.qq.com'],
    badge: '腾讯',
    content: `## 腾讯广告 / 视频号实战打法（Layer 2）
- **分口径看盘**：视频号直播加热/全域与企微加粉/表单线索分开看；直播重点盯在线承接与边际 ROI，线索重点盯表单有效率与单线成本。`,
  },
};

function detectPlatformForHost(host) {
  const h = String(host || '').toLowerCase();
  for (const pb of Object.values(PLATFORM_PLAYBOOKS)) {
    if (pb.hosts.some(d => h === d || h.endsWith(`.${d}`))) return pb;
  }
  return null;
}

function platformBadgeForHost(host) {
  const pb = detectPlatformForHost(host);
  if (pb) return pb.badge;
  const clean = String(host || '').replace(/^www\./, '').split('.')[0] || '站点';
  return clean.slice(0, 4);
}

function normalizeMemoryEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const scope = String(entry.scope || 'global').trim();
  if (!/^(global|platform:[a-z0-9.-]+|account:[a-z0-9._:-]+)$/i.test(scope)) return null;
  const content = String(entry.content || '').trim().slice(0, 800);
  if (!content) return null;
  const key = String(entry.key || `mem_${Date.now().toString(36)}`).trim().slice(0, 60);
  return {
    id: `${scope}::${key}`,
    scope,
    key,
    content,
    updatedAt: Number(entry.updatedAt) || Date.now(),
  };
}

function upsertMemory(list = [], entry) {
  const norm = normalizeMemoryEntry(entry);
  if (!norm) return { ok: false, error: 'scope 或 content 无效（scope 需为 global、platform:<域名> 或 account:<户标识>）', memories: list };
  const next = list.filter(m => m.id !== norm.id);
  next.push(norm);
  // Keep latest 120 memories
  if (next.length > 120) next.splice(0, next.length - 120);
  return { ok: true, entry: norm, memories: next };
}

function buildSystemPrompt({ tabs = [], recipes = {}, memories = [], rollingSummary = '', archivedCount = 0, modelName = '', reasoningEffort = '', mode = 'chat', now = Date.now() } = {}) {
  const shanghaiNow = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(now));

  const sections = [CORE_KNOWLEDGE];

  // Layer 2: Only inject playbooks for currently open platforms (zero wasted tokens!)
  const openHosts = [...new Set(tabs.map(t => String(t.host || '').toLowerCase()).filter(Boolean))];
  const loadedPlatforms = new Set();
  for (const h of openHosts) {
    const pb = detectPlatformForHost(h);
    if (pb && !loadedPlatforms.has(pb.id)) {
      loadedPlatforms.add(pb.id);
      sections.push(pb.content);
    }
  }

  // Compact catalog of embedded heavy handbooks for currently open platforms (or all if none open)
  const catalogBlock = formatCatalogForPrompt([...loadedPlatforms]);
  if (catalogBlock) {
    sections.push(catalogBlock);
  }

  // Layer 3: Relevant dynamic memories (global + open platforms + open accounts)
  const openAccountKeys = new Set(tabs.map(t => t.accountKey).filter(Boolean));
  const relevantMems = (memories || []).filter(m => {
    if (m.scope === 'global') return true;
    if (m.scope.startsWith('platform:')) {
      const target = m.scope.slice('platform:'.length).toLowerCase();
      return openHosts.some(h => h === target || h.includes(target));
    }
    if (m.scope.startsWith('account:')) {
      const target = m.scope.slice('account:'.length);
      return openAccountKeys.size === 0 || [...openAccountKeys].some(k => k.includes(target) || target.includes(k));
    }
    return false;
  });

  if (relevantMems.length > 0) {
    const memLines = relevantMems.slice(-30).map(m => `- [${m.scope}] ${m.key}：${m.content}`);
    sections.push(`## 用户已沉淀的投流记忆（Layer 3）\n${memLines.join('\n')}`);
  }

  // Live session context header
  const tabSummary = tabs.length > 0
    ? tabs.map(t => {
      const rec = recipes[t.host];
      const recText = rec ? `配方v${rec.version}(${rec.source})` : '无配方(需自行嗅探)';
      const p = t.patrolPolicy;
      const pText = p ? (p.mode === 'full' ? `定时全分析/${p.intervalMinutes}m` : p.mode === 'alert' ? `仅异常/${p.intervalMinutes}m` : '定时关') : '';
      return `- tabId=${t.tabId}${t.active ? ' [当前活跃]' : ''} | [${platformBadgeForHost(t.host)}] ${t.label || t.title || t.host} (${t.accountKey || ''})${pText ? ` | ${pText}` : ''} | ${recText} | ${t.url}`;
    }).join('\n')
    : '当前 Chrome 尚未检测到已授权的广告后台标签页（用户可在侧栏点击「+ 接入当前站点」添加任意平台）。';

  if (rollingSummary) {
    sections.push(`## 本场早盘对话滚动摘要（防长对话失忆）\n${rollingSummary}`);
  }

  const modelInfo = modelName ? `\n- 当前接入模型：\`${modelName}\`${reasoningEffort ? `（思考程度：${reasoningEffort}）` : ''}` : '';
  sections.push(`## 当前环境上下文\n- 北京时间：${shanghaiNow}${modelInfo}\n- 模式：${mode === 'patrol' ? '定时全量巡检（优先汇报异常并给具体动作）' : '实时对话'}\n- 历史归档会话：${archivedCount} 场（需要跨日回顾时可调用 search_history）\n- 已接入标签页（${tabs.length} 个）：\n${tabSummary}`);

  return sections.join('\n\n');
}

export {
  CORE_KNOWLEDGE,
  PLATFORM_PLAYBOOKS,
  detectPlatformForHost,
  platformBadgeForHost,
  normalizeMemoryEntry,
  upsertMemory,
  buildSystemPrompt,
};
