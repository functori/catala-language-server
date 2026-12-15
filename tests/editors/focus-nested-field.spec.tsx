import { act, render } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';
import enMessages from '../../src/locales/en.json';
import {
  writeDownMessage,
  type TraceData,
  type Typ,
} from '../../src/generated/catala_types';
import TestFileEditor from '../../src/test-case-editor/TestFileEditor';
import { intVal, ioOf, structVal, testOf } from './test-helpers';

const period = {
  struct_name: 'Period',
  fields: new Map<string, Typ>([
    ['begin', { kind: 'TInt' }],
    ['end', { kind: 'TInt' }],
  ]),
};
const home = {
  struct_name: 'Home',
  fields: new Map<string, Typ>([['stay', { kind: 'TStruct', value: period }]]),
};
const stay = (begin: number, end: number) =>
  ioOf(
    { kind: 'TStruct', value: home },
    {
      value: structVal(
        home,
        new Map([
          [
            'stay',
            structVal(
              period,
              new Map([
                ['begin', intVal(begin)],
                ['end', intVal(end)],
              ])
            ),
          ],
        ])
      ),
    }
  );

describe('a click on a nested field in the trace editor', () => {
  it.each<[TraceData, string]>([
    [{ kind: 'Input', value: 'home.stay.end' }, '2'],
    [{ kind: 'Result', value: 'home.stay.begin' }, '3'],
  ])('goes to that field: $kind $value', (target, value) => {
    Element.prototype.scrollIntoView = vi.fn();
    const test = testOf('T', { home: stay(1, 2) }, { home: stay(3, 4) });
    test.tested_scope.outputs.set('home', { kind: 'TStruct', value: home });
    render(
      <IntlProvider locale="en" messages={enMessages}>
        <TestFileEditor
          contents={{
            state: 'success',
            tests: [{ ...test, variables: new Map() }],
            workingCopySaved: null,
          }}
          vscode={{
            postMessage: vi.fn(),
            getState: vi.fn(),
            setState: vi.fn(),
          }}
        />
      </IntlProvider>
    );
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: writeDownMessage({ kind: 'FocusData', value: ['T', target] }),
        })
      );
    });
    const inputs = document.activeElement?.querySelectorAll('input') ?? [];
    expect([...inputs].map((i) => i.value)).toEqual([value]);
  });
});
