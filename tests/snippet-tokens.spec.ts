// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync } from 'fs';
import { writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { snippetTokens } from '../src/extension/snippetTokens';

const source = [
  '# A law article',
  '',
  'Some text about the law.',
  '',
  '```catala',
  'scope Computation:',
  '  # a comment',
  '  definition result equals 12 + amount',
  '```',
];

let extensionPath: string;
let file: string;

beforeAll(() => {
  extensionPath = mkdtempSync(join(tmpdir(), 'catala-snippet-'));
  mkdirSync(join(extensionPath, 'dist'));
  copyFileSync(
    resolve('node_modules/vscode-oniguruma/release/onig.wasm'),
    join(extensionPath, 'dist', 'onig.wasm')
  );
  symlinkSync(resolve('syntaxes'), join(extensionPath, 'syntaxes'));
  file = join(extensionPath, 'law.catala_en');
  writeFileSync(file, source.join('\n'));
});

const scopesOf = async (line: number): Promise<[string, string][]> => {
  const tokens = (await snippetTokens(extensionPath, file, line)) ?? [];
  return tokens.map((t) => [
    source[line - 1].slice(t.start, t.end).trim(),
    t.scope,
  ]);
};

describe('snippetTokens', () => {
  it('colors the code of a catala block', async () => {
    const line6 = await scopesOf(6);
    expect(line6).toContainEqual(['scope', 'keyword.other']);
    const line8 = await scopesOf(8);
    expect(line8).toContainEqual(['definition', 'keyword.other']);
    expect(line8).toContainEqual(['12', 'constant.numeric']);
  });

  it('keeps the law text as one token', async () => {
    expect(await scopesOf(3)).toEqual([
      ['Some text about the law.', 'entity.law'],
    ]);
  });

  it('gives nothing for a file that is not Catala', async () => {
    expect(await snippetTokens(extensionPath, 'notes.txt', 1)).toBeUndefined();
  });
});
