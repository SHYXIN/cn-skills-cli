# ADR-0006：本地 sync 命令（已有 skill → 其他 agent）

## 背景

外部安装器（如 `nextlevelbuilder/ui-ux-pro-max-skill` 的 `uipro`）通常只支持部分
agent 目录：实测 `uipro init --global` 只覆盖 `.agents`、`.claude`、`.codebuddy`、
`.opencode`，不覆盖 `.workbuddy` / `.config/opencode` 等。`cn-skills` 已有 canonical
`~/.agents/skills`、agent 注册表与 symlink/copy/forceCopy 安装逻辑，但 `add` 需要源
仓库，`update` 只处理 lock 中有记录的安装，缺少「把已有 skill 分发到其余 agent」的
本地操作。

## 决策

新增 `cn-skills sync [skill...]`，只做本地分发：

- 源：默认 `~/.agents/skills`（`--from <dir>` 可覆盖；支持单个 skill 目录）
- 目标：已检测或 `--agent` 指定的 agent 全局目录，复用 agent 注册表与 `forceCopy`
  （workbuddy/dsh 恒复制）；源目录本身跳过
- 不联网、不拉取源、不修改 `skills-lock.json`、不冒充 `add` 的安装记录
- 目标已存在且内容相同 → 幂等跳过；内容不同 → 默认冲突跳过，`--force` 才覆盖
- `--dry-run` 仅显示计划；`--copy` 强制复制；默认遵循配置 `installMode`

同时把顶层 help 改为命令入口（≤20 行），`add` / `sync` 等细节移到
`cn-skills help <command>`。

## 后果

- 外部安装器覆盖不全时可用一条本地命令补齐，不污染 lock 的 source 语义。
- 测试覆盖 dry-run、copy/symlink、幂等、冲突/force、forceCopy、extraGlobalSkillsDirs。
- 发布/版本号变更另行确认；`sync` 不改变既有 `add` / `update` 行为。
