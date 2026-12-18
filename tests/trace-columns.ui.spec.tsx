import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import TracePanel from '../src/trace-editor/TracePanel';
import type {
  TraceElement,
  TraceTest,
  TraceValue,
} from '../src/trace-editor/traceUtils';
import type { ScopeDef } from '../src/generated/catala_types';
import enMessages from '../src/locales/en.json';

const int = (value: number): TraceValue => ({ kind: 'integer', value });

const scopeVar = (
  name: string,
  value: TraceValue,
  trace?: TraceElement[]
): TraceElement => ({
  element: { kind: 'scope_var', name, input: 'no_input', output: false },
  value,
  trace,
});

const trace: TraceElement[] = [
  {
    element: { kind: 'scope_call', name: 'Test' },
    trace: [
      scopeVar('calc', int(0), [
        {
          element: { kind: 'scope_call', name: 'Tested' },
          trace: [
            scopeVar('good', int(1)),
            scopeVar('bad', int(2)),
            scopeVar('free', int(5)),
          ],
        },
      ]),
    ],
  },
];

const test: TraceTest = {
  testing_scope: 'Test',
  tested_scope: { name: 'Tested' } as unknown as ScopeDef,
  test_inputs: new Map(),
  test_outputs: new Map(),
  variables: new Map([
    ['calc.Tested.good', int(1)],
    ['calc.Tested.bad', int(3)],
    ['calc.Tested.gone', int(7)],
  ]),
  description: '',
  title: '',
};

function rowOf(container: HTMLElement, name: string): HTMLElement {
  const label = [...container.querySelectorAll('.trace-node-label')].find(
    (el) => el.textContent === name
  );
  const row = label?.closest('.trace-row');
  if (!(row instanceof HTMLElement)) throw new Error(`no row for ${name}`);
  return row;
}

function panel(): HTMLElement {
  return render(
    <IntlProvider locale="en" messages={enMessages}>
      <TracePanel
        trace={trace}
        cwd=""
        test={test}
        spawnPanel={() => undefined}
      />
    </IntlProvider>
  ).container;
}

describe('columns of the trace tree', () => {
  it('shows the expected value next to the computed one', () => {
    const container = panel();
    const row = rowOf(container, 'bad');
    expect(row.querySelector('.trace-data-expected')?.textContent).toBe('3');
    expect(row.querySelector('.trace-data-value')?.textContent).toBe('2');
  });

  it('marks the whole row of a mismatch, the value of a match', () => {
    const container = panel();
    expect(rowOf(container, 'bad').classList).toContain('failedMatch');
    const good = rowOf(container, 'good');
    expect(good.classList).not.toContain('failedMatch');
    expect(good.querySelector('.trace-data-value')?.classList).toContain(
      'successMatch'
    );
  });

  it('leaves the expected cell empty without expectation, with an edit', () => {
    const container = panel();
    const row = rowOf(container, 'free');
    expect(row.querySelector('.trace-data-expected')?.textContent).toBe('');
    expect(row.querySelector('.trace-data-value')?.textContent).toBe('5');
    expect(row.querySelector('.trace-data-edit')).not.toBeNull();
  });

  it('lists the expected variables the trace does not have', () => {
    const container = panel();
    const rows = container.querySelectorAll('.trace-tree .trace-missing-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('gone');
    expect(rows[0].querySelector('.trace-data-expected')?.textContent).toBe(
      '7'
    );
  });

  it('sums up the expectations', () => {
    const container = panel();
    expect(container.textContent).toContain('1 mismatch');
    expect(container.textContent).toContain(
      '1 expected variable not in the trace'
    );
    expect(container.textContent).toContain('1 match');
  });
});
