import type { ReactNode } from 'react';
import {
  type CSSProperties,
  type ReactElement,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { VscodeButton, VscodeTextfield } from '@vscode-elements/react-elements';
import type {
  Expected,
  ExpectationSummary,
  TraceElement,
  TraceTest,
  TraceValue,
} from './traceUtils';
import {
  attachAssignments,
  closestFilterMatch,
  editTargets,
  expectationSummary,
  fieldValue,
  flattenHiddenKinds,
  flattenSingleRules,
  withCodeSpans,
  subtreeMatches,
  testedScopeCall,
  traceValueFromRuntime,
  withPaths,
  withTestPaths,
} from './traceUtils';
import {
  CwdContext,
  EditContext,
  type EditTargets,
  ExpandContext,
  type ExpandCommand,
  ExpectedContext,
  FilterKindContext,
} from './traceContexts';
import type { AddFilter, SpawnPanel } from './traceMenu';
import { useTraceMenu } from './traceMenu';
import { FilterPins, type Filter, type FilterKind } from '../FilterPin';
import TraceNode, {
  ValueText,
  columnCellStyle,
  contentsStyle,
  editCellStyle,
  rowStyle,
  treeCellStyle,
} from './TraceNode';
import { getVsCodeApi } from '../shared/webviewApi';
import type { TraceUpMessage } from './messages';
import { useCatalaSettings } from '../shared/useSettings';
import { showsTraceKind } from '../shared/settings';

type SetFilter = React.Dispatch<React.SetStateAction<Filter[]>>;

function createAddFilter(setFilters: SetFilter): AddFilter {
  const addFilter: AddFilter = (filter) => {
    let filterToAdd = filter.trim();
    setFilters((savedFilters) => {
      if (
        filterToAdd == '' ||
        savedFilters.some((elt: Filter) => elt.filter == filterToAdd)
      ) {
        return savedFilters;
      } else {
        return [...savedFilters, { filter: filterToAdd, option: 'include' }];
      }
    });
  };
  return addFilter;
}

function TraceTreeView({
  trace,
  filters,
  cwd,
  expand,
  test,
  addFilter,
  fromClosestMatch = false,
  filterKind,
}: {
  trace: TraceElement[];
  filters?: Filter[];
  cwd?: string;
  expand?: ExpandCommand | null;
  test?: TraceTest;
  addFilter: AddFilter;
  fromClosestMatch?: boolean;
  filterKind: FilterKind;
}): ReactElement {
  const intl = useIntl();
  const settings = useCatalaSettings();
  const gridRef = useRef<HTMLDivElement>(null);

  trace =
    test === undefined
      ? withPaths(trace)
      : withTestPaths(trace, test.testing_scope);
  trace = withCodeSpans(attachAssignments(trace));
  trace = flattenHiddenKinds(flattenSingleRules(trace), (kind) =>
    showsTraceKind(settings, kind)
  );

  let roots: TraceElement[] = trace;
  if (test !== undefined) {
    const testingScope = trace.find(
      (te) =>
        te.element.kind === 'scope_call' &&
        typeof te.element.name === 'string' &&
        test.testing_scope == te.element.name
    );
    if (testingScope !== undefined) {
      roots = testingScope.trace ?? [];
    }
  }

  if (roots.length === 0) {
    return (
      <p style={{ color: 'var(--vscode-descriptionForeground)' }}>
        <FormattedMessage id="trace.empty" />
      </p>
    );
  }

  const f = (filters ?? [])
    .map((filter) => {
      return {
        filter: filter.filter.trim().toLowerCase(),
        option: filter.option,
      };
    })
    .filter((filter) => filter.filter.length > 0);
  const anyVisible = f
    ? roots.some((el) => subtreeMatches(el, f, intl, filterKind))
    : true;
  if (!anyVisible) {
    return (
      <p style={{ color: 'var(--vscode-descriptionForeground)' }}>
        <FormattedMessage id="trace.noMatches" />
      </p>
    );
  }

  let expected: Expected | null = null;
  let edits: EditTargets | null = null;
  if (test !== undefined) {
    const call = testedScopeCall(roots, test.tested_scope.name);
    expected = new Map(test.variables);
    if (call?.path !== undefined) {
      for (const [name, io] of test.test_outputs.entries()) {
        const exp = io?.value
          ? traceValueFromRuntime(io.value.value)
          : undefined;
        if (exp !== undefined) {
          expected.set(`${call.path}.${name}`, exp);
        }
      }
    }
    if (call !== undefined) {
      edits = {
        testing_scope: test.testing_scope,
        targets: editTargets(call, test),
      };
    }
  }

  const summary =
    expected !== null ? expectationSummary(roots, expected) : undefined;

  if (fromClosestMatch && f.length > 0) {
    roots = closestFilterMatch(roots, f, intl, filterKind);
  }

  const jumpTo = (selector: string): void =>
    gridRef.current
      ?.querySelector(selector)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const withExpected = test !== undefined;
  return (
    <CwdContext.Provider value={cwd ?? ''}>
      <ExpandContext.Provider value={expand ?? null}>
        <ExpectedContext.Provider value={expected}>
          <EditContext.Provider value={edits}>
            <FilterKindContext.Provider value={filterKind}>
              {summary !== undefined && (
                <Summary summary={summary} jumpTo={jumpTo} />
              )}
              <div
                ref={gridRef}
                className="trace-tree"
                style={{
                  ...rootGridStyle,
                  gridTemplateColumns: withExpected
                    ? `minmax(0, 1fr) ${VALUE_COLUMN} ${VALUE_COLUMN} 2em`
                    : `minmax(0, 1fr) ${VALUE_COLUMN}`,
                }}
              >
                <div style={headerRowStyle}>
                  <div style={{ ...headerCellStyle, borderLeft: undefined }} />
                  {withExpected && (
                    <div style={headerCellStyle}>
                      <FormattedMessage id="trace.col.expected" />
                    </div>
                  )}
                  <div style={headerCellStyle}>
                    <FormattedMessage id="trace.col.value" />
                  </div>
                  {withExpected && <div style={headerCellStyle} />}
                </div>
                <ul style={contentsStyle}>
                  {roots.map((el, i) => (
                    <TraceNode
                      key={i}
                      te={el}
                      depth={0}
                      level={0}
                      filters={f}
                      frames={[{ nodes: roots, before: i }]}
                      addFilter={addFilter}
                    />
                  ))}
                </ul>
                {summary !== undefined && summary.missing.length > 0 && (
                  <>
                    <div className="trace-missing" style={missingHeaderStyle}>
                      <FormattedMessage id="trace.missingSection" />
                    </div>
                    {summary.missing.map((path) => (
                      <MissingRow
                        key={path}
                        path={path}
                        value={expected?.get(path) ?? undefined}
                        testing_scope={test?.testing_scope ?? ''}
                        filters={f}
                        addFilter={addFilter}
                      />
                    ))}
                  </>
                )}
              </div>
            </FilterKindContext.Provider>
          </EditContext.Provider>
        </ExpectedContext.Provider>
      </ExpandContext.Provider>
    </CwdContext.Provider>
  );
}

function Summary({
  summary,
  jumpTo,
}: {
  summary: ExpectationSummary;
  jumpTo: (selector: string) => void;
}): ReactElement | null {
  const items: [number, string, string, string][] = [
    [
      summary.mismatches,
      'trace.summary.mismatches',
      'failedMatch',
      '.failedMatch',
    ],
    [
      summary.missing.length,
      'trace.summary.missing',
      'trace-missing-row',
      '.trace-missing',
    ],
    [summary.matches, 'trace.summary.matches', 'successMatch', '.successMatch'],
  ];
  const shown = items.filter(([count]) => count > 0);
  if (shown.length === 0) {
    return null;
  }
  return (
    <div className="trace-summary" style={summaryStyle}>
      {shown.map(([count, id, className, target]) => (
        <span
          key={id}
          className={className}
          style={summaryItemStyle}
          onClick={() => jumpTo(target)}
        >
          <FormattedMessage id={id} values={{ count }} />
        </span>
      ))}
    </div>
  );
}

function MissingRow({
  path,
  value,
  testing_scope,
  filters,
  addFilter,
}: {
  path: string;
  value?: TraceValue;
  testing_scope: string;
  filters: Filter[];
  addFilter: AddFilter;
}): ReactElement {
  const segments = path.split('.');
  const last = segments.pop();
  return (
    <div className="trace-row trace-missing-row" style={rowStyle}>
      <div style={{ ...treeCellStyle, paddingLeft: 22 }} title={path}>
        {segments.length > 0 && (
          <span style={missingPrefixStyle}>{`${segments.join(' / ')} /`}</span>
        )}
        <span style={{ fontWeight: 600 }}>{last}</span>
      </div>
      <div className="trace-data-expected" style={columnCellStyle}>
        {value !== undefined && (
          <ValueText value={value} filters={filters} addFilter={addFilter} />
        )}
      </div>
      <div className="trace-data-value" style={columnCellStyle}>
        —
      </div>
      <div style={editCellStyle}>
        <span
          className="codicon codicon-edit trace-data-edit"
          style={{ cursor: 'pointer' }}
          onClick={() => {
            const message: TraceUpMessage = {
              kind: 'updateData',
              value: [testing_scope, { kind: 'Internal', value: path }],
            };
            getVsCodeApi().postMessage(message);
          }}
        />
      </div>
    </div>
  );
}

function asPin(filter: string | undefined): Filter[] {
  const trimmed = filter?.trim() ?? '';
  return trimmed === '' ? [] : [{ filter: trimmed, option: 'include' }];
}

export default function TracePanel({
  trace,
  cwd,
  test,
  label,
  initialFilter,
  onClose,
  focusOnMount,
  fromClosestMatch,
  spawnPanel,
}: {
  trace: TraceElement[];
  cwd: string;
  test?: TraceTest;
  label?: ReactNode;
  initialFilter?: string;
  onClose?: () => void;
  focusOnMount?: boolean;
  fromClosestMatch?: boolean;
  spawnPanel: SpawnPanel;
}): ReactElement {
  const intl = useIntl();
  const [expand, setExpand] = useState<ExpandCommand | null>(null);
  const expandAll = (open: boolean): void =>
    setExpand((prev) => ({ open, nonce: (prev?.nonce ?? 0) + 1 }));
  const [filter, setFilter] = useState<string>('');

  const [savedFilters, setSavedFilters] = useState<Filter[]>(() =>
    asPin(initialFilter)
  );
  const addFilter = createAddFilter(setSavedFilters);
  const [filterKind, setFilterKind] = useState<FilterKind>('or');

  const menuProps = useTraceMenu(
    useMemo(() => ({ spawnPanel, addFilter }), [addFilter])
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const target = treeRef.current ?? rootRef.current;
    if (focusOnMount !== true || target === null) {
      return;
    }
    const timer = setTimeout(() => {
      target.focus();
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 0);
    return (): void => clearTimeout(timer);
  }, [focusOnMount]);

  return (
    <div
      {...menuProps}
      ref={rootRef}
      tabIndex={focusOnMount === true ? -1 : undefined}
      style={panelStyle}
    >
      <div
        style={{
          display: 'flex',
          gap: 16,
          alignItems: 'center',
          margin: 0,
        }}
      >
        {label && <span style={{ fontWeight: 600 }}>{label}</span>}
        {onClose && (
          <span
            className="codicon codicon-close"
            role="button"
            title={intl.formatMessage({ id: 'trace.closePanel' })}
            style={{ marginLeft: 'auto', cursor: 'pointer' }}
            onClick={onClose}
          />
        )}
      </div>
      <div
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          margin: '8px 0',
        }}
      >
        <VscodeTextfield
          className="trace-filter"
          placeholder={intl.formatMessage({
            id: 'trace.filterPlaceholder',
          })}
          value={filter}
          onInput={(e) => setFilter(fieldValue(e))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addFilter(filter);
              setFilter('');
            }
          }}
          style={{ flex: 1 }}
        >
          <span
            style={{ cursor: 'pointer' }}
            onClick={(e) => {
              e.preventDefault();
              addFilter(filter);
              setFilter('');
            }}
            className="codicon codicon-save"
            slot="content-after"
          />
        </VscodeTextfield>
        <div style={{ display: 'flex', gap: 8 }} className="trace-expand-coll">
          <VscodeButton
            icon="expand-all"
            secondary
            title={intl.formatMessage({ id: 'trace.expandAllTitle' })}
            onClick={() => expandAll(true)}
          >
            <FormattedMessage id="trace.expandAll" />
          </VscodeButton>
          <VscodeButton
            icon="collapse-all"
            secondary
            title={intl.formatMessage({ id: 'trace.collapseAllTitle' })}
            onClick={() => expandAll(false)}
          >
            <FormattedMessage id="trace.collapseAll" />
          </VscodeButton>
        </div>
      </div>
      <FilterPins
        filters={savedFilters}
        setFilters={setSavedFilters}
        kind={filterKind}
        setKind={setFilterKind}
      />
      <TraceTreeView
        trace={trace}
        filters={savedFilters}
        cwd={cwd}
        expand={expand}
        fromClosestMatch={fromClosestMatch}
        test={test}
        filterKind={filterKind}
        addFilter={addFilter}
      />
    </div>
  );
}

// -- Styles -------------------------------------------------------------------

const VALUE_COLUMN = '11em';

const rootGridStyle: CSSProperties = {
  display: 'grid',
  fontFamily: 'var(--vscode-editor-font-family, monospace)',
  fontSize: 'var(--vscode-editor-font-size, 13px)',
  minHeight: 0,
  overflow: 'auto',
};

const panelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
};

const headerRowStyle: CSSProperties = {
  display: 'grid',
  gridColumn: '1 / -1',
  gridTemplateColumns: 'subgrid',
  position: 'sticky',
  top: 0,
  zIndex: 1,
  background: 'var(--vscode-editor-background)',
};

const summaryStyle: CSSProperties = {
  display: 'flex',
  gap: 8,
  margin: '0 0 6px',
  fontSize: '0.9em',
};

const summaryItemStyle: CSSProperties = {
  cursor: 'pointer',
  padding: '0 8px',
  borderRadius: 10,
};

const missingHeaderStyle: CSSProperties = {
  gridColumn: '1 / -1',
  marginTop: 8,
  padding: '3px 6px',
  fontFamily: 'var(--vscode-font-family)',
  fontSize: '0.85em',
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  background: 'var(--vscode-editorGroupHeader-tabsBackground, transparent)',
  borderTop: '1px solid var(--vscode-panel-border, transparent)',
};

const missingPrefixStyle: CSSProperties = {
  flex: '0 1 auto',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  color: 'var(--vscode-descriptionForeground)',
};

const headerCellStyle: CSSProperties = {
  padding: '1px 6px',
  color: 'var(--vscode-descriptionForeground)',
  fontFamily: 'var(--vscode-font-family)',
  fontSize: '0.9em',
  borderBottom: '1px solid var(--vscode-panel-border, transparent)',
  borderLeft: '1px solid var(--vscode-panel-border, transparent)',
};

/** Preformatted block, shared with the error report in `TraceEditor`. */
export const preStyle: React.CSSProperties = {
  background:
    'var(--vscode-textCodeBlock-background, var(--vscode-editor-background))',
  border: '1px solid var(--vscode-panel-border, transparent)',
  padding: 10,
  borderRadius: 2,
  overflow: 'auto',
  maxHeight: '70vh',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
};
