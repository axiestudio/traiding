import ts from "typescript";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, basename, dirname, extname } from "node:path";

type Range = { pos: number; end: number };
type Change = {
  file: string;
  handler: string;
  before: string;
  after: string;
  ranges: Range[];
  preserved: number;
  removedLines: number;
};

const ROOT = process.cwd();
const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", ".next", ".turbo", ".wrangler", ".cache",
  "tmp", ".tmp", "temp", "home", "debug", ".shot", "tmp-verify", "coverage",
  "storybook-static", ".astro", ".vite", "__pycache__", ".obsidian",
]);
const SKIP_PATHS = new Set([
  "package/ui",
  "package/stealth-ui",
  "package/agent-ui",
  ".agents",
  "apps/drizzle-studio/drizzle",
  "tools/code-integrity/vendor",
  "package/branding/fonts",
  "apps/web/public/app",
  "apps/web/public/business",
  "apps/web/public/model-viewer",
]);

const TS_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const JSON_EXT = new Set([".json", ".jsonc"]);
const DOTFILES = new Set([".gitignore", ".dockerignore", "_headers", "_redirects"]);

const PRESERVED =
  /^(?:\/\/\/\s*<reference|\/\/\s*@ts-(?:check|nocheck|ignore|expect-error)|\/\/\s*eslint-(?:disable|enable)|\/\*\s*eslint-(?:disable|enable)|\/\/\s*biome-ignore|\/\*\s*biome-ignore|\/\*\s*@__PURE__|\/\*#\s*__PURE__|\/\/#\s*sourceMappingURL=|\/\/\s*prettier-ignore|\/\/\s*@vite-ignore|\/\/\s*(?:@vitest-environment|@jest-environment|\$Flow)|\/\*\s*(?:istanbul ignore|c8 ignore|@jsx))/;

const LICENSE =
  /(@license|SPDX-License-Identifier|Copyright\s|Licensed under|Apache License|MIT License|BSD-3-Clause|GNU General Public License)/;

const TYPE_DOC =
  /@(?:type|param|returns?|typedef|template|satisfies|enum|extends|implements|constructor|callback|prop|property)\b/;

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (file.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (file.endsWith(".json") || file.endsWith(".jsonc")) return ts.ScriptKind.JSON;
  if (file.endsWith(".js") || file.endsWith(".mjs") || file.endsWith(".cjs")) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function tsParse(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
}

function tsCommentsFrom(sf: ts.SourceFile, text: string): ts.CommentRange[] {
  const seen = new Map<string, ts.CommentRange>();
  const add = (r: ts.CommentRange) => seen.set(`${r.pos}:${r.end}`, r);
  const visit = (n: ts.Node) => {
    for (const r of ts.getLeadingCommentRanges(text, n.getFullStart()) ?? []) add(r);
    const kids = n.getChildren(sf);
    if (kids.length === 0) {
      for (const r of ts.getTrailingCommentRanges(text, n.getEnd()) ?? []) add(r);
      return;
    }
    for (const k of kids) visit(k);
  };
  visit(sf);
  for (const r of ts.getLeadingCommentRanges(text, sf.endOfFileToken.getFullStart()) ?? []) add(r);
  return [...seen.values()].sort((a, b) => a.pos - b.pos);
}

function tsComments(text: string, file: string): ts.CommentRange[] {
  return tsCommentsFrom(tsParse(text, file), text);
}

function isPreservedComment(text: string, r: Range, jsFamily = false): boolean {
  if (r.pos === 0 && text.startsWith("#!")) return true;
  const value = text.slice(r.pos, r.end).trim();
  if (jsFamily && value.startsWith("/**") && TYPE_DOC.test(value)) return true;
  return PRESERVED.test(value);
}

function isLicenseHeader(text: string, r: Range, index: number): boolean {
  if (index > 2) return false;
  return LICENSE.test(text.slice(r.pos, r.end));
}

function merge(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of [...ranges].sort((a, b) => a.pos - b.pos || b.end - a.end)) {
    const last = out[out.length - 1];
    if (last && r.pos <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

function expand(text: string, ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of ranges) {
    const lineStart = text.lastIndexOf("\n", r.pos - 1) + 1;
    const nl = text.indexOf("\n", r.end);
    const lineEnd = nl === -1 ? text.length : nl;
    const prefix = text.slice(lineStart, r.pos);
    const suffix = text.slice(r.end, lineEnd);
    let pos = r.pos;
    let end = r.end;
    if (/^[ \t]*$/.test(prefix) && /^[ \t\r]*$/.test(suffix)) {
      pos = lineStart;
      end = nl === -1 ? text.length : nl + 1;
    } else {
      if (/^[ \t\r]*$/.test(suffix)) end = lineEnd;
      while (pos > lineStart && (text[pos - 1] === " " || text[pos - 1] === "\t")) pos--;
    }
    out.push({ pos, end });
  }
  return merge(out);
}

function apply(text: string, ranges: Range[]): string {
  let out = text;
  for (const r of [...ranges].reverse()) {
    if (!Number.isFinite(r.pos) || !Number.isFinite(r.end)) {
      throw new Error(`invalid range ${JSON.stringify(r)}`);
    }
    const before = out.slice(0, r.pos);
    const after = out.slice(r.end);
    const wholeLine =
      (r.pos === 0 || text[r.pos - 1] === "\n") &&
      (r.end === text.length || text[r.end - 1] === "\n");
    let replacement = "";
    if (!wholeLine) {
      const prev = r.pos > 0 ? text[r.pos - 1] : "";
      const next = r.end < text.length ? text[r.end] : "";
      if (prev && next && !/\s/.test(prev) && !/\s/.test(next)) replacement = " ";
    }
    out = before + replacement + after;
  }
  return out;
}

function cleanup(original: string, out: string): string {
  const bom = original.startsWith("\uFEFF");
  let body = bom ? out.slice(1) : out;
  body = body.replace(/^(?:[ \t]*\r?\n)+/, "");
  const finalNewline = /\r?\n$/.test(original);
  const crlf = /\r\n/.test(original);
  body = body.replace(/(?:\r?\n)+$/, "");
  if (finalNewline) body += crlf ? "\r\n" : "\n";
  return (bom ? "\uFEFF" : "") + body;
}

function tsDeletions(text: string, file: string, sf: ts.SourceFile): { ranges: Range[]; preserved: number } {
  const comments = tsCommentsFrom(sf, text);
  const jsFamily = /\.(?:js|jsx|mjs|cjs)$/.test(file);
  const ranges: Range[] = [];
  let preserved = 0;
  const license: ts.CommentRange[] = [];
  comments.forEach((c, i) => {
    if (isPreservedComment(text, c, jsFamily) || isLicenseHeader(text, c, i)) {
      preserved++;
      license.push(c);
      return;
    }
    ranges.push({ pos: c.pos, end: c.end });
  });
  const walk = (n: ts.Node) => {
    if (ts.isJsxExpression(n) && n.expression === undefined) {
      const start = n.getStart(sf);
      const end = n.getEnd();
      const inside = comments.filter((c) => c.pos >= start + 1 && c.end <= end - 1);
      let rest = text.slice(start + 1, end - 1);
      for (const c of [...inside].sort((a, b) => b.pos - a.pos)) {
        rest = rest.slice(0, c.pos - (start + 1)) + rest.slice(c.end - (start + 1));
      }
      const holdsPreserved = inside.some(
        (c) => isPreservedComment(text, c, jsFamily) || license.includes(c),
      );
      if (rest.trim().length === 0 && !holdsPreserved) ranges.push({ pos: start, end });
    }
    for (const k of n.getChildren(sf)) walk(k);
  };
  walk(sf);
  return { ranges: merge(ranges), preserved };
}

function tsSignatureFrom(sf: ts.SourceFile, text: string): string[] {
  const sig: string[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isJsxExpression(n) && n.expression === undefined) return;
    if (n.kind === ts.SyntaxKind.JsxText) return;
    if (n.kind === ts.SyntaxKind.EndOfFileToken) return;
    if (ts.isJSDoc(n)) return;
    const kids = n.getChildren(sf);
    if (kids.length === 0) {
      if (n.kind >= ts.SyntaxKind.FirstToken && n.kind <= ts.SyntaxKind.LastToken) {
        sig.push(`${n.kind}:${JSON.stringify(text.slice(n.getStart(sf), n.getEnd()))}`);
      }
      return;
    }
    for (const k of kids) walk(k);
  };
  walk(sf);
  return sig;
}

function tsSignature(text: string, file: string): string[] {
  return tsSignatureFrom(tsParse(text, file), text);
}

function cssRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let i = 0;
  const skipString = (at: number) => {
    const quote = text[at];
    let j = at + 1;
    while (j < text.length) {
      if (text[j] === "\\") { j += 2; continue; }
      if (text[j] === quote) return j + 1;
      if (text[j] === "\n") return j;
      j++;
    }
    return j;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      if (close === -1) break;
      ranges.push({ pos: i, end: close + 2 });
      i = close + 2;
      continue;
    }
    if (c === '"' || c === "'") { i = skipString(i); continue; }
    if ((c === "u" || c === "U") && /^url\(/i.test(text.slice(i, i + 4))) {
      let j = i + 4;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '"' || text[j] === "'") j = skipString(j);
      else { while (j < text.length && text[j] !== ")") j += text[j] === "\\" ? 2 : 1; }
      while (j < text.length && text[j] !== ")") j += text[j] === "\\" ? 2 : 1;
      i = Math.min(j + 1, text.length);
      continue;
    }
    if (c === "\\") { i += 2; continue; }
    i++;
  }
  return ranges;
}

function pyRanges(file: string): Range[] {
  const out = Bun.spawnSync(["python3", join(ROOT, "tools/comments/strip_py.py"), file], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (out.exitCode !== 0) {
    throw new Error(`python helper failed for ${file}: ${out.stderr.toString()}`);
  }
  const parsed = JSON.parse(out.stdout.toString()) as { ranges: [number, number][] };
  return parsed.ranges.map(([pos, end]) => ({ pos, end }));
}

function htmlRanges(text: string, file: string): Range[] {
  const ranges: Range[] = [];
  let i = 0;
  const lower = text.toLowerCase();
  while (i < text.length) {
    if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      if (close === -1) break;
      ranges.push({ pos: i, end: close + 3 });
      i = close + 3;
      continue;
    }
    if (text.startsWith("<script", i) && /[\s>]/.test(text[i + 7] ?? "")) {
      const gt = text.indexOf(">", i);
      if (gt === -1) break;
      if (text.slice(i, gt).trimEnd().endsWith("/")) { i = gt + 1; continue; }
      const close = lower.indexOf("</script", gt + 1);
      if (close === -1) break;
      const inner = text.slice(gt + 1, close);
      const sub = tsComments(inner, file + ".js");
      for (const r of sub) {
        if (!isPreservedComment(inner, r, true) && !isLicenseHeader(inner, r, -1)) {
          ranges.push({ pos: gt + 1 + r.pos, end: gt + 1 + r.end });
        }
      }
      i = close + 8;
      continue;
    }
    if (text.startsWith("<style", i) && /[\s>]/.test(text[i + 6] ?? "")) {
      const gt = text.indexOf(">", i);
      if (gt === -1) break;
      if (text.slice(i, gt).trimEnd().endsWith("/")) { i = gt + 1; continue; }
      const close = lower.indexOf("</style", gt + 1);
      if (close === -1) break;
      const inner = text.slice(gt + 1, close);
      for (const r of cssRanges(inner)) ranges.push({ pos: gt + 1 + r.pos, end: gt + 1 + r.end });
      i = close + 7;
      continue;
    }
    i++;
  }
  return merge(ranges);
}

function astroRanges(text: string, file: string): Range[] {
  const ranges: Range[] = [];
  let i = 0;
  const fm = /^\uFEFF?---[ \t]*\r?\n/.exec(text);
  if (fm) {
    const start = fm[0].length;
    const close = text.indexOf("\n---", start);
    if (close !== -1) {
      const body = text.slice(start, close);
      for (const r of tsComments(body, file + ".ts")) {
        if (!isPreservedComment(body, r) && !isLicenseHeader(body, r, -1)) {
          ranges.push({ pos: start + r.pos, end: start + r.end });
        }
      }
      i = close + 4;
    }
  }
  const lower = text.toLowerCase();
  while (i < text.length) {
    if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      if (close === -1) break;
      ranges.push({ pos: i, end: close + 3 });
      i = close + 3;
      continue;
    }
    if (text[i] === "{" && /^\{\s*\/\*/.test(text.slice(i, i + 32))) {
      const open = text.indexOf("/*", i);
      const close = text.indexOf("*/", open + 2);
      if (close === -1) break;
      const endBrace = text.indexOf("}", close + 2);
      if (endBrace === -1) break;
      const between = text.slice(close + 2, endBrace);
      if (/^[ \t\r\n]*$/.test(between)) {
        ranges.push({ pos: i, end: endBrace + 1 });
        i = endBrace + 1;
        continue;
      }
    }
    if (text.startsWith("<script", i) && /[\s>]/.test(text[i + 7] ?? "")) {
      const gt = text.indexOf(">", i);
      if (gt === -1) break;
      if (text.slice(i, gt).trimEnd().endsWith("/")) { i = gt + 1; continue; }
      const close = lower.indexOf("</script", gt + 1);
      if (close === -1) break;
      const inner = text.slice(gt + 1, close);
      for (const r of tsComments(inner, file + ".ts")) {
        if (!isPreservedComment(inner, r, true)) ranges.push({ pos: gt + 1 + r.pos, end: gt + 1 + r.end });
      }
      i = close + 8;
      continue;
    }
    if (text.startsWith("<style", i) && /[\s>]/.test(text[i + 6] ?? "")) {
      const gt = text.indexOf(">", i);
      if (gt === -1) break;
      if (text.slice(i, gt).trimEnd().endsWith("/")) { i = gt + 1; continue; }
      const close = lower.indexOf("</style", gt + 1);
      if (close === -1) break;
      const inner = text.slice(gt + 1, close);
      for (const r of cssRanges(inner)) ranges.push({ pos: gt + 1 + r.pos, end: gt + 1 + r.end });
      i = close + 7;
      continue;
    }
    i++;
  }
  return merge(ranges);
}

function kotlinRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let i = 0;
  const skipString = (at: number) => {
    if (text.startsWith('"""', at)) {
      let j = at + 3;
      while (j < text.length && !text.startsWith('"""', j)) j++;
      return j + 3;
    }
    let j = at + 1;
    while (j < text.length) {
      if (text[j] === "\\") { j += 2; continue; }
      if (text[j] === '"') return j + 1;
      if (text[j] === "\n") return j;
      j++;
    }
    return j;
  };
  while (i < text.length) {
    if (text[i] === "/" && text[i + 1] === "/") {
      let j = text.indexOf("\n", i);
      if (j === -1) j = text.length;
      ranges.push({ pos: i, end: j });
      i = j;
      continue;
    }
    if (text[i] === "/" && text[i + 1] === "*") {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        if (text[j] === "/" && text[j + 1] === "*") { depth++; j += 2; continue; }
        if (text[j] === "*" && text[j + 1] === "/") { depth--; j += 2; continue; }
        j++;
      }
      ranges.push({ pos: i, end: j });
      i = j;
      continue;
    }
    if (text[i] === '"') { i = skipString(i); continue; }
    if (text[i] === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== "'") j += text[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    i++;
  }
  return ranges;
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function walk(dir: string, out: string[]) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".gitignore" && entry.name !== ".dockerignore") continue;
    const full = join(dir, entry.name);
    const rel = relative(ROOT, full);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (SKIP_PATHS.has(rel)) continue;
      walk(full, out);
      continue;
    }
    if (SKIP_PATHS.has(rel)) continue;
    out.push(rel);
  }
}

function handlerFor(rel: string): string | null {
  const base = basename(rel);
  const ext = extname(rel);
  if (base === ".env" || base.startsWith(".env.")) return null;
  if (base.endsWith(".lock") || base === "bun.lock" || base === "skills-lock.json") return null;
  if (ext === ".md" || ext === ".mdx" || ext === ".sql" || ext === ".svg" || ext === ".xml") return null;
  if (DOTFILES.has(base)) return "dotfile";
  if (TS_EXT.has(ext)) return "ts";
  if (JSON_EXT.has(ext)) return "jsonc";
  if (ext === ".css") return "css";
  if (ext === ".html" || ext === ".htm") return "html";
  if (ext === ".astro") return "astro";
  if (ext === ".kt" || ext === ".kts") return "kotlin";
  if (ext === ".py") return "python";
  if (ext === ".sh") return "shell";
  return null;
}

function shellRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let offset = 0;
  let heredoc: string | null = null;
  for (const line of text.split(/(?<=\n)/)) {
    const bare = line.replace(/\r?\n$/, "");
    if (heredoc) {
      if (bare.trim() === heredoc) heredoc = null;
    } else {
      const open = /<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?/.exec(bare);
      if (open) heredoc = open[1];
      if (/^[ \t]*#/.test(line) && !/^#!/.test(line)) {
        ranges.push({ pos: offset, end: offset + line.length });
      }
    }
    offset += line.length;
  }
  return ranges;
}

function dotfileRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let offset = 0;
  for (const line of text.split(/(?<=\n)/)) {
    if (/^[ \t]*#/.test(line)) ranges.push({ pos: offset, end: offset + line.length });
    offset += line.length;
  }
  return ranges;
}

function processFile(rel: string, handler: string): Change | null {
  const full = join(ROOT, rel);
  const size = statSync(full).size;
  if (size > 4_000_000) return null;
  let text = readFileSync(full, "utf8");
  const bom = text.startsWith("\uFEFF");
  let work = bom ? text.slice(1) : text;
  let ranges: Range[] = [];
  let preserved = 0;

  if (handler === "ts") {
    const sf = tsParse(work, rel);
    const d = tsDeletions(work, rel, sf);
    ranges = d.ranges;
    preserved = d.preserved;
    const stripped = cleanup(work, apply(work, expand(work, ranges)));
    if (tsSignatureFrom(sf, work).join("|") !== tsSignature(stripped, rel).join("|")) {
      throw new Error(`token mismatch: ${rel}`);
    }
  } else if (handler === "jsonc") {
    try {
      JSON.parse(work);
      return null;
    } catch {
      const jsonFile = rel.endsWith(".jsonc") ? rel : rel + ".jsonc";
      const sf = tsParse(work, jsonFile);
      const d = tsDeletions(work, jsonFile, sf);
      ranges = d.ranges;
      preserved = d.preserved;
      const stripped = cleanup(work, apply(work, expand(work, ranges)));
      JSON.parse(stripped);
      if (tsSignatureFrom(sf, work).join("|") !== tsSignature(stripped, jsonFile).join("|")) {
        throw new Error(`token mismatch: ${rel}`);
      }
    }
  } else if (handler === "css") {
    ranges = cssRanges(work);
  } else if (handler === "html") {
    ranges = htmlRanges(work, rel);
  } else if (handler === "astro") {
    ranges = astroRanges(work, rel);
  } else if (handler === "kotlin") {
    ranges = kotlinRanges(work);
  } else if (handler === "python") {
    const t0 = Date.now();
    if (process.env.DEBUG_PY) console.error(`  py start ${rel}`);
    ranges = pyRanges(full);
    if (process.env.DEBUG_PY) console.error(`  py ranges ${ranges.length}`);
    const t1 = Date.now();
    const original = work;
    const expanded = expand(work, ranges);
    if (process.env.DEBUG_PY) console.error(`  py expanded ${expanded.length}`);
    const stripped = cleanup(work, apply(work, expanded));
    if (process.env.DEBUG_PY) console.error(`  py applied`);
    const t2 = Date.now();
    const probe = join(ROOT, "tmp/comments/py-check.py");
    mkdirSync(dirname(probe), { recursive: true });
    if (process.env.DEBUG_PY) console.error(`  py probe write ${stripped.length}`);
    writeFileSync(probe, stripped);
    if (process.env.DEBUG_PY) console.error(`  py probe written`);
    const syntax = Bun.spawnSync(["python3", "-c", "compile(open('tmp/comments/py-check.py').read(), 'x', 'exec')"], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (process.env.DEBUG_PY) console.error(`  py probe done ${syntax.exitCode}`);
    if (process.env.DEBUG_PY) console.error(`  py ${rel} ranges=${t1 - t0}ms apply=${t2 - t1}ms compile=${Date.now() - t2}ms`);
    if (syntax.exitCode !== 0) throw new Error(`python still invalid after strip: ${rel}`);
    if (stripped === original) return null;
  } else if (handler === "shell") {
    ranges = shellRanges(work);
  } else if (handler === "dotfile") {
    ranges = dotfileRanges(work);
  } else {
    return null;
  }

  if (ranges.length === 0) return null;
  const expanded = handler === "dotfile" ? merge(ranges) : expand(work, ranges);
  if (expanded.length === 0) return null;
  let stripped = apply(work, expanded);
  stripped = cleanup(work, stripped);
  if (bom) stripped = "\uFEFF" + stripped;
  if (stripped === text) return null;
  if (stripped.length >= text.length) throw new Error(`not shorter after strip: ${rel}`);

  const removedLines = stripped.split("\n").length - text.split("\n").length;
  return {
    file: rel,
    handler,
    before: text,
    after: stripped,
    ranges: expanded,
    preserved,
    removedLines: Math.abs(removedLines),
  };
}

function summarise(changes: Change[]) {
  const byHandler = new Map<string, { files: number; ranges: number; bytes: number; preserved: number }>();
  let bytes = 0;
  let ranges = 0;
  let preserved = 0;
  for (const c of changes) {
    const row = byHandler.get(c.handler) ?? { files: 0, ranges: 0, bytes: 0, preserved: 0 };
    row.files++;
    row.ranges += c.ranges.length;
    row.bytes += c.before.length - c.after.length;
    row.preserved += c.preserved;
    byHandler.set(c.handler, row);
    bytes += c.before.length - c.after.length;
    ranges += c.ranges.length;
    preserved += c.preserved;
  }
  console.log(`${"handler".padEnd(10)} ${"files".padStart(6)} ${"ranges".padStart(7)} ${"bytes".padStart(9)} ${"preserved".padStart(9)}`);
  for (const [name, row] of [...byHandler].sort((a, b) => b[1].files - a[1].files)) {
    console.log(`${name.padEnd(10)} ${String(row.files).padStart(6)} ${String(row.ranges).padStart(7)} ${String(row.bytes).padStart(9)} ${String(row.preserved).padStart(9)}`);
  }
  console.log(`${"TOTAL".padEnd(10)} ${String(changes.length).padStart(6)} ${String(ranges).padStart(7)} ${String(bytes).padStart(9)} ${String(preserved).padStart(9)}`);
}

const args = process.argv.slice(2);
const write = args.includes("--write");
const check = args.includes("--check");
const warn = args.includes("--warn");
const restoreArg = args.find((a) => a.startsWith("--restore="));
const onlyArg = args.find((a) => a.startsWith("--only="));
const only = onlyArg ? new Set(onlyArg.slice(7).split(",").map((s) => s.trim())) : null;
const fileFilter = args.find((a) => a.startsWith("--file="))?.slice(7) ?? null;
const sample = Number(args.find((a) => a.startsWith("--sample="))?.slice(9) ?? "0");
const preview = args.find((a) => a.startsWith("--preview="))?.slice(10) ?? null;

if (restoreArg) {
  const dir = restoreArg.slice(10);
  const archive = join(ROOT, dir, "files.tar.gz");
  if (!existsSync(archive)) throw new Error(`no backup at ${archive}`);
  const run = Bun.spawnSync(["tar", "-xzf", archive, "-C", ROOT], { cwd: ROOT });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  console.log(`restored from ${dir}`);
  process.exit(0);
}

const files: string[] = [];
walk(ROOT, files);

const changes: Change[] = [];
const errors: { file: string; error: string }[] = [];
const queue = files.sort().filter((rel) => {
  const handler = handlerFor(rel);
  if (!handler) return false;
  if (only && !only.has(handler)) return false;
  return !fileFilter || rel.includes(fileFilter);
});
const started = Date.now();
let processed = 0;
if (process.env.DEBUG_STRIP) console.error(`walked=${files.length} queue=${queue.length}`);
const slow = Number(args.find((a) => a.startsWith("--slow="))?.slice(7) ?? "1500");
for (const rel of queue) {
  const handler = handlerFor(rel) as string;
  if (process.env.DEBUG_STRIP) console.error(`processing ${rel} (${handler})`);
  const t0 = Date.now();
  try {
    const change = processFile(rel, handler);
    if (change) changes.push(change);
  } catch (error) {
    errors.push({ file: rel, error: error instanceof Error ? error.message : String(error) });
  }
  const took = Date.now() - t0;
  if (took > slow) console.error(`  slow ${took}ms ${rel}`);
  processed++;
  if (processed % 100 === 0 || processed === queue.length) {
    console.error(`  ${processed}/${queue.length} ${Date.now() - started}ms`);
  }
}

console.log(`scanned ${files.length} files; ${changes.length} contain strippable comments`);
summarise(changes);
if (errors.length) {
  console.error(`\nERRORS (${errors.length}) — nothing was written:`);
  for (const e of errors.slice(0, 40)) console.error(`  ${e.file}: ${e.error}`);
  process.exit(2);
}
if (sample > 0) {
  console.log("\nfirst changed files:");
  for (const c of changes.slice(0, sample)) console.log(`  ${c.file} (${c.handler}, ${c.ranges.length})`);
}

if (preview) {
  const wanted = preview === "all" ? null : preview.split(",");
  for (const change of changes) {
    if (wanted && !wanted.some((w) => change.file.includes(w))) continue;
    const target = join(ROOT, "tmp/comments/preview", change.file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, change.after);
  }
  console.log(`\npreviews written under tmp/comments/preview for ${preview}`);
  process.exit(0);
}

if (warn) {
  if (changes.length) console.error(`\nwarning: ${changes.length} files carry comments (not failing)`);
  else console.log("\nclean");
  process.exit(0);
}

if (check) {
  if (changes.length) {
    console.error(`\n${changes.length} files still carry comments`);
    process.exit(1);
  }
  console.log("\nclean");
  process.exit(0);
}

if (!write) {
  console.log("\ndry run — pass --write to apply");
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupDir = join(ROOT, "tmp/comments", `run-${stamp}`);
mkdirSync(backupDir, { recursive: true });
const list = join(backupDir, "files.txt");
writeFileSync(list, changes.map((c) => c.file).join("\n") + "\n");
const tar = Bun.spawnSync(["tar", "-czf", join(backupDir, "files.tar.gz"), "-T", list], { cwd: ROOT });
if (tar.exitCode !== 0) throw new Error(tar.stderr.toString());

for (const change of changes) {
  const full = join(ROOT, change.file);
  const mode = statSync(full).mode;
  const tmp = join(dirname(full), `.${basename(full)}.strip-tmp`);
  writeFileSync(tmp, change.after);
  chmodSync(tmp, mode);
  renameSync(tmp, full);
}

writeFileSync(
  join(backupDir, "manifest.json"),
  JSON.stringify({
    stamp,
    files: changes.map((c) => ({
      file: c.file,
      handler: c.handler,
      beforeSha: hash(c.before),
      afterSha: hash(c.after),
      ranges: c.ranges.length,
      preserved: c.preserved,
    })),
  }, null, 2) + "\n",
);

console.log(`\nwrote ${changes.length} files; backup at ${relative(ROOT, backupDir)}`);
