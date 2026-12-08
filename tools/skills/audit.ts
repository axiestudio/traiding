#!/usr/bin/env bun
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SKILLS_ROOT = resolve(process.argv[2] ?? join(REPO_ROOT, ".agents/skills"));
const README_PATH = join(SKILLS_ROOT, "README.md");
const README = existsSync(README_PATH) ? readFileSync(README_PATH, "utf8") : "";

type Finding = { skill: string; problem: string };

const ACTIVATION =
  /\b(use (it )?when(ever)?|use for|use before|load (it )?before|load (it )?when|trigger|when the user (asks|wants|needs)|when asked)\b/i;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function frontmatter(text: string): Record<string, string> | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!block) return null;

  const fields: Record<string, string> = {};
  const lines = block[1].split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[index]);
    if (!match) continue;

    let value = match[2].trim();
    if (/^[|>][-+]?$/.test(value)) {
      const parts: string[] = [];
      while (index + 1 < lines.length && (/^\s+/.test(lines[index + 1]) || lines[index + 1].trim() === "")) {
        const part = lines[(index += 1)].trim();
        if (part) parts.push(part);
      }
      value = parts.join(" ");
    } else {
      value = value.replace(/^["']|["']$/g, "");
    }

    fields[match[1]] = value;
  }

  return fields;
}

const findings: Finding[] = [];
const names = new Map<string, string>();
const folders = readdirSync(SKILLS_ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

for (const folder of folders) {
  const skill = folder;
  const file = join(SKILLS_ROOT, folder, "SKILL.md");

  if (!KEBAB.test(folder)) findings.push({ skill, problem: "folder name is not kebab-case" });
  if (!existsSync(file)) {
    findings.push({ skill, problem: "no SKILL.md at the folder root" });
    continue;
  }

  const text = readFileSync(file, "utf8");
  const fields = frontmatter(text);
  if (!fields) {
    findings.push({ skill, problem: "no YAML frontmatter" });
    continue;
  }

  const name = fields.name ?? "";
  const description = fields.description ?? "";

  if (!name) {
    findings.push({ skill, problem: "frontmatter has no name" });
  } else {
    if (!KEBAB.test(name)) findings.push({ skill, problem: `name "${name}" is not kebab-case` });
    if (name !== folder) {
      findings.push({ skill, problem: `name "${name}" does not match folder "${folder}"` });
    }
    const owner = names.get(name);
    if (owner) findings.push({ skill, problem: `name "${name}" is also used by "${owner}"` });
    else names.set(name, skill);
  }

  const managed = text.includes("TYPEUI_SH_MANAGED_START");
  if (!description) {
    findings.push({ skill, problem: "frontmatter has no description" });
  } else {
    if (description.length < 40) {
      findings.push({ skill, problem: `description is ${description.length} chars; it must say what and when` });
    }
    if (!managed && !ACTIVATION.test(description)) {
      findings.push({ skill, problem: 'description has no activation cue ("Use when …")' });
    }
  }

  if (README && !README.includes(`](${folder}/SKILL.md)`) && !README.includes(`](${folder}/)`)) {
    findings.push({ skill, problem: "not registered in .agents/skills/README.md" });
  }

  for (const link of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = link[1].split("#")[0].split("?")[0];
    if (!target || /^(https?:|mailto:|#)/.test(target) || /[<>*{}]/.test(target)) continue;
    if (!existsSync(resolve(join(SKILLS_ROOT, folder), target))) {
      findings.push({ skill, problem: `relative link does not resolve: ${target}` });
    }
  }
}

if (findings.length > 0) {
  for (const finding of findings) {
    console.error(`  FAIL  ${finding.skill.padEnd(40)} ${finding.problem}`);
  }
  console.error(`\n${folders.length} skills · ${findings.length} finding${findings.length === 1 ? "" : "s"}`);
  process.exit(1);
}

console.log(`${folders.length} skills · 0 findings`);
