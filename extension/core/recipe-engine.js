// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.
/**
 * Universal self-evolving read-only data recipe engine (v3).
 * - Zero hardcoded platform logic in the execution engine.
 * - Protects 16-20 digit 64-bit IDs (roomId/adId/material_id) as strings before JSON.parse.
 * - Strictly enforces same-origin GET or safe read-only query POST (blocks all write verbs).
 * - Supports 2-stage cascade (`forEach`, both fan-out & `joinBy` single-request batch) so Stage-1 lists
 *   automatically trigger Stage-2 detail pulls (liveboard metrics, Top material ASR scripts) silently.
 * - Seeds a verified LocalAds v3 starter recipe covering overviews, active live/store plans,
 *   live room list, silent liveboard metrics, and full video material analytics + decay trends + ASR scripts.
 */

const WRITE_VERBS = new Set([
  'create', 'add', 'new', 'insert', 'update', 'edit', 'modify', 'change', 'patch',
  'set', 'put', 'save', 'submit', 'delete', 'del', 'remove', 'drop', 'archive',
  'pause', 'stop', 'start', 'resume', 'enable', 'disable', 'open', 'close', 'toggle',
  'switch', 'cancel', 'revoke', 'approve', 'reject', 'publish', 'commit', 'apply',
  'exec', 'execute', 'trigger', 'send', 'charge', 'pay', 'recharge', 'refund',
  'transfer', 'bind', 'unbind', 'grant', 'copy', 'clone', 'upload', 'write',
  'mutate', 'operate', 'adjust', 'reset', 'clear', 'sync', 'boost', 'raise',
]);
const QUERY_PREFIXES = new Set([
  'get', 'list', 'query', 'search', 'find', 'fetch', 'read', 'stat', 'stats',
  'count', 'check', 'describe', 'detail', 'details', 'summary', 'overview',
  'report', 'metrics', 'info', 'mget', 'lookup', 'inspect', 'load', 'pull',
  'rank', 'trend', 'funnel', 'analysis', 'board', 'liveboard', 'cockpit', 'monitor',
]);
const QUERY_SUFFIXES = new Set([
  'query', 'list', 'info', 'detail', 'details', 'stats', 'stat', 'metrics',
  'overview', 'summary', 'report', 'count', 'status', 'config', 'data',
  'board', 'trend', 'log', 'logs', 'funnel', 'rank',
]);

function splitSegmentWords(seg) {
  return String(seg || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function shanghaiDateVars(now = Date.now()) {
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
  const today = fmt.format(new Date(now));
  const yesterday = fmt.format(new Date(now - 86400000));
  const days7Ago = fmt.format(new Date(now - 6 * 86400000));
  const dayStartMs = Date.parse(`${today}T00:00:00+08:00`);
  const dayEndMs = Date.parse(`${today}T23:59:59+08:00`);
  const days7StartMs = Date.parse(`${days7Ago}T00:00:00+08:00`);
  return {
    today,
    yesterday,
    days7_ago: days7Ago,
    today_start: `${today} 00:00:00`,
    today_end: `${today} 23:59:59`,
    yesterday_start: `${yesterday} 00:00:00`,
    yesterday_end: `${yesterday} 23:59:59`,
    days7_start: `${days7Ago} 00:00:00`,
    ts_day_start: String(Math.floor(dayStartMs / 1000)),
    ts_day_end: String(Math.floor(dayEndMs / 1000)),
    ts_day_start_ms: String(dayStartMs),
    ts_day_end_ms: String(dayEndMs),
    ts_7d_start_ms: String(days7StartMs),
    now_ms: String(now),
  };
}

// Preserve any 16-20 digit integer literal values in JSON as strings to prevent float64 precision loss.
function protectLongIds(rawText) {
  return String(rawText ?? '').replace(/(:\s*)(\d{16,20})(?=\s*[,}\]])/g, '$1"$2"');
}

function safeParseJson(rawText) {
  const str = String(rawText ?? '');
  if (!str.trim()) return { ok: false, error: '空响应' };
  if (str.trimStart().startsWith('<')) return { ok: false, error: '返回 HTML（可能未登录或登录态过期）' };
  try {
    return { ok: true, data: JSON.parse(protectLongIds(str)) };
  } catch (err) {
    return { ok: false, error: `非合法 JSON: ${err.message}` };
  }
}

function summarizeJson(value, { maxArray = 20, maxDepth = 5, maxString = 300, maxKeys = 40 } = {}, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > maxString ? `${value.slice(0, maxString)}…(共${value.length}字)` : value;
  }
  if (typeof value !== 'object') return value;
  if (depth >= maxDepth) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '{Object}';
  }
  if (Array.isArray(value)) {
    const sliced = value.slice(0, maxArray).map(item => summarizeJson(item, { maxArray, maxDepth, maxString, maxKeys }, depth + 1));
    if (value.length > maxArray) {
      sliced.push(`…(共 ${value.length} 条，已省略 ${value.length - maxArray} 条)`);
    }
    return sliced;
  }
  const entries = Object.entries(value);
  const out = {};
  const limit = Math.min(entries.length, maxKeys);
  for (let i = 0; i < limit; i++) {
    const [k, v] = entries[i];
    out[k] = summarizeJson(v, { maxArray, maxDepth, maxString, maxKeys }, depth + 1);
  }
  if (entries.length > maxKeys) {
    out.__omittedKeys = entries.length - maxKeys;
  }
  return out;
}

function unwrapMetricMap(metricsObj) {
  if (!metricsObj || typeof metricsObj !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(metricsObj)) {
    if (v && typeof v === 'object' && ('Value' in v || 'value' in v)) {
      const val = 'Value' in v ? v.Value : v.value;
      out[k] = val;
    } else if (v !== undefined && v !== null) {
      out[k] = v;
    }
  }
  return out;
}

function compactStatsTable(statsObj, maxRows = 25) {
  const rows = Array.isArray(statsObj?.Rows) ? statsObj.Rows : [];
  const flatRows = rows.slice(0, maxRows).map(row => {
    const flat = {};
    for (const [k, v] of Object.entries(row?.Dimensions || {})) {
      flat[k] = v && typeof v === 'object' && 'Value' in v ? v.Value : v;
    }
    for (const [k, v] of Object.entries(row?.Metrics || {})) {
      flat[k] = v && typeof v === 'object' && 'Value' in v ? v.Value : v;
    }
    return flat;
  });
  const totals = unwrapMetricMap(statsObj?.Totals);
  return {
    totalCount: Number(statsObj?.TotalCount ?? rows.length),
    rows: flatRows,
    ...(Object.keys(totals).length > 0 ? { totals } : {}),
  };
}

function compactRoi2Plans(d) {
  const usersById = Object.fromEntries((d.userInfoList || []).map(u => [String(u.id), u.name || '']));
  const adStatsMap = d.adStatsMap || {};
  const plans = [];

  const pushAd = (ad, uid = '') => {
    if (!ad || typeof ad !== 'object') return;
    const id = String(ad.id || ad.adId || '');
    const st = unwrapMetricMap(adStatsMap[id]?.metrics || {});
    const cost = Number(st.statCost || 0);
    const boostCost = Number(st.localAdsBoostStatCostForRoi2 || 0);
    const baseCost = Number(st.localAdsBaseStatCostForRoi2 || 0);
    const gmv = Number(st.liveOtoPayOrderStatAmountForRoi2 ?? st.videoOtoPayOrderStatAmountForRoi2 ?? 0);
    const orders = Number(st.liveOtoPayOrderCountForRoi2 ?? st.videoOtoPayOrderCountForRoi2 ?? 0);
    const roi = Number(st.liveOtoPayOrderRoi2 ?? st.videoOtoPayOrderRoi2 ?? 0);
    const budgetRaw = Number(ad.budget || 0);
    const roomInfo = uid ? d.userRoomMap?.[uid] : null;
    plans.push({
      ...(uid ? { anchor: usersById[uid] || uid } : {}),
      ...(roomInfo ? { roomLive: Number(roomInfo.roomStatus) === 2, roomId: String(roomInfo.id || '') } : {}),
      adId: id,
      name: String(ad.name || '').slice(0, 60),
      ...(ad.statusDescription ? { status: ad.statusDescription } : {}),
      budgetYuan: budgetRaw > 0 ? Math.round((budgetRaw / 100000) * 100) / 100 : null,
      roi2Goal: ad.roi2Goal !== undefined && ad.roi2Goal !== null ? Number(ad.roi2Goal) : null,
      cost,
      ...(boostCost > 0 ? { boostCost } : {}),
      ...(baseCost > 0 ? { baseCost } : {}),
      gmv,
      orders,
      roi,
    });
  };

  if (d.adInfoMap && typeof d.adInfoMap === 'object') {
    for (const [uid, ads] of Object.entries(d.adInfoMap)) {
      for (const ad of (ads || [])) pushAd(ad, uid);
    }
  } else if (Array.isArray(d.adInfos)) {
    for (const ad of d.adInfos) pushAd(ad, '');
  }

  plans.sort((a, b) => (b.cost - a.cost) || (Number(Boolean(b.roomLive)) - Number(Boolean(a.roomLive))));
  const activeOrSpending = plans.filter(p => p.cost > 0 || p.roomLive);
  const picked = (activeOrSpending.length > 0 ? activeOrSpending : plans).slice(0, 12);

  return {
    totalPlans: plans.length,
    spendingCount: plans.filter(p => p.cost > 0).length,
    plans: picked,
  };
}

// Compact well-known noisy payloads (userInfo, hourly stats, ROI2 plan tables, statQuery/batchStatQuery) without dropping key signals.
function compactApiPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  const d = parsed.data;

  // 0. Account identity (userInfo): strip 8KB of unused ByteDance auth/role bloat
  if (d && typeof d === 'object' && d.account && typeof d.account === 'object' && d.account.name) {
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      data: {
        account: {
          id: d.account.id,
          name: d.account.name,
        },
      },
    };
  }

  // 1. Overview hourly metrics (getOverviewMetrics)
  if (d && typeof d === 'object' && d.data && typeof d.data === 'object' && Array.isArray(d.data.statsDataRows)) {
    const pickActive = rows => (rows || [])
      .filter(r => {
        const m = r?.metrics || {};
        return Object.values(m).some(v => Number(v?.value ?? v ?? 0) > 0);
      })
      .slice(-6);
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      todayTotal: d.data.totalMetrics || null,
      yesterdayTotal: d.lastData?.totalMetrics || null,
      totalRatio: d.totalRatio || null,
      recentActiveHours: pickActive(d.data.statsDataRows),
    };
  }

  // 2. LocalAds ROI2 plan lists (getRoi2AdListV2 / getAdList)
  if (d && typeof d === 'object' && ((d.adInfoMap && d.adStatsMap) || (Array.isArray(d.adInfos) && d.adStatsMap))) {
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      ...compactRoi2Plans(d),
    };
  }

  // 3. statQuery / batchStatQuery StatsData
  if (d && typeof d === 'object' && d.StatsData && typeof d.StatsData === 'object') {
    const sd = d.StatsData;
    if (Array.isArray(sd.Rows) || 'TotalCount' in sd) {
      return {
        status_code: parsed.status_code ?? parsed.code ?? 0,
        ...compactStatsTable(sd, 25),
      };
    }
    // batchStatQuery keyed sections (e.g. group_total_data, transform, roi2_promotion)
    const sections = {};
    for (const [k, v] of Object.entries(sd)) {
      if (!v || typeof v !== 'object') continue;
      const totals = unwrapMetricMap(v.Totals);
      const firstRowMetrics = unwrapMetricMap(v.Rows?.[0]?.Metrics);
      const merged = { ...firstRowMetrics, ...totals };
      if (Object.keys(merged).length > 0) {
        sections[k] = merged;
      } else if (Array.isArray(v.Rows) && v.Rows.length > 0) {
        sections[k] = compactStatsTable(v, 10);
      }
    }
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      sections,
    };
  }

  // 4. LocalAds Material Center video material list (strip video_url / head_image_uri / play_token bloat)
  if (d && typeof d === 'object' && Array.isArray(d.materials)) {
    const materials = d.materials.slice(0, 15).map(m => {
      const mt = m?.metrics || {};
      const num = v => (v === undefined || v === null || v === '' ? 0 : Math.round(Number(v) * 100) / 100);
      return {
        material_id: String(m.material_id || ''),
        title: String(m.title || '').replace(/\s+/g, ' ').trim().slice(0, 56),
        durationSec: m.duration ? Math.round(Number(m.duration) * 10) / 10 : null,
        planNum: Number(m.plan_num || 0),
        cost: num(mt.stat_cost),
        show: Number(mt.show_cnt || 0),
        cpm: num(mt.cpm_platform),
        clicks: Number(mt.click_cnt || 0),
        ctrPct: num(mt.ctr),
        play3sPct: num(mt.play_duration_3s_rate),
        play5sPct: num(mt.play_duration_5s_rate),
        playOverPct: num(mt.play_over_rate),
        converts: Number(mt.convert_cnt || 0),
        cvrPct: num(mt.conversion_rate),
        convertCost: num(mt.conversion_cost),
        payOrders: Number(mt.oto_pay_order_count || 0),
        payGmv: num(mt.oto_pay_order_amount),
        payRoi: num(mt.oto_pay_order_roi),
      };
    });
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      totalCount: Number(d.page_info?.total_count ?? d.total ?? d.materials.length),
      materials,
    };
  }

  // 5. LocalAds Top material multi-day trend (strip signed video/image URLs & compute decay hint)
  if (d && typeof d === 'object' && Array.isArray(d.material_info)) {
    const items = d.material_info.slice(0, 6).map(m => {
      const days = (Array.isArray(m.metric_list) ? m.metric_list : [])
        .map(x => ({
          date: String(x.date || ''),
          cost: Math.round(Number(x.metrics?.stat_cost || 0) * 100) / 100,
          clicks: Number(x.metrics?.click_cnt || 0),
          converts: Number(x.metrics?.convert_cnt || 0),
        }))
        .filter(x => x.cost > 0 || x.clicks > 0 || x.converts > 0);
      const peakCost = days.reduce((mx, x) => Math.max(mx, x.cost), 0);
      const latestCost = days.length > 0 ? days[days.length - 1].cost : 0;
      const peakIdx = days.findIndex(x => x.cost === peakCost);
      let trendHint = '平稳';
      if (days.length >= 2 && peakCost >= 200 && peakIdx < days.length - 1 && latestCost <= peakCost * 0.55) {
        trendHint = `衰减(较峰值降${Math.round((1 - latestCost / peakCost) * 100)}%)`;
      } else if (days.length >= 2 && latestCost >= peakCost * 0.95 && latestCost > days[0].cost * 1.3) {
        trendHint = '起量爬坡';
      }
      return {
        material_id: String(m.material_id || ''),
        title: String(m.title || '').replace(/\s+/g, ' ').trim().slice(0, 56),
        totalCost: Math.round(Number(m.metrics?.stat_cost || 0) * 100) / 100,
        totalClicks: Number(m.metrics?.click_cnt || 0),
        totalConverts: Number(m.metrics?.convert_cnt || 0),
        peakCost,
        latestCost,
        trendHint,
        daily: days,
      };
    });
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      topMaterials: items,
    };
  }

  // 6. LocalAds material quality assessment (highQuality / firstPublish / lowQuality)
  if (d && typeof d === 'object' && d.highQuality && d.firstPublish) {
    const pct = v => Math.round(Number(v || 0) * 10000) / 100;
    return {
      status_code: parsed.status_code ?? parsed.code ?? 0,
      highQuality: {
        activeCount7d: Number(d.highQuality.high_quality_count || 0),
        count90d: Number(d.highQuality.ninety_days_high_quality_count || 0),
        cost: Math.round(Number(d.highQuality.high_quality_cost || 0) * 100) / 100,
        costSharePct: pct(d.highQuality.high_quality_cost_rate),
        incentiveCost: Math.round(Number(d.highQuality.high_quality_incentive_cost || 0) * 100) / 100,
      },
      firstPublish: {
        activeCount7d: Number(d.firstPublish.first_publish_count || 0),
        count90d: Number(d.firstPublish.ninety_days_first_publish_count || 0),
        cost: Math.round(Number(d.firstPublish.first_publish_cost || 0) * 100) / 100,
        costSharePct: pct(d.firstPublish.first_publish_launch_cost_rate),
      },
      lowQuality: d.lowQuality ? {
        count: Number(d.lowQuality.low_quality_cnt || 0),
        cost: Math.round(Number(d.lowQuality.low_quality_cost || 0) * 100) / 100,
        ratePct: pct(d.lowQuality.low_quality_rate),
      } : null,
    };
  }

  // 7. LocalAds official material ASR & script structure insight (content_unstanding)
  if (d && typeof d === 'object' && !Array.isArray(d)) {
    const entries = Object.entries(d);
    if (entries.length > 0 && entries.every(([k, v]) => /^\d{15,20}$/.test(k) && v && typeof v === 'object' && ('asr' in v || 'asr_struct' in v || 'tag_map' in v))) {
      const scripts = entries.slice(0, 6).map(([mid, v]) => {
        const tagMap = v.tag_map && typeof v.tag_map === 'object' ? v.tag_map : {};
        const flatTags = Object.values(tagMap).flat().filter(Boolean).slice(0, 8);
        return {
          material_id: mid,
          scriptStruct: Array.isArray(v.asr_struct) ? v.asr_struct : [],
          tags: flatTags,
          asr: String(v.asr || '').replace(/\s+/g, ' ').trim().slice(0, 260),
        };
      });
      return {
        status_code: parsed.status_code ?? parsed.code ?? 0,
        scripts,
      };
    }
  }

  return summarizeJson(parsed, { maxArray: 20, maxDepth: 5, maxString: 240, maxKeys: 35 });
}

function validateReadonlyPath(pathWithQuery) {
  const s = String(pathWithQuery || '').trim();
  if (!s.startsWith('/') || s.startsWith('//')) {
    return { ok: false, error: '仅允许同源相对路径（必须以单个 / 开头）' };
  }
  if (/[\r\n\t\s]/.test(s.split('?')[0])) {
    return { ok: false, error: '路径包含非法空白字符' };
  }
  if (/^\/?(?:https?:|javascript:|data:)/i.test(s)) {
    return { ok: false, error: '禁止跨域或非 HTTP 协议' };
  }
  if (s.length > 2000) {
    return { ok: false, error: '路径长度超过 2000 字符上限' };
  }
  return { ok: true, path: s };
}

function validateReadonlyRequest(method, pathWithQuery, body = null) {
  const pathCheck = validateReadonlyPath(pathWithQuery);
  if (!pathCheck.ok) return pathCheck;
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET') return { ok: true, method: 'GET', path: pathCheck.path };
  if (m !== 'POST') return { ok: false, error: `仅允许只读 GET 或查询类 POST，拒绝 ${m}` };

  const pathname = pathCheck.path.split('?')[0].replace(/\/+$/, '');
  const segs = pathname.split('/').filter(Boolean);
  if (segs.length === 0) return { ok: false, error: 'POST 查询路径无效' };
  if (segs.some(s => /^(?:action|actions|write|mutate|mutation|operate|command)$/i.test(s))) {
    return { ok: false, error: `只读安全护栏拒绝写路径 POST: ${pathname}` };
  }
  const lastSeg = segs[segs.length - 1];
  const words = splitSegmentWords(lastSeg);
  if (words.length === 0) return { ok: false, error: 'POST 查询路径无效' };

  const first = words[0];
  const second = words[1] || '';
  const last = words[words.length - 1];
  const prevLast = words.length >= 2 ? words[words.length - 2] : '';

  if (WRITE_VERBS.has(first)) {
    return { ok: false, error: `只读安全护栏拒绝写动词 POST: ${lastSeg}` };
  }
  if (first === 'batch' && WRITE_VERBS.has(second)) {
    return { ok: false, error: `只读安全护栏拒绝批量写操作 POST: ${lastSeg}` };
  }
  const hasQueryStart = QUERY_PREFIXES.has(first) || (first === 'batch' && QUERY_PREFIXES.has(second));
  const hasQueryEnd = QUERY_SUFFIXES.has(last) || (/^v\d+$/.test(last) && QUERY_SUFFIXES.has(prevLast));
  const inReadonlyAnalysisScope = segs.some(s => s === 'analysis' || s === 'insight') && !words.some(w => WRITE_VERBS.has(w));
  if (!hasQueryStart && !hasQueryEnd && !inReadonlyAnalysisScope) {
    return { ok: false, error: `POST 路径不符合只读查询命名白名单: ${lastSeg}` };
  }

  if (body !== null && body !== undefined) {
    const serialized = typeof body === 'string' ? body : JSON.stringify(body);
    if (serialized.length > 16384) {
      return { ok: false, error: 'POST 查询体超过 16KB 上限' };
    }
  }
  return { ok: true, method: 'POST', path: pathCheck.path };
}

function lookupTemplateExpr(expr, { dateVars, urlParams, item, missingParams }) {
  if (expr in dateVars) return { found: true, value: dateVars[expr] };
  if (expr.startsWith('param:')) {
    const key = expr.slice('param:'.length);
    const val = urlParams.get(key) || '';
    if (!val) missingParams.push(key);
    return { found: true, value: val };
  }
  if (expr.startsWith('item:')) {
    const key = expr.slice('item:'.length);
    const val = item && item[key] !== undefined && item[key] !== null ? String(item[key]) : '';
    if (!val) missingParams.push(`item:${key}`);
    return { found: true, value: val };
  }
  return { found: false, value: null };
}

function renderTemplatePath(templatePath, tabUrl = '', now = Date.now(), item = null) {
  const dateVars = shanghaiDateVars(now);
  let urlParams = new URLSearchParams();
  try {
    urlParams = new URL(tabUrl).searchParams;
  } catch {}

  const qIdx = templatePath.indexOf('?');
  const missingParams = [];

  const rendered = String(templatePath).replace(/\{\{([a-zA-Z0-9_:-]+)\}\}/g, (full, expr, offset) => {
    const inQuery = qIdx >= 0 && offset > qIdx;
    const hit = lookupTemplateExpr(expr, { dateVars, urlParams, item, missingParams });
    if (!hit.found) return full;
    return inQuery ? encodeURIComponent(hit.value) : hit.value;
  });

  return { path: rendered, missingParams };
}

function renderTemplateBody(bodyTemplate, tabUrl = '', now = Date.now(), item = null) {
  if (bodyTemplate === null || bodyTemplate === undefined) return { body: null, missingParams: [] };
  const dateVars = shanghaiDateVars(now);
  let urlParams = new URLSearchParams();
  try {
    urlParams = new URL(tabUrl).searchParams;
  } catch {}
  const missingParams = [];

  const walk = node => {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') {
      const exactNum = node.match(/^\{\{num:([a-zA-Z0-9_:-]+)\}\}$/);
      if (exactNum) {
        const hit = lookupTemplateExpr(exactNum[1], { dateVars, urlParams, item, missingParams });
        return hit.found ? Number(hit.value) : node;
      }
      return node.replace(/\{\{([a-zA-Z0-9_:-]+)\}\}/g, (full, expr) => {
        const hit = lookupTemplateExpr(expr, { dateVars, urlParams, item, missingParams });
        return hit.found ? hit.value : full;
      });
    }
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = walk(v);
      }
      return out;
    }
    return node;
  };

  return { body: walk(bodyTemplate), missingParams };
}

function resolveDotPath(obj, dotPath) {
  if (!dotPath) return obj;
  const parts = String(dotPath).split('.').filter(Boolean);
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

function matchesWhere(item, where) {
  if (!where || typeof where !== 'object') return true;
  if (!item || typeof item !== 'object') return false;
  for (const [k, expected] of Object.entries(where)) {
    const actual = item[k];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const num = Number(actual);
      if ('gt' in expected && !(num > Number(expected.gt))) return false;
      if ('gte' in expected && !(num >= Number(expected.gte))) return false;
      if ('lt' in expected && !(num < Number(expected.lt))) return false;
      if ('ne' in expected && String(actual ?? '') === String(expected.ne)) return false;
      if ('in' in expected && Array.isArray(expected.in) && !expected.in.map(String).includes(String(actual ?? ''))) return false;
    } else if (String(actual ?? '') !== String(expected)) {
      return false;
    }
  }
  return true;
}

function sanitizeForEach(fe) {
  if (!fe || typeof fe !== 'object') return undefined;
  const from = String(fe.from || '').trim().slice(0, 40);
  const path = String(fe.path || '').trim().slice(0, 120);
  if (!from) return undefined;
  const maxItems = Math.min(8, Math.max(1, Number(fe.maxItems) || 3));
  const clean = { from, path, maxItems };
  if (fe.where && typeof fe.where === 'object' && !Array.isArray(fe.where)) {
    clean.where = fe.where;
  }
  if (fe.itemKey) clean.itemKey = String(fe.itemKey).trim().slice(0, 40);
  if (fe.itemLabel) clean.itemLabel = String(fe.itemLabel).trim().slice(0, 40);
  if (typeof fe.joinBy === 'string' && fe.joinBy.length > 0) {
    clean.joinBy = fe.joinBy.slice(0, 4);
  }
  return clean;
}

function validateRecipe(recipe) {
  if (!recipe || typeof recipe !== 'object') return { ok: false, error: '配方必须为对象' };
  const domain = String(recipe.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    return { ok: false, error: 'domain 必须为合法域名（如 localads.chengzijianzhan.cn）' };
  }
  const name = String(recipe.name || domain).trim().slice(0, 60);
  const endpoints = Array.isArray(recipe.endpoints) ? recipe.endpoints : [];
  if (endpoints.length === 0 || endpoints.length > 15) {
    return { ok: false, error: 'endpoints 需包含 1 至 15 条只读接口' };
  }
  const cleanEndpoints = [];
  for (let i = 0; i < endpoints.length; i++) {
    const ep = endpoints[i];
    if (!ep || typeof ep !== 'object') return { ok: false, error: `第 ${i + 1} 条 endpoint 无效` };
    const method = String(ep.method || 'GET').toUpperCase();
    const check = validateReadonlyRequest(method, ep.path, ep.bodyTemplate ?? null);
    if (!check.ok) return { ok: false, error: `endpoint[${i}] ${check.error}` };
    const clean = {
      id: String(ep.id || `ep_${i + 1}`).trim().slice(0, 40),
      label: String(ep.label || ep.id || `接口 ${i + 1}`).trim().slice(0, 60),
      method: check.method,
      path: check.path,
      optional: Boolean(ep.optional),
      notes: ep.notes ? String(ep.notes).trim().slice(0, 200) : '',
    };
    if (check.method === 'POST' && ep.bodyTemplate !== undefined && ep.bodyTemplate !== null) {
      clean.bodyTemplate = ep.bodyTemplate;
    }
    const fe = sanitizeForEach(ep.forEach);
    if (fe) clean.forEach = fe;
    cleanEndpoints.push(clean);
  }
  return {
    ok: true,
    recipe: {
      domain,
      name,
      notes: recipe.notes ? String(recipe.notes).trim().slice(0, 400) : '',
      endpoints: cleanEndpoints,
      source: recipe.source === 'seed' ? 'seed' : 'learned',
      version: Math.max(1, Number(recipe.version) || 1),
      updatedAt: Number(recipe.updatedAt) || Date.now(),
    },
  };
}

const LOCALADS_SEED_ENDPOINTS = [
  {
    id: 'userInfo',
    label: '账户名称与身份',
    method: 'GET',
    path: '/api/lamp/pc/v2/account/user/userInfo?advid={{param:advid}}',
    optional: true,
    notes: '户名位于 data.account.name',
  },
  {
    id: 'balance',
    label: '账户可用余额',
    method: 'GET',
    path: '/api/lamp/pc/v2/finance/charge/getBalance?advid={{param:advid}}',
    optional: false,
    notes: 'validBalance 单位为十万分之一元，除以 100000 得元',
  },
  {
    id: 'liveOverview',
    label: '直播全域今日与昨日总览',
    method: 'GET',
    path: '/api/lamp/pc/v2/statistics/promotion/getOverviewMetrics?advid={{param:advid}}&deliveryGoal=2&marGoal=2&startTime={{today_start}}&endTime={{today_end}}&lastStartTime={{yesterday_start}}&lastEndTime={{yesterday_end}}&statTimeDimension=stat_time_hour&metrics=stat_cost,live_oto_pay_order_count_for_roi2,live_oto_pay_order_stat_amount_for_roi2,live_oto_pay_order_roi2&adlabModes=1',
    optional: false,
    notes: '直播全域独立口径，严禁与门店全域相加',
  },
  {
    id: 'storeOverview',
    label: '门店全域今日与昨日总览',
    method: 'GET',
    path: '/api/lamp/pc/v2/statistics/promotion/getOverviewMetrics?advid={{param:advid}}&deliveryGoal=1&marGoal=1&startTime={{today_start}}&endTime={{today_end}}&lastStartTime={{yesterday_start}}&lastEndTime={{yesterday_end}}&statTimeDimension=stat_time_hour&metrics=stat_cost,video_oto_pay_order_count_for_roi2,video_oto_pay_order_stat_amount_for_roi2,video_oto_pay_order_roi2&adlabModes=1',
    optional: true,
    notes: '门店全域独立口径，严禁与直播全域相加',
  },
  {
    id: 'livingRooms',
    label: '今日在播与投流直播间清单',
    method: 'POST',
    path: '/api/lamp/pc/v3/data/statQuery?advid={{param:advid}}',
    bodyTemplate: {
      StartTime: '{{today_start}}',
      EndTime: '{{today_end}}',
      Filters: {
        ConditionRelationshipType: 1,
        Conditions: [
          { Field: 'advertiser_id', Values: ['{{param:advid}}'], Operator: 7 },
          { Field: 'landing_type', Values: ['20'], Operator: 7 },
        ],
      },
      Dimensions: [
        'room_id',
        'custom_room_title',
        'custom_room_start_time',
        'custom_room_duration',
        'custom_room_status',
        'custom_has_roi2_ad',
        'custom_aweme_nick_name',
      ],
      FrameId: '7325383500012503049',
      ModuleId: '7486002605693354035',
      DataSetKey: 'live_analysis_living_rooms',
      Metrics: ['all_ad_cost_amount_td', 'all_live_watch_cnt_td', 'all_groupon_live_pay_amount_td'],
      PageParams: { Limit: '10', Offset: '0' },
      OrderBy: [{ Field: 'all_ad_cost_amount_td', Type: 2 }, { Field: 'room_id', Type: 2 }],
    },
    optional: true,
    notes: 'custom_room_status=2 为直播中，custom_has_roi2_ad=login_adv 表示本账户在投全域，按消耗降序',
  },
  {
    id: 'livePlans',
    label: '直播全域在投计划与起量消耗',
    method: 'POST',
    path: '/api/lamp/pc/v2/ad/getRoi2AdListV2?advid={{param:advid}}',
    bodyTemplate: {
      adFilter: {
        marGoal: 2,
        deliveryGoal: 2,
        startTime: '{{ts_day_start}}',
        endTime: '{{ts_day_end}}',
      },
      pageParams: { page: 1, pageSize: 50 },
      metrics: [
        'stat_cost',
        'live_oto_pay_order_count_for_roi2',
        'live_oto_pay_order_stat_amount_for_roi2',
        'live_oto_pay_order_roi2',
        'local_ads_base_stat_cost_for_roi2',
        'local_ads_boost_stat_cost_for_roi2',
      ],
    },
    optional: true,
    notes: '含各直播间计划的目标 ROI（roi2Goal）、预算（budgetYuan 元）、基础消耗与一键起量消耗（boostCost）',
  },
  {
    id: 'storePlans',
    label: '门店全域在投计划明细',
    method: 'POST',
    path: '/api/lamp/pc/v2/ad/getAdList?advid={{param:advid}}',
    bodyTemplate: {
      adFilter: {
        marGoal: 1,
        deliveryGoal: 1,
        startTime: '{{num:ts_day_start}}',
        endTime: '{{num:ts_day_end}}',
        adlabModes: [1],
        isAdlabs: [0, 1],
        poiIDs: [],
        deliveryStatus: [1, 2, 3, 4, 5, 6, 7],
      },
      pageParams: { page: 1, pageSize: 20 },
      orderBy: [],
      customOrderBy: [],
      metrics: [
        'stat_cost',
        'video_oto_pay_order_count_for_roi2',
        'video_oto_pay_order_stat_amount_for_roi2',
        'video_oto_pay_order_roi2',
      ],
    },
    optional: true,
    notes: '含门店全域各计划的目标 ROI（roi2Goal）、预算（budgetYuan 元）、今日消耗与成交',
  },
  {
    id: 'liveboard',
    label: '在播主力直播间大屏实时数据（后台静默级联）',
    method: 'POST',
    path: '/api/lamp/pc/v2/statistics/data/batchStatQuery?advid={{param:advid}}',
    forEach: {
      from: 'livingRooms',
      path: 'rows',
      where: { custom_room_status: '2', custom_has_roi2_ad: 'login_adv' },
      maxItems: 4,
      itemKey: 'room_id',
      itemLabel: 'custom_aweme_nick_name',
    },
    bodyTemplate: {
      DataReq: {
        group_total_data: {
          Filters: {
            ConditionRelationshipType: 1,
            Conditions: [{ Field: 'room_id', Values: ['{{item:room_id}}'], Operator: 7 }],
          },
          Dimensions: [],
          Metrics: [
            'total_current_user_cnt',
            'total_live_oto_pay_order_stat_amount',
            'total_live_oto_pay_order_count',
            'total_live_watch_cnt',
            'total_live_watch_uv_cnt',
            'total_life_live_pay_order_gpm',
            'total_live_life_product_click_count',
            'all_avg_live_watch_duration_seconds_td',
          ],
          ModuleId: '7405161354203529243',
          DataSetKey: 'pc_data_liveboard_center_data_card',
        },
        transform: {
          Filters: {
            ConditionRelationshipType: 1,
            Conditions: [{ Field: 'room_id', Values: ['{{item:room_id}}'], Operator: 7 }],
          },
          Dimensions: [],
          Metrics: [
            'total_show_cnt',
            'total_live_watch_cnt',
            'total_live_life_product_click_count',
            'total_live_oto_pay_order_count',
          ],
          ModuleId: '7413243122756354075',
          DataSetKey: 'pc_data_liveboard_transform',
        },
      },
    },
    optional: true,
    notes: '免开大屏自动拉取本户前 4 个在播主力间的实时在线人数、大屏整体 GMV/订单/GPM、人均停留秒数及曝光→进房→点击→成交漏斗',
  },
  {
    id: 'materialsToday',
    label: '今日投流视频素材明细（全户 Top 12）',
    method: 'POST',
    path: '/material_center/api/v1/analysis/adv/video/material_list?advid={{param:advid}}',
    bodyTemplate: {
      fields: [
        'stat_cost', 'show_cnt', 'cpm_platform', 'click_cnt', 'ctr',
        'convert_cnt', 'conversion_cost', 'conversion_rate',
        'total_play', 'play_duration_3s_rate', 'play_duration_5s_rate', 'play_over_rate',
        'oto_pay_order_count', 'oto_pay_order_amount', 'oto_pay_order_roi',
      ],
      order: 1,
      order_field: 'stat_cost',
      statistic_start_time: '{{today_start}}',
      statistic_end_time: '{{today_end}}',
      page: 1,
      limit: 12,
    },
    optional: true,
    notes: '免切页拉取今日全户消耗 Top 12 投流视频素材：消耗、CPM、CTR、3秒/5秒/完播率、转化率/成本、成交订单/金额与支付 ROI',
  },
  {
    id: 'materials7d',
    label: '近 7 日投流视频素材明细（全户 Top 15）',
    method: 'POST',
    path: '/material_center/api/v1/analysis/adv/video/material_list?advid={{param:advid}}',
    bodyTemplate: {
      fields: [
        'stat_cost', 'show_cnt', 'cpm_platform', 'click_cnt', 'ctr',
        'convert_cnt', 'conversion_cost', 'conversion_rate',
        'total_play', 'play_duration_3s_rate', 'play_duration_5s_rate', 'play_over_rate',
        'oto_pay_order_count', 'oto_pay_order_amount', 'oto_pay_order_roi',
      ],
      order: 1,
      order_field: 'stat_cost',
      statistic_start_time: '{{days7_start}}',
      statistic_end_time: '{{today_end}}',
      page: 1,
      limit: 15,
    },
    optional: true,
    notes: '近 7 日全户消耗 Top 15 视频素材，用于识别主力素材、低效耗钱素材与高 ROI 潜力素材',
  },
  {
    id: 'materialTrend7d',
    label: 'Top 主力素材近 7 日消耗衰减曲线',
    method: 'GET',
    path: '/material_center/api/v1/analysis/adv/overview/top_material_info?statistic_start_time={{days7_start}}&statistic_end_time={{today_end}}&metric=0&advid={{param:advid}}',
    optional: true,
    notes: '含 Top 素材逐日消耗/点击/转化走势及自动计算的衰减/爬坡提示（trendHint）',
  },
  {
    id: 'materialQuality7d',
    label: '近 7 日优质/首发/低质素材评估',
    method: 'POST',
    path: '/material_center/api/v1/analysis/assess/modules?advid={{param:advid}}',
    bodyTemplate: {
      stat_time_low: '{{ts_7d_start_ms}}',
      stat_time_up: '{{ts_day_end_ms}}',
      need_low_quality: true,
    },
    optional: true,
    notes: '平台官方优质素材消耗占比、首发素材消耗占比、激励消耗与低质素材数',
  },
  {
    id: 'materialScripts',
    label: 'Top 5 消耗素材官方口播文案与脚本结构（级联）',
    method: 'POST',
    path: '/material_center/api/v1/aic/insight/content_unstanding?advid={{param:advid}}',
    forEach: {
      from: 'materials7d',
      path: 'materials',
      where: { cost: { gt: 0 } },
      maxItems: 5,
      itemKey: 'material_id',
      joinBy: ',',
    },
    bodyTemplate: {
      mids: '{{item:material_id}}',
      material_type: 2,
      with_asr_analysis: true,
    },
    optional: true,
    notes: '免下载视频自动拉取 Top 5 消耗素材的官方口播全文（asr）、脚本结构（scriptStruct）与核心卖点标签（tags）',
  },
];

const DEFAULT_RECIPES = {
  'localads.chengzijianzhan.cn': {
    domain: 'localads.chengzijianzhan.cn',
    name: '巨量本地推（全量静默配方：总览+计划+大屏+素材）',
    notes: '开箱即用的本地推全量静默只读配方 v3，免切页自动级联拉取直播/门店总览、计划预算出价、在播间实时大屏、今日/近7日投流素材明细、7日衰减曲线、优质评估及 Top 素材口播脚本；如平台改版或需补充接口，AI 可静默探索并调用 save_recipe 覆盖升级。',
    endpoints: LOCALADS_SEED_ENDPOINTS,
    source: 'seed',
    version: 3,
    updatedAt: 0,
  },
  'localads.oceanengine.com': {
    domain: 'localads.oceanengine.com',
    name: '巨量本地推（全量静默配方：总览+计划+大屏+素材）',
    notes: '同 localads.chengzijianzhan.cn 预置全量静默只读配方 v3，可随时自我迭代更新。',
    endpoints: LOCALADS_SEED_ENDPOINTS,
    source: 'seed',
    version: 3,
    updatedAt: 0,
  },
};

function getRecipeForHost(host, savedRecipes = {}) {
  const key = String(host || '').toLowerCase();
  if (!key) return null;
  if (savedRecipes[key]) return savedRecipes[key];
  if (DEFAULT_RECIPES[key]) return DEFAULT_RECIPES[key];
  return null;
}

async function runSingleEndpoint(ep, tabUrl, readonlyFetcher, now, item = null) {
  const method = String(ep.method || 'GET').toUpperCase();
  const { path: renderedPath, missingParams: pathMissing } = renderTemplatePath(ep.path, tabUrl, now, item);
  const { body: renderedBody, missingParams: bodyMissing } = method === 'POST'
    ? renderTemplateBody(ep.bodyTemplate ?? {}, tabUrl, now, item)
    : { body: null, missingParams: [] };
  const missingParams = [...new Set([...pathMissing, ...bodyMissing])];
  if (missingParams.length > 0) {
    return {
      id: ep.id,
      label: ep.label,
      optional: Boolean(ep.optional),
      ok: false,
      error: `缺少参数: ${missingParams.join(', ')}`,
    };
  }
  const check = validateReadonlyRequest(method, renderedPath, renderedBody);
  if (!check.ok) {
    return { id: ep.id, label: ep.label, optional: Boolean(ep.optional), ok: false, error: check.error };
  }
  try {
    const res = await readonlyFetcher(check.path, { method: check.method, body: renderedBody });
    if (!res || !res.ok) {
      return {
        id: ep.id,
        label: ep.label,
        optional: Boolean(ep.optional),
        ok: false,
        status: res?.status || 0,
        error: res?.error || `HTTP ${res?.status || 0}`,
      };
    }
    const parsed = safeParseJson(res.text);
    if (!parsed.ok) {
      return { id: ep.id, label: ep.label, optional: Boolean(ep.optional), ok: false, status: res.status, error: parsed.error };
    }
    const sc = parsed.data?.status_code !== undefined ? Number(parsed.data.status_code) : 0;
    const code = parsed.data?.code !== undefined ? Number(parsed.data.code) : 0;
    if (sc !== 0 || code !== 0) {
      return {
        id: ep.id,
        label: ep.label,
        optional: Boolean(ep.optional),
        ok: false,
        status: res.status,
        error: `业务码异常 (${sc || code}): ${parsed.data?.message || parsed.data?.msg || ''}`,
      };
    }
    return {
      id: ep.id,
      label: ep.label,
      notes: ep.notes || '',
      optional: Boolean(ep.optional),
      ok: true,
      data: compactApiPayload(parsed.data),
    };
  } catch (err) {
    return {
      id: ep.id,
      label: ep.label,
      optional: Boolean(ep.optional),
      ok: false,
      error: err?.message || String(err),
    };
  }
}

async function executeRecipe(recipe, tabUrl, readonlyFetcher, now = Date.now()) {
  const startedAt = Date.now();
  const stage1Eps = (recipe.endpoints || []).filter(ep => !ep.forEach);
  const stage2Eps = (recipe.endpoints || []).filter(ep => Boolean(ep.forEach));

  // Stage 1: concurrent primary endpoints
  const stage1Settled = await Promise.all(stage1Eps.map(ep => runSingleEndpoint(ep, tabUrl, readonlyFetcher, now, null)));
  const stage1ById = Object.fromEntries(stage1Settled.map(r => [r.id, r]));

  // Stage 2: cascade fan-out endpoints (e.g. liveboard per live room)
  const stage2Settled = await Promise.all(stage2Eps.map(async ep => {
    const fe = ep.forEach;
    const parent = stage1ById[fe.from];
    if (!parent || !parent.ok) {
      return {
        id: ep.id,
        label: ep.label,
        optional: Boolean(ep.optional),
        ok: true,
        skipped: true,
        data: { items: [], reason: `上游 ${fe.from} 无可用数据` },
      };
    }
    const sourceList = resolveDotPath(parent.data, fe.path);
    if (!Array.isArray(sourceList) || sourceList.length === 0) {
      return {
        id: ep.id,
        label: ep.label,
        optional: Boolean(ep.optional),
        ok: true,
        skipped: true,
        data: { items: [], reason: '上游列表为空' },
      };
    }
    const maxItems = Math.min(8, Math.max(1, Number(fe.maxItems) || 3));
    const matched = sourceList.filter(it => matchesWhere(it, fe.where)).slice(0, maxItems);
    if (matched.length === 0) {
      return {
        id: ep.id,
        label: ep.label,
        notes: ep.notes || '',
        optional: Boolean(ep.optional),
        ok: true,
        skipped: true,
        data: { items: [], reason: '当前无匹配条目' },
      };
    }

    // Batch join mode (e.g. joinBy: ',' -> one single POST with comma-separated IDs)
    if (fe.joinBy && fe.itemKey) {
      const ids = matched.map(it => String(it?.[fe.itemKey] ?? '').trim()).filter(Boolean);
      if (ids.length === 0) {
        return {
          id: ep.id,
          label: ep.label,
          notes: ep.notes || '',
          optional: Boolean(ep.optional),
          ok: true,
          skipped: true,
          data: { items: [], reason: `上游缺少 ${fe.itemKey}` },
        };
      }
      const joinedItem = { [fe.itemKey]: ids.join(fe.joinBy) };
      const sub = await runSingleEndpoint(ep, tabUrl, readonlyFetcher, now, joinedItem);
      return {
        id: ep.id,
        label: ep.label,
        notes: ep.notes || '',
        optional: Boolean(ep.optional),
        ok: sub.ok,
        ...(sub.ok ? { data: sub.data } : { error: sub.error }),
      };
    }

    const itemRuns = await Promise.all(matched.map(async item => {
      const sub = await runSingleEndpoint(ep, tabUrl, readonlyFetcher, now, item);
      const keyVal = fe.itemKey && item[fe.itemKey] !== undefined ? String(item[fe.itemKey]) : '';
      const labelVal = fe.itemLabel && item[fe.itemLabel] !== undefined ? String(item[fe.itemLabel]) : '';
      return {
        ...(keyVal ? { [fe.itemKey]: keyVal } : {}),
        ...(labelVal ? { name: labelVal } : {}),
        ...(item.custom_room_duration ? { duration: item.custom_room_duration } : {}),
        ok: sub.ok,
        ...(sub.ok ? { data: sub.data } : { error: sub.error }),
      };
    }));
    const anyOk = itemRuns.some(r => r.ok);
    return {
      id: ep.id,
      label: ep.label,
      notes: ep.notes || '',
      optional: Boolean(ep.optional),
      ok: anyOk,
      data: {
        matchedCount: matched.length,
        items: itemRuns,
      },
      ...(anyOk ? {} : { error: itemRuns[0]?.error || '级联接口全部失败' }),
    };
  }));

  const allSettled = [...stage1Settled, ...stage2Settled];
  const failedRequired = allSettled.filter(r => !r.ok && !r.optional);
  const failedAll = allSettled.filter(r => !r.ok);
  const okCount = allSettled.filter(r => r.ok).length;

  return {
    ok: failedRequired.length === 0 && okCount > 0,
    needsSelfHeal: failedRequired.length > 0 || okCount === 0,
    recipeDomain: recipe.domain,
    recipeVersion: recipe.version || 1,
    recipeSource: recipe.source || 'learned',
    elapsedMs: Date.now() - startedAt,
    timestamp: now,
    failedEndpoints: failedAll.map(f => ({ id: f.id, label: f.label, error: f.error, optional: f.optional })),
    results: Object.fromEntries(allSettled.map(r => [r.id, r.ok ? { label: r.label, notes: r.notes, data: r.data } : { label: r.label, error: r.error }])),
  };
}

function buildDeltaContext(currentRun, prevRun) {
  if (!prevRun || !prevRun.timestamp || !currentRun?.timestamp) return null;
  const elapsedMinutes = Math.round(((currentRun.timestamp - prevRun.timestamp) / 60000) * 10) / 10;
  if (elapsedMinutes <= 0) return null;
  // Keep delta super compact: overview totals + balance + slim per-room liveboard online/GMV/watch
  const slimPrev = {};
  for (const [k, v] of Object.entries(prevRun.results || {})) {
    if (!v || v.error) continue;
    if (v.data && typeof v.data === 'object' && 'todayTotal' in v.data) {
      slimPrev[k] = { todayTotal: v.data.todayTotal };
    } else if (k === 'balance') {
      slimPrev[k] = v.data;
    } else if (k === 'liveboard' && Array.isArray(v.data?.items) && v.data.items.length > 0) {
      slimPrev.liveboard = v.data.items.map(it => {
        const g = it.data?.sections?.group_total_data || {};
        return {
          room_id: it.room_id,
          name: it.name,
          online: g.total_current_user_cnt,
          gmv: g.total_live_oto_pay_order_stat_amount,
          orders: g.total_live_oto_pay_order_count,
          watch: g.total_live_watch_cnt,
        };
      });
    }
  }
  return {
    elapsedMinutes,
    prevTimestampIso: new Date(prevRun.timestamp).toISOString(),
    prevResults: slimPrev,
  };
}

export {
  shanghaiDateVars,
  protectLongIds,
  safeParseJson,
  summarizeJson,
  compactApiPayload,
  validateReadonlyPath,
  validateReadonlyRequest,
  renderTemplatePath,
  renderTemplateBody,
  validateRecipe,
  DEFAULT_RECIPES,
  getRecipeForHost,
  executeRecipe,
  buildDeltaContext,
};
