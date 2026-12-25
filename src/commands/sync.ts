import * as p from '@clack/prompts';
import pc from 'picocolors';
import { access, readdir } from 'fs/promises';
import { basename, join, resolve } from 'path';
import { homedir } from 'os';
import { loadConfig } from '../config.ts';
import {
  detectInstalledAgents,
  getAgentConfig,
  partitionByGlobalAvailability,
  globalDirMissingHint,
} from '../agents.ts';
import { sanitizeName, syncSkillDirToAgent, type SyncResult } from '../installer.ts';
import type { AgentConfig } from '../types.ts';

export interface SyncOptions {
  agent?: string[];
  from?: string | boolean;
  copy?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  force?: boolean;
  all?: boolean;
}

export interface SourceSkill {
  name: string;
  path: string;
}

async function hasSkillMd(dir: string): Promise<boolean> {
  try {
    await access(join(dir, 'SKILL.md'));
    return true;
  } catch {
    return false;
  }
}

function expandHome(input: string): string {
  if (input === '~') return homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) return join(homedir(), input.slice(2));
  return input;
}

/** 读取源目录中的 candidate skill；支持直接指向单个 skill 目录。 */
export async function collectSourceSkills(root: string): Promise<SourceSkill[]> {
  const rootDir = resolve(root);
  if (await hasSkillMd(rootDir)) {
    return [{ name: basename(rootDir), path: rootDir }];
  }
  const entries = await readdir(rootDir, { withFileTypes: true });
  const skills: SourceSkill[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const dir = join(rootDir, entry.name);
    if (await hasSkillMd(dir)) skills.push({ name: entry.name, path: dir });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

const STATUS_LABEL: Record<string, string> = {
  'would-sync': '将同步',
  synced: '已同步',
  same: '一致跳过',
  conflict: '冲突跳过',
  skipped: '跳过',
  error: '失败',
};

function printResults(results: SyncResult[]): void {
  for (const result of results) {
    for (const target of result.targets) {
      const reason = target.reason ? `（${target.reason}）` : '';
      console.log(
        `  ${STATUS_LABEL[target.status] ?? target.status} ${result.skillName} → ${result.agentDisplayName}: ${target.path} [${target.mode}]${reason}`
      );
    }
  }
}

function printSummary(results: SyncResult[]): void {
  const counts: Record<string, number> = {};
  for (const result of results) {
    for (const target of result.targets) {
      counts[target.status] = (counts[target.status] ?? 0) + 1;
    }
  }
  const summary = Object.entries(counts)
    .map(([status, count]) => `${STATUS_LABEL[status] ?? status} ${count}`)
    .join('，');
  p.log.info(`结果：${summary || '无目标'}`);
}

export async function runSync(args: string[], options: SyncOptions): Promise<void> {
  const config = await loadConfig();
  let sourceRoot: string;
  if (typeof options.from === 'string' && options.from.trim()) {
    sourceRoot = resolve(expandHome(options.from));
  } else if (options.from === true) {
    p.log.error('--from 需要一个目录路径');
    process.exit(1);
  } else {
    sourceRoot = join(homedir(), '.agents', 'skills');
  }

  let allSkills: SourceSkill[];
  try {
    allSkills = await collectSourceSkills(sourceRoot);
  } catch (error) {
    p.log.error(`无法读取源目录 ${sourceRoot}：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  if (allSkills.length === 0) {
    p.log.warn(`源目录没有 skill（SKILL.md）：${sourceRoot}`);
    return;
  }

  let selected: SourceSkill[];
  if (options.all) {
    selected = allSkills;
  } else if (args.length > 0) {
    const wanted = new Set(args.map((name) => sanitizeName(name)));
    selected = allSkills.filter((skill) => wanted.has(sanitizeName(skill.name)));
    const missing = args.filter(
      (name) => !allSkills.some((skill) => sanitizeName(skill.name) === sanitizeName(name))
    );
    if (missing.length > 0) p.log.warn(`源目录中未找到：${missing.join(', ')}`);
    if (selected.length === 0) {
      p.log.error('没有匹配到可同步的 skill');
      process.exit(1);
    }
  } else {
    p.log.info(`候选 skill（${allSkills.length}）：${allSkills.map((skill) => skill.name).join(', ')}`);
    p.log.info('指定 skill 名，或加 --all 同步全部。');
    return;
  }

  let requested: AgentConfig[];
  if (options.agent && options.agent.length > 0) {
    const resolved = options.agent.map((name) => ({ name, config: getAgentConfig(name) }));
    const unknown = resolved.filter((item) => !item.config).map((item) => item.name);
    if (unknown.length > 0) p.log.warn(`未知的 agent（已忽略）：${unknown.join(', ')}`);
    requested = resolved
      .map((item) => item.config)
      .filter((agent): agent is AgentConfig => agent !== undefined);
    if (requested.length === 0) {
      p.log.error('指定的 agent 未找到');
      process.exit(1);
    }
  } else {
    requested = await detectInstalledAgents();
    if (requested.length === 0) {
      const fallback = getAgentConfig('claude-code');
      requested = fallback ? [fallback] : [];
    }
  }

  const { available, dropped } = partitionByGlobalAvailability(requested, true);
  for (const agent of dropped) {
    p.log.warn(`${agent.displayName}：${globalDirMissingHint(agent)}，已跳过`);
  }
  const normalizedSource = resolve(sourceRoot);
  const canonicalAgents = available.filter(
    (agent) => agent.globalSkillsDir !== undefined && resolve(agent.globalSkillsDir) === normalizedSource
  );
  for (const agent of canonicalAgents) {
    p.log.info(`${agent.displayName} 的全局目录就是源目录，跳过`);
  }
  const targets = available.filter((agent) => !canonicalAgents.includes(agent));
  if (targets.length === 0) {
    p.log.warn('没有可同步的目标 agent');
    return;
  }

  const mode: 'symlink' | 'copy' = options.copy
    ? 'copy'
    : config.installMode === 'copy'
      ? 'copy'
      : 'symlink';

  p.log.info(`源：${pc.cyan(normalizedSource)}`);
  p.log.info(`技能（${selected.length}）：${selected.map((skill) => skill.name).join(', ')}`);
  p.log.info(`目标（${targets.length}）：${targets.map((agent) => agent.displayName).join(', ')}`);
  p.log.info(`模式：${mode}${options.dryRun ? ' · dry-run' : ''}`);

  const execute = async (dryRun: boolean): Promise<SyncResult[]> => {
    const results: SyncResult[] = [];
    for (const skill of selected) {
      for (const agent of targets) {
        results.push(
          await syncSkillDirToAgent({
            skillName: skill.name,
            sourceDir: skill.path,
            agent,
            isGlobal: true,
            mode,
            dryRun,
            force: options.force,
            cwd: process.cwd(),
          })
        );
      }
    }
    return results;
  };

  if (options.dryRun) {
    const results = await execute(true);
    printResults(results);
    printSummary(results);
    return;
  }

  if (!options.yes) {
    const plan = await execute(true);
    printResults(plan);
    if (!process.stdin.isTTY) {
      p.log.info('非交互环境：以上为计划，加 --yes 执行。');
      return;
    }
    const confirmed = await p.confirm({ message: '确认执行同步？', initialValue: false });
    if (p.isCancel(confirmed) || !confirmed) {
      p.log.info('已取消');
      return;
    }
  }

  const results = await execute(false);
  printResults(results);
  printSummary(results);
  if (results.some((result) => result.targets.some((target) => target.status === 'error'))) {
    process.exitCode = 1;
  }
}
