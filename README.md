# cn-skills（cn-skills-cli）

中国优化的 AI Agent Skills 安装工具。

支持 **Gitee/GitHub/GitLab/本地路径**、**镜像加速**、**稀疏拉取**、**技能搜索**，兼容 `npx skills` 的目录结构。

> **npm 包名**：`cn-skills-cli`
> **命令名**：`cn-skills`

## 安装

```bash
npm install -g cn-skills-cli
```

安装后使用 `cn-skills` 命令：

```bash
cn-skills --version
```

也可以用 npx 直接运行：

```bash
npx cn-skills-cli add owner/repo
```

## 快速开始

```bash
# 从 Gitee 安装（shorthand 模式，自动探测源）
cn-skills add owner/repo

# 从 GitHub 安装
cn-skills add github:owner/repo

# 从 Gitee 安装
cn-skills add gitee:owner/repo

# 搜索 skills（skills.sh）
cn-skills find 代码审查

# 列出已安装的 skills
cn-skills list

# 移除 skill
cn-skills remove my-skill

# 把已有 skill 从 ~/.agents/skills 同步到其他 agent（先预览）
cn-skills sync ui-ux-pro-max --agent workbuddy,opencode --dry-run

# 确认后执行（或加 --all 同步全部）
cn-skills sync ui-ux-pro-max --agent workbuddy,opencode --yes

# 查看/初始化配置
cn-skills config --init
```

帮助按命令拆分：`cn-skills --help` 只看命令入口，`cn-skills help add` / `cn-skills help sync` 看细节。

## 支持的源格式

| 格式 | 示例 |
|------|------|
| Shorthand（自动选源） | `owner/repo` |
| Gitee 前缀 | `gitee:owner/repo` |
| GitHub 前缀 | `github:owner/repo` |
| Gitee URL | `https://gitee.com/owner/repo` |
| GitHub URL | `https://github.com/owner/repo` |
| Git SSH | `git@gitee.com:owner/repo.git` |
| 本地路径 | `./local/path` |

## 同步已有 skills（sync）

有些外部安装器（例如 `uipro`）只覆盖部分 agent 目录。`sync` 把 canonical `~/.agents/skills` 中已经存在的 skill 分发到其他 agent 的全局技能目录：

```bash
# 默认源 ~/.agents/skills；先看计划
cn-skills sync ui-ux-pro-max --agent workbuddy,opencode --dry-run

# 执行（不写 skills-lock.json；内容相同的目标跳过）
cn-skills sync ui-ux-pro-max --agent workbuddy,opencode --yes

# 同步源目录里的全部 skill；--copy 强制复制；--force 覆盖不同内容
cn-skills sync --all --agent workbuddy,opencode --copy --yes

# 自定义源目录
cn-skills sync --from ./my-skills --all --agent claude-code --dry-run
```

行为边界：

- 只读 `~/.agents/skills`（或 `--from` 指定的目录），**不联网、不拉源、不修改 lock**
- 目标已存在且内容相同 → 幂等跳过；内容不同 → 默认冲突跳过，`--force` 才覆盖
- 复用 agent 注册表的安装语义：`workbuddy`、`dsh` 恒复制，其余按 `--copy` / `installMode`
- `--agent` 省略时自动检测已安装 agent；源目录本身（如 codex 的 `~/.agents/skills`）会跳过
- 不带 skill 名且不带 `--all` 时只列出候选，不默认全量复制

## 配置

配置文件路径：`~/.cn-skills/config.json`

```json
{
  "sourcePriority": ["gitee", "github"],
  "mirror": {
    "github": "https://github.com",
    "gitee": "https://gitee.com"
  },
  "installMode": "symlink",
  "preferredAgents": ["claude-code"],
  "indexUrl": "https://gitee.com/cn-skills/index/raw/main/zh-skills.json",
  "githubProxy": true,
  "proxyList": [],
  "gitlabHosts": ["gitlab.com"]
}
```

### 配置项说明

- **sourcePriority**：shorthand 模式下的源优先级，默认 Gitee 优先
- **mirror**：镜像地址，可将 GitHub 替换为 fastgit 等加速镜像
- **installMode**：安装模式，`symlink`（符号链接）或 `copy`（复制）
- **preferredAgents**：默认安装的 agent
- **indexUrl**：中文技能索引地址（`index-fetcher` 预留，当前 `find` 走 skills.sh）
- **githubProxy / proxyList**：GitHub 克隆代理加速开关与代理清单（空数组表示用内置默认清单）
- **gitlabHosts**：已知 GitLab 实例 host 列表（含私有 GitLab，URL/SSH 会被识别为 gitlab 源）

### 稀疏拉取（GitHub 大仓库加速）

GitHub 源安装/更新时自动启用 **partial clone**：只检出技能目录，跳过仓库其余内容。技能目录由本地 `git ls-tree` 推导（不走 API），服务端或代理不支持 `--filter` 时自动回退整仓浅克隆，行为永不劣于旧版。实测巨型仓库收益：211 MiB / 2 分半 → 5.6 MiB / 6 秒（详见 `docs/adr/0005-sparse-fetch-for-github-sources.md`）。

## 与 npx skills 的关系

- **兼容目录结构**：安装到相同的 `.claude/skills/`、`.agents/skills/` 等目录
- **可混用**：`cn-skills` 和 `npx skills` 安装的 skill 可以共存
- **额外功能**：Gitee 支持、镜像加速、技能搜索、中文界面

## 技术架构

```
src/
├── cli.ts              # CLI 入口，命令路由
├── commands/
│   ├── add.ts          # 安装命令
│   ├── sync.ts         # 已有 skill 本地同步（不拉源、不改 lock）
│   ├── update.ts       # 从源更新已安装 skills
│   ├── find.ts         # 搜索 skills（skills.sh）
│   ├── list.ts         # 列出已安装
│   └── remove.ts       # 移除 skill
├── help.ts             # 顶层 / 命令级帮助（顶层只做入口）
├── source-parser.ts    # 源解析（支持 Gitee/GitHub/GitLab/本地）
├── git.ts              # Git 克隆（支持镜像加速）
├── skills.ts           # Skill 发现（扫描 SKILL.md）
├── installer.ts        # 安装到 agent 目录
├── agents.ts           # Agent 注册表（对齐上游，含 workbuddy/dsh 等 cn 特有项）
├── config.ts           # 配置文件管理
├── frontmatter.ts      # YAML frontmatter 解析
├── constants.ts        # 常量定义
└── types.ts            # TypeScript 类型
```

## 开发

```bash
# 安装依赖
npm install

# 开发模式
npm run dev -- add owner/repo

# 类型检查
npm run type-check

# 运行测试
npm test

# 构建
npm run build
```

## License

MIT
