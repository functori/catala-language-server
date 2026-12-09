import { describe, it, expect } from 'vitest';
import {
  attachAssignments,
  findTraceVariable,
  flattenHiddenKinds,
  flattenSingleRules,
  testedScopeCall,
  traceVariablesForTest,
  withCodeSpans,
  withTestPaths,
} from '../src/trace-editor/traceUtils';
import type {
  TraceElement,
  TraceKind,
  TraceValue,
  TraceVariable,
} from '../src/trace-editor/traceUtils';

const int = (value: number): TraceValue => ({ kind: 'integer', value });

const node = (
  element: Record<string, unknown>,
  trace?: TraceElement[],
  value?: TraceValue
): TraceElement => ({
  element: element as unknown as TraceKind,
  trace,
  value,
});

const call = (name: string, trace: TraceElement[], value?: TraceValue) =>
  node({ kind: 'scope_call', name }, trace, value);
const scopeVar = (
  name: string,
  trace: TraceElement[] = [],
  value: TraceValue = int(1),
  input = 'no_input'
) => node({ kind: 'scope_var', name, input, output: false }, trace, value);
const localVar = (name: string, value: TraceValue = int(1)) =>
  node({ kind: 'local_var', name }, [], value);
const exception = (trace: TraceElement[]) =>
  node({ kind: 'exception' }, trace, { kind: 'bool', value: true });
const branch = (trace: TraceElement[]) => node({ kind: 'if_branching' }, trace);

const testedScope = call(
  'Tested',
  [
    scopeVar('date', [], int(1), 'only_input'),
    scopeVar('amount', [
      exception([
        scopeVar('smic', [call('Smic', [scopeVar('rate')])]),
        branch([scopeVar('smic', [call('Smic', [scopeVar('rate')])])]),
        localVar('x'),
      ]),
    ]),
    scopeVar('total', [branch([localVar('y')])]),
  ],
  { kind: 'struct', fields: { total: int(3) } }
);
const trace: TraceElement[] = [
  call('Test', [scopeVar('calc', [testedScope], int(0), 'no_input')]),
];

function allPaths(elements: TraceElement[]): string[] {
  return elements.flatMap((te) => [
    ...(te.path !== undefined ? [te.path] : []),
    ...allPaths(te.trace ?? []),
  ]);
}

function variablePaths(variables: TraceVariable[]): string[] {
  return variables.flatMap((v) => [
    v.path,
    ...(v.kind === 'step' ? variablePaths(v.variables) : []),
  ]);
}

describe('paths of the trace elements', () => {
  const paths = allPaths(withTestPaths(trace, 'Test'));

  it('join the names below the testing scope, past the other elements', () => {
    expect(paths).toContain('calc.Tested.amount');
    expect(paths).toContain('calc.Tested.amount.x');
    expect(paths).toContain('calc.Tested.total.y');
    expect(paths).not.toContain('Test');
  });

  it('rank from 1 a name repeated among the steps of a parent', () => {
    expect(paths).toContain('calc.Tested.amount.smic[1].Smic.rate');
    expect(paths).toContain('calc.Tested.amount.smic[2].Smic.rate');
    expect(paths).not.toContain('calc.Tested.amount.smic');
  });

  it('leave out the input variables, computed by the caller', () => {
    expect(paths.some((p) => p.endsWith('.date'))).toBe(false);
  });

  it('survive the transformations of the tree view', () => {
    const shown = flattenHiddenKinds(
      flattenSingleRules(
        withCodeSpans(attachAssignments(withTestPaths(trace, 'Test')))
      ),
      (kind) => kind !== 'if_branching'
    );
    expect(allPaths(shown).sort()).toEqual([...paths].sort());
  });

  it('find the tested scope', () => {
    expect(testedScopeCall(withTestPaths(trace, 'Test'), 'Tested')?.path).toBe(
      'calc.Tested'
    );
  });
});

describe('variables of a test', () => {
  const [root, outputs] = traceVariablesForTest(trace, 'Test', 'Tested');

  it('start at the tested scope, with its outputs', () => {
    expect(root?.path).toBe('calc.Tested');
    expect(outputs).toEqual({ total: int(3) });
  });

  it('carry the same paths as the tree view', () => {
    const treePaths = allPaths(withTestPaths(trace, 'Test'));
    for (const path of variablePaths(root === null ? [] : [root])) {
      expect(treePaths).toContain(path);
    }
    expect(
      findTraceVariable('calc.Tested.amount.smic[2].Smic.rate', [root!])
    ).toBeDefined();
  });
});
