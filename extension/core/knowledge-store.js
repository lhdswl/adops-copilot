// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.
import { KNOWLEDGE_DOCS } from './knowledge-data.js';
/**
 * Local searchable Ad-Ops KnowledgeStore (zero external dependencies).
 * Designed behind a clean async-friendly retrieval contract so it can later be swapped
 * to a Cloudflare Workers cloud knowledge endpoint for commercial SaaS anti-piracy & hot updates.
 */

const SYNONYM_GROUPS = [
  ['绿保', '冷静期', '保护期', '成本保障', '赔付'],
  ['起量', '一键起量', '爆量', '加速', '流速', '跑不动', '消耗慢', '空耗'],
  ['卡顿', '掉线', '在线骤降', '断流'],
  ['审核', '拒审', '违规', '违禁词', '限流'],
  ['搜索', '首屏', '首位', '关键词', '否定词'],
  ['直播', '直播全域', '直播间', '直播大屏', '驾驶舱'],
  ['门店', '门店全域', '短视频', '团购', '来客', '经营分'],
  ['线索', '职人', '私信', '表单', '客资', 'cpl'],
  ['出价', 'roi', 'ecpm', 'ocpm', '出价算法', '智能出价'],
];

function extractTerms(query) {
  const raw = String(query || '').trim().toLowerCase();
  if (!raw) return { phrases: [], tokens: [] };

  const phrases = raw.split(/[\s,，、。？！?/|+\-_:：;；()（）【】[\]]+/).filter(w => w.length >= 2);
  const tokens = new Set(phrases);

  // Add Chinese character bigrams for fuzzy CJK matching without needing a heavy segmenter
  for (const p of phrases) {
    if (/[\u4e00-\u9fff]/.test(p) && p.length >= 2) {
      for (let i = 0; i < p.length - 1; i++) {
        tokens.add(p.slice(i, i + 2));
      }
    }
  }

  // Expand domain synonyms gently
  const expanded = new Set(tokens);
  for (const group of SYNONYM_GROUPS) {
    if (group.some(term => raw.includes(term))) {
      for (const term of group) expanded.add(term);
    }
  }

  return { phrases, tokens: [...expanded] };
}

function getKnowledgeStats() {
  const platforms = {};
  let totalSections = 0;
  let totalBytes = 0;
  for (const doc of KNOWLEDGE_DOCS) {
    platforms[doc.platform] = (platforms[doc.platform] || 0) + 1;
    totalSections += (doc.sections || []).length;
    totalBytes += Number(doc.byteSize || 0);
  }
  return {
    totalDocs: KNOWLEDGE_DOCS.length,
    totalSections,
    totalBytes,
    platforms,
  };
}

function listKnowledgeCatalog({ platform = '' } = {}) {
  const target = String(platform || '').trim().toLowerCase();
  return KNOWLEDGE_DOCS
    .filter(d => !target || d.platform === target)
    .map(d => ({
      id: d.id,
      platform: d.platform,
      title: d.title,
      byteSize: d.byteSize,
      sections: (d.sections || []).map(s => ({ id: s.id, heading: s.heading })),
    }));
}

function formatCatalogForPrompt(platforms = []) {
  const set = new Set((platforms || []).map(p => String(p).toLowerCase()).filter(Boolean));
  const docs = KNOWLEDGE_DOCS.filter(d => set.size === 0 || set.has(d.platform));
  if (docs.length === 0) return '';
  const lines = docs.map(d => {
    const heads = (d.sections || []).slice(0, 6).map(s => s.heading).join(' / ');
    return `- \`${d.id}\` [${d.platform}] ${d.title}：${heads}`;
  });
  return `## 内置重型投流知识库目录（按需调用 search_knowledge / read_knowledge 查阅原话）\n${lines.join('\n')}`;
}

function makeSnippet(content, phrases, maxLen = 220) {
  const clean = String(content || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const lower = clean.toLowerCase();
  let bestPos = 0;
  for (const p of phrases) {
    const idx = lower.indexOf(p);
    if (idx >= 0) {
      bestPos = Math.max(0, idx - 45);
      break;
    }
  }
  const slice = clean.slice(bestPos, bestPos + maxLen);
  return `${bestPos > 0 ? '…' : ''}${slice}${bestPos + maxLen < clean.length ? '…' : ''}`;
}

function searchKnowledge(query, { platform = '', limit = 5 } = {}) {
  const { phrases, tokens } = extractTerms(query);
  if (tokens.length === 0) {
    return {
      ok: true,
      query: String(query || ''),
      totalHits: 0,
      hits: [],
      catalog: listKnowledgeCatalog({ platform }),
    };
  }
  const targetPlatform = String(platform || '').trim().toLowerCase();
  const cap = Math.min(10, Math.max(1, Number(limit) || 5));
  const scored = [];

  for (const doc of KNOWLEDGE_DOCS) {
    if (targetPlatform && doc.platform !== targetPlatform) continue;
    const titleLower = doc.title.toLowerCase();
    for (const sec of doc.sections || []) {
      const headLower = sec.heading.toLowerCase();
      const bodyLower = sec.content.toLowerCase();
      let score = 0;

      // Exact phrase matches get strongest weight
      for (const p of phrases) {
        if (headLower.includes(p)) score += 12;
        if (titleLower.includes(p)) score += 6;
        if (bodyLower.includes(p)) score += 5;
      }
      // Bigram & synonym coverage
      for (const t of tokens) {
        if (headLower.includes(t)) score += 4;
        if (titleLower.includes(t)) score += 2;
        if (bodyLower.includes(t)) score += 1.5;
      }

      if (score > 0) {
        scored.push({
          docId: doc.id,
          platform: doc.platform,
          docTitle: doc.title,
          sectionId: sec.id,
          heading: sec.heading,
          score: Math.round(score * 10) / 10,
          snippet: makeSnippet(sec.content, phrases),
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    ok: true,
    query: String(query || ''),
    totalHits: scored.length,
    hits: scored.slice(0, cap),
  };
}

function readKnowledgeSection(docId, sectionId = '') {
  const doc = KNOWLEDGE_DOCS.find(d => d.id === docId);
  if (!doc) {
    return {
      ok: false,
      error: `未找到知识文档 ${docId}，可用文档：${KNOWLEDGE_DOCS.map(d => d.id).join(', ')}`,
    };
  }
  if (!sectionId) {
    return {
      ok: true,
      docId: doc.id,
      platform: doc.platform,
      title: doc.title,
      sections: (doc.sections || []).map(s => ({ id: s.id, heading: s.heading, length: s.content.length })),
      note: '请传入具体 sectionId 读取该章节完整原文。',
    };
  }
  const sec = (doc.sections || []).find(s => s.id === sectionId || s.heading === sectionId);
  if (!sec) {
    return {
      ok: false,
      error: `文档 ${docId} 中未找到章节 ${sectionId}`,
      availableSections: (doc.sections || []).map(s => ({ id: s.id, heading: s.heading })),
    };
  }
  const maxLen = 6000;
  const content = sec.content.length > maxLen
    ? `${sec.content.slice(0, maxLen)}\n…（章节过长已截取前 ${maxLen} 字）`
    : sec.content;
  return {
    ok: true,
    docId: doc.id,
    platform: doc.platform,
    docTitle: doc.title,
    sectionId: sec.id,
    heading: sec.heading,
    content,
  };
}

export {
  getKnowledgeStats,
  listKnowledgeCatalog,
  formatCatalogForPrompt,
  searchKnowledge,
  readKnowledgeSection,
};
