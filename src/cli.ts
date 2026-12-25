#!/usr/bin/env node

import pc from 'picocolors';
import { readFileSync } from 'fs';
import { runAdd } from './commands/add.ts';
import { runFind } from './commands/find.ts';
import { runList } from './commands/list.ts';
import { runRemove } from './commands/remove.ts';
import { runSync } from './commands/sync.ts';
import { runUpdate } from './commands/update.ts';
import { parseCliArgs, parseAgentList } from './args.ts';
import { getRootHelp, getCommandHelp } from './help.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'));
const VERSION = pkg.version;

function showVersion(): void {
  console.log(`cn-skills v${VERSION}`);
}

async function main(): Promise<void> {
  const { command, positional, options } = parseCliArgs(process.argv);
  const agentList = parseAgentList(options.agent as string | boolean | string[] | undefined);
  const helpRequested =
    options.help === true || command === '--help' || command === '-h';

  try {
    if (command === 'help') {
      const target = positional[0];
      if (!target) {
        console.log(getRootHelp(VERSION));
        return;
      }
      const text = getCommandHelp(target);
      if (!text) {
        console.error(pc.yellow(`未知命令：${target}`));
        console.log(getRootHelp(VERSION));
        return;
      }
      console.log(text);
      return;
    }

    if (helpRequested) {
      const text = command === '--help' || command === '-h' ? undefined : getCommandHelp(command);
      console.log(text ?? getRootHelp(VERSION));
      return;
    }

    switch (command) {
      case 'add':
      case 'install':
        await runAdd(positional, {
          agent: agentList.length > 0 ? agentList : undefined,
          global: options.global as boolean,
          yes: options.yes as boolean,
          skill: parseAgentList(options.skill as string | boolean | string[] | undefined),
          source: options.source as 'gitee' | 'github' | undefined,
          copy: options.copy as boolean,
          verbose: options.verbose as boolean,
        });
        break;

      case 'sync':
        await runSync(positional, {
          agent: agentList.length > 0 ? agentList : undefined,
          from: typeof options.from === 'string' ? options.from : undefined,
          copy: options.copy === true,
          dryRun: options['dry-run'] === true,
          yes: options.yes === true,
          force: options.force === true,
          all: options.all === true,
        });
        break;

      case 'find':
        await runFind(positional);
        break;

      case 'update':
      case 'upgrade':
        await runUpdate(positional, {
          global: options.global as boolean,
          project: options.project as boolean,
          yes: options.yes as boolean,
        });
        break;

      case 'list':
      case 'ls':
        await runList();
        break;

      case 'remove':
      case 'rm':
      case 'uninstall':
        await runRemove(positional, {
          agent: agentList.length > 0 ? agentList : undefined,
          global: options.global as boolean,
          yes: options.yes as boolean,
        });
        break;

      case 'config': {
        const { loadConfig, initConfig, CONFIG_FILE } = await import('./config.ts');
        if (options.init) {
          await initConfig();
          console.log(`配置文件已初始化：${CONFIG_FILE}`);
        } else {
          const config = await loadConfig();
          console.log(`配置文件路径：${CONFIG_FILE}`);
          console.log(JSON.stringify(config, null, 2));
        }
        break;
      }

      case 'version':
      case '-v':
      case '--version':
        showVersion();
        break;

      case 'help':
      case '-h':
      case '--help':
      default:
        console.log(getRootHelp(VERSION));
        break;
    }
  } catch (error) {
    console.error(pc.red('错误：'), error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

main();
