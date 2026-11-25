'use strict';
/**
 * Skills written for the Nodus app: SKILL.md is plain instructions with no frontmatter, and a sibling skill.json holds the
 * name, description and category, plus the Nodus capabilities and tools the skill relies on.
 *
 * Claude Code falls back to the folder name for such a skill, so it still loads. Codex, Gemini and Cursor need
 * frontmatter and skip it. A skill that declares no capabilities and no tools is a pure prompt and would work in any
 * agent once it has frontmatter; one that declares any cannot work outside Nodus.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseFrontmatter } = require('./skill-lint');

const list = (v) => (Array.isArray(v) ? v : []);

/**
 * { name, description, category, needs } for a Nodus package in `dir`, otherwise null: a SKILL.md that already has
 * frontmatter is an agent skill, and a skill.json that is missing, unreadable or without a description cannot make one.
 * `needs` lists what it relies on, such as "nodus:legal" or "tool:search"; empty means a pure prompt.
 */
function readNodusPackage(dir) {
  let text, manifest;
  try {
    text = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'skill.json'), 'utf8'));
  } catch { return null; }
  if (parseFrontmatter(text).fields) return null;
  if (!manifest || typeof manifest !== 'object' || typeof manifest.description !== 'string' || !manifest.description.trim()) return null;
  const tool = (t) => `tool:${typeof t === 'string' ? t : (t && (t.id || t.name)) || 'unnamed'}`;
  return {
    name: typeof manifest.name === 'string' ? manifest.name : String(manifest.id || ''),
    description: manifest.description.trim(),
    category: typeof manifest.category === 'string' ? manifest.category.trim() : '',
    needs: [...list(manifest.capabilities).map(String), ...list(manifest.tools).map(tool)],
  };
}

module.exports = { readNodusPackage };
