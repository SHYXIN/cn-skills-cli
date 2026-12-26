import { describe, it, expect } from 'vitest';
import { applyProxy, sparseCloneArgs, GitCloneError, tryCloneCandidates } from '../src/git.ts';

describe('applyProxy', () => {
  it('前缀式代理：整 URL 前置', () => {
    expect(applyProxy('https://github.com/o/r', 'https://gh-proxy.org')).toBe(
      'https://gh-proxy.org/https://github.com/o/r'
    );
  });

  it('gitclone.com 路径式：域名替换为路径', () => {
    expect(applyProxy('https://github.com/o/r', 'https://gitclone.com')).toBe(
      'https://gitclone.com/github.com/o/r'
    );
  });
});

describe('sparseCloneArgs', () => {
  it('携带 partial clone 与稀疏检出的全部标志', () => {
    const args = sparseCloneArgs('https://github.com/o/r', undefined);
    expect(args).toContain('--depth');
    expect(args).toContain('--no-recurse-submodules');
    expect(args).toContain('--filter=blob:none');
    expect(args).toContain('--sparse');
    expect(args[args.length - 1]).toBe('https://github.com/o/r');
    expect(args).not.toContain('--branch');
  });

  it('指定 ref 时插入 --branch', () => {
    const args = sparseCloneArgs('https://github.com/o/r', 'dev');
    const idx = args.indexOf('--branch');
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe('dev');
  });
});

describe('GitCloneError', () => {
  it('保留 url 与分类标记', () => {
    const err = new GitCloneError('boom', 'https://github.com/o/r', true, false);
    expect(err.url).toBe('https://github.com/o/r');
    expect(err.isTimeout).toBe(true);
    expect(err.isAuthError).toBe(false);
    expect(err instanceof Error).toBe(true);
  });
});

describe('tryCloneCandidates', () => {
  it('代理返回认证错误时继续回退后续代理与直连，并清理失败代理缓存', async () => {
    const tried: string[] = [];
    const invalidated: string[] = [];
    const result = await tryCloneCandidates(
      [
        { url: 'https://ghfast.top/https://github.com/o/r', proxy: 'https://ghfast.top' },
        { url: 'https://gh-proxy.org/https://github.com/o/r', proxy: 'https://gh-proxy.org' },
        { url: 'https://github.com/o/r' },
      ],
      async (candidate) => {
        tried.push(candidate.url);
        if (candidate.proxy) {
          throw new GitCloneError(`认证失败：${candidate.url}`, candidate.url, false, true);
        }
        return `ok:${candidate.url}`;
      },
      (proxy) => {
        invalidated.push(proxy);
      }
    );
    expect(result).toBe('ok:https://github.com/o/r');
    expect(tried).toEqual([
      'https://ghfast.top/https://github.com/o/r',
      'https://gh-proxy.org/https://github.com/o/r',
      'https://github.com/o/r',
    ]);
    expect(invalidated).toEqual(['https://ghfast.top', 'https://gh-proxy.org']);
  });

  it('直连也认证失败时上抛该错误（私有仓库语义）', async () => {
    await expect(
      tryCloneCandidates(
        [
          { url: 'https://ghfast.top/https://github.com/o/r', proxy: 'https://ghfast.top' },
          { url: 'https://github.com/o/r' },
        ],
        async (candidate) => {
          if (candidate.proxy) throw new GitCloneError('代理失败', candidate.url);
          throw new GitCloneError(`认证失败：${candidate.url}`, candidate.url, false, true);
        }
      )
    ).rejects.toMatchObject({ isAuthError: true });
  });
});
