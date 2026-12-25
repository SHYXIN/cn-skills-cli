import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, lstat, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { syncSkillDirToAgent } from '../src/installer.ts';
import { collectSourceSkills } from '../src/commands/sync.ts';
import type { AgentConfig } from '../src/types.ts';

function makeAgent(name: string, globalDir: string, extra: Partial<AgentConfig> = {}): AgentConfig {
  return {
    name,
    displayName: name,
    skillsDir: `.${name}/skills`,
    globalSkillsDir: globalDir,
    detectInstalled: async () => true,
    ...extra,
  };
}

describe('syncSkillDirToAgent', () => {
  let root: string;
  let source: string;
  let targetRoot: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cn-skills-sync-'));
    source = join(root, 'source', 'demo-skill');
    targetRoot = join(root, 'agents', 'demo');
    await mkdir(join(source, 'assets'), { recursive: true });
    await mkdir(targetRoot, { recursive: true });
    await writeFile(join(source, 'SKILL.md'), '---\nname: demo-skill\ndescription: demo\n---\n');
    await writeFile(join(source, 'assets', 'data.txt'), 'original');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('dry-run 只给计划，不写入目标', async () => {
    const agent = makeAgent('demo', targetRoot);
    const result = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'copy',
      dryRun: true,
    });
    expect(result.targets).toHaveLength(1);
    expect(result.targets[0].status).toBe('would-sync');
    expect(result.targets[0].mode).toBe('copy');
    expect(existsSync(join(targetRoot, 'demo-skill'))).toBe(false);
  });

  it('copy 模式复制内容，重复执行幂等跳过', async () => {
    const agent = makeAgent('demo', targetRoot);
    const first = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'copy',
    });
    expect(first.targets[0].status).toBe('synced');
    const target = join(targetRoot, 'demo-skill');
    expect(await readFile(join(target, 'assets', 'data.txt'), 'utf-8')).toBe('original');

    const second = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'copy',
    });
    expect(second.targets[0].status).toBe('same');
  });

  it('默认跳过冲突，--force 才覆盖', async () => {
    const agent = makeAgent('demo', targetRoot);
    const target = join(targetRoot, 'demo-skill');
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'SKILL.md'), 'old');

    const conflict = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'copy',
    });
    expect(conflict.targets[0].status).toBe('conflict');
    expect(await readFile(join(target, 'SKILL.md'), 'utf-8')).toBe('old');

    const forced = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'copy',
      force: true,
    });
    expect(forced.targets[0].status).toBe('synced');
    expect(await readFile(join(target, 'SKILL.md'), 'utf-8')).toContain('name: demo-skill');
  });

  it('forceCopy agent（workbuddy/dsh 语义）即使 symlink 模式也复制', async () => {
    const agent = makeAgent('workbuddy', targetRoot, { forceCopy: true });
    const result = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'symlink',
    });
    expect(result.targets[0].status).toBe('synced');
    expect(result.targets[0].mode).toBe('copy');
    const target = join(targetRoot, 'demo-skill');
    expect((await lstat(target)).isSymbolicLink()).toBe(false);
    expect(await readFile(join(target, 'SKILL.md'), 'utf-8')).toContain('name: demo-skill');
  });

  it('同时写入 extraGlobalSkillsDirs（DSH 多版本并存）', async () => {
    const extra = join(root, 'agents', 'demo-extra');
    await mkdir(extra, { recursive: true });
    const agent = makeAgent('dsh', targetRoot, {
      forceCopy: true,
      extraGlobalSkillsDirs: [extra],
    });
    const result = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'copy',
    });
    expect(result.targets).toHaveLength(2);
    expect(result.targets.every((t) => t.status === 'synced')).toBe(true);
    expect(existsSync(join(extra, 'demo-skill', 'SKILL.md'))).toBe(true);
  });

  it('symlink 模式可用时创建链接，不可用时回退复制且目标可读', async () => {
    const agent = makeAgent('demo', targetRoot);
    const result = await syncSkillDirToAgent({
      skillName: 'demo-skill',
      sourceDir: source,
      agent,
      isGlobal: true,
      mode: 'symlink',
    });
    expect(result.targets[0].status).toBe('synced');
    expect(await readFile(join(targetRoot, 'demo-skill', 'SKILL.md'), 'utf-8')).toContain('name: demo-skill');
  });
});

describe('collectSourceSkills', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cn-skills-source-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('扫描技能目录并跳过非技能目录', async () => {
    await mkdir(join(root, 'b-skill'), { recursive: true });
    await mkdir(join(root, 'a-skill'), { recursive: true });
    await mkdir(join(root, 'not-a-skill'), { recursive: true });
    await writeFile(join(root, 'b-skill', 'SKILL.md'), 'b');
    await writeFile(join(root, 'a-skill', 'SKILL.md'), 'a');
    const skills = await collectSourceSkills(root);
    expect(skills.map((s) => s.name)).toEqual(['a-skill', 'b-skill']);
  });

  it('支持直接指向单个 skill 目录', async () => {
    await writeFile(join(root, 'SKILL.md'), 'single');
    const skills = await collectSourceSkills(root);
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe(root.split(/[\\/]/).pop());
  });
});
