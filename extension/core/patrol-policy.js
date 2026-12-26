// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.
/**
 * Per-account scheduled patrol policy & zero-token local anomaly detector.
 * Each open ad account can independently run:
 *   - 'off'   : no scheduled patrol (manual chat/patrol anytime)
 *   - 'alert' : silent recipe polling (0 LLM tokens); wakes LLM ONLY when anomalies fire
 *   - 'full'  : scheduled full LLM analysis every `intervalMinutes`
 */

const VALID_MODES = new Set(['off', 'alert', 'full']);
const VALID_INTERVALS = [5, 10, 15, 30];
const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;

function normalizePolicy(raw, fallback = { mode: 'off', intervalMinutes: 5 }) {
  const mode = VALID_MODES.has(raw?.mode) ? raw.mode : (VALID_MODES.has(fallback?.mode) ? fallback.mode : 'off');
  const num = Number(raw?.intervalMinutes ?? fallback?.intervalMinutes ?? 5);
  const intervalMinutes = VALID_INTERVALS.includes(num) ? num : 5;
  return { mode, intervalMinutes };
}

function resolveAccountPatrolPolicy(accountKey, settings = {}) {
  const rules = settings.patrolRules && typeof settings.patrolRules === 'object' ? settings.patrolRules : {};
  if (accountKey && rules[accountKey]) {
    return normalizePolicy(rules[accountKey]);
  }
  // Legacy fallback if user previously turned on global patrolMinutes without per-account rules
  const legacyMins = Number(settings.patrolMinutes) || 0;
  if (legacyMins >= 5) {
    return normalizePolicy({ mode: 'full', intervalMinutes: legacyMins });
  }
  return { mode: 'off', intervalMinutes: 5 };
}

function hasAnyPatrolEnabled(settings = {}, openAccounts = []) {
  const rules = settings.patrolRules && typeof settings.patrolRules === 'object' ? settings.patrolRules : {};
  for (const acc of openAccounts) {
    const p = resolveAccountPatrolPolicy(acc.accountKey, settings);
    if (p.mode !== 'off') return true;
  }
  for (const r of Object.values(rules)) {
    if (r && (r.mode === 'alert' || r.mode === 'full')) return true;
  }
  return (Number(settings.patrolMinutes) || 0) >= 5;
}

function selectDueAccounts(uniqueAccounts = [], settings = {}, lastPatrolMap = {}, now = Date.now()) {
  const dueAccounts = [];
  let anyEnabled = false;
  for (const tab of uniqueAccounts) {
    const policy = resolveAccountPatrolPolicy(tab.accountKey, settings);
    if (policy.mode === 'off') continue;
    anyEnabled = true;
    const lastTs = Number(lastPatrolMap[tab.accountKey] || 0);
    const intervalMs = policy.intervalMinutes * 60 * 1000;
    // Allow 15s jitter tolerance for Chrome chrome.alarms scheduling
    if (lastTs === 0 || (now - lastTs) >= (intervalMs - 15000)) {
      dueAccounts.push({
        tab,
        accountKey: tab.accountKey,
        mode: policy.mode,
        intervalMinutes: policy.intervalMinutes,
      });
    }
  }
  return { dueAccounts, anyEnabled };
}

function extractOverviewNums(overviewResult, channel) {
  const m = overviewResult?.data?.todayTotal || null;
  if (!m || typeof m !== 'object') return null;
  const cost = Number(m.statCost?.value ?? m.stat_cost?.value ?? m.statCost ?? 0);
  const gmvKey = channel === 'store'
    ? ['videoOtoPayOrderStatAmountForRoi2', 'video_oto_pay_order_stat_amount_for_roi2']
    : ['liveOtoPayOrderStatAmountForRoi2', 'live_oto_pay_order_stat_amount_for_roi2'];
  const roiKey = channel === 'store'
    ? ['videoOtoPayOrderRoi2', 'video_oto_pay_order_roi2']
    : ['liveOtoPayOrderRoi2', 'live_oto_pay_order_roi2'];

  const readFirst = keys => {
    for (const k of keys) {
      if (m[k] !== undefined && m[k] !== null) {
        return Number(typeof m[k] === 'object' ? (m[k].value ?? m[k].Value ?? 0) : m[k]);
      }
    }
    return 0;
  };
  const gmv = readFirst(gmvKey);
  const roi = readFirst(roiKey) || (cost > 0 ? gmv / cost : 0);
  return { cost, gmv, roi };
}

/**
 * Pure-JS zero-token anomaly detector for 'alert' mode accounts.
 * Returns { triggered, anomalies, freshAnomalies, nextAlertMemory }.
 */
function detectPatrolAnomalies(snapshot, alertMemory = {}, now = Date.now()) {
  const anomalies = [];
  const nextAlertMemory = { ...alertMemory };

  // 1. Broken recipe / self-heal needed
  if (!snapshot || !snapshot.ok || snapshot.needsSelfHeal) {
    anomalies.push({
      code: 'recipe_error',
      severity: 'high',
      key: `recipe_error:${snapshot?.accountName || snapshot?.host || 'unknown'}`,
      summary: `数据接口采集异常（${snapshot?.summary || snapshot?.error || '需自愈'}）`,
      cooldownMs: 15 * 60 * 1000,
    });
  }

  const results = snapshot?.results || {};
  const delta = snapshot?.delta || null;
  const prevResults = delta?.prevResults || {};

  // 2. Marginal ROI drop (strictly separated: liveOverview vs storeOverview)
  let liveDeltaCost = null;
  for (const [field, channel, cnLabel] of [
    ['liveOverview', 'live', '直播全域'],
    ['storeOverview', 'store', '门店全域'],
  ]) {
    const cur = extractOverviewNums(results[field], channel);
    const prev = extractOverviewNums({ data: prevResults[field] }, channel);
    if (!cur || !prev) continue;
    const dCost = Math.round((cur.cost - prev.cost) * 100) / 100;
    const dGmv = Math.round((cur.gmv - prev.gmv) * 100) / 100;
    if (channel === 'live') liveDeltaCost = dCost;

    if (dCost >= 50 && dCost > 0) {
      const mRoi = dGmv / dCost;
      if (dCost >= 100 && dGmv <= 0) {
        anomalies.push({
          code: 'marginal_zero_gmv',
          severity: 'high',
          key: `marginal_zero:${channel}:${Math.floor(cur.cost / 100)}`,
          summary: `${cnLabel}近 ${delta.elapsedMinutes}m 空烧 +¥${dCost.toFixed(2)} 且 0 成交`,
          cooldownMs: 10 * 60 * 1000,
        });
      } else if ((cur.roi >= 4 && mRoi < cur.roi * 0.5) || (mRoi < 6 && cur.roi < 10)) {
        anomalies.push({
          code: 'marginal_roi_drop',
          severity: 'high',
          key: `marginal_drop:${channel}:${Math.floor(cur.cost / 80)}`,
          summary: `${cnLabel}近 ${delta.elapsedMinutes}m 边际 ROI 跌穿至 ${mRoi.toFixed(2)}（累计 ${cur.roi.toFixed(2)}，增量耗 +¥${dCost.toFixed(2)} / +¥${dGmv.toFixed(0)}）`,
          cooldownMs: 10 * 60 * 1000,
        });
      }
    }
  }

  // 3. Plan budget cap alert (>= 90% spent)
  let allActiveLiveCapped = false;
  for (const [field, cnLabel] of [['livePlans', '直播计划'], ['storePlans', '门店计划']]) {
    const plans = results[field]?.data?.plans || [];
    const spendingPlans = plans.filter(p => Number(p.cost) > 0 && Number(p.budgetYuan) > 0);
    if (field === 'livePlans' && spendingPlans.length > 0) {
      allActiveLiveCapped = spendingPlans.every(p => p.cost / p.budgetYuan >= 0.95);
    }
    for (const p of spendingPlans) {
      const ratio = p.cost / p.budgetYuan;
      if (ratio >= 0.90) {
        const who = p.anchor || p.name || p.adId;
        const pct = Math.round(ratio * 100);
        anomalies.push({
          code: 'budget_near_cap',
          severity: ratio >= 0.98 ? 'high' : 'medium',
          key: `budget_cap:${p.adId}:${p.budgetYuan}`,
          summary: `${cnLabel}「${who}」预算已用 ${pct}%（¥${Number(p.cost).toFixed(0)} / ¥${p.budgetYuan}）即将撞顶停跑`,
          cooldownMs: DEFAULT_COOLDOWN_MS,
        });
      }
    }
  }

  // 4. Liveboard online user drop / stall detection
  const curBoards = results.liveboard?.data?.items || [];
  const prevBoards = Array.isArray(prevResults.liveboard) ? prevResults.liveboard : [];
  const prevByRoom = new Map(prevBoards.map(b => [String(b.room_id), b]));

  for (const b of curBoards) {
    if (!b.ok) continue;
    const online = Number(b.data?.sections?.group_total_data?.total_current_user_cnt ?? -1);
    const prev = prevByRoom.get(String(b.room_id));
    if (online < 0 || !prev || prev.online === undefined) continue;
    const prevOnline = Number(prev.online);
    if (online <= 4 && prevOnline >= 8) {
      anomalies.push({
        code: 'live_online_stall',
        severity: 'high',
        key: `online_stall:${b.room_id}`,
        summary: `直播间「${b.name || b.room_id}」实时在线骤降至 ${online} 人（此前 ${prevOnline} 人），疑似卡顿或掉线`,
        cooldownMs: 10 * 60 * 1000,
      });
    } else if (prevOnline >= 10 && online <= prevOnline * 0.4) {
      const dropPct = Math.round((1 - online / prevOnline) * 100);
      anomalies.push({
        code: 'live_online_drop',
        severity: 'medium',
        key: `online_drop:${b.room_id}`,
        summary: `直播间「${b.name || b.room_id}」实时在线下降 ${dropPct}%（${prevOnline} → ${online} 人）`,
        cooldownMs: 15 * 60 * 1000,
      });
    }
  }

  // 5. Active live room spend stall (>= 10m elapsed with ~0 spend while not budget-capped)
  if (curBoards.length > 0 && delta && delta.elapsedMinutes >= 10 && liveDeltaCost !== null && liveDeltaCost < 1 && !allActiveLiveCapped) {
    anomalies.push({
      code: 'live_spend_stall',
      severity: 'medium',
      key: `live_stall:${snapshot?.accountName || 'acc'}`,
      summary: `当前有 ${curBoards.length} 间主力直播间在播，但近 ${delta.elapsedMinutes}m 直播全域消耗几乎停滞（+¥${liveDeltaCost.toFixed(2)}）`,
      cooldownMs: 20 * 60 * 1000,
    });
  }

  // Deduplicate by cooldown memory so steady-state known caps don't spam every 5m
  const freshAnomalies = [];
  for (const a of anomalies) {
    const lastFired = Number(alertMemory[a.key] || 0);
    const cd = a.cooldownMs || DEFAULT_COOLDOWN_MS;
    if (now - lastFired >= cd) {
      freshAnomalies.push(a);
      nextAlertMemory[a.key] = now;
    }
  }

  // Prune stale alert memory entries older than 6 hours
  for (const [k, ts] of Object.entries(nextAlertMemory)) {
    if (now - Number(ts || 0) > 6 * 3600 * 1000) delete nextAlertMemory[k];
  }

  return {
    triggered: freshAnomalies.length > 0,
    anomalies,
    freshAnomalies,
    nextAlertMemory,
  };
}

function formatPatrolBadge(policy) {
  const p = normalizePolicy(policy);
  if (p.mode === 'full') return `全${p.intervalMinutes}m`;
  if (p.mode === 'alert') return `异${p.intervalMinutes}m`;
  return '关';
}

function summarizePatrolStatus(uniqueAccounts = [], settings = {}) {
  let fullCount = 0;
  let alertCount = 0;
  for (const acc of uniqueAccounts) {
    const p = resolveAccountPatrolPolicy(acc.accountKey, settings);
    if (p.mode === 'full') fullCount++;
    else if (p.mode === 'alert') alertCount++;
  }
  if (fullCount === 0 && alertCount === 0) return '定时巡检：关';
  const parts = [];
  if (fullCount > 0) parts.push(`${fullCount}户全分析`);
  if (alertCount > 0) parts.push(`${alertCount}户仅异常`);
  return `巡检：${parts.join(' · ')}`;
}

export {
  VALID_MODES,
  VALID_INTERVALS,
  normalizePolicy,
  resolveAccountPatrolPolicy,
  hasAnyPatrolEnabled,
  selectDueAccounts,
  detectPatrolAnomalies,
  formatPatrolBadge,
  summarizePatrolStatus,
};
