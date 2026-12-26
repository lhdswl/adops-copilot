#!/usr/bin/env node
'use strict';
/**
 * Zero-dependency cross-platform (Windows / macOS / Linux) build script for the Chrome/Edge MV3 extension.
 * 1. Compiles Markdown handbooks under knowledge/<platform>/*.md into searchable
 *    section chunks in src/core/knowledge-data.js (CJS) and extension/core/knowledge-data.js (ESM).
 * 2. Converts shared CommonJS core modules in src/core/ into ES modules under extension/core/.
 * 3. Generates crisp monochrome PNG toolbar icons.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extCoreDir = path.join(rootDir, 'extension', 'core');
const extIconsDir = path.join(rootDir, 'extension', 'icons');
const knowledgeRoot = path.join(rootDir, 'knowledge');
fs.mkdirSync(extCoreDir, { recursive: true });
fs.mkdirSync(extIconsDir, { recursive: true });

function splitMarkdownSections(mdText) {
  const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
  let title = '';
  const rawH2 = [];
  let cur = null;

  for (const line of lines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && !title) {
      title = h1[1].trim();
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      if (cur && cur.lines.join('\n').trim()) rawH2.push(cur);
      cur = { heading: h2[1].trim(), lines: [] };
      continue;
    }
    if (!cur) {
      if (line.trim() && !/^---+$/.test(line.trim())) {
        cur = { heading: '概览', lines: [line] };
      }
    } else {
      cur.lines.push(line);
    }
  }
  if (cur && cur.lines.join('\n').trim()) rawH2.push(cur);

  const sections = [];
  let seq = 0;
  for (const blk of rawH2) {
    const body = blk.lines.join('\n').trim();
    if (body.length <= 3600 || !/^###\s+/m.test(body)) {
      sections.push({ id: `s${++seq}`, heading: blk.heading, content: body });
      continue;
    }
    const subParts = [];
    let sub = { heading: blk.heading, lines: [] };
    for (const ln of blk.lines) {
      const h3 = ln.match(/^###\s+(.+)$/);
      if (h3) {
        if (sub.lines.join('\n').trim()) subParts.push(sub);
        sub = { heading: `${blk.heading} › ${h3[1].trim()}`, lines: [] };
      } else {
        sub.lines.push(ln);
      }
    }
    if (sub.lines.join('\n').trim()) subParts.push(sub);
    for (const sp of subParts) {
      sections.push({ id: `s${++seq}`, heading: sp.heading, content: sp.lines.join('\n').trim() });
    }
  }
  return { title, sections };
}

function buildKnowledgeData() {
  const docs = [];
  if (fs.existsSync(knowledgeRoot)) {
    const platforms = fs.readdirSync(knowledgeRoot).sort();
    for (const platform of platforms) {
      const pDir = path.join(knowledgeRoot, platform);
      if (!fs.statSync(pDir).isDirectory()) continue;
      const files = fs.readdirSync(pDir).filter(f => f.endsWith('.md')).sort();
      for (const file of files) {
        const fullPath = path.join(pDir, file);
        const raw = fs.readFileSync(fullPath, 'utf8');
        const { title, sections } = splitMarkdownSections(raw);
        const slug = file.replace(/\.md$/, '').replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_');
        docs.push({
          id: `${platform}/${slug}`,
          platform,
          title: title || file.replace(/\.md$/, ''),
          byteSize: Buffer.byteLength(raw, 'utf8'),
          sections,
        });
      }
    }
  }
  const serialized = JSON.stringify(docs);
  const cjsOut = `// Auto-generated from knowledge/<platform>/*.md by scripts/build-extension.mjs — do not edit directly.\n'use strict';\nconst KNOWLEDGE_DOCS = ${serialized};\nmodule.exports = { KNOWLEDGE_DOCS };\n`;
  const esmOut = `// Auto-generated from knowledge/<platform>/*.md by scripts/build-extension.mjs — do not edit directly.\nconst KNOWLEDGE_DOCS = ${serialized};\nexport { KNOWLEDGE_DOCS };\n`;
  fs.writeFileSync(path.join(rootDir, 'src', 'core', 'knowledge-data.js'), cjsOut, 'utf8');
  fs.writeFileSync(path.join(extCoreDir, 'knowledge-data.js'), esmOut, 'utf8');
  return docs;
}

const compiledDocs = buildKnowledgeData();

function convertCjsToEsm(src, imports = []) {
  let out = src
    .replace(/^\s*'use strict';\s*\n?/m, '')
    .replace(/^\s*const\s+\{[^}]+\}\s*=\s*require\([^)]+\);\s*\n?/gm, '');
  out = out.replace(/module\.exports\s*=\s*\{([\s\S]*?)\};\s*$/, 'export {$1};\n');
  const header = `// Auto-generated from src/core by scripts/build-extension.mjs — do not edit directly.\n${imports.join('\n')}${imports.length ? '\n' : ''}`;
  return header + out;
}

const modules = [
  { src: 'src/core/agent-core.js', dst: 'agent-core.js', imports: [] },
  { src: 'src/core/recipe-engine.js', dst: 'recipe-engine.js', imports: [] },
  {
    src: 'src/core/knowledge-store.js',
    dst: 'knowledge-store.js',
    imports: [`import { KNOWLEDGE_DOCS } from './knowledge-data.js';`],
  },
  {
    src: 'src/core/knowledge.js',
    dst: 'knowledge.js',
    imports: [`import { formatCatalogForPrompt } from './knowledge-store.js';`],
  },
  { src: 'src/core/session-memory.js', dst: 'session-memory.js', imports: [] },
  { src: 'src/core/patrol-policy.js', dst: 'patrol-policy.js', imports: [] },
  { src: 'src/core/markdown-safe.js', dst: 'markdown-safe.js', imports: [] },
];

for (const mod of modules) {
  const raw = fs.readFileSync(path.join(rootDir, mod.src), 'utf8');
  const esm = convertCjsToEsm(raw, mod.imports);
  fs.writeFileSync(path.join(extCoreDir, mod.dst), esm, 'utf8');
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function renderMonochromeIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;
  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const dx = Math.max(0, Math.abs(x + 0.5 - cx) - (size / 2 - r));
      const dy = Math.max(0, Math.abs(y + 0.5 - cy) - (size / 2 - r));
      const inRoundedRect = dx * dx + dy * dy <= r * r;
      const off = rowOff + 1 + x * 4;
      if (!inRoundedRect) {
        raw[off] = 0; raw[off + 1] = 0; raw[off + 2] = 0; raw[off + 3] = 0;
        continue;
      }
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const isLVert = nx >= 0.27 && nx <= 0.41 && ny >= 0.24 && ny <= 0.76;
      const isLHoriz = nx >= 0.27 && nx <= 0.68 && ny >= 0.63 && ny <= 0.76;
      const dotDx = nx - 0.69;
      const dotDy = ny - 0.32;
      const isDot = dotDx * dotDx + dotDy * dotDy <= 0.085 * 0.085;
      if (isLVert || isLHoriz) {
        raw[off] = 250; raw[off + 1] = 250; raw[off + 2] = 250; raw[off + 3] = 255;
      } else if (isDot) {
        raw[off] = 46; raw[off + 1] = 139; raw[off + 2] = 87; raw[off + 3] = 255;
      } else {
        raw[off] = 17; raw[off + 1] = 17; raw[off + 2] = 17; raw[off + 3] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(extIconsDir, `icon-${size}.png`), renderMonochromeIconPng(size));
}

const totalSecs = compiledDocs.reduce((n, d) => n + d.sections.length, 0);
const totalKb = (compiledDocs.reduce((n, d) => n + d.byteSize, 0) / 1024).toFixed(1);
console.log(`Built extension core (${modules.length + 1} ES modules), ${compiledDocs.length} knowledge docs (${totalSecs} sections, ${totalKb} KB) & 4 icons`);
