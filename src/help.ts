/**
 * CLI 帮助文本：顶层只做入口，细节按命令分发。
 */

export function getRootHelp(version: string): string {
  return `cn-skills v${version}
中国优化的 AI Agent Skills 安装工具

用法：cn-skills <command> [options]

命令：
  add <source>     安装 skill（Gitee / GitHub / GitLab / 本地路径）
  sync [skill...]  把已有 skill 同步到其他 agent（--all / --from / --agent）
  update [名称...] 重新拉取并更新已安装 skills
  find [关键词]    搜索 skills
  list             列出已安装 skills
  remove <name>    移除 skill
  config           查看/初始化配置

帮助：cn-skills help <command>（如 help add、help sync）
`.replace(/\n$/, '');
}

export function getCommandHelp(command: string): string | undefined {
  switch (command) {
    case 'add':
    case 'install':
      return `cn-skills add <source> [options]

安装 skill 到本地 agent（支持 Gitee / GitHub / GitLab / 本地路径）。

选项：
  --agent <name>        指定 agent，可逗号分隔或空格分隔（默认自动检测）
  --skill <name...>     只安装源仓库里指定名称的 skill
  --global              全局安装（~/.agents/skills）
  --copy                复制模式（默认 symlink；workbuddy/dsh 恒复制）
  --source <gitee|github>  强制使用指定源
  --yes                 跳过交互确认
  --verbose             逐条打印安装明细

支持的源：
  owner/repo               shorthand（按配置优先级自动选源）
  gitee:owner/repo         强制 Gitee
  github:owner/repo        强制 GitHub
  https://gitee.com/...    完整 URL
  https://github.com/...   完整 URL
  git@host:owner/repo.git  SSH 地址
  ./local/path             本地路径

示例：
  cn-skills add gitee:owner/repo
  cn-skills add github:anthropics/skills
  cn-skills add ./my-skills --agent dsh
  cn-skills add owner/repo --agent codebuddy,claude-code,codex,workbuddy,opencode,dsh --copy --yes --global

DeepexiWorks 桌面端（DSH 版）：
  --agent dsh 会复制到当前活跃账号 home 下的 skills/；该目录必须是真目录，
  junction/symlink 会被桌面端跳过，所以 dsh 恒用复制模式。切换账号后需要重跑。

GitHub 加速：克隆 GitHub 仓库时自动探测可用代理，无需手动配置。`;
    case 'sync':
      return `cn-skills sync [skill...] [options]

把已有 skill 从 canonical 目录（默认 ~/.agents/skills）同步到其他 agent 的全局
技能目录。不联网、不拉取源、不修改 skills-lock.json。

选项：
  --agent <name>    指定目标 agent（默认检测已安装的 agent；可逗号/空格分隔）
  --from <dir>      指定源目录（默认 ~/.agents/skills；也可指向单个 skill 目录）
  --all             同步源目录中的全部 skill
  --copy            强制复制（默认遵循配置 installMode；workbuddy/dsh 恒复制）
  --dry-run         只显示计划，不写入
  --force           覆盖目标中内容不同的已有 skill（默认跳过并报告冲突）
  --yes             跳过交互确认

行为：
  - 只给 skill 名时同步指定项；不带名称且不带 --all 时仅列出候选
  - 目标已存在且内容一致 → 幂等跳过
  - 目标已存在但内容不同 → 默认冲突跳过，--force 才覆盖
  - 源目录本身（如 codex 的 ~/.agents/skills）不会被当成同步目标

示例：
  cn-skills sync ui-ux-pro-max --agent workbuddy,opencode --dry-run
  cn-skills sync ui-ux-pro-max --agent opencode --yes
  cn-skills sync --all --agent workbuddy,opencode --copy --yes
  cn-skills sync --from ./my-skills --all --agent claude-code --dry-run`;
    case 'update':
    case 'upgrade':
      return `cn-skills update [name...] [options]

重新从原源拉取并覆盖已安装的 skills（只处理有 lock 记录的安装）。

选项：
  --global     更新全局安装（默认）
  --project    更新当前项目安装
  --yes        跳过交互确认`;
    case 'remove':
    case 'rm':
    case 'uninstall':
      return `cn-skills remove <name> [options]

从 agent 技能目录移除指定 skill。

选项：
  --agent <name>  指定 agent（可逗号/空格分隔；默认全部已安装 agent）
  --global        全局安装（默认）
  --yes           跳过交互确认`;
    case 'find':
      return `cn-skills find [关键词]

从 skills.sh 搜索 skills（对齐 npx skills find）。`;
    case 'list':
    case 'ls':
      return `cn-skills list

列出已安装的 skills（项目级与全局级，按 agent/universal 分组）。`;
    case 'config':
      return `cn-skills config [--init]

查看配置文件（~/.cn-skills/config.json）；--init 初始化默认配置。`;
    case 'version':
    case '-v':
    case '--version':
      return `cn-skills version

显示版本号。`;
    default:
      return undefined;
  }
}
