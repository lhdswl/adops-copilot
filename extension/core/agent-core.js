// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.
/**
 * Pluggable OpenAI-compatible streaming Agent loop with Tool Calling.
 * - Browser & Node compatible (uses standard fetch + ReadableStream / TextDecoder).
 * - Supports SSE streaming (delta.content + delta.tool_calls) AND non-stream JSON fallback.
 * - Clean LLMProvider interface ready for future Cloudflare Workers commercial gateway.
 */

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_ad_tabs',
      description: '列出当前 Chrome 中所有已接入的广告投放后台标签页（含 tabId、域名、URL、是否活跃、是否已有缓存取数配方）。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_recipe',
      description: '在指定标签页上运行已保存的只读取数配方，后台并发拉取全部实时指标（支持两阶段级联，例如免开直播大屏直接拉取在播间大屏实时在线/漏斗与在投计划），并自动附带与前一次快照的增量对比。若返回 needsSelfHeal=true 或缺少用户问的指标，请主动调用 inspect_network / silent_explore_url 自学习并升级配方。',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID（不传则默认当前活跃广告标签页）' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_network',
      description: '查看指定标签页最近录制的 XHR/Fetch JSON 接口清单（含 GET/POST 方法与请求体摘要，不限平台零白名单），用于发现新平台接口、计划/素材明细接口，或在平台改版后重新定位新接口。',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID（不传则默认当前活跃标签页）' },
          keyword: { type: 'string', description: '可选：按路径或请求体关键词过滤（如 overview / adList / balance / room / liveboard）' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_network_response',
      description: '读取 inspect_network 中某条录制接口的完整请求体（reqBody）与精简 JSON 响应内容（自动保护 19 位长整数精度），用于构造 fetch_readonly 与 save_recipe。',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          entryId: { type: 'string', description: 'inspect_network 返回的 entryId' },
        },
        required: ['entryId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_page',
      description: '读取指定标签页当前可见正文与结构化表格（Markdown 格式），适合没有现成接口、或查看页面当前筛选出来的计划表/提示文字时使用。',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID（不传则默认当前活跃标签页）' },
          maxChars: { type: 'integer', description: '可选最大字符数，默认 5000，上限 12000' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_readonly',
      description: '在指定标签页同源上下文中发起严格只读 GET 或安全查询类 POST 请求（自动携带页面 Cookie 与平台签名，拦截一切写操作与跨域），用于实时拉取任意已发现的 JSON 接口或验证新学到的配方接口。',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          method: { type: 'string', enum: ['GET', 'POST'], description: '请求方法，默认 GET；仅允许纯查询类 POST（get/list/query/stat/board 等）' },
          pathWithQuery: { type: 'string', description: '同源相对路径，必须以单个 / 开头，例如 /api/...' },
          body: { description: '可选：POST 查询的 JSON 对象（或 JSON 字符串）' },
        },
        required: ['pathWithQuery'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'silent_explore_url',
      description: '后台无感探索指定子页面（在后台静默打开非激活页、不抢用户焦点、不切屏幕、抓完立刻自动关闭），自动录制该页发出的全部 JSON 接口（含 POST 请求体与前 3 条核心响应）以及页面正文表格。当现有配方缺数据、接口失效或接入新平台时优先用它自学习最优取数方式，再验证并用 save_recipe 固化，之后彻底免开子页面。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '目标页面：同源相对路径（如 /lamp/pc/liveboard2?advid=...&room_id=...）或已授权域名的完整 https:// 链接' },
          tabId: { type: 'integer', description: '参考源标签页 ID（url 为相对路径时用于补全域名，默认当前活跃广告标签页）' },
          keyword: { type: 'string', description: '可选：按关键词筛选录制到的接口清单' },
          waitMs: { type: 'integer', description: '页面加载完成后等待异步接口落地的毫秒数，默认 5000（范围 1500–9000）' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'capture_tab',
      description: '按需截取当前活跃标签页的可视画面（仅用于看趋势曲线、呼吸灯或视觉异常；平时文字与接口足够时不必调用以节省 Token）。',
      parameters: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID（需为当前可见标签）' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_recipe',
      description: '把验证通过的某平台最优只读取数配方（支持 GET、安全查询类 POST、bodyTemplate 及两阶段 forEach 级联）沉淀到本地存储，供后续秒级复用与定时巡检；平台改版或学会新接口后调用此工具覆盖升级旧配方。模板变量支持 {{today}}、{{yesterday}}、{{today_start}}、{{today_end}}、{{yesterday_start}}、{{yesterday_end}}、{{ts_day_start}}、{{ts_day_end}}、{{num:ts_day_start}}、{{param:参数名}}、{{item:字段名}}。',
      parameters: {
        type: 'object',
        properties: {
          domain: { type: 'string', description: '平台域名，如 localads.chengzijianzhan.cn 或 qianchuan.jinritemai.com' },
          name: { type: 'string', description: '配方可读名称' },
          notes: { type: 'string', description: '单位换算或口径说明' },
          endpoints: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                label: { type: 'string' },
                method: { type: 'string', enum: ['GET', 'POST'] },
                path: { type: 'string' },
                bodyTemplate: { description: '可选：POST 查询的 JSON 模板对象' },
                forEach: {
                  type: 'object',
                  description: '可选：两阶段级联配置，对第一阶段接口返回的数组逐条并发拉取（如按在播 room_id 拉大屏）',
                  properties: {
                    from: { type: 'string', description: '上游 Stage-1 接口 id' },
                    path: { type: 'string', description: '上游 data 中的数组点路径，如 rows' },
                    where: { type: 'object', description: '可选过滤条件，如 {"custom_room_status":"2"}' },
                    maxItems: { type: 'integer', description: '最多并发条数（1–5，默认 3）' },
                    itemKey: { type: 'string', description: '主键字段名，如 room_id' },
                    itemLabel: { type: 'string', description: '展示名字段名，如 custom_aweme_nick_name' },
                  },
                },
                optional: { type: 'boolean' },
                notes: { type: 'string' },
              },
              required: ['id', 'label', 'path'],
            },
          },
        },
        required: ['domain', 'name', 'endpoints'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description: '将用户交代的操盘经验、目标 ROI、货盘特性或复盘结论持久化到三层投流记忆中（global / platform:<域名> / account:<户标识>）。',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', description: '作用域：global、platform:<域名> 或 account:<户标识>' },
          key: { type: 'string', description: '简短主题键，如 目标ROI、晚场规则、货盘主卖' },
          content: { type: 'string', description: '具体可执行的操盘事实或规则' },
        },
        required: ['scope', 'key', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_knowledge',
      description: '按关键词搜索内置重型投流知识库（巨量本地推 01-07 完整学堂手册、千川与聚光框架），返回命中的文档与章节清单。遇到出价算法、流速/起量、审核拒审、直播/短视频 SOP、搜索首位、线索职人等深度问题时优先调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词，如「全域推广 eCPM 流速」「审核拒审」「搜索首位」「直播大屏」「绿保」' },
          platform: { type: 'string', description: '可选平台过滤：localads / qianchuan / juguang（不传则跨平台检索）' },
          limit: { type: 'integer', description: '最多返回条数，默认 5' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_knowledge',
      description: '读取内置投流知识库中指定文档与章节的完整原文，结合用户当前实盘数据给出专业操盘方案。',
      parameters: {
        type: 'object',
        properties: {
          docId: { type: 'string', description: 'search_knowledge 返回的 docId 或知识库目录中的文档 ID' },
          sectionId: { type: 'string', description: '可选：章节 ID（如 s1、s2）；不传则返回该文档完整章节目录' },
        },
        required: ['docId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_history',
      description: '检索历史归档会话（最近 30 场聊天），用于跨日复盘、回顾前几天怎么调价/停起量、或查之前讨论过的素材与货盘结论。不传 query 时列出最近归档场次。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '可选检索关键词或日期，如「主投户 昨天」「起量」「2026-12-24」' },
          limit: { type: 'integer', description: '最多返回条数，默认 6' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_account_patrol',
      description: '为指定广告户独立设置定时巡检策略（仅修改本插件本地监控策略，绝不改动线上投放）。支持按户分别设为 off（关闭）、alert（静默采数 0 额度，仅异常才唤醒大模型告警）或 full（定时全分析），以及独立周期 5/10/15/30 分钟。',
      parameters: {
        type: 'object',
        properties: {
          accountKey: { type: 'string', description: '目标户标识（如 localads.chengzijianzhan.cn:1000000000000001），也可直接传户名关键词如「品牌户A」「门店户B」或「all」批量设置' },
          mode: { type: 'string', enum: ['off', 'alert', 'full'], description: 'off=关闭定时分析；alert=仅异常才唤醒分析（省额度不刷屏）；full=定时全分析' },
          intervalMinutes: { type: 'integer', enum: [5, 10, 15, 30], description: '该户的巡检频率（分钟），默认 5' },
        },
        required: ['accountKey', 'mode'],
        additionalProperties: false,
      },
    },
  },
];

function redactSecrets(text, apiKey = '') {
  let out = String(text ?? '');
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[REDACTED]');
}

function normalizeBaseUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (s.endsWith('/chat/completions')) return s;
  return `${s}/chat/completions`;
}

async function parseSseStream(res, { onDelta, onReasoningDelta }) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let reasoning = '';
  const toolCallsByIndex = new Map();
  let finishReason = '';
  let usage = null;

  const handleDataLine = rawData => {
    const payload = rawData.trim();
    if (!payload || payload === '[DONE]') return;
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      return;
    }
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    const rDelta = typeof delta.reasoning_content === 'string'
      ? delta.reasoning_content
      : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
    if (rDelta) {
      reasoning += rDelta;
      onReasoningDelta?.(rDelta);
    }
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      onDelta?.(delta.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = Number(tc.index ?? 0);
        if (!toolCallsByIndex.has(idx)) {
          toolCallsByIndex.set(idx, { id: tc.id || `call_${idx}_${Date.now()}`, type: 'function', function: { name: '', arguments: '' } });
        }
        const entry = toolCallsByIndex.get(idx);
        if (tc.id) entry.id = tc.id;
        if (tc.function?.name) entry.function.name += tc.function.name;
        if (tc.function?.arguments) entry.function.arguments += tc.function.arguments;
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trimEnd();
      buffer = buffer.slice(nl + 1);
      if (line.startsWith('data:')) {
        handleDataLine(line.slice(5));
      }
    }
  }
  if (buffer.trim().startsWith('data:')) {
    handleDataLine(buffer.trim().slice(5));
  }

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v)
    .filter(tc => tc.function.name);

  return { content, reasoning, toolCalls, finishReason, usage };
}

const VALID_REASONING_EFFORTS = new Set(['', 'none', 'low', 'medium', 'high']);

function normalizeReasoningEffort(val) {
  const s = String(val || '').trim().toLowerCase();
  return VALID_REASONING_EFFORTS.has(s) ? s : '';
}

function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

function createOpenAIProvider({ baseUrl, apiKey, model, reasoningEffort = '', fetchImpl = fetch, extraHeaders = {}, maxRetries = 2 }) {
  const endpoint = normalizeBaseUrl(baseUrl);
  const effort = normalizeReasoningEffort(reasoningEffort);
  return {
    type: 'openai_compatible',
    model: String(model || '').trim(),
    reasoningEffort: effort,
    endpoint,
    async chatStream({ messages, tools = [], signal, onDelta, onReasoningDelta, onRetry, maxTokens, skipReasoningEffort = false }) {
      if (!endpoint) throw new Error('尚未配置 API Base URL，请点右上角「设置」填写');
      if (!apiKey) throw new Error('尚未配置 API Key，请点右上角「设置」填写');
      if (!model) throw new Error('尚未配置模型名称（如 deepseek-chat / gpt-4o / claude-sonnet-4）');

      const body = {
        model,
        messages,
        stream: true,
        temperature: 0.2,
      };
      if (effort && !skipReasoningEffort) {
        body.reasoning_effort = effort;
      }
      if (tools.length > 0) {
        body.tools = tools;
        body.tool_choice = 'auto';
      }
      if (maxTokens) body.max_tokens = maxTokens;

      const totalAttempts = Math.max(1, Number(maxRetries) + 1);
      let droppedReasoning = false;
      let droppedTemp = false;

      for (let attempt = 1; attempt <= totalAttempts; attempt++) {
        let res;
        try {
          res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
              ...extraHeaders,
            },
            body: JSON.stringify(body),
            signal,
          });
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          if (attempt < totalAttempts) {
            onRetry?.({ attempt, maxRetries, reason: err?.message || '网络波动' });
            await sleepWithSignal(700 * attempt, signal);
            continue;
          }
          throw new Error(`连接模型接口失败：${redactSecrets(err?.message || err, apiKey)}`);
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          // Graceful compatibility fallback if a model/relay rejects reasoning_effort or temperature with 400
          if (res.status === 400) {
            let mutated = false;
            if (!droppedReasoning && 'reasoning_effort' in body && /reasoning|effort|thinking|unsupported|unrecognized|unknown|extra_forbidden|invalid/i.test(errText)) {
              delete body.reasoning_effort;
              droppedReasoning = true;
              mutated = true;
            }
            if (!droppedTemp && 'temperature' in body && /temperature/i.test(errText)) {
              delete body.temperature;
              droppedTemp = true;
              mutated = true;
            }
            if (mutated) {
              attempt = Math.max(0, attempt - 1);
              continue;
            }
          }
          // Transient gateway/rate errors -> backoff & retry automatically
          if ([429, 502, 503, 504].includes(res.status) && attempt < totalAttempts) {
            onRetry?.({ attempt, maxRetries, reason: `HTTP ${res.status}` });
            await sleepWithSignal(800 * attempt, signal);
            continue;
          }
          throw new Error(`模型接口报错 (${res.status})：${redactSecrets(errText.slice(0, 300), apiKey)}`);
        }

        const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
        if (contentType.includes('text/event-stream') && res.body?.getReader) {
          let emittedAny = false;
          try {
            return await parseSseStream(res, {
              onDelta: d => { emittedAny = true; onDelta?.(d); },
              onReasoningDelta,
            });
          } catch (streamErr) {
            if (streamErr?.name === 'AbortError') throw streamErr;
            if (!emittedAny && attempt < totalAttempts) {
              onRetry?.({ attempt, maxRetries, reason: '流连接中断' });
              await sleepWithSignal(700 * attempt, signal);
              continue;
            }
            throw new Error(`流式读取中断：${redactSecrets(streamErr?.message || streamErr, apiKey)}`);
          }
        }

        // Fallback for OpenAI-compatible proxies that ignore stream: true and return JSON directly
        const json = await res.json();
        const msg = json?.choices?.[0]?.message || {};
        const text = typeof msg.content === 'string' ? msg.content : '';
        if (text) onDelta?.(text);
        const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        return { content: text, toolCalls, finishReason: json?.choices?.[0]?.finish_reason || 'stop', usage: json?.usage || null };
      }
      throw new Error('模型接口重试后仍失败');
    },
  };
}

// Reserved provider adapter for future Cloudflare Workers commercial SaaS gateway
function createCloudGatewayProvider({ gatewayUrl, authToken, model = 'auto', fetchImpl = fetch }) {
  return createOpenAIProvider({
    baseUrl: gatewayUrl,
    apiKey: authToken,
    model,
    fetchImpl,
    extraHeaders: { 'X-AdOps-Client': 'chrome-ext-v1' },
  });
}

async function testProviderConnection(provider, { signal } = {}) {
  const startedAt = Date.now();
  try {
    const res = await provider.chatStream({
      messages: [
        { role: 'system', content: '只回复 OK' },
        { role: 'user', content: 'ping' },
      ],
      tools: [],
      maxTokens: 16,
      skipReasoningEffort: true,
      signal,
    });
    return {
      ok: true,
      model: provider.model,
      latencyMs: Date.now() - startedAt,
      reply: (res.content || 'OK').trim().slice(0, 40),
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err?.message || String(err),
    };
  }
}

async function runAgentLoop({
  provider,
  systemPrompt,
  history = [],
  userMessage,
  tools = AGENT_TOOLS,
  toolExecutor,
  maxSteps = 8,
  signal,
  onEvent,
}) {
  const loopMessages = [
    { role: 'system', content: systemPrompt },
    ...history.map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: userMessage },
  ];

  const traces = [];
  let finalText = '';

  for (let step = 1; step <= maxSteps; step++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let stepText = '';
    const turn = await provider.chatStream({
      messages: loopMessages,
      tools,
      signal,
      onDelta: chunk => {
        stepText += chunk;
        onEvent?.({ type: 'text_delta', step, delta: chunk });
      },
      onReasoningDelta: chunk => {
        onEvent?.({ type: 'reasoning_delta', step, delta: chunk });
      },
      onRetry: info => {
        onEvent?.({ type: 'retry', step, ...info });
      },
    });

    if (turn.toolCalls && turn.toolCalls.length > 0) {
      // Push assistant tool_calls turn
      loopMessages.push({
        role: 'assistant',
        content: turn.content || null,
        tool_calls: turn.toolCalls,
      });

      const pendingImageParts = [];

      for (const tc of turn.toolCalls) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const toolName = tc.function.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = { _raw: tc.function.arguments };
        }

        const t0 = Date.now();
        onEvent?.({ type: 'tool_start', step, id: tc.id, name: toolName, args: parsedArgs });

        let result;
        try {
          result = await toolExecutor(toolName, parsedArgs);
        } catch (err) {
          result = { ok: false, error: err?.message || String(err) };
        }
        const durationMs = Date.now() - t0;

        // If capture_tab returned an imageDataUrl, pass metadata in tool message and attach image cleanly in follow-up user content
        let toolContentObj = result;
        if (result && typeof result === 'object' && result.imageDataUrl) {
          const { imageDataUrl, ...meta } = result;
          toolContentObj = { ...meta, note: '截图已附在紧随其后的视觉消息中，请直接结合图像分析。' };
          pendingImageParts.push({
            type: 'image_url',
            image_url: { url: imageDataUrl },
          });
        }

        const serialized = JSON.stringify(toolContentObj);
        const clipped = serialized.length > 18000
          ? `${serialized.slice(0, 18000)}... [内容过长已截断，原长 ${serialized.length} 字符]`
          : serialized;

        const trace = {
          id: tc.id,
          name: toolName,
          args: parsedArgs,
          ok: result?.ok !== false,
          summary: result?.summary || (result?.ok === false ? (result?.error || '失败') : '完成'),
          durationMs,
        };
        traces.push(trace);
        onEvent?.({ type: 'tool_end', step, trace });

        loopMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: toolName,
          content: clipped,
        });
      }

      if (pendingImageParts.length > 0) {
        loopMessages.push({
          role: 'user',
          content: [
            { type: 'text', text: '以下是刚刚 capture_tab 截取的页面画面，请结合已获取数据直接分析：' },
            ...pendingImageParts,
          ],
        });
      }
      continue;
    }

    finalText = turn.content || stepText;
    onEvent?.({ type: 'done', text: finalText, traces, steps: step });
    return { text: finalText, traces, steps: step };
  }

  // Max steps safety fallback: force one final synthesis without tools
  const synth = await provider.chatStream({
    messages: [
      ...loopMessages,
      { role: 'user', content: '已达到单轮工具步数上限，请直接基于上面已经拿到的实盘数据给出简洁结论与建议。' },
    ],
    tools: [],
    signal,
    onDelta: chunk => {
      finalText += chunk;
      onEvent?.({ type: 'text_delta', step: maxSteps + 1, delta: chunk });
    },
  });
  finalText = synth.content || finalText;
  onEvent?.({ type: 'done', text: finalText, traces, steps: maxSteps + 1 });
  return { text: finalText, traces, steps: maxSteps + 1 };
}

export {
  AGENT_TOOLS,
  VALID_REASONING_EFFORTS,
  normalizeReasoningEffort,
  redactSecrets,
  normalizeBaseUrl,
  createOpenAIProvider,
  createCloudGatewayProvider,
  testProviderConnection,
  runAgentLoop,
};
