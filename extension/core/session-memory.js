// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.
/**
 * Ad-Ops Session Memory Engine:
 * 1. Rolling session summary: keeps early turns (> recentWindow) distilled into a compact
 *    timestamped operational digest (actions, key metrics, anomalies) so 8-hour live-ops
 *    sessions never forget earlier price edits or stop-loss actions.
 * 2. Session archiving: preserves up to 30 past sessions when starting a new chat.
 * 3. Cross-session search (search_history): lets the Agent look up past days' decisions & reviews.
 */

const MAX_ARCHIVED_SESSIONS = 30;
const RECENT_WINDOW = 16;

function formatShortClock(ts) {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatShanghaiDate(ts) {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(ts));
  } catch {
    return '';
  }
}

function condenseLine(text, maxLen = 140) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, '[代码/数据块]')
    .replace(/\|[-:\s|]+\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

/**
 * Splits a long session into:
 * - rollingSummary: compact timestamped digest of older messages beyond recentWindow
 * - recentMessages: verbatim last `recentWindow` messages for full short-term fidelity
 */
function buildSessionContext(messages = [], { recentWindow = RECENT_WINDOW, maxSummaryChars = 2400 } = {}) {
  const valid = (messages || []).filter(m => m && m.content && (m.role === 'user' || m.role === 'assistant'));
  if (valid.length <= recentWindow) {
    return {
      rollingSummary: '',
      recentMessages: valid.map(m => ({ role: m.role, content: m.content })),
      archivedTurnCount: 0,
    };
  }

  const older = valid.slice(0, valid.length - recentWindow);
  const recent = valid.slice(-recentWindow);
  const lines = [];

  for (const m of older) {
    const clock = formatShortClock(m.ts);
    const prefix = m.role === 'user' ? '问' : (m.isAlert ? '告警' : '答');
    const body = condenseLine(m.content, m.role === 'user' ? 70 : 140);
    if (!body) continue;
    lines.push(`- ${clock ? `[${clock}] ` : ''}${prefix}：${body}`);
  }

  // Keep most recent older turns if summary exceeds budget
  let summary = lines.join('\n');
  while (summary.length > maxSummaryChars && lines.length > 4) {
    lines.shift();
    summary = `…（更早对话已折叠）\n${lines.join('\n')}`;
  }

  return {
    rollingSummary: summary,
    recentMessages: recent.map(m => ({ role: m.role, content: m.content })),
    archivedTurnCount: older.length,
  };
}

function makeArchiveTitle(messages = []) {
  const firstUser = (messages || []).find(m => m.role === 'user' && m.content && !m.isPatrol)
    || (messages || []).find(m => m.role === 'user' && m.content);
  const raw = firstUser ? condenseLine(firstUser.content, 26) : '投流对话';
  return raw || '投流对话';
}

function archiveSession(archives = [], messages = [], now = Date.now()) {
  const valid = (messages || []).filter(m => m && m.content && (m.role === 'user' || m.role === 'assistant'));
  if (valid.length === 0) return archives;

  const startedAt = valid[0]?.ts || now;
  const endedAt = valid.at(-1)?.ts || now;
  const dateStr = formatShanghaiDate(startedAt);
  const entry = {
    id: `sess_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
    date: dateStr,
    title: makeArchiveTitle(valid),
    startedAt,
    endedAt,
    messageCount: valid.length,
    messages: valid.slice(-120),
  };

  const next = [entry, ...(archives || []).filter(a => a && a.id !== entry.id)];
  return next.slice(0, MAX_ARCHIVED_SESSIONS);
}

/**
 * Returns true when an active chat session's latest message belongs to a previous Shanghai day,
 * so the new day opens with a clean canvas while yesterday's full session moves cleanly to archive.
 */
function shouldAutoArchiveForNewDay(messages = [], now = Date.now()) {
  const valid = (messages || []).filter(m => m && m.content && m.ts);
  if (valid.length === 0) return false;
  const lastDate = formatShanghaiDate(valid.at(-1).ts);
  const todayDate = formatShanghaiDate(now);
  return Boolean(lastDate && todayDate && lastDate < todayDate);
}

function searchArchivedHistory(archives = [], query = '', { limit = 6 } = {}) {
  const raw = String(query || '').trim().toLowerCase();
  const cap = Math.min(12, Math.max(1, Number(limit) || 6));
  const list = Array.isArray(archives) ? archives : [];

  if (!raw) {
    return {
      ok: true,
      query: '',
      totalSessions: list.length,
      hits: list.slice(0, cap).map(s => ({
        sessionId: s.id,
        date: s.date,
        title: s.title,
        messageCount: s.messageCount,
        snippet: condenseLine((s.messages || []).at(-1)?.content || '', 160),
      })),
    };
  }

  const phrases = raw.split(/[\s,，、。？！?/|+\-_:：]+/).filter(w => w.length >= 2);
  const tokens = new Set(phrases);
  for (const p of phrases) {
    if (/[\u4e00-\u9fff]/.test(p) && p.length >= 2) {
      for (let i = 0; i < p.length - 1; i++) tokens.add(p.slice(i, i + 2));
    }
  }
  const tokenArr = [...tokens];
  const scored = [];

  for (const sess of list) {
    for (const m of sess.messages || []) {
      const text = String(m.content || '');
      const lower = text.toLowerCase();
      let score = 0;
      if (sess.date && raw.includes(sess.date)) score += 10;
      for (const p of phrases) {
        if (lower.includes(p)) score += 8;
        if ((sess.title || '').toLowerCase().includes(p)) score += 4;
      }
      for (const t of tokenArr) {
        if (lower.includes(t)) score += 1.5;
      }
      if (score > 0) {
        scored.push({
          sessionId: sess.id,
          date: sess.date,
          clock: formatShortClock(m.ts),
          sessionTitle: sess.title,
          role: m.role,
          score: Math.round(score * 10) / 10,
          snippet: condenseLine(text, 240),
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    ok: true,
    query: String(query || ''),
    totalSessions: list.length,
    totalHits: scored.length,
    hits: scored.slice(0, cap),
  };
}

export {
  MAX_ARCHIVED_SESSIONS,
  RECENT_WINDOW,
  formatShanghaiDate,
  shouldAutoArchiveForNewDay,
  buildSessionContext,
  archiveSession,
  searchArchivedHistory,
};
