import { act, fireEvent, render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';
import type { WebviewApi } from 'vscode-webview';
import enMessages from '../../src/locales/en.json';
import {
  readUpMessage,
  type RuntimeValue,
  type Test,
} from '../../src/generated/catala_types';
import TestFileEditor from '../../src/test-case-editor/TestFileEditor';
import { moneyVal, testOf } from './test-helpers';

/** Opens a test of scope `S`, whose trace holds `amount` = 19.99, and returns
 *  the last version of the test sent to the extension. */
function openTest(variables: Record<string, RuntimeValue>): {
  saved: () => Test | undefined;
} {
  const postMessage = vi.fn();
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
        vscode={{ postMessage } as unknown as WebviewApi<unknown>}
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
  return {
    saved: () => {
      const last = postMessage.mock.lastCall;
      const message = last && readUpMessage(last[0]);
      return message?.kind === 'GuiEdit' ? message.value[0][0] : undefined;
    },
  };
}

const useComputedValue = (): void => {
  fireEvent.click(
    document.querySelector('.expected-variable-row vscode-button') as Element
  );
};

describe('expected variables', () => {
  it('an amount with cents is saved, and so are later edits', () => {
    const { saved } = openTest({ 'S.amount': moneyVal(100) });

    useComputedValue();
    expect(saved()?.variables.get('S.amount')?.value).toEqual(moneyVal(1999));

    fireEvent.change(screen.getByPlaceholderText('Test title...'), {
      target: { value: 'renamed' },
    });
    expect(saved()?.title).toBe('renamed');
  });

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
