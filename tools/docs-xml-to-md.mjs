#!/usr/bin/env node
// Convert Claude Docs read output (JSON with data.xml, possibly in several overlapping parts) to Markdown.
// Usage: node tools/docs-xml-to-md.mjs "<title>" "<source url>" out.md part1.txt [part2.txt ...]
import { readFileSync, writeFileSync } from 'node:fs';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);

function parse(xml) {
  const root = { name: '#root', attrs: {}, children: [] }, stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<\/(\w+)>|<(\w+)((?:\s+[\w-]+='[^']*')*)\s*(\/?)>|([^<]+)/g;
  for (let m; (m = re.exec(xml));) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.children.push(m[1]);
    else if (m[2]) stack.pop();
    else if (m[3]) {
      const attrs = {}; for (const a of m[4].matchAll(/([\w-]+)='([^']*)'/g)) attrs[a[1]] = unesc(a[2]);
      const el = { name: m[3], attrs, children: [] }; top.children.push(el);
      if (!m[5]) stack.push(el);
    } else top.children.push(unesc(m[6]));
  }
  return root.children.find(c => c.name === 'doc');
}

const key = id => id?.slice(id.lastIndexOf('.') + 1);
const hasGap = n => typeof n !== 'string' && (n.name === 'gap' || n.children.some(hasGap));

function inline(n) {
  if (typeof n === 'string') return n;
  const inner = () => n.children.map(inline).join('');
  switch (n.name) {
    case 'bold': return `**${inner()}**`;
    case 'italic': return `*${inner()}*`;
    case 'code': return '`' + inner() + '`';
    case 'date': return n.attrs.value;
    case 'mention': return n.attrs.name ?? '';
    case 'comment': return '';
    case 'link': return `[${inner()}](${n.attrs.href ?? n.attrs.url ?? ''})`;
    default: return inner();
  }
}
const cell = c => c.children.filter(x => typeof x !== 'string').map(p => inline(p).trim()).join('<br>').replace(/\|/g, '\\|').replace(/\n/g, ' ');

let gaps = 0;
function block(n, indent = '') {
  if (typeof n === 'string') return n.trim() ? n : '';
  switch (n.name) {
    case 'paragraph': {
      const t = inline(n).trim();
      return n.attrs.heading ? '#'.repeat(+n.attrs.heading) + ' ' + t : t;
    }
    case 'list': {
      const ord = n.attrs.kind === 'ordered';
      return n.children.filter(c => c.name === 'listItem').map((li, i) => {
        const parts = li.children.map(c => c.name === 'list' ? block(c, indent + '   ') : block(c, indent + '   ')).filter(Boolean);
        const [first, ...rest] = parts;
        return indent + (ord ? `${i + 1}. ` : '- ') + (first ?? '') + rest.map(r => '\n' + (r.startsWith(indent + '   ') ? r : indent + '   ' + r)).join('');
      }).join('\n');
    }
    case 'table': {
      const rows = n.children.filter(c => c.name === 'row').map(r => r.children.filter(c => c.name === 'cell').map(cell));
      if (!rows.length) return '';
      const w = Math.max(...rows.map(r => r.length));
      const line = r => '| ' + Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ') + ' |';
      return [line(rows[0]), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].map(l => indent + l).join('\n');
    }
    case 'codeBlock': return '```' + (n.attrs.language ?? '') + '\n' + n.children.map(inline).join('') + '\n```';
    case 'embed': return `*[Figure: ${n.attrs.caption ?? 'diagram'} — see the source doc or docs/diagrams/]*`;
    case 'gap': gaps++; return '<!-- export gap: content missing -->';
    case 'comment': return '';
    default: return n.children.map(c => block(c, indent)).filter(Boolean).join('\n\n');
  }
}

const [title, url, out, ...files] = process.argv.slice(2);
const merged = [];
for (const f of files) {
  const raw = readFileSync(f, 'utf8');
  const json = JSON.parse(raw.slice(0, raw.indexOf('\n') === -1 ? undefined : raw.indexOf('\n')));
  const doc = parse(json.data.xml);
  if (doc.attrs.parent) continue; // parent-scoped partial; covered by a full re-fetch
  let last = -1;
  for (const b of doc.children) {
    if (typeof b === 'string' || b.name === 'gap') continue;
    const k = key(b.attrs.id); const i = merged.findIndex(m => m.k === k);
    if (i >= 0) { if (hasGap(merged[i].b) && !hasGap(b)) merged[i].b = b; last = i; }
    else merged.splice(++last, 0, { k, b });
  }
}
const body = merged.map(m => block(m.b)).filter(Boolean).join('\n\n');
const header = `<!-- Exported from Claude Docs "${title}" (${url}) on ${new Date().toISOString().slice(0, 10)} by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->\n\n`;
writeFileSync(out, header + body + '\n');
console.log(`${out}: ${merged.length} blocks, ${body.length} chars, gaps=${gaps}`);
if (gaps) process.exitCode = 2;
