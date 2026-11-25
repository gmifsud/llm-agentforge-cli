'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { failure } = require('../domain/errors');
const { validateKept } = require('../domain/kept');

/**
 * Environment-specific defaults are resolved here, in one place, and passed in.
 * Use cases never read os.homedir() or process.env themselves, so tests can
 * point everything at a temp directory.
 */
function createPaths({ homedir, platform = process.platform, scriptDir }) {
  if (!homedir) throw new Error('createPaths: homedir is required');
  const agentforgeDir = path.join(homedir, '.agentforge');
  return Object.freeze({
    platform,
    homedir,
    scriptDir,
    agentforgeDir,
    reposJson: path.join(agentforgeDir, 'repos.json'),
    configJson: path.join(agentforgeDir, 'config.json'),
    reposCache: path.join(agentforgeDir, 'repos'),
    mergedSkills: path.join(agentforgeDir, 'merged-skills'),
    viewsDir: path.join(agentforgeDir, 'views'),
    setAsideDir: path.join(agentforgeDir, 'set-aside'),
    tidiedDir: path.join(agentforgeDir, 'tidied'),
    adaptedDir: path.join(agentforgeDir, 'adapted'),
    keptDir: path.join(agentforgeDir, 'kept'),
    templatesDir: scriptDir ? path.join(scriptDir, 'templates') : undefined,
    // The same on every machine, and inside agentforge's own folder. A real vault is configured, not guessed.
    defaultVaultRoot: path.join(agentforgeDir, 'vault'),
  });
}

// ─── repos.json (source registry) ────────────────────────────────────────────

const EMPTY_REGISTRY = () => ({ repositories: [] });

function loadRegistry(paths) {
  if (!fs.existsSync(paths.reposJson)) return EMPTY_REGISTRY();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(paths.reposJson, 'utf8'));
  } catch (e) {
    // Fail closed: a corrupt registry must never be silently replaced by an empty one.
    throw failure('CONFIG_CORRUPT', `${paths.reposJson} is not valid JSON (${e.message}). Fix or move it; refusing to continue.`);
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.repositories)) {
    throw failure('CONFIG_INVALID', `${paths.reposJson} must be an object with a "repositories" array`);
  }
  for (const r of parsed.repositories) {
    if (!r || typeof r.name !== 'string' || typeof r.url_or_path !== 'string' || !['git', 'local'].includes(r.type)) {
      throw failure('CONFIG_INVALID', `${paths.reposJson}: malformed repository entry ${JSON.stringify(r)}`);
    }
  }
  return parsed;
}

function saveRegistry(paths, registry) {
  fs.mkdirSync(paths.agentforgeDir, { recursive: true });
  atomicWrite(paths.reposJson, JSON.stringify(registry, null, 2) + '\n');
}

// ─── config.json (optional machine settings) ─────────────────────────────────

function loadConfig(paths) {
  if (!fs.existsSync(paths.configJson)) return {};
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(paths.configJson, 'utf8'));
  } catch (e) {
    throw failure('CONFIG_CORRUPT', `${paths.configJson} is not valid JSON (${e.message})`);
  }
  if (!parsed || typeof parsed !== 'object') return {};
  if (parsed.kept !== undefined) validateKept(parsed.kept, paths.configJson);
  return parsed;
}

function atomicWrite(file, content) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

// ─── vault / deploy root resolution ──────────────────────────────────────────

/** Where a deploy root came from. The values are printed and asserted, so they are fixed. */
const DEPLOY_ORIGIN = Object.freeze({ CLI: 'cli', ENV: 'env', CONFIG: 'config', MERGED_VIEW: 'merged-view', DEFAULT: 'default' });

/** How many sources are registered; a missing registry is none, a corrupt one refuses (as repo sync does). */
function registeredSources(paths) {
  return fs.existsSync(paths.reposJson) ? loadRegistry(paths).repositories.length : 0;
}

/**
 * Root that init/link deploy from. Precedence:
 *   1. --vault
 *   2. ~/.agentforge/merged-skills, when it is built and at least one source is registered. A vault set by
 *      AGENTFORGE_VAULT_ROOT or config.json vaultRoot is then the primary source for "repo sync", not what projects
 *      are wired to: wiring the vault alone would leave out every registered source's skills.
 *   3. AGENTFORGE_VAULT_ROOT
 *   4. config.json vaultRoot
 *   5. ~/.agentforge/merged-skills — only if a registry exists behind it (an empty one)
 *   6. ~/.agentforge/vault, with a warning that no vault is configured
 * Returns { root, origin, supersedes, warnings[] }. `supersedes` is 'env' or 'config' when step 2 took over from a vault
 * that either one named, otherwise null. A corrupt registry throws unless --vault is given.
 */
function resolveDeployRoot({ cliVault, env = {}, paths, config = {} }) {
  const warnings = [];
  if (cliVault) return { root: path.resolve(cliVault), origin: DEPLOY_ORIGIN.CLI, supersedes: null, warnings };
  const sources = registeredSources(paths);
  const viewBuilt = fs.existsSync(paths.mergedSkills);
  if (sources > 0 && viewBuilt) {
    const named = env.AGENTFORGE_VAULT_ROOT ? DEPLOY_ORIGIN.ENV : config.vaultRoot ? DEPLOY_ORIGIN.CONFIG : null;
    return { root: paths.mergedSkills, origin: DEPLOY_ORIGIN.MERGED_VIEW, supersedes: named, warnings };
  }
  if (sources > 0) warnings.push(`${sources} source${sources === 1 ? ' is' : 's are'} registered but the library is not built, so projects get the vault alone. Run "agentforge repo sync" first.`);
  if (env.AGENTFORGE_VAULT_ROOT) return { root: env.AGENTFORGE_VAULT_ROOT, origin: DEPLOY_ORIGIN.ENV, supersedes: null, warnings };
  if (config.vaultRoot) return { root: config.vaultRoot, origin: DEPLOY_ORIGIN.CONFIG, supersedes: null, warnings };
  if (viewBuilt) {
    if (fs.existsSync(paths.reposJson)) return { root: paths.mergedSkills, origin: DEPLOY_ORIGIN.MERGED_VIEW, supersedes: null, warnings };
    warnings.push(`ignoring ${paths.mergedSkills}: no ${path.basename(paths.reposJson)} behind it (orphaned view). Run "agentforge repo sync" or delete it.`);
  }
  warnings.push(`no vault configured; using ${paths.defaultVaultRoot}. Set --vault, AGENTFORGE_VAULT_ROOT or "vaultRoot" in ${paths.configJson}.`);
  return { root: paths.defaultVaultRoot, origin: DEPLOY_ORIGIN.DEFAULT, supersedes: null, warnings };
}

/**
 * Primary source for "repo sync" (the personal vault). Never the merged view.
 */
function resolvePrimarySource({ cliVault, env = {}, paths, config = {} }) {
  const root = cliVault ? path.resolve(cliVault) : env.AGENTFORGE_VAULT_ROOT || config.vaultRoot || paths.defaultVaultRoot;
  if (path.resolve(root).toLowerCase() === path.resolve(paths.mergedSkills).toLowerCase()) {
    throw failure('VIEW_AS_SOURCE', `${root} is the merged view, not a source; pass the real vault with --vault`);
  }
  const inViews = path.relative(path.resolve(paths.viewsDir), path.resolve(root));
  if (!inViews.startsWith('..') && !path.isAbsolute(inViews)) {
    throw failure('VIEW_AS_SOURCE', `${root} is a set, not a source; pass the real vault with --vault`);
  }
  return root;
}

module.exports = {
  createPaths,
  loadRegistry,
  saveRegistry,
  loadConfig,
  atomicWrite,
  resolveDeployRoot,
  resolvePrimarySource,
  registeredSources,
  DEPLOY_ORIGIN,
};
