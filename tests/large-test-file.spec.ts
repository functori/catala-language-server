// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { writeTestList } from '../src/generated/catala_types';
import { parseTestFile } from '../src/test-case-editor/testCaseCompilerInterop';
import { testOf } from './editors/test-helpers';

const binary = vi.hoisted(() => ({ path: '' }));
vi.mock('vscode', () => ({}));
vi.mock('../src/extension/logger', () => ({ logger: { log: vi.fn() } }));
vi.mock('../src/shared/util_client', () => ({
  get catalaPath(): string {
    return binary.path;
  },
  clerkPath: 'clerk',
  getCwd: () => undefined,
}));

const dir = mkdtempSync(join(tmpdir(), 'large-test-file-'));
afterAll(() => rmSync(dir, { recursive: true }));

describe('parseTestFile', () => {
  // The stand-in for catala is a shell script.
  it.skipIf(process.platform === 'win32')('reads more than 1 MiB', async () => {
    const description = 'x'.repeat(2 * 1024 * 1024);
    const test = { ...testOf('T', {}, {}), variables: new Map(), description };
    const output = join(dir, 'tests.json');
    writeFileSync(output, JSON.stringify(writeTestList([test])));
    binary.path = join(dir, 'catala');
    writeFileSync(binary.path, `#!/bin/sh\ncat "${output}"\n`, { mode: 0o755 });

    const results = await parseTestFile('content', join(dir, 't.catala_en'));
    expect(results.kind).toBe('Results');
  });
});
