import { describe, it, expect, beforeAll } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import type { WebviewApi } from 'vscode-webview';
import {
  LocationSnippet,
  inlineCode,
} from '../src/trace-editor/LocationSnippet';
import type {
  CodeToken,
  TraceDownMessage,
  TraceUpMessage,
} from '../src/trace-editor/messages';
import { setVsCodeApi } from '../src/shared/webviewApi';
import enMessages from '../src/locales/en.json';

const lines: Record<number, [string, CodeToken[]]> = {
  1: [
    '    definition total equals 12',
    [
      { start: 4, end: 14, scope: 'keyword.other' },
      { start: 21, end: 27, scope: 'keyword.other' },
      { start: 28, end: 30, scope: 'constant.numeric' },
    ],
  ],
};

beforeAll(() => {
  setVsCodeApi({
    postMessage: (message: TraceUpMessage) => {
      if (message.kind !== 'requestExtract') return;
      const [text, tokens] = lines[message.line];
      const reply: TraceDownMessage = {
        kind: 'extract',
        id: message.id,
        text,
        file: message.files[0],
        tokens,
      };
      window.dispatchEvent(new MessageEvent('message', { data: reply }));
    },
  } as unknown as WebviewApi<unknown>);
});

const snippet = (filter: string): HTMLElement =>
  render(
    <IntlProvider locale="en" messages={enMessages}>
      <LocationSnippet
        pos={{
          file: '/law.catala_en',
          start: { line: 1, character: 16 },
          end: { line: 1, character: 31 },
        }}
        filters={filter === '' ? [] : [{ filter, option: 'include' }]}
      />
    </IntlProvider>
  ).container;

describe('snippet coloring', () => {
  it('colors the tokens left once the columns are cut', async () => {
    const container = snippet('');
    await waitFor(() => expect(container.querySelector('pre')).not.toBeNull());
    const pre = container.querySelector('pre')!;
    expect(pre.textContent).toBe(' total equals 12');
    const colored = [...pre.querySelectorAll('span')].map((s) => [
      s.textContent,
      s.style.color,
    ]);
    expect(colored).toEqual([
      ['equals', 'var(--vscode-debugTokenExpression-boolean)'],
      ['12', 'var(--vscode-debugTokenExpression-number)'],
    ]);
  });

  it('keeps the tokens of the code shown in a row', () => {
    expect(
      inlineCode({
        text: '   age >= 18  ',
        tokens: [
          { start: 3, end: 6, scope: 'entity.name.function' },
          { start: 7, end: 9, scope: 'keyword.operator' },
          { start: 10, end: 14, scope: 'constant.numeric' },
        ],
      })
    ).toEqual({
      text: 'age >= 18',
      tokens: [
        { start: 0, end: 3, scope: 'entity.name.function' },
        { start: 4, end: 6, scope: 'keyword.operator' },
        { start: 7, end: 9, scope: 'constant.numeric' },
      ],
    });
  });

  it('marks a filter match across tokens', async () => {
    const container = snippet('equals 1');
    await waitFor(() => expect(container.querySelector('mark')).not.toBeNull());
    const marks = [...container.querySelectorAll('mark')];
    expect(marks.map((m) => m.textContent).join('')).toBe('equals 1');
    expect(marks[0].querySelector('span')?.textContent).toBe('equals');
  });
});
