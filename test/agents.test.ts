import { describe, it, expect } from 'vitest';
import { join } from 'path';
import { homedir } from 'os';
import {
  agents,
  desktopAppDataBases,
  getAgentConfig,
  getUniversalAgents,
  getNonUniversalAgents,
  partitionByGlobalAvailability,
  globalDirMissingHint,
  selectDshHome,
} from '../src/agents.ts';
import type { AgentConfig } from '../src/types.ts';

describe('agent 注册表', () => {
  it('应包含 codebuddy（回归：曾缺失导致 --agent codebuddy 被静默丢弃）', () => {
    const codebuddy = getAgentConfig('codebuddy');
    expect(codebuddy).toBeDefined();
    expect(codebuddy!.skillsDir).toBe('.codebuddy/skills');
    expect(codebuddy!.globalSkillsDir).toBe(join(homedir(), '.codebuddy/skills'));
  });

  it('应包含 workbuddy，且恒用复制模式', () => {
    const workbuddy = getAgentConfig('workbuddy');
    expect(workbuddy).toBeDefined();
    expect(workbuddy!.globalSkillsDir).toBe(join(homedir(), '.workbuddy/skills'));
    expect(workbuddy!.forceCopy).toBe(true);
  });

  it('应包含 hermes-agent', () => {
    expect(getAgentConfig('hermes-agent')).toBeDefined();
  });

  it('应包含 dsh（DeepexiWorks 桌面端），且恒用复制模式', () => {
    const dsh = getAgentConfig('dsh');
    expect(dsh).toBeDefined();
    expect(dsh!.displayName).toBe('DeepexiWorks');
    // 桌面端「已安装技能」用 lstat 扫描，junction/symlink 会被跳过 → 必须复制
    expect(dsh!.forceCopy).toBe(true);
    expect(dsh!.skillsDir).toBe('.dsh/skills');
    // 全局目标随活跃账号 home 变化；不强行断言具体路径，但存在时必须落在 skills/ 下
    if (dsh!.globalSkillsDir) expect(dsh!.globalSkillsDir.endsWith('skills')).toBe(true);
  });

  it('每个 agent 的 name 唯一', () => {
    const names = agents.map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('每个 agent 都具备必填字段', () => {
    for (const a of agents) {
      expect(a.name).toBeTruthy();
      expect(a.displayName).toBeTruthy();
      expect(a.skillsDir).toBeTruthy();
      expect(typeof a.detectInstalled).toBe('function');
    }
  });

  it('通用 agent 的 skillsDir 均为 .agents/skills', () => {
    for (const a of getUniversalAgents()) {
      expect(a.skillsDir).toBe('.agents/skills');
    }
  });

  it('非通用 agent 的 skillsDir 均不为 .agents/skills', () => {
    for (const a of getNonUniversalAgents()) {
      expect(a.skillsDir).not.toBe('.agents/skills');
    }
  });

  it('非通用 + 所有 skillsDir=.agents/skills 的 agent 应覆盖全部', () => {
    const universalAll = agents.filter((a) => a.skillsDir === '.agents/skills');
    expect(getNonUniversalAgents().length + universalAll.length).toBe(agents.length);
  });

  it('getUniversalAgents 是「通用且未隐藏」的子集', () => {
    for (const a of getUniversalAgents()) {
      expect(a.skillsDir).toBe('.agents/skills');
      expect(a.showInUniversalList).not.toBe(false);
    }
  });
});

describe('全局目录可用性拆分', () => {
  const fake = (name: string, globalSkillsDir?: string): AgentConfig => ({
    name,
    displayName: name,
    skillsDir: `.${name}/skills`,
    globalSkillsDir,
    detectInstalled: async () => true,
  });

  it('全局安装时剔除没有全局目录的 agent（避免回退到 cwd 建脏目录）', () => {
    const { available, dropped } = partitionByGlobalAvailability(
      [fake('ok', '/x/skills'), fake('no-global')],
      true
    );
    expect(available.map((a) => a.name)).toEqual(['ok']);
    expect(dropped.map((a) => a.name)).toEqual(['no-global']);
  });

  it('项目级安装不做剔除', () => {
    const { available, dropped } = partitionByGlobalAvailability([fake('no-global')], false);
    expect(available).toHaveLength(1);
    expect(dropped).toHaveLength(0);
  });

  it('全局目录缺失时的提示可执行（dsh 指回 DeepexiWorks）', () => {
    expect(globalDirMissingHint(fake('dsh'))).toContain('DeepexiWorks');
    expect(globalDirMissingHint(fake('copilot'))).toContain('项目级');
  });
});

describe('桌面端应用数据目录（DeepexiWorks / dsh 探测）', () => {
  const homeDir = '/home/tester';

  it('Windows 优先用 %APPDATA%', () => {
    expect(desktopAppDataBases('win32', homeDir, { APPDATA: 'C:\\Users\\tester\\AppData\\Roaming' })).toEqual([
      'C:\\Users\\tester\\AppData\\Roaming',
    ]);
  });

  it('Windows 缺 %APPDATA% 时回退 ~/AppData/Roaming', () => {
    expect(desktopAppDataBases('win32', homeDir, {})).toEqual([join(homeDir, 'AppData', 'Roaming')]);
  });

  it('macOS 用 ~/Library/Application Support（回归：曾回退到 Windows 路径导致 dsh 静默未检测）', () => {
    // 关键：macOS 上即使存在 APPDATA（某些终端会带），也必须走 App Support
    expect(desktopAppDataBases('darwin', homeDir, { APPDATA: '/tmp/fake' })).toEqual([
      join(homeDir, 'Library', 'Application Support'),
    ]);
  });

  it('macOS 拼出的 dsh home 与桌面端实际布局一致', () => {
    const base = desktopAppDataBases('darwin', '/Users/liusu', {})[0]!;
    expect(join(base, 'com.deepexi.deepexiworks', 'local-workspace', 'dsh', 'skills')).toBe(
      join('/Users/liusu', 'Library', 'Application Support', 'com.deepexi.deepexiworks', 'local-workspace', 'dsh', 'skills')
    );
  });

  it('其它平台优先 XDG_CONFIG_HOME，缺省 ~/.config', () => {
    expect(desktopAppDataBases('linux', homeDir, { XDG_CONFIG_HOME: '/xdg/config' })).toEqual(['/xdg/config']);
    expect(desktopAppDataBases('linux', homeDir, {})).toEqual([join(homeDir, '.config')]);
  });
});

describe('dsh 安装目标选择（selectDshHome）', () => {
  const cand = (
    path: string,
    form: 'local-workspace' | 'accounts' | 'signed-out',
    running = false,
    mtimeMs = 0
  ) => ({ path, form, running, mtimeMs });

  it('local-workspace 优先，即使账号目录正在运行（0.1.26 事故回归）', () => {
    const picked = selectDshHome([
      cand('/app/accounts/abc/dsh', 'accounts', true, 999),
      cand('/app/local-workspace/dsh', 'local-workspace', false, 1),
    ]);
    expect(picked).toBe('/app/local-workspace/dsh');
  });

  it('没有 local-workspace 时回退 accounts，再到 signed-out', () => {
    expect(
      selectDshHome([
        cand('/app/signed-out/dsh', 'signed-out', true, 999),
        cand('/app/accounts/abc/dsh', 'accounts', false, 1),
      ])
    ).toBe('/app/accounts/abc/dsh');

    expect(selectDshHome([cand('/app/signed-out/dsh', 'signed-out')])).toBe('/app/signed-out/dsh');
  });

  it('同形态内正在运行的优先', () => {
    expect(
      selectDshHome([
        cand('/test/local-workspace/dsh', 'local-workspace', false, 999),
        cand('/prod/local-workspace/dsh', 'local-workspace', true, 1),
      ])
    ).toBe('/prod/local-workspace/dsh');
  });

  it('同形态同运行态时取新修改的那个', () => {
    expect(
      selectDshHome([
        cand('/a/local-workspace/dsh', 'local-workspace', false, 1),
        cand('/b/local-workspace/dsh', 'local-workspace', false, 2),
      ])
    ).toBe('/b/local-workspace/dsh');
  });

  it('没有候选时返回 undefined', () => {
    expect(selectDshHome([])).toBeUndefined();
  });
});
