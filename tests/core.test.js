'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { renderMarkdown } = require('../src/core/markdown-safe');
const {
  protectLongIds,
  safeParseJson,
  compactApiPayload,
  validateReadonlyPath,
  validateReadonlyRequest,
  renderTemplatePath,
  renderTemplateBody,
  validateRecipe,
  DEFAULT_RECIPES,
  executeRecipe,
  buildDeltaContext,
} = require('../src/core/recipe-engine');
const {
  buildSystemPrompt,
  upsertMemory,
  platformBadgeForHost,
} = require('../src/core/knowledge');
const {
  getKnowledgeStats,
  searchKnowledge,
  readKnowledgeSection,
} = require('../src/core/knowledge-store');
const {
  buildSessionContext,
  archiveSession,
  searchArchivedHistory,
  shouldAutoArchiveForNewDay,
} = require('../src/core/session-memory');
const {
  AGENT_TOOLS,
  createOpenAIProvider,
  testProviderConnection,
  runAgentLoop,
  redactSecrets,
} = require('../src/core/agent-core');
const {
  resolveAccountPatrolPolicy,
  selectDueAccounts,
  detectPatrolAnomalies,
  formatPatrolBadge,
  summarizePatrolStatus,
} = require('../src/core/patrol-policy');

describe('AdOps Copilot core modules', () => {
  it('renders GFM Markdown tables cleanly and strictly blocks XSS payloads', () => {
    const md = [
      '## 实盘对比',
      '',
      '| 口径 | 消耗 | ROI |',
      '| --- | ---: | ---: |',
      '| 直播全域 | ¥1,008 | **93.14** |',
      '| 门店全域 | ¥580 | 250.98 |',
      '',
      '恶意脚本测试：<script>alert(1)</script> <img src=x onerror=alert(2)> [点我](javascript:alert(3)) [安全](https://localads.chengzijianzhan.cn/)',
    ].join('\n');

    const html = renderMarkdown(md);
    assert.match(html, /<table class="md-table">/);
    assert.match(html, /<th class="num">ROI<\/th>/);
    assert.match(html, /<strong>93\.14<\/strong>/);
    assert.match(html, /href="https:\/\/localads\.chengzijianzhan\.cn\/"/);
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img '));
    assert.ok(!html.includes('href="javascript:'));
  });

  it('preserves 19-digit IDs, expands Shanghai templates, and enforces read-only GET/POST guardrails', async () => {
    const raw = '{"status_code":0,"data":{"livingRoomIds":{"100000000000001":7000000000000001234}}}';
    const parsed = safeParseJson(raw);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.data.data.livingRoomIds['100000000000001'], '7000000000000001234');
    assert.equal(typeof parsed.data.data.livingRoomIds['100000000000001'], 'string');
    assert.match(protectLongIds('{"roomId":7000000000000009876}'), /"7000000000000009876"/);

    // Cross-origin & protocol-relative blocked
    assert.equal(validateReadonlyPath('https://evil.com/api').ok, false);
    assert.equal(validateReadonlyPath('//evil.com/api').ok, false);
    assert.equal(validateReadonlyPath('/api/ok?a=1').ok, true);

    // Safe read-only query POSTs allowed; all write verbs strictly blocked
    assert.equal(validateReadonlyRequest('POST', '/api/lamp/pc/v3/data/statQuery?advid=1', { a: 1 }).ok, true);
    assert.equal(validateReadonlyRequest('POST', '/api/lamp/pc/v2/statistics/data/batchStatQuery?advid=1', {}).ok, true);
    assert.equal(validateReadonlyRequest('POST', '/api/lamp/pc/v2/ad/getRoi2AdListV2?advid=1', {}).ok, true);
    assert.equal(validateReadonlyRequest('POST', '/api/lamp/pc/v2/ad/getAdList?advid=1', {}).ok, true);
    for (const badPath of [
      '/api/lamp/pc/v2/ad/updatePromote',
      '/api/lamp/pc/v2/finance/charge/setDailyBudget',
      '/api/lamp/pc/v2/plan/batchUpdateStatus',
      '/api/lamp/pc/v2/boost/create',
      '/api/lamp/pc/v2/material/pause',
      '/api/lamp/pc/v2/action/pauseBoost',
      '/api/mutate',
    ]) {
      assert.equal(validateReadonlyRequest('POST', badPath, {}).ok, false, `Expected ${badPath} to be blocked`);
    }
    assert.equal(validateRecipe({
      domain: 'qianchuan.jinritemai.com',
      name: 'bad',
      endpoints: [{ id: 'mut', label: 'write', method: 'POST', path: '/api/mutate' }],
    }).ok, false);

    // Template expansion (path + body with numeric & item placeholders)
    const fixedNow = Date.parse('2026-12-25T15:00:00+08:00');
    const tpl = renderTemplatePath(
      '/api/test?advid={{param:advid}}&start={{today_start}}&yday={{yesterday}}',
      'https://localads.chengzijianzhan.cn/lamp/pc/promotion/roi2?advid=1000000000000001',
      fixedNow
    );
    assert.deepEqual(tpl.missingParams, []);
    assert.equal(tpl.path, '/api/test?advid=1000000000000001&start=2026-12-25%2000%3A00%3A00&yday=2026-12-24');

    const bodyTpl = renderTemplateBody(
      { advid: '{{param:advid}}', start: '{{num:ts_day_start}}', room: '{{item:room_id}}' },
      'https://localads.chengzijianzhan.cn/lamp/pc/promotion/roi2?advid=1000000000000001',
      fixedNow,
      { room_id: '7000000000000001234' }
    );
    assert.equal(typeof bodyTpl.body.start, 'number');
    assert.equal(bodyTpl.body.room, '7000000000000001234');
  });

  it('executes 2-stage silent liveboard cascade recipes and triggers self-heal on broken required endpoints', async () => {
    const fixedNow = Date.parse('2026-12-25T15:00:00+08:00');
    const seed = DEFAULT_RECIPES['localads.chengzijianzhan.cn'];
    assert.equal(seed.version, 3);

    const seenRooms = [];
    const run = await executeRecipe(
      seed,
      'https://localads.chengzijianzhan.cn/lamp/pc/promotion/roi2?advid=1000000000000001',
      async (p, opts = {}) => {
        if (p.includes('getBalance')) return { ok: true, status: 200, text: '{"status_code":0,"data":{"validBalance":1200000000}}' };
        if (p.includes('userInfo')) return { ok: true, status: 200, text: '{"status_code":0,"data":{"account":{"id":"1000000000000001","name":"示例品牌户A"}}}' };
        if (p.includes('getOverviewMetrics')) {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              status_code: 0,
              data: {
                data: {
                  statsDataRows: Array.from({ length: 24 }, (_, h) => ({ dimensions: { h }, metrics: { statCost: { value: h === 12 ? 100 : 0 } } })),
                  totalMetrics: { statCost: { value: 1643.18 }, liveOtoPayOrderStatAmountForRoi2: { value: 147049 } },
                },
              },
            }),
          };
        }
        if (p.includes('statQuery')) {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              status_code: 0,
              data: {
                StatsData: {
                  TotalCount: '2',
                  Rows: [
                    {
                      Dimensions: {
                        room_id: { Value: '7000000000000001234' },
                        custom_room_status: { Value: '2' },
                        custom_has_roi2_ad: { Value: 'login_adv' },
                        custom_aweme_nick_name: { Value: '示例官方旗舰店' },
                        custom_room_duration: { Value: '3小时15分钟' },
                      },
                      Metrics: { all_ad_cost_amount_td: { Value: 1100 } },
                    },
                    {
                      Dimensions: {
                        room_id: { Value: '7000000000000005678' },
                        custom_room_status: { Value: '2' },
                        custom_has_roi2_ad: { Value: 'none' },
                        custom_aweme_nick_name: { Value: '非投放门店号' },
                      },
                      Metrics: { all_ad_cost_amount_td: { Value: 0 } },
                    },
                  ],
                },
              },
            }),
          };
        }
        if (p.includes('batchStatQuery')) {
          const rid = opts.body?.DataReq?.group_total_data?.Filters?.Conditions?.[0]?.Values?.[0];
          seenRooms.push(rid);
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              status_code: 0,
              data: {
                StatsData: {
                  group_total_data: {
                    Totals: {
                      total_current_user_cnt: { Value: 22 },
                      total_live_oto_pay_order_stat_amount: { Value: 57313 },
                      total_live_oto_pay_order_count: { Value: 144 },
                      total_live_watch_cnt: { Value: 11898 },
                    },
                  },
                  transform: {
                    Totals: { total_show_cnt: { Value: 190685 }, total_live_watch_cnt: { Value: 11898 } },
                  },
                },
              },
            }),
          };
        }
        if (p.includes('getRoi2AdListV2')) {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              status_code: 0,
              data: {
                userInfoList: [{ id: '2000000001', name: '示例官方旗舰店' }],
                userRoomMap: { '2000000001': { id: '7000000000000001234', roomStatus: 2 } },
                adInfoMap: { '2000000001': [{ id: '3000000001', name: '主计划', budget: '120000000', roi2Goal: 100 }] },
                adStatsMap: { '3000000001': { metrics: { statCost: { value: 1109.74 }, liveOtoPayOrderStatAmountForRoi2: { value: 55095 }, liveOtoPayOrderRoi2: { value: 49.65 } } } },
              },
            }),
          };
        }
        return { ok: true, status: 200, text: '{"status_code":0,"data":{"adInfos":[],"adStatsMap":{}}}' };
      },
      fixedNow
    );

    assert.equal(run.ok, true);
    assert.equal(run.needsSelfHeal, false);
    assert.deepEqual(seenRooms, ['7000000000000001234']);
    assert.equal(run.results.liveboard.data.items[0].data.sections.group_total_data.total_current_user_cnt, 22);
    assert.equal(run.results.livePlans.data.plans[0].budgetYuan, 1200);

    const delta = buildDeltaContext({ ...run, timestamp: fixedNow + 10 * 60000 }, run);
    assert.equal(delta.elapsedMinutes, 10);
    assert.equal(delta.prevResults.liveboard[0].online, 22);

    const brokenRun = await executeRecipe(
      seed,
      'https://localads.chengzijianzhan.cn/lamp/pc/promotion/roi2?advid=1000000000000001',
      async () => ({ ok: false, status: 404, text: 'not found' }),
      fixedNow
    );
    assert.equal(brokenRun.ok, false);
    assert.equal(brokenRun.needsSelfHeal, true);
  });

  it('loads 3-layer knowledge on demand, searches embedded handbooks, and manages session memory + cross-day archive', () => {
    let mems = [];
    mems = upsertMemory(mems, { scope: 'global', key: '风控', content: '所有户不催充' }).memories;
    mems = upsertMemory(mems, { scope: 'platform:qianchuan.jinritemai.com', key: '千川打法', content: '全域保ROI 4.5' }).memories;
    mems = upsertMemory(mems, { scope: 'account:1000000000000001', key: '晚场', content: '20点后不降价' }).memories;

    const prompt = buildSystemPrompt({
      tabs: [{ tabId: 1, host: 'localads.chengzijianzhan.cn', url: 'https://localads.chengzijianzhan.cn/lamp/pc/promotion/roi2?advid=1000000000000001', accountKey: 'localads.chengzijianzhan.cn:1000000000000001', active: true }],
      recipes: DEFAULT_RECIPES,
      memories: mems,
      modelName: 'deepseek-chat',
      reasoningEffort: 'medium',
    });
    assert.match(prompt, /巨量本地推实战打法/);
    assert.ok(!prompt.includes('巨量千川实战打法'));
    assert.match(prompt, /deepseek-chat/);
    assert.match(prompt, /所有户不催充/);
    assert.match(prompt, /20点后不降价/);
    assert.ok(!prompt.includes('全域保ROI 4.5'));
    assert.equal(platformBadgeForHost('qianchuan.jinritemai.com'), '千川');

    // Heavy embedded knowledge base search
    const stats = getKnowledgeStats();
    assert.ok(stats.totalDocs >= 9);
    assert.ok(stats.totalSections >= 35);
    const ecpm = searchKnowledge('eCPM oCPM 竞价公式', { platform: 'localads' });
    assert.ok(ecpm.hits.length > 0);
    assert.equal(readKnowledgeSection(ecpm.hits[0].docId, ecpm.hits[0].sectionId).ok, true);

    // Rolling digest + archive + cross-day auto-archive
    const baseTs = Date.parse('2026-12-25T10:00:00+08:00');
    const msgs = Array.from({ length: 20 }, (_, i) => ({
      id: `m_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: i === 1 ? '10:05 示例户A把主计划 ROI 从 16 降到 15，触发 60m 绿保冷静期' : `第 ${i} 轮盯盘记录`,
      ts: baseTs + i * 5 * 60000,
    }));
    const ctx = buildSessionContext(msgs, { recentWindow: 16 });
    assert.equal(ctx.recentMessages.length, 16);
    assert.match(ctx.rollingSummary, /绿保冷静期/);

    const archives = archiveSession([], msgs, baseTs + 20 * 60000);
    assert.equal(archives.length, 1);
    assert.ok(searchArchivedHistory(archives, '示例户A 绿保').hits.length > 0);

    assert.equal(shouldAutoArchiveForNewDay(msgs, Date.parse('2026-12-25T23:55:00+08:00')), false);
    assert.equal(shouldAutoArchiveForNewDay(msgs, Date.parse('2026-12-26T00:05:00+08:00')), true);
  });

  it('schedules per-account patrol modes independently and detects anomalies at zero token cost', () => {
    const accounts = [
      { accountKey: 'localads.chengzijianzhan.cn:A', label: '品牌户A' },
      { accountKey: 'localads.chengzijianzhan.cn:B', label: '门店户B' },
      { accountKey: 'localads.chengzijianzhan.cn:C', label: '观察户C' },
    ];
    const settings = {
      patrolMinutes: 0,
      patrolRules: {
        'localads.chengzijianzhan.cn:A': { mode: 'full', intervalMinutes: 5 },
        'localads.chengzijianzhan.cn:B': { mode: 'alert', intervalMinutes: 10 },
        'localads.chengzijianzhan.cn:C': { mode: 'off', intervalMinutes: 5 },
      },
    };
    assert.equal(formatPatrolBadge(resolveAccountPatrolPolicy(accounts[0].accountKey, settings)), '全5m');
    assert.equal(formatPatrolBadge(resolveAccountPatrolPolicy(accounts[1].accountKey, settings)), '异10m');
    assert.equal(summarizePatrolStatus(accounts, settings), '巡检：1户全分析 · 1户仅异常');

    const t0 = Date.parse('2026-12-25T15:00:00+08:00');
    const lastMap = { 'localads.chengzijianzhan.cn:A': t0, 'localads.chengzijianzhan.cn:B': t0 };
    assert.deepEqual(selectDueAccounts(accounts, settings, lastMap, t0 + 5 * 60000).dueAccounts.map(d => d.accountKey), ['localads.chengzijianzhan.cn:A']);
    assert.deepEqual(selectDueAccounts(accounts, settings, lastMap, t0 + 10 * 60000).dueAccounts.map(d => d.accountKey), ['localads.chengzijianzhan.cn:A', 'localads.chengzijianzhan.cn:B']);

    const badSnap = {
      ok: true,
      needsSelfHeal: false,
      accountName: '门店户B',
      results: {
        liveOverview: { data: { todayTotal: { statCost: { value: 1200 }, liveOtoPayOrderStatAmountForRoi2: { value: 92000 }, liveOtoPayOrderRoi2: { value: 76.67 } } } },
        livePlans: { data: { plans: [{ adId: 'p1', anchor: '旗舰店', budgetYuan: 300, cost: 295 }] } },
        liveboard: { data: { items: [{ room_id: 'r1', name: '旗舰店', ok: true, data: { sections: { group_total_data: { total_current_user_cnt: 3 } } } }] } },
      },
      delta: {
        elapsedMinutes: 10,
        prevResults: {
          liveOverview: { todayTotal: { statCost: { value: 1050 }, liveOtoPayOrderStatAmountForRoi2: { value: 90000 }, liveOtoPayOrderRoi2: { value: 85.71 } } },
          liveboard: [{ room_id: 'r1', name: '旗舰店', online: 24 }],
        },
      },
    };
    const alert1 = detectPatrolAnomalies(badSnap, {}, t0);
    assert.equal(alert1.triggered, true);
    assert.ok(alert1.freshAnomalies.some(a => a.code === 'marginal_roi_drop'));
    assert.ok(alert1.freshAnomalies.some(a => a.code === 'budget_near_cap'));
    assert.ok(alert1.freshAnomalies.some(a => a.code === 'live_online_stall'));
    // Cooldown dedup suppresses duplicate alert spam 5m later
    assert.equal(detectPatrolAnomalies(badSnap, alert1.nextAlertMemory, t0 + 5 * 60000).triggered, false);
  });

  it('executes streaming SSE Tool Calling, transient auto-retry, reasoning_effort 400 fallback, and API key redaction', async () => {
    let calls = 0;
    const seenBodies = [];
    const mockFetch = async (_url, init) => {
      calls++;
      const body = JSON.parse(init.body);
      seenBodies.push(body);
      if (calls === 1) throw new TypeError('Failed to fetch');
      if (calls === 2 && body.reasoning_effort === 'high') {
        return { ok: false, status: 400, text: async () => JSON.stringify({ error: 'unsupported parameter: reasoning_effort' }) };
      }
      const chunks = [
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '分析边际ROI' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: '盘面平稳，建议观察。' }, finish_reason: 'stop' }] })}\n\n`,
        'data: [DONE]\n\n',
      ];
      let idx = 0;
      return {
        ok: true,
        status: 200,
        headers: { get: k => (k.toLowerCase() === 'content-type' ? 'text/event-stream' : '') },
        body: {
          getReader: () => ({
            read: async () => (idx < chunks.length
              ? { done: false, value: new TextEncoder().encode(chunks[idx++]) }
              : { done: true, value: undefined }),
          }),
        },
      };
    };

    const provider = createOpenAIProvider({
      baseUrl: 'https://mock.api/v1',
      apiKey: 'sk-test-secret-123456',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      fetchImpl: mockFetch,
      maxRetries: 2,
    });
    const retries = [];
    const reasonings = [];
    const res = await runAgentLoop({
      provider,
      systemPrompt: '你是投流副驾',
      userMessage: '看盘',
      tools: [],
      onEvent: ev => {
        if (ev.type === 'retry') retries.push(ev);
        if (ev.type === 'reasoning_delta') reasonings.push(ev.delta);
      },
    });
    assert.equal(calls, 3);
    assert.equal(retries.length, 1);
    assert.equal('reasoning_effort' in seenBodies[2], false);
    assert.equal(reasonings.join(''), '分析边际ROI');
    assert.equal(res.text, '盘面平稳，建议观察。');
    assert.equal(redactSecrets('Bearer abc.def sk-1234567890'), 'Bearer [REDACTED] sk-[REDACTED]');
    assert.ok(AGENT_TOOLS.some(t => t.function.name === 'silent_explore_url'));
    assert.ok(AGENT_TOOLS.some(t => t.function.name === 'set_account_patrol'));

    // Live local HTTP SSE ping test
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => { raw += c; });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
      });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      const p = createOpenAIProvider({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'sk-12345678', model: 'mock' });
      const ping = await testProviderConnection(p);
      assert.equal(ping.ok, true);
      assert.equal(ping.reply, 'OK');
    } finally {
      server.close();
    }
  });

  it('supports v3 silent video material analytics, decay trend, quality assessment, read-only guardrails, and Stage-2 joinBy ASR script batch cascade', async () => {
    assert.equal(validateReadonlyRequest('POST', '/material_center/api/v1/analysis/adv/video/material_list?advid=1').ok, true);
    assert.equal(validateReadonlyRequest('POST', '/material_center/api/v1/analysis/assess/modules?advid=1').ok, true);
    assert.equal(validateReadonlyRequest('POST', '/material_center/api/v1/aic/insight/content_unstanding?advid=1').ok, true);
    assert.equal(validateReadonlyRequest('POST', '/material_center/api/v1/analysis/deleteReport?advid=1').ok, false);
    assert.equal(validateReadonlyRequest('POST', '/material_center/api/v1/insight/updateTag?advid=1').ok, false);

    const seed = DEFAULT_RECIPES['localads.chengzijianzhan.cn'];
    assert.equal(seed.version, 3);
    assert.equal(validateRecipe(seed).ok, true);

    const compList = compactApiPayload({
      code: 0,
      data: {
        page_info: { total_count: '28' },
        materials: [{
          material_id: '7000000000000000001',
          title: '示例爆款视频素材',
          duration: 14.5,
          video_url: 'https://example.invalid/huge-signed-url',
          play_token: 'huge-token',
          metrics: {
            stat_cost: '1200', show_cnt: '50000', cpm_platform: '24',
            click_cnt: '1500', ctr: '3.0', play_duration_3s_rate: '26.5',
            play_duration_5s_rate: '15.2', play_over_rate: '5.1',
            convert_cnt: '60', conversion_rate: '4.0', conversion_cost: '20',
            oto_pay_order_count: '45', oto_pay_order_amount: '18000', oto_pay_order_roi: '15.0',
          },
        }],
      },
    });
    assert.equal(compList.totalCount, 28);
    assert.equal(compList.materials[0].payRoi, 15);
    assert.equal('video_url' in compList.materials[0], false);

    const compTrend = compactApiPayload({
      code: 0,
      data: {
        material_info: [{
          material_id: '7000000000000000001',
          title: '示例主力素材',
          metrics: { stat_cost: 6000, click_cnt: 2000, convert_cnt: 100 },
          metric_list: [
            { date: '2026-12-23', metrics: { stat_cost: 4000, click_cnt: 1400, convert_cnt: 70 } },
            { date: '2026-12-25', metrics: { stat_cost: 1200, click_cnt: 400, convert_cnt: 20 } },
          ],
        }],
      },
    });
    assert.match(compTrend.topMaterials[0].trendHint, /衰减/);

    const seenMids = [];
    const run = await executeRecipe(
      seed,
      'https://localads.chengzijianzhan.cn/lamp/pc/promotion/roi2?advid=1000000000000001',
      async (p, opts) => {
        if (p.includes('getBalance')) return { ok: true, status: 200, text: '{"status_code":0,"data":{"validBalance":100000000}}' };
        if (p.includes('getOverviewMetrics')) return { ok: true, status: 200, text: '{"status_code":0,"data":{"data":{"totalMetrics":{"stat_cost":100},"statsDataRows":[]}}}' };
        if (p.includes('material_list')) {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              code: 0,
              data: {
                page_info: { total_count: '2' },
                materials: [
                  { material_id: '7000000000000000001', title: '视频A', duration: 14, metrics: { stat_cost: '800', oto_pay_order_roi: '18.5' } },
                  { material_id: '7000000000000000002', title: '视频B', duration: 20, metrics: { stat_cost: '400', oto_pay_order_roi: '6.2' } },
                ],
              },
            }),
          };
        }
        if (p.includes('content_unstanding')) {
          seenMids.push(opts?.body?.mids);
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              code: 0,
              data: {
                '7000000000000000001': {
                  asr: '开业团购特惠限时抢购，点击下方直接领券！',
                  asr_struct: ['价格优惠', '引导购买'],
                  tag_map: { '1': ['真人口播'], '203': ['限时特惠'] },
                },
              },
            }),
          };
        }
        return { ok: true, status: 200, text: '{"status_code":0,"data":{}}' };
      },
      Date.parse('2026-12-26T18:00:00+08:00')
    );
    assert.equal(run.ok, true);
    assert.deepEqual(seenMids, ['7000000000000000001,7000000000000000002']);
    assert.equal(run.results.materialScripts.data.scripts[0].scriptStruct[0], '价格优惠');
  });
});
