import { act, fireEvent, render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';
import type { WebviewApi } from 'vscode-webview';
import enMessages from '../../src/locales/en.json';
import type { RuntimeValue } from '../../src/generated/catala_types';
import TestFileEditor from '../../src/test-case-editor/TestFileEditor';
import { moneyVal, testOf } from './test-helpers';

/** Opens a test of scope `T` expecting the given variables, whose trace holds
 *  `amount` = 19.99 in the tested scope `S`. */
function openTest(variables: Record<string, RuntimeValue>): void {
  render(
    <IntlProvider locale="en" messages={enMessages}>
      <TestFileEditor
        contents={{
          state: 'success',
          tests: [
            {
              ...testOf('T', {}, {}),
              variables: new Map(
                Object.entries(variables).map(([k, value]) => [k, { value }])
              ),
            },
          ],
          workingCopySaved: null,
        }}
        vscode={{ postMessage: vi.fn() } as unknown as WebviewApi<unknown>}
      />
    </IntlProvider>
  );
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          kind: 'trace',
          scope: 'T',
          trace: [
            {
              element: { kind: 'scope_call', name: 'S' },
              trace: [
                {
                  element: { kind: 'scope_var', name: 'amount' },
                  value: { kind: 'money', value: '19.99' },
                },
              ],
            },
          ],
        },
      })
    );
  });
}

describe('expected variables', () => {
  it('shows the last segment, and the full path on hover and click', () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    openTest({ 'S.amount': moneyVal(100) });

    const label = screen.getByText('amount');
    fireEvent.mouseEnter(label);
    expect(label.title).toBe('S.amount');
    fireEvent.click(label);
    expect(writeText).toHaveBeenCalledWith('S.amount');
    vi.unstubAllGlobals();
  });
});
