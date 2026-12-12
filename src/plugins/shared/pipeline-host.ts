import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegrationLogger } from 'astro';

export interface PipelineHostState {
  siteRoot: string;
  defaultLocale: string;
  locales: Set<string>;
  plugins: Record<string, unknown>;
  promise: Promise<boolean> | null;
}

const SITE_PIPELINES = new Map<string, PipelineHostState>();

function getHostState(siteRoot: string): PipelineHostState {
  const key = path.resolve(siteRoot);
  let state = SITE_PIPELINES.get(key);
  if (!state) {
    state = {
      siteRoot: key,
      defaultLocale: 'en',
      locales: new Set(['en']),
      plugins: {},
      promise: null,
    };
    SITE_PIPELINES.set(key, state);
  }
  return state;
}

export function resolvePipelineBinary(): string | null {
  if (process.env.DOCS_PIPELINE_RS_BIN && fs.existsSync(process.env.DOCS_PIPELINE_RS_BIN)) {
    return process.env.DOCS_PIPELINE_RS_BIN;
  }
  const suffix = `${process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`;
  const candidates = [
    fileURLToPath(new URL(`../assets/bin/docs-pipeline-rs-${suffix}`, import.meta.url)),
    fileURLToPath(new URL(`../../assets/bin/docs-pipeline-rs-${suffix}`, import.meta.url)),
    fileURLToPath(new URL(`../../../assets/bin/docs-pipeline-rs-${suffix}`, import.meta.url)),
    path.resolve(
      process.cwd(),
      `node_modules/@elcoosp/docs-toolkit/dist/assets/bin/docs-pipeline-rs-${suffix}`,
    ),
    path.resolve(process.cwd(), `node_modules/@elcoosp/docs-toolkit/assets/bin/docs-pipeline-rs-${suffix}`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function hasNativePipeline(): boolean {
  return resolvePipelineBinary() !== null;
}

export function registerNativePipelinePlugin(
  siteRoot: string,
  pluginKey: string,
  pluginConfig: unknown,
  locales?: Iterable<string>,
  defaultLocale?: string,
): void {
  const state = getHostState(siteRoot);
  if (defaultLocale && defaultLocale !== 'root') {
    state.defaultLocale = defaultLocale;
    state.locales.add(defaultLocale);
  }
  if (locales) {
    for (const loc of locales) {
      if (loc && loc !== 'root') state.locales.add(loc);
    }
  }
  state.plugins[pluginKey] = pluginConfig;
}

/**
 * Executes the shared Rust pipeline once per build for all registered plugins.
 * Returns `true` if the native pipeline handled execution (either on this call or a sibling plugin's call),
 * or `false` if no native binary is available for the current platform (triggering JS fallback).
 */
function loadMergedI18n(siteRoot: string): Record<string, Record<string, string>> {
  const dicts: Record<string, Record<string, string>> = {};
  for (const dir of [
    fileURLToPath(new URL('../../i18n', import.meta.url)),
    fileURLToPath(new URL('../../../i18n', import.meta.url)),
    path.join(siteRoot, 'src/content/i18n'),
  ]) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue;
      try {
        dicts[file.slice(0, -5)] = {
          ...dicts[file.slice(0, -5)],
          ...JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')),
        };
      } catch {}
    }
  }
  return dicts;
}
function buildConceptTrailI18n(dicts: Record<string, Record<string, string>>, def: string) {
  const fb = dicts[def] ?? dicts.en ?? {};
  const out: Record<string, { label: string; ariaLabel: string }> = {};
  for (const [loc, d] of Object.entries(dicts)) {
    out[loc] = {
      label: d['conceptTrail.label'] ?? fb['conceptTrail.label'] ?? 'Builds on',
      ariaLabel: d['conceptTrail.ariaLabel'] ?? fb['conceptTrail.ariaLabel'] ?? 'Prerequisite concepts',
    };
  }
  return out;
}
function buildSnippetDriftI18n(dicts: Record<string, Record<string, string>>, def: string) {
  const fb = dicts[def] ?? dicts.en ?? {};
  const out: Record<
    string,
    { syntaxError: string; importPhantom: string; versionDrift: string; reportTitle: string }
  > = {};
  for (const [loc, d] of Object.entries(dicts)) {
    out[loc] = {
      syntaxError: d['snippetDrift.syntaxError'] ?? fb['snippetDrift.syntaxError'] ?? '',
      importPhantom: d['snippetDrift.importPhantom'] ?? fb['snippetDrift.importPhantom'] ?? '',
      versionDrift: d['snippetDrift.versionDrift'] ?? fb['snippetDrift.versionDrift'] ?? '',
      reportTitle: d['snippetDrift.reportTitle'] ?? fb['snippetDrift.reportTitle'] ?? '',
    };
  }
  return out;
}
function buildApiDriftI18n(dicts: Record<string, Record<string, string>>, def: string) {
  const fb = dicts[def] ?? dicts.en ?? {};
  const out: Record<string, { phantomWarning: string; reportTitle: string }> = {};
  for (const [loc, d] of Object.entries(dicts)) {
    out[loc] = {
      phantomWarning: d['apiDrift.phantomWarning'] ?? fb['apiDrift.phantomWarning'] ?? '',
      reportTitle: d['apiDrift.reportTitle'] ?? fb['apiDrift.reportTitle'] ?? '',
    };
  }
  return out;
}
function buildSinceBadgesI18n(dicts: Record<string, Record<string, string>>, def: string) {
  const fb = dicts[def] ?? dicts.en ?? {};
  const out: Record<string, { new: string; breaking: string; deprecated: string }> = {};
  for (const [loc, d] of Object.entries(dicts)) {
    out[loc] = {
      new: d['sinceBadges.new'] ?? fb['sinceBadges.new'] ?? 'New in v{version}',
      breaking: d['sinceBadges.breaking'] ?? fb['sinceBadges.breaking'] ?? 'Breaking v{version}',
      deprecated: d['sinceBadges.deprecated'] ?? fb['sinceBadges.deprecated'] ?? 'Deprecated v{version}',
    };
  }
  return out;
}
export async function runNativePipelineOnce(
  siteRoot: string,
  dir: URL | string,
  logger: AstroIntegrationLogger,
): Promise<boolean> {
  const binPath = resolvePipelineBinary();
  if (!binPath) return false;

  const state = getHostState(siteRoot);
  if (state.promise) return state.promise;

  state.promise = (async () => {
    if (Object.keys(state.plugins).length === 0) return true;

    const distDir = typeof dir === 'string' ? dir : fileURLToPath(dir);
    const payload = {
      siteRoot: state.siteRoot,
      distDir,
      defaultLocale: state.defaultLocale,
      locales: Array.from(state.locales),
      i18n: loadMergedI18n(state.siteRoot),
      sinceBadgesI18n: buildSinceBadgesI18n(loadMergedI18n(state.siteRoot), state.defaultLocale),
      conceptTrailI18n: buildConceptTrailI18n(loadMergedI18n(state.siteRoot), state.defaultLocale),
      apiDriftI18n: buildApiDriftI18n(loadMergedI18n(state.siteRoot), state.defaultLocale),
      snippetDriftI18n: buildSnippetDriftI18n(loadMergedI18n(state.siteRoot), state.defaultLocale),
      ...state.plugins,
    };

    const tmpFile = path.join(os.tmpdir(), `docs-pipeline-${process.pid}-${Date.now()}.json`);
    await fs.promises.writeFile(tmpFile, JSON.stringify(payload), 'utf8');

    let stdout = '';
    let stderr = '';
    let exitCode = 0;
    try {
      const res = await execFileAsync(binPath, [tmpFile], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
      stdout = res.stdout;
      stderr = res.stderr;
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string; code?: unknown } | null;
      stdout = e?.stdout ?? '';
      stderr = e?.stderr ?? e?.message ?? '';
      exitCode = typeof e?.code === 'number' ? e.code : 1;
    } finally {
      fs.promises.unlink(tmpFile).catch(() => {});
    }

    let report: {
      elapsedMs: number;
      htmlPages: number;
      mdDocs: number;
      mermaidRendered: number;
      linkPreviewsIndexed: number;
      codeSymbolsIndexed?: number;
      codeSymbolLinks?: number;
      codeSymbolPages?: number;
      sinceBadgesIndexed?: number;
      sinceBadgesInjected?: number;
      sinceBadgesPages?: number;
      conceptTrailPages?: number;
      conceptTrailLinks?: number;
      glossaryIndexed: number;
      glossaryCoveragePct: number;
      glossaryAvgPerPage: string;
      relatedPagesCount: number;
      relatedAvgLinks: string;
      llmsPages: number;
      i18nPairs: number;
      diataxisAudited: number;
      docGraphNodes?: number;
      docGraphEdges?: number;
      docGraphOrphans?: number;
      apiDriftSourceSyms?: number;
      apiDriftCoveragePct?: number;
      apiDriftPhantoms?: number;
      snippetDriftChecked?: number;
      snippetDriftIssues?: number;
      warnings: string[];
      errors: string[];
    };

    try {
      report = JSON.parse((stdout || '').trim());
    } catch {
      throw new Error(`[docs-pipeline-rs] Failed to parse output (exit ${exitCode}):\n${stderr || stdout}`);
    }

    const metrics = [`${report.htmlPages} HTML`, `${report.mdDocs} MD`];
    if (report.mermaidRendered > 0) metrics.push(`${report.mermaidRendered} diagrams`);
    if (report.linkPreviewsIndexed > 0) metrics.push(`${report.linkPreviewsIndexed} previews`);
    if ((report.codeSymbolLinks ?? 0) > 0)
      metrics.push(
        `${report.codeSymbolLinks} code-links (${report.codeSymbolsIndexed} syms, ${report.codeSymbolPages} pages)`,
      );
    if ((report.sinceBadgesInjected ?? 0) > 0)
      metrics.push(`${report.sinceBadgesInjected} since-badges (${report.sinceBadgesPages} pages)`);
    if ((report.conceptTrailLinks ?? 0) > 0)
      metrics.push(`${report.conceptTrailLinks} concept-trail (${report.conceptTrailPages} pages)`);
    if (report.glossaryIndexed > 0) {
      metrics.push(
        `${report.glossaryIndexed} glossary (${report.glossaryCoveragePct}% cov, ${report.glossaryAvgPerPage}/page)`,
      );
    }
    if (report.relatedPagesCount > 0) {
      metrics.push(`${report.relatedPagesCount} related (${report.relatedAvgLinks}/page)`);
    }
    if (report.llmsPages > 0) metrics.push(`${report.llmsPages} llms`);
    if (report.i18nPairs > 0) metrics.push(`${report.i18nPairs} i18n pairs`);
    if (report.diataxisAudited > 0) metrics.push(`${report.diataxisAudited} diataxis`);
    if ((report.docGraphNodes ?? 0) > 0)
      metrics.push(
        `doc-graph (${report.docGraphNodes} nodes, ${report.docGraphEdges} edges, ${report.docGraphOrphans} orphans)`,
      );
    if ((report.apiDriftSourceSyms ?? 0) > 0)
      metrics.push(`api-drift (${report.apiDriftCoveragePct}% cov, ${report.apiDriftPhantoms} phantom)`);
    if ((report.snippetDriftChecked ?? 0) > 0)
      metrics.push(
        `snippet-drift (${report.snippetDriftChecked} blocks, ${report.snippetDriftIssues} issues)`,
      );

    const emitScoped = (level: 'warn' | 'error', msg: string): void => {
      const m = msg.match(/^\[([^\]]+)\]\s*(.*)$/s);
      if (m) {
        (typeof logger.fork === 'function' ? logger.fork(m[1]) : logger)[level](m[2]);
      } else {
        (typeof logger.fork === 'function' ? logger.fork('docs-toolkit') : logger)[level](msg);
      }
    };

    (typeof logger.fork === 'function' ? logger.fork('docs-toolkit') : logger).info(
      `Rust pipeline completed in ${report.elapsedMs}ms (${metrics.join(' · ')})`,
    );

    for (const w of report.warnings) emitScoped('warn', w);
    for (const e of report.errors) emitScoped('error', e);

    if (exitCode !== 0 || report.errors.length > 0) {
      throw new Error(`[docs-pipeline-rs] Build failed with ${report.errors.length || 1} error(s).`);
    }

    return true;
  })();

  return state.promise;
}
