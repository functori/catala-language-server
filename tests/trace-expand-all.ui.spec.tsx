import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import TracePanel from '../src/trace-editor/TracePanel';
import type { TraceElement } from '../src/trace-editor/traceUtils';
import enMessages from '../src/locales/en.json';

const v = (name: string): TraceElement => ({
  element: { kind: 'scope_var', name },
  value: { kind: 'integer', value: 1 },
});

// Depth 0 and 1 open by default, so `deep` only shows once expanded.
const trace: TraceElement[] = [
  {
    element: { kind: 'scope_call', name: 'Top' },
    trace: [
      {
        element: { kind: 'scope_call', name: 'Mid' },
        trace: [
          {
            element: { kind: 'scope_call', name: 'Low' },
            trace: [v('deep')],
          },
          v('alpha'),
          v('beta'),
        ],
      },
    ],
  },
];

describe('Expand all after filters', () => {
  it('expands again once the filters are removed', () => {
    render(
      <IntlProvider locale="en" messages={enMessages}>
        <TracePanel trace={trace} cwd="" spawnPanel={() => undefined} />
      </IntlProvider>
    );
    const expand = screen.getByText('Expand');
    fireEvent.click(expand);
    expect(screen.queryByText('deep')).not.toBeNull();
    fireEvent.click(screen.getAllByText('1')[0]);
    fireEvent.click(screen.getByTitle('Remove this filter'));
    expect(screen.queryByText('deep')).toBeNull();
    fireEvent.click(expand);
    expect(screen.queryByText('deep')).not.toBeNull();
  });
});
