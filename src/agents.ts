import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import type { AgentConfig } from './types.ts';

const home = homedir();
// 与 OpenCode/Amp/Goose 行为对齐：优先 XDG_CONFIG_HOME，否则 ~/.config
const configHome = process.env.XDG_CONFIG_HOME?.trim() || join(home, '.config');
const codexHome = process.env.CODEX_HOME?.trim() || join(home, '.codex');
const claudeHome = process.env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude');
const vibeHome = process.env.VIBE_HOME?.trim() || join(home, '.vibe');
const hermesHome = process.env.HERMES_HOME?.trim() || join(home, '.hermes');
const autohandHome = process.env.AUTOHAND_HOME?.trim() || join(home, '.autohand');
const grokHome = process.env.GROK_HOME?.trim() || join(home, '.grok');
const sarvamHome = process.env.SARVAM_HOME?.trim() || join(home, '.sarvam');
const zedAppDataHome = process.env.APPDATA?.trim();
const zedFlatpakConfigHome = process.env.FLATPAK_XDG_CONFIG_HOME?.trim();

function packageJsonHasDependency(packageJsonPath: string, dependencyName: string): boolean {
  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    return !!(
      packageJson.dependencies?.[dependencyName] || packageJson.devDependencies?.[dependencyName]
    );
  } catch {
    return false;
  }
}

function getOpenClawGlobalSkillsDir(
  homeDir = home,
  pathExists: (path: string) => boolean = existsSync
) {
  if (pathExists(join(homeDir, '.openclaw'))) return join(homeDir, '.openclaw/skills');
  if (pathExists(join(homeDir, '.clawdbot'))) return join(homeDir, '.clawdbot/skills');
  if (pathExists(join(homeDir, '.moltbot'))) return join(homeDir, '.moltbot/skills');
  return join(homeDir, '.openclaw/skills');
}

function isZCodeInstalled(homeDir = home, pathExists: (path: string) => boolean = existsSync) {
  return pathExists(join(homeDir, '.zcode')) || pathExists('/Applications/ZCode.app');
}

function isKimchiInstalled(homeDir = home, pathExists: (path: string) => boolean = existsSync) {
  return pathExists(join(homeDir, '.config', 'kimchi'));
}

function isMiniMaxCodeInstalled(homeDir = home, pathExists: (path: string) => boolean = existsSync) {
  return pathExists(join(homeDir, '.minimax')) || pathExists('/Applications/MiniMax Code.app');
}

function isPositAssistantInstalled(homeDir = home, pathExists: (path: string) => boolean = existsSync) {
  // ~/.positai is the pre-rename config dir, still present on installs
  // that haven't launched a current version yet.
  return pathExists(join(homeDir, '.posit/assistant')) || pathExists(join(homeDir, '.positai'));
}

function mtimeOf(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * 各平台的应用数据根目录，DeepexiWorks 数据目录就在它下面。
 *
 * - Windows：`%APPDATA%`（缺省 `~/AppData/Roaming`）
 * - macOS：`~/Library/Application Support`
 * - 其它（Linux 等）：`$XDG_CONFIG_HOME`（缺省 `~/.config`）
 *
 * 曾经这里写死成 `%APPDATA% || ~/AppData/Roaming`，导致 macOS 上永远返回
 * 不存在的路径、`dsh` 目标被静默判为「未检测到 DeepexiWorks」。
 */
export function desktopAppDataBases(
  platform: NodeJS.Platform = process.platform,
  homeDir: string = home,
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (platform === 'win32') {
    return [env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming')];
  }
  if (platform === 'darwin') {
    return [join(homeDir, 'Library', 'Application Support')];
  }
  return [env.XDG_CONFIG_HOME?.trim() || join(homeDir, '.config')];
}

export type DshHomeCandidate = {
  path: string;
  /** 目录形态：本地工作区 / 登录账号 / 未登录 */
  form: 'local-workspace' | 'accounts' | 'signed-out';
  /** 该 home 下是否有 `.desktop-host.lock`（桌面端正在用它） */
  running: boolean;
  mtimeMs: number;
};

/**
 * 从候选 home 里挑一个安装目标。
 *
 * 排序依据（依次）：形态优先级（local-workspace > accounts > signed-out）→ 是否正在运行
 * → 目录 mtime。
 *
 * 形态优先于 lock 是刻意的：桌面端「技能 → 已安装」读的是 local-workspace，
 * 而运行中的 host 可能把 lock 写在自己的账号目录下；按 lock 优先会把技能装到
 * 应用不读的目录（0.1.26 的真实事故）。
 */
export function selectDshHome(candidates: DshHomeCandidate[]): string | undefined {
  const formRank: Record<DshHomeCandidate['form'], number> = {
    'local-workspace': 3,
    accounts: 2,
    'signed-out': 1,
  };
  const sorted = [...candidates].sort(
    (left, right) =>
      formRank[right.form] - formRank[left.form] ||
      Number(right.running) - Number(left.running) ||
      right.mtimeMs - left.mtimeMs
  );
  return sorted[0]?.path;
}

function dshDataDirs(): string[] {
  return desktopAppDataBases().flatMap((appData) =>
    ['com.deepexi.deepexiworks', 'com.deepexi.deepexiworks.test'].map((name) =>
      join(appData, name)
    )
  );
}

/**
 * 所有需要安装的 DSH home（可能多个）。
 *
 * 正式版与测试版是两个并存的独立产品，各自有 `<应用数据>/<data dir>/local-workspace/dsh`。
 * 只挑一个（例如按「正在运行」挑）会让另一份永远落后；实测两个客户端都开着时，
 * 只有正在跑的那份被更新，正式版就一直是空的。所以这里返回**所有存在的**
 * local-workspace，正式版在前。
 *
 * 一个 local-workspace 都不存在时（只登录过/没进过工作区），回退到单个账号或未登录 home。
 */
export function resolveDshDesktopHomes(): string[] {
  const locals = dshDataDirs()
    .map((dataDir) => join(dataDir, 'local-workspace', 'dsh'))
    .filter((path) => existsSync(path));
  if (locals.length > 0) return locals;

  const candidates: DshHomeCandidate[] = [];
  const consider = (path: string, form: DshHomeCandidate['form']) => {
    if (!existsSync(path)) return;
    candidates.push({
      path,
      form,
      running: existsSync(join(path, '.desktop-host.lock')),
      mtimeMs: mtimeOf(path),
    });
  };

  for (const dataDir of dshDataDirs()) {
    consider(join(dataDir, 'signed-out', 'dsh'), 'signed-out');

    let accounts: string[] = [];
    try {
      accounts = readdirSync(join(dataDir, 'accounts'));
    } catch {
      // 无 accounts 目录：该形态下尚未登录过
    }
    for (const account of accounts) {
      consider(join(dataDir, 'accounts', account, 'dsh'), 'accounts');
    }
  }

  const fallback = selectDshHome(candidates);
  return fallback ? [fallback] : [];
}

/**
 * DeepexiWorks 桌面端（DSH 版）当前活跃的 DSH home。
 *
 * 桌面端的 DSH_HOME 不是 `~/.dsh`，而是按账号/运行形态散落在应用数据目录下的：
 * - `<应用数据>/com.deepexi.deepexiworks[.test]/local-workspace/dsh`  本地工作区
 * - `<应用数据>/com.deepexi.deepexiworks[.test]/accounts/<hash>/dsh`  登录账号
 * - `<应用数据>/com.deepexi.deepexiworks[.test]/signed-out/dsh`       未登录
 * （`.test` 后缀是测试版，与正式版并存；应用数据目录见 desktopAppDataBases。）
 *
 * 选择顺序（按桌面端实际加载技能的目录）：
 * 1. `local-workspace` —— 应用「技能 → 已安装」读的就是这里（手工拷贝即可出现在列表中）。
 * 2. `accounts/<hash>` —— 仅在本地工作区不存在时回退（旧版本/纯登录态）。
 * 3. `signed-out` —— 最后兜底。
 *
 * 同一层里若有多个候选（正式版/测试版并存），用 `.desktop-host.lock`（正在运行的
 * host 留下的唯一直接证据）优先，其次比目录 mtime。
 *
 * 注意：该结果按进程计算一次（CLI 是短生命周期进程）。桌面端切换账号后新 home
 * 是空的，需要重新执行一次安装。
 */
function resolveDshDesktopHome(): string | undefined {
  const dataDirs = desktopAppDataBases().flatMap((appData) =>
    ['com.deepexi.deepexiworks', 'com.deepexi.deepexiworks.test'].map((name) =>
      join(appData, name)
    )
  );

  const candidates: DshHomeCandidate[] = [];
  const consider = (path: string, form: DshHomeCandidate['form']) => {
    if (!existsSync(path)) return;
    candidates.push({
      path,
      form,
      running: existsSync(join(path, '.desktop-host.lock')),
      mtimeMs: mtimeOf(path),
    });
  };

  for (const dataDir of dataDirs) {
    consider(join(dataDir, 'local-workspace', 'dsh'), 'local-workspace');
    consider(join(dataDir, 'signed-out', 'dsh'), 'signed-out');

    let accounts: string[] = [];
    try {
      accounts = readdirSync(join(dataDir, 'accounts'));
    } catch {
      // 无 accounts 目录：该形态下尚未登录过
    }
    for (const account of accounts) {
      consider(join(dataDir, 'accounts', account, 'dsh'), 'accounts');
    }
  }

  return selectDshHome(candidates);
}

const dshDesktopHomes = resolveDshDesktopHomes();
const dshDesktopHome = dshDesktopHomes[0];

/**
 * Agent 注册表 — 全量对齐上游 vercel-labs/skills（80+ agent），并保留 cn 特有项。
 *
 * 条目区由 `scripts/sync-agents.ts` 从上游 `src/agents.ts`（raw）重新生成；
 * cn 特有项（workbuddy、copilot、forceCopy）在生成器中显式保留。
 *
 * 字段说明：
 * - skillsDir: 项目级 skills 目录（相对 cwd）。`.agents/skills` 表示通用 agent。
 * - globalSkillsDir: 全局 skills 目录。通用 agent 若为 `~/.agents/skills` 则无需 symlink。
 * - showInUniversalList: 是否属于「通用 agent 集合」（默认 true）。
 * - showInUniversalPrompt: 是否在交互提示的锁定区显示（默认 true）。
 * - forceCopy: 无视全局 symlink/copy 模式，恒用复制。
 */
export const agents: AgentConfig[] = [
  // >>> GENERATED AGENTS START (scripts/sync-agents.ts) >>>
  {
    name: 'aider-desk',
    displayName: 'AiderDesk',
    skillsDir: '.aider-desk/skills',
    globalSkillsDir: join(home, '.aider-desk/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.aider-desk'));
    },
  },
  {
    name: 'amp',
    displayName: 'Amp',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(configHome, 'agents/skills'),
    detectInstalled: async () => {
      return existsSync(join(configHome, 'amp'));
    },
  },
  {
    name: 'antigravity',
    displayName: 'Antigravity',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.gemini/antigravity/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(join(home, '.gemini/antigravity'));
    },
  },
  {
    name: 'antigravity-cli',
    displayName: 'Antigravity CLI',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.gemini/antigravity-cli/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(join(home, '.gemini/antigravity-cli'));
    },
  },
  {
    name: 'astrbot',
    displayName: 'AstrBot',
    skillsDir: 'data/skills',
    globalSkillsDir: join(home, '.astrbot/data/skills'),
    detectInstalled: async () => {
      return existsSync(join(process.cwd(), 'data/skills')) || existsSync(join(home, '.astrbot'));
    },
  },
  {
    name: 'autohand-code',
    displayName: 'Autohand Code CLI',
    skillsDir: '.autohand/skills',
    globalSkillsDir: join(autohandHome, 'skills'),
    detectInstalled: async () => {
      return existsSync(autohandHome);
    },
  },
  {
    name: 'augment',
    displayName: 'Augment',
    skillsDir: '.augment/skills',
    globalSkillsDir: join(home, '.augment/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.augment'));
    },
  },
  {
    name: 'bob',
    displayName: 'IBM Bob',
    skillsDir: '.bob/skills',
    globalSkillsDir: join(home, '.bob/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.bob'));
    },
  },
  {
    name: 'claude-code',
    displayName: 'Claude Code',
    skillsDir: '.claude/skills',
    globalSkillsDir: join(claudeHome, 'skills'),
    // Preserve the established project-install behavior from #1138 and #1607.
    createProjectSkillsDirByDefault: true,
    detectInstalled: async () => {
      return existsSync(claudeHome);
    },
  },
  {
    name: 'openclaw',
    displayName: 'OpenClaw',
    skillsDir: 'skills',
    globalSkillsDir: getOpenClawGlobalSkillsDir(),
    detectInstalled: async () => {
      return (
        existsSync(join(home, '.openclaw')) ||
        existsSync(join(home, '.clawdbot')) ||
        existsSync(join(home, '.moltbot'))
      );
    },
  },
  {
    name: 'cline',
    displayName: 'Cline',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents', 'skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.cline'));
    },
  },
  {
    name: 'codearts-agent',
    displayName: 'CodeArts Agent',
    skillsDir: '.codeartsdoer/skills',
    globalSkillsDir: join(home, '.codeartsdoer/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.codeartsdoer'));
    },
  },
  {
    name: 'codebuddy',
    displayName: 'CodeBuddy',
    skillsDir: '.codebuddy/skills',
    globalSkillsDir: join(home, '.codebuddy/skills'),
    detectInstalled: async () => {
      return existsSync(join(process.cwd(), '.codebuddy')) || existsSync(join(home, '.codebuddy'));
    },
  },
  {
    name: 'codemaker',
    displayName: 'Codemaker',
    skillsDir: '.codemaker/skills',
    globalSkillsDir: join(home, '.codemaker/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.codemaker'));
    },
  },
  {
    name: 'codestudio',
    displayName: 'Code Studio',
    skillsDir: '.codestudio/skills',
    globalSkillsDir: join(home, '.codestudio/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.codestudio'));
    },
  },
  {
    name: 'codex',
    displayName: 'Codex',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents', 'skills'),
    detectInstalled: async () => {
      return existsSync(codexHome) || existsSync('/etc/codex');
    },
  },
  {
    name: 'command-code',
    displayName: 'Command Code',
    skillsDir: '.commandcode/skills',
    globalSkillsDir: join(home, '.commandcode/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.commandcode'));
    },
  },
  {
    name: 'continue',
    displayName: 'Continue',
    skillsDir: '.continue/skills',
    globalSkillsDir: join(home, '.continue/skills'),
    detectInstalled: async () => {
      return existsSync(join(process.cwd(), '.continue')) || existsSync(join(home, '.continue'));
    },
  },
  {
    name: 'cortex',
    displayName: 'Cortex Code',
    skillsDir: '.cortex/skills',
    globalSkillsDir: join(home, '.snowflake/cortex/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.snowflake/cortex'));
    },
  },
  {
    name: 'crush',
    displayName: 'Crush',
    skillsDir: '.crush/skills',
    globalSkillsDir: join(home, '.config/crush/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.config/crush'));
    },
  },
  {
    name: 'cursor',
    displayName: 'Cursor',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.cursor/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.cursor'));
    },
  },
  {
    name: 'deepagents',
    displayName: 'Deep Agents',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.deepagents/agent/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(join(home, '.deepagents'));
    },
  },
  {
    name: 'devin',
    displayName: 'Devin for Terminal',
    skillsDir: '.devin/skills',
    globalSkillsDir: join(configHome, 'devin/skills'),
    detectInstalled: async () => {
      return existsSync(join(configHome, 'devin'));
    },
  },
  {
    name: 'dexto',
    displayName: 'Dexto',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(join(home, '.dexto'));
    },
  },
  {
    name: 'droid',
    displayName: 'Droid',
    // Droid reads .agents/skills and ~/.agents/skills as compatibility
    // locations, so installing there avoids defining the same skill twice.
    // globalSkillsDir stays on ~/.factory/skills so `remove` still cleans up
    // skills placed there by earlier versions.
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.factory/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.factory'));
    },
  },
  {
    name: 'eve',
    displayName: 'Eve',
    skillsDir: 'agent/skills',
    globalSkillsDir: undefined,
    detectInstalled: async () => {
      const cwd = process.cwd();
      return (
        existsSync(join(cwd, 'agent')) && packageJsonHasDependency(join(cwd, 'package.json'), 'eve')
      );
    },
  },
  {
    name: 'firebender',
    displayName: 'Firebender',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.firebender/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(join(home, '.firebender'));
    },
  },
  {
    name: 'forgecode',
    displayName: 'ForgeCode',
    skillsDir: '.forge/skills',
    globalSkillsDir: join(home, '.forge/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.forge'));
    },
  },
  {
    name: 'fx',
    displayName: 'fx',
    // fx discovers these shared roots natively alongside its own .fx/skills roots.
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.fx'));
    },
  },
  {
    name: 'gemini-cli',
    displayName: 'Gemini CLI',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.gemini/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.gemini'));
    },
  },
  {
    name: 'github-copilot',
    displayName: 'GitHub Copilot',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.copilot/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.copilot'));
    },
  },
  {
    name: 'goose',
    displayName: 'Goose',
    skillsDir: '.goose/skills',
    globalSkillsDir: join(configHome, 'goose/skills'),
    detectInstalled: async () => {
      return existsSync(join(configHome, 'goose'));
    },
  },
  {
    name: 'grok',
    displayName: 'Grok Build',
    skillsDir: '.grok/skills',
    globalSkillsDir: join(grokHome, 'skills'),
    detectInstalled: async () => {
      return existsSync(grokHome);
    },
  },
  {
    name: 'hermes-agent',
    displayName: 'Hermes Agent',
    skillsDir: '.hermes/skills',
    globalSkillsDir: join(hermesHome, 'skills'),
    detectInstalled: async () => {
      return existsSync(hermesHome);
    },
  },
  {
    name: 'inference-sh',
    displayName: 'inference.sh',
    skillsDir: '.inferencesh/skills',
    globalSkillsDir: join(home, '.inferencesh/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.inferencesh'));
    },
  },
  {
    name: 'jazz',
    displayName: 'Jazz',
    skillsDir: '.jazz/skills',
    globalSkillsDir: join(home, '.jazz/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.jazz')) || existsSync(join(process.cwd(), '.jazz'));
    },
  },
  {
    name: 'junie',
    displayName: 'Junie',
    skillsDir: '.junie/skills',
    globalSkillsDir: join(home, '.junie/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.junie'));
    },
  },
  {
    name: 'iflow-cli',
    displayName: 'iFlow CLI',
    skillsDir: '.iflow/skills',
    globalSkillsDir: join(home, '.iflow/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.iflow'));
    },
  },
  {
    name: 'kilo',
    displayName: 'Kilo Code',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.kilo/skills'),
    detectInstalled: async () => {
      // `.kilocode` is the legacy config directory, kept here so existing
      // installs are still detected.
      return existsSync(join(home, '.kilo')) || existsSync(join(home, '.kilocode'));
    },
  },
  {
    name: 'kimchi',
    displayName: 'Kimchi',
    skillsDir: '.kimchi/skills',
    globalSkillsDir: join(home, '.config', 'kimchi', 'harness', 'skills'),
    detectInstalled: async () => {
      return isKimchiInstalled();
    },
  },
  {
    name: 'kimi-code-cli',
    displayName: 'Kimi Code CLI',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.kimi-code')) || existsSync(join(home, '.kimi'));
    },
  },
  {
    name: 'kiro-cli',
    displayName: 'Kiro CLI',
    skillsDir: '.kiro/skills',
    globalSkillsDir: join(home, '.kiro/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.kiro'));
    },
  },
  {
    name: 'kode',
    displayName: 'Kode',
    skillsDir: '.kode/skills',
    globalSkillsDir: join(home, '.kode/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.kode'));
    },
  },
  {
    name: 'lingma',
    displayName: 'Lingma',
    skillsDir: '.lingma/skills',
    globalSkillsDir: join(home, '.lingma/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.lingma'));
    },
  },
  {
    name: 'loaf',
    displayName: 'Loaf',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(join(home, '.loaf'));
    },
  },
  {
    name: 'mcpjam',
    displayName: 'MCPJam',
    skillsDir: '.mcpjam/skills',
    globalSkillsDir: join(home, '.mcpjam/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.mcpjam'));
    },
  },
  {
    name: 'minimax-code',
    displayName: 'MiniMax Code',
    skillsDir: '.minimax/skills',
    globalSkillsDir: join(home, '.minimax/skills'),
    detectInstalled: async () => {
      return isMiniMaxCodeInstalled();
    },
  },
  {
    name: 'mistral-vibe',
    displayName: 'Mistral Vibe',
    skillsDir: '.vibe/skills',
    globalSkillsDir: join(vibeHome, 'skills'),
    detectInstalled: async () => {
      return existsSync(vibeHome);
    },
  },
  {
    name: 'moxby',
    displayName: 'Moxby',
    skillsDir: '.moxby/skills',
    globalSkillsDir: join(home, '.moxby/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.moxby'));
    },
  },
  {
    name: 'mux',
    displayName: 'Mux',
    skillsDir: '.mux/skills',
    globalSkillsDir: join(home, '.mux/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.mux'));
    },
  },
  {
    name: 'opencode',
    displayName: 'OpenCode',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(configHome, 'opencode/skills'),
    detectInstalled: async () => {
      return existsSync(join(configHome, 'opencode'));
    },
  },
  {
    name: 'openhands',
    displayName: 'OpenHands',
    skillsDir: '.openhands/skills',
    globalSkillsDir: join(home, '.openhands/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.openhands'));
    },
  },
  {
    name: 'ona',
    displayName: 'Ona',
    skillsDir: '.ona/skills',
    globalSkillsDir: join(home, '.ona/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.ona'));
    },
  },
  {
    name: 'pi',
    displayName: 'Pi',
    // Pi natively reads the Agent Skills locations: `.agents/skills/` from the working
    // directory up through its ancestors, and `~/.agents/skills/` globally.
    // See https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/skills.md
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.pi/agent'));
    },
  },
  {
    name: 'posit-assistant',
    displayName: 'Posit Assistant',
    skillsDir: '.posit/assistant/skills',
    globalSkillsDir: join(home, '.posit/assistant/skills'),
    detectInstalled: async () => {
      return isPositAssistantInstalled();
    },
  },
  {
    name: 'qoder',
    displayName: 'Qoder',
    skillsDir: '.qoder/skills',
    globalSkillsDir: join(home, '.qoder/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.qoder'));
    },
  },
  {
    name: 'qoder-cn',
    displayName: 'Qoder CN',
    skillsDir: '.qoder/skills',
    globalSkillsDir: join(home, '.qoder-cn/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.qoder-cn'));
    },
  },
  {
    name: 'qwen-code',
    displayName: 'Qwen Code',
    skillsDir: '.qwen/skills',
    globalSkillsDir: join(home, '.qwen/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.qwen'));
    },
  },
  {
    name: 'replit',
    displayName: 'Replit',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(configHome, 'agents/skills'),
    showInUniversalList: false,
    detectInstalled: async () => {
      return existsSync(join(process.cwd(), '.replit'));
    },
  },
  {
    name: 'reasonix',
    displayName: 'Reasonix',
    skillsDir: '.reasonix/skills',
    globalSkillsDir: join(home, '.reasonix/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.reasonix'));
    },
  },
  {
    name: 'rovodev',
    displayName: 'Rovo Dev',
    skillsDir: '.rovodev/skills',
    globalSkillsDir: join(home, '.rovodev/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.rovodev'));
    },
  },
  {
    name: 'roo',
    displayName: 'Roo Code',
    skillsDir: '.roo/skills',
    globalSkillsDir: join(home, '.roo/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.roo'));
    },
  },
  {
    name: 'sarvam-code',
    displayName: 'Sarvam Code',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return existsSync(sarvamHome);
    },
  },
  {
    name: 'tabnine-cli',
    displayName: 'Tabnine CLI',
    skillsDir: '.tabnine/agent/skills',
    globalSkillsDir: join(home, '.tabnine/agent/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.tabnine'));
    },
  },
  {
    name: 'terramind',
    displayName: 'Terramind',
    skillsDir: '.terramind/skills',
    globalSkillsDir: join(home, '.terramind/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.terramind'));
    },
  },
  {
    name: 'tinycloud',
    displayName: 'Tinycloud',
    skillsDir: '.tinycloud/skills',
    globalSkillsDir: join(home, '.tinycloud/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.tinycloud'));
    },
  },
  {
    name: 'trae',
    displayName: 'Trae',
    skillsDir: '.trae/skills',
    globalSkillsDir: join(home, '.trae/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.trae'));
    },
  },
  {
    name: 'trae-cn',
    displayName: 'Trae CN',
    skillsDir: '.trae/skills',
    globalSkillsDir: join(home, '.trae-cn/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.trae-cn'));
    },
  },
  {
    name: 'warp',
    displayName: 'Warp',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.warp'));
    },
  },
  {
    name: 'windsurf',
    displayName: 'Windsurf',
    skillsDir: '.windsurf/skills',
    globalSkillsDir: join(home, '.codeium/windsurf/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.codeium/windsurf'));
    },
  },
  {
    name: 'zed',
    displayName: 'Zed',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(home, '.agents/skills'),
    detectInstalled: async () => {
      // Per Zed's config_dir() in crates/paths/src/paths.rs.
      return (
        existsSync(join(configHome, 'zed')) ||
        (!!zedAppDataHome && existsSync(join(zedAppDataHome, 'Zed'))) ||
        (!!zedFlatpakConfigHome && existsSync(join(zedFlatpakConfigHome, 'zed')))
      );
    },
  },
  {
    name: 'zcode',
    displayName: 'ZCode',
    skillsDir: '.zcode/skills',
    globalSkillsDir: join(home, '.zcode/skills'),
    detectInstalled: async () => {
      return isZCodeInstalled();
    },
  },
  {
    name: 'zencoder',
    displayName: 'Zencoder',
    skillsDir: '.zencoder/skills',
    globalSkillsDir: join(home, '.zencoder/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.zencoder'));
    },
  },
  {
    name: 'zenflow',
    displayName: 'Zenflow',
    skillsDir: '.zencoder/skills',
    globalSkillsDir: join(home, '.zencoder/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.zencoder'));
    },
  },
  {
    name: 'neovate',
    displayName: 'Neovate',
    skillsDir: '.neovate/skills',
    globalSkillsDir: join(home, '.neovate/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.neovate'));
    },
  },
  {
    name: 'pochi',
    displayName: 'Pochi',
    skillsDir: '.pochi/skills',
    globalSkillsDir: join(home, '.pochi/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.pochi'));
    },
  },
  {
    name: 'promptscript',
    displayName: 'PromptScript',
    skillsDir: '.agents/skills',
    globalSkillsDir: undefined,
    showInUniversalPrompt: false,
    detectInstalled: async () => {
      return (
        existsSync(join(process.cwd(), '.promptscript')) ||
        existsSync(join(process.cwd(), 'promptscript.yaml'))
      );
    },
  },
  {
    name: 'adal',
    displayName: 'AdaL',
    skillsDir: '.adal/skills',
    globalSkillsDir: join(home, '.adal/skills'),
    detectInstalled: async () => {
      return existsSync(join(home, '.adal'));
    },
  },
  {
    name: 'universal',
    displayName: 'Universal',
    skillsDir: '.agents/skills',
    globalSkillsDir: join(configHome, 'agents/skills'),
    showInUniversalList: false,
    detectInstalled: async () => false,
  },
  // <<< GENERATED AGENTS END <<<

  // ── cn 特有项（上游没有，sync-agents 生成时保留） ──
  // WorkBuddy 只扫全局目录 ~/.workbuddy/skills，无项目级；symlink 支持未知，恒用复制。
  { name: 'workbuddy', displayName: 'WorkBuddy', skillsDir: '.workbuddy/skills', globalSkillsDir: join(home, '.workbuddy/skills'), forceCopy: true, detectInstalled: async () => existsSync(join(process.cwd(), '.workbuddy')) || existsSync(join(home, '.workbuddy')) },
  // DeepexiWorks 桌面端（DSH 版）：只认活跃账号 home 下的 skills/，且该目录必须是**真目录**
  // （dsh-deepworks-skills 用 lstat 扫描，junction/symlink 会被静默跳过），故恒用复制、
  // 且只写 agent 目录、不落 ~/.agents/skills —— 省掉一份副本。
  // DeepexiWorks 桌面端（DSH 版）：写到各版本自己的 local-workspace/dsh/skills。
  // 该目录必须是**真目录**（dsh-deepworks-skills 用 lstat 扫描，junction/symlink 会被静默跳过），
  // 故恒用复制、不落 ~/.agents/skills。正式版与测试版并存时两份都写（见 resolveDshDesktopHomes）。
  {
    name: 'dsh',
    displayName: 'DeepexiWorks',
    skillsDir: '.dsh/skills',
    globalSkillsDir: dshDesktopHome ? join(dshDesktopHome, 'skills') : undefined,
    extraGlobalSkillsDirs: dshDesktopHomes.slice(1).map((homeDir) => join(homeDir, 'skills')),
    forceCopy: true,
    detectInstalled: async () => dshDesktopHome !== undefined,
  },
  // GitHub Copilot (Workspace)：项目级 .github/skills，与通用 agent github-copilot 不同。
  { name: 'copilot', displayName: 'GitHub Copilot (Workspace)', skillsDir: '.github/skills', globalSkillsDir: undefined, detectInstalled: async () => existsSync(join(process.cwd(), '.github')) },
];

/** 获取通用 agent（skillsDir 为 .agents/skills，且未显式排除） */
export function getUniversalAgents(): AgentConfig[] {
  return agents.filter((a) => a.skillsDir === '.agents/skills' && a.showInUniversalList !== false);
}

/** 获取交互提示锁定区可见的通用 agent */
export function getVisibleUniversalAgents(): AgentConfig[] {
  return agents.filter(
    (a) => a.skillsDir === '.agents/skills' && a.showInUniversalList !== false && a.showInUniversalPrompt !== false
  );
}

/** 获取非通用 agent */
export function getNonUniversalAgents(): AgentConfig[] {
  return agents.filter((a) => a.skillsDir !== '.agents/skills');
}

/** 检测当前项目中已安装的 agent */
export async function detectInstalledAgents(): Promise<AgentConfig[]> {
  const results = await Promise.all(
    agents.map(async (agent) => ({
      agent,
      installed: await agent.detectInstalled(),
    }))
  );
  return results.filter((r) => r.installed).map((r) => r.agent);
}

/** 根据名称获取 agent 配置 */
export function getAgentConfig(name: string): AgentConfig | undefined {
  return agents.find((a) => a.name === name);
}

/**
 * 全局安装时按「全局目录是否可用」拆分 agent 列表。
 *
 * 显式 `--agent <name>` 不会走 `detectInstalled`，所以没有全局目录的 agent（例如本机
 * 未安装 DeepexiWorks 时的 `dsh`，或只有项目级的 `copilot`）会一路传到 installer，
 * 在那里回退成 `<cwd>/<skillsDir>`，静默在当前目录造出一个脏目录。
 *
 * 这里提前把它们摘出来，交由调用方告警并跳过——「目标不存在」不等于「安装失败」。
 * 项目级安装不做剔除：`.dsh/skills`、`.github/skills` 本来就是合法的项目级落点。
 */
export function partitionByGlobalAvailability(
  list: AgentConfig[],
  isGlobal: boolean
): { available: AgentConfig[]; dropped: AgentConfig[] } {
  if (!isGlobal) return { available: list, dropped: [] };
  return {
    available: list.filter((a) => a.globalSkillsDir !== undefined),
    dropped: list.filter((a) => a.globalSkillsDir === undefined),
  };
}

/** 全局目录缺失时的补充提示（按 agent 给出可执行的下一步） */
export function globalDirMissingHint(agent: AgentConfig): string {
  if (agent.name === 'dsh') {
    return '未检测到 DeepexiWorks（装好桌面端并启动一次后重跑即可）';
  }
  return `${agent.displayName} 没有全局 skills 目录（该 agent 只支持项目级安装）`;
}
