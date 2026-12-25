import { describe, it, expect } from 'vitest';
import { getRootHelp, getCommandHelp } from '../src/help.ts';

describe('help', () => {
  it('顶层 help 保持简短并指向命令帮助', () => {
    const text = getRootHelp('0.1.28');
    expect(text.split('\n').length).toBeLessThanOrEqual(20);
    expect(text).toContain('cn-skills help <command>');
    expect(text).toContain('sync');
    expect(text).toContain('add <source>');
  });

  it('add 帮助保留完整选项与源格式', () => {
    const text = getCommandHelp('add')!;
    for (const item of ['--agent', '--skill', '--global', '--copy', '--yes', '--source', '--verbose', '本地路径', 'DSH']) {
      expect(text).toContain(item);
    }
  });

  it('sync 帮助包含安全选项与冲突说明', () => {
    const text = getCommandHelp('sync')!;
    for (const item of ['--agent', '--from', '--all', '--copy', '--dry-run', '--force', '--yes', 'skills-lock.json']) {
      expect(text).toContain(item);
    }
    expect(text).toContain('冲突');
  });

  it('未知命令返回 undefined', () => {
    expect(getCommandHelp('does-not-exist')).toBeUndefined();
  });
});
