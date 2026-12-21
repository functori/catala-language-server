import {
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { JsonValue } from '../shared/util_client';
import { getVsCodeApi } from '../shared/webviewApi';
import type { CodeToken, TraceUpMessage } from './messages';
import {
  CodeText,
  LocationSnippet,
  candidatePaths,
  inlineCode,
  useSnippet,
} from './LocationSnippet';
import { isSelectingText } from './traceMenu';
import type { AddFilter } from './traceMenu';
import type {
  CodeLocation,
  DependencyFrame,
  Described,
  ScopeVarRole,
  TraceElement,
  TraceKind,
  TraceValue,
} from './traceUtils';
import {
  dependencyValues,
  describeNode,
  filterMatches,
  elementCodeSpan,
  formatTraceValue,
  groupByRole,
  elementMatchState,
  expectedValue,
  inlineTraceValue,
  posText,
  roleColor,
  scopeVarGroupLabel,
  scopeVarRole,
  subtreeHasMismatch,
  subtreeMatches,
  toneColor,
  subScopeCall,
} from './traceUtils';
import {
  CwdContext,
  DependenciesContext,
  EditContext,
  ExpandContext,
  ExpectedContext,
  FilterKindContext,
  TutoContext,
} from './traceContexts';
import { FormattedMessage, useIntl } from 'react-intl';
import type { Filter } from '../FilterPin';
import { HighlightText } from '../shared/Highlight';

// The style of a value shown in a row, after its kind. A style cannot reach
// the ::before and ::after of the value: it sets the variables that the
// .trace-value class of the CSS shows in them.
function traceValueStyle(value: TraceValue, locale: string): CSSProperties {
  switch (value.kind) {
    case 'absent':
      return { fontWeight: 'bold' };
    case 'bool':
      return {
        fontWeight: 'bold',
        color: value.value
          ? 'var(--vscode-testing-iconPassed, var(--vscode-charts-green))'
          : 'var(--vscode-errorForeground, var(--vscode-charts-red))',
      };
    case 'integer':
      return { fontWeight: 'bold' };
    case 'decimal':
      return { fontWeight: 'bold' };
    case 'money':
      switch (locale) {
        case 'fr':
          return { fontWeight: 'bold', '--after': "' €'" } as CSSProperties;
        case 'pl':
          return { fontWeight: 'bold', '--after': "' zł'" } as CSSProperties;
        default:
          return { fontWeight: 'bold', '--before': "'$'" } as CSSProperties;
      }
    case 'date':
      return { fontWeight: 'bold' };
    case 'duration':
      return { fontWeight: 'bold' };
    case 'enum':
      return { fontWeight: 'bold' };
    case 'struct':
      return { fontWeight: 'bold' };
    case 'array':
      return { fontWeight: 'bold' };
  }
}

function relatedLocations(kind: TraceKind): CodeLocation[] {
  const rp = kind.related_pos;
  return Array.isArray(rp) ? (rp as unknown as CodeLocation[]) : [];
}

function formatPos(
  pos: CodeLocation | undefined,
  filters: Filter[],
  inline = false
): ReactElement | null {
  const text = posText(pos);
  if (!pos || !text) {
    return null;
  }
  return <PosLink pos={pos} text={text} inline={inline} filters={filters} />;
}

function PosLink({
  pos,
  text,
  filters,
  inline = false,
}: {
  pos: CodeLocation;
  text: string;
  filters: Filter[];
  inline?: boolean;
}): ReactElement {
  const cwd = useContext(CwdContext);
  const intl = useIntl();
  const onClick = (e: MouseEvent): void => {
    e.stopPropagation();
    const message: TraceUpMessage = {
      kind: 'openLocation',
      files: candidatePaths(cwd, pos.file),
      start: pos.start ?? { line: 1, character: 1 },
      end: pos.end ?? pos.start ?? { line: 1, character: 1 },
    };
    getVsCodeApi().postMessage(message);
  };
  return (
    <a
      onClick={onClick}
      title={intl.formatMessage({ id: 'trace.openLocation' }, { target: text })}
      style={inline ? posLinkInlineStyle : posLinkStyle}
    >
      <HighlightText filters={filters} text={text} />
    </a>
  );
}

function Pill({
  labelId,
  active,
  onToggle,
}: {
  labelId: string;
  active: boolean;
  onToggle: () => void;
}): ReactElement {
  return (
    <span
      // Found and opened by the tutorial, which shows what each pill does.
      data-pill={labelId}
      data-active={active}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      style={active ? { ...pillStyle, ...pillActiveStyle } : pillStyle}
    >
      <FormattedMessage id={labelId} />
    </span>
  );
}

function PillsToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}): ReactElement {
  const intl = useIntl();
  const [hover, setHover] = useState(false);
  return (
    <span
      // Found and opened by the tutorial before it shows a pill.
      data-pills-toggle
      data-active={open}
      className={`pillDetails codicon codicon-${open ? 'remove' : 'ellipsis'}`}
      title={intl.formatMessage({
        id: open ? 'trace.hidePills' : 'trace.showPills',
      })}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={
        hover
          ? { ...pillsToggleStyle, ...pillsToggleHoverStyle }
          : pillsToggleStyle
      }
    />
  );
}

function asCodeLocation(v: JsonValue | undefined): CodeLocation | undefined {
  if (
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof (v as { file?: unknown }).file === 'string'
  ) {
    return v as unknown as CodeLocation;
  }
  return undefined;
}

function isCondition(kind: TraceKind): boolean {
  return kind.kind == 'match_condition' || kind.kind == 'branch_condition';
}

function useExpanded(
  defaultExpanded: boolean,
  filters: Filter[],
  hasMismatch: boolean
): [boolean, Dispatch<SetStateAction<boolean>>] {
  const expandCmd = useContext(ExpandContext);
  const filterKind = useContext(FilterKindContext);
  const filterKey = filters.map((f) => `${f.option}:${f.filter}`).join('\n');
  const include = filters.some((f) => f.option == 'include');
  const [expanded, setExpanded] = useState(
    () =>
      hasMismatch ||
      (expandCmd != null ? expandCmd.open : include || defaultExpanded)
  );
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) {
      setExpanded(include || defaultExpanded);
    }
  }, [filterKey, filterKind, defaultExpanded]);
  useEffect(() => {
    if (mounted.current && expandCmd != null) {
      setExpanded(expandCmd.open);
    }
  }, [expandCmd]);
  useEffect(() => {
    if (mounted.current && hasMismatch) {
      setExpanded(true);
    }
  }, [hasMismatch]);
  useEffect(() => {
    mounted.current = true;
    return (): void => {
      mounted.current = false;
    };
  }, []);
  return [expanded, setExpanded];
}

// -- Components ---------------------------------------------------------------

export default function TraceNode({
  te,
  depth,
  level,
  filters,
  frames,
  addFilter,
  expand,
}: {
  te: TraceElement;
  depth: number;
  level: number;
  filters: Filter[];
  frames: DependencyFrame[];
  addFilter: AddFilter;
  expand?: boolean;
}): ReactElement | null {
  const edits = useContext(EditContext);
  const [showValue, setShowValue] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [showConsequence, setShowConsequence] = useState(false);
  const [showDependencies, setShowDependencies] = useState(false);
  const [showPills, setShowPills] = useState(false);
  const graphs = useContext(DependenciesContext);
  const cwd = useContext(CwdContext);

  const filtering = filters.length > 0;
  const expected = useContext(ExpectedContext);
  const filterKind = useContext(FilterKindContext);
  const intl = useIntl();
  const hasMismatch = expected !== null && subtreeHasMismatch(te, expected);
  const [open, setExpanded] = useExpanded(
    depth < 2 || expand == true,
    filters,
    hasMismatch
  );
  const hidden = filtering && !subtreeMatches(te, filters, intl, filterKind);
  const described: Described = describeNode(te, intl);
  const snippetPos =
    !hidden && described.showsCode
      ? (te.codeSpan ?? elementCodeSpan(te))
      : undefined;
  const withRuleHeader = te.element.kind === 'scope_var';
  // Fetched here, before the hidden nodes leave: short code is shown in the
  // row, longer code behind the code pill.
  const snippet = useSnippet(snippetPos, withRuleHeader);
  const shortCode =
    snippet && isCondition(te.element) ? inlineCode(snippet) : undefined;
  // Not shown while the code is fetched: it may turn out short.
  const codePill =
    snippetPos !== undefined &&
    snippet !== undefined &&
    shortCode === undefined;
  if (hidden) {
    return null;
  }
  const [childFilters] = filtering
    ? filterMatches(te, filters, intl, filterKind)
    : [[]];
  const state = expected !== null ? elementMatchState(expected, te) : undefined;
  const expectedOfRow =
    expected !== null ? expectedValue(expected, te) : undefined;
  // The kind of a scope variable: the targets of steps of the tutorial.
  const kind =
    te.element.kind === 'scope_var' ? described.className : undefined;
  const accentColor =
    te.element.kind === 'assertion'
      ? !te.trace
        ? 'var(--vscode-testing-iconPassed, var(--vscode-charts-green))'
        : 'var(--vscode-errorForeground)'
      : toneColor(described.tone);
  const related =
    te.element.kind === 'error' ? relatedLocations(te.element) : [];
  const children = te.trace ?? [];
  const hasChildren = children.length > 0;
  const expandable = hasChildren || related.length > 0;
  const expandChildren = subScopeCall(te) && children.length == 1;
  const containerValue =
    te.element.kind !== 'if_branching' &&
    te.element.kind !== 'scope_call' &&
    te.value !== undefined &&
    inlineTraceValue(te.value, intl) === undefined
      ? formatTraceValue(te.value, intl, 'en', true)
      : undefined;
  const dependencies = dependencyValues(graphs, te, cwd, frames);
  const consPos =
    te.element.kind === 'exception' &&
    te.value?.kind === 'bool' &&
    te.value.value === true
      ? asCodeLocation(te.element.cons_pos)
      : undefined;
  const conditionsCount = [
    containerValue !== undefined,
    codePill,
    dependencies.length > 0,
    consPos !== undefined,
  ].filter(Boolean).length;
  const editTarget = edits?.targets.get(te);
  const rowTitle = [described.label, described.detail]
    .filter((s) => s !== undefined && s !== '')
    .join(' ');
  return (
    <li style={contentsStyle}>
      <div
        className={
          ['trace-row', kind, state === 'mismatch' ? 'failedMatch' : undefined]
            .filter(Boolean)
            .join(' ') || undefined
        }
        style={{
          ...rowStyle,
          cursor: expandable ? 'pointer' : 'default',
        }}
        onClick={() =>
          expandable && !isSelectingText() && setExpanded((e) => !e)
        }
      >
        <div
          style={{ ...treeCellStyle, ...indentStyle(level) }}
          title={rowTitle}
        >
          {expandable ? (
            <span
              className={`codicon codicon-chevron-${open ? 'down' : 'right'}`}
              style={chevronStyle}
            />
          ) : (
            <span style={chevronStyle} />
          )}
          <span style={{ ...symbolStyle, color: accentColor }}>
            {described.symbol}
          </span>
          {described.label && (
            <span style={{ ...labelStyle, color: accentColor }}>
              <HighlightText filters={filters} text={described.label} />
            </span>
          )}
          {shortCode !== undefined &&
            snippetPos &&
            te.element.kind == 'branch_condition' && (
              <CodeView code={shortCode} pos={snippetPos} filters={filters} />
            )}
          {codePill && te.element.kind == 'branch_condition' && (
            <Pill
              labelId="trace.code"
              active={showCode}
              onToggle={() => setShowCode((v) => !v)}
            />
          )}
          {described.detail && (
            <DetailView detail={described.detail} filters={filters} />
          )}
          <ExceptionStatus te={te} />
          {shortCode !== undefined &&
            snippetPos &&
            te.element.kind != 'branch_condition' && (
              <CodeView code={shortCode} pos={snippetPos} filters={filters} />
            )}
          <span style={pillsStyle}>
            {conditionsCount > 1 && (
              <PillsToggle
                open={showPills}
                onToggle={() => {
                  // Folding the pills closes what they had opened.
                  if (showPills) {
                    setShowValue(false);
                    setShowCode(false);
                    setShowDependencies(false);
                    setShowConsequence(false);
                  }
                  setShowPills(!showPills);
                }}
              />
            )}
            {/* Kept in the page when folded, for the tutorial to find them. */}
            {(conditionsCount == 1 || showPills) && (
              <span style={pillListStyle}>
                {containerValue !== undefined && (
                  <Pill
                    labelId="trace.value"
                    active={showValue}
                    onToggle={() => setShowValue((v) => !v)}
                  />
                )}
                {codePill && te.element.kind != 'branch_condition' && (
                  <Pill
                    labelId="trace.code"
                    active={showCode}
                    onToggle={() => setShowCode((v) => !v)}
                  />
                )}
                {dependencies.length > 0 && (
                  <Pill
                    labelId="trace.dependencies"
                    active={showDependencies}
                    onToggle={() => setShowDependencies((v) => !v)}
                  />
                )}
                {consPos && (
                  <Pill
                    labelId="trace.consequence"
                    active={showConsequence}
                    onToggle={() => setShowConsequence((v) => !v)}
                  />
                )}
              </span>
            )}
          </span>
        </div>
        <div
          className={
            state === 'match'
              ? 'trace-data-value successMatch'
              : 'trace-data-value'
          }
          style={columnCellStyle}
        >
          {described.showsValue &&
            te.element.kind !== 'exception' &&
            te.value !== undefined && (
              <ValueText
                value={te.value}
                filters={filters}
                addFilter={addFilter}
                onOpen={
                  containerValue !== undefined
                    ? (): void => setShowValue((v) => !v)
                    : undefined
                }
              />
            )}
        </div>
        {expected !== null && (
          <div className="trace-data-expected" style={columnCellStyle}>
            {expectedOfRow !== undefined && (
              <ValueText
                value={expectedOfRow}
                filters={filters}
                addFilter={addFilter}
              />
            )}
          </div>
        )}
        {expected !== null && (
          <div style={editCellStyle}>
            {editTarget !== undefined && edits !== null && (
              <span
                className="codicon codicon-edit trace-data-edit"
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  const message: TraceUpMessage = {
                    kind: 'updateData',
                    value: [edits.testing_scope, editTarget],
                  };
                  getVsCodeApi().postMessage(message);
                }}
              />
            )}
          </div>
        )}
      </div>
      {showValue && containerValue !== undefined && (
        <BoxRow level={level}>
          <pre style={containerValueStyle}>{containerValue}</pre>
        </BoxRow>
      )}
      {showDependencies && dependencies.length > 0 && (
        <BoxRow level={level}>
          {/* Pointed at by the tutorial. */}
          <div data-dependencies style={dependencyListStyle}>
            {dependencies.map((d) => {
              const shown =
                d.value === undefined
                  ? undefined
                  : inlineTraceValue(d.value, intl);
              const detail =
                d.value !== undefined && shown === undefined
                  ? formatTraceValue(d.value, intl, 'en', true)
                  : undefined;
              const label = intl.formatMessage(
                { id: 'trace.filterOn' },
                { name: d.name }
              );
              return (
                <span
                  key={d.name}
                  style={dependencyPillStyle}
                  title={detail === undefined ? label : `${label}\n${detail}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    addFilter(d.name);
                  }}
                >
                  {d.name}
                  {shown !== undefined && (
                    <span style={dependencyValueStyle}>{shown}</span>
                  )}
                </span>
              );
            })}
          </div>
        </BoxRow>
      )}
      {showCode && codePill && snippetPos && (
        <BoxRow level={level}>
          <LocationSnippet
            pos={snippetPos}
            filters={filters}
            withRuleHeader={withRuleHeader}
          />
        </BoxRow>
      )}
      {showConsequence && consPos && (
        <BoxRow level={level}>
          <LocationSnippet pos={consPos} filters={filters} />
        </BoxRow>
      )}
      {open && expandable && (
        <div className="expanded" style={contentsStyle}>
          {related.length > 0 && (
            <BoxRow level={level} style={relatedStyle}>
              <span style={{ color: 'var(--vscode-descriptionForeground)' }}>
                <FormattedMessage id="trace.relatedLocations" />
              </span>
              {related.map((r, i) => (
                <span key={i}>{formatPos(r, filters, true)}</span>
              ))}
            </BoxRow>
          )}
          {hasChildren && (
            <ul style={contentsStyle}>
              {childEntries(te, children).map((entry) => {
                // Each child keeps its index in the trace: dependency lookups
                // rely on it.
                const renderChild = (
                  c: TraceElement,
                  i: number,
                  childLevel = level + 1
                ): ReactElement => (
                  <TraceNode
                    key={i}
                    te={c}
                    depth={depth + 1}
                    level={childLevel}
                    filters={childFilters}
                    frames={[{ nodes: children, before: i }, ...frames]}
                    addFilter={addFilter}
                    expand={expandChildren}
                  />
                );
                return entry.kind === 'group' ? (
                  <ScopeVarGroup
                    key={`group-${entry.role}`}
                    role={entry.role}
                    members={entry.members}
                    filters={childFilters}
                    renderMember={(c, i) => renderChild(c, i, level + 2)}
                    depth={depth}
                    level={level + 1}
                  />
                ) : (
                  renderChild(entry.te, entry.index)
                );
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function BoxRow({
  level,
  style,
  children,
}: {
  level: number;
  style?: CSSProperties;
  children: ReactNode;
}): ReactElement {
  const expected = useContext(ExpectedContext);
  return (
    <div style={rowStyle}>
      <div style={{ ...boxStyle(level), ...style }}>{children}</div>
      {Array.from({ length: expected !== null ? 3 : 1 }, (_, i) => (
        <div key={i} style={fillerCellStyle} />
      ))}
    </div>
  );
}

type ChildEntry =
  | { kind: 'node'; te: TraceElement; index: number }
  | { kind: 'group'; role: ScopeVarRole; members: [TraceElement, number][] };

// The children of a node as they are shown. Under a scope call, the scope
// variables are gathered into one group per role, in the order above, where
// the first of them stands in the trace; each group keeps the trace order, and
// so do the other children. Each child comes with its index in the trace.
function childEntries(
  te: TraceElement,
  children: TraceElement[]
): ChildEntry[] {
  if (te.element.kind !== 'scope_call') {
    return children.map((c, index) => {
      if (
        c.element.kind == 'branch_condition' &&
        children[index + 1]?.element.kind == 'match_branching'
      ) {
        c.element.kind = 'match_condition';
      }
      return { kind: 'node', te: c, index };
    });
  }
  const scopeVars: [TraceElement, number][] = [];
  const entries: ChildEntry[] = [];
  let groupsAt: number | undefined;
  children.forEach((c, index) => {
    if (c.element.kind !== 'scope_var') {
      if (
        c.element.kind == 'branch_condition' &&
        children[index + 1]?.element.kind == 'match_branching'
      ) {
        c.element.kind = 'match_condition';
      }
      entries.push({ kind: 'node', te: c, index });
      return;
    }
    groupsAt ??= entries.length;
    scopeVars.push([c, index]);
  });
  if (groupsAt === undefined) return entries;
  const groups = groupByRole(scopeVars, ([c]) => scopeVarRole(c.element)).map(
    ({ role, members }): ChildEntry => ({ kind: 'group', role, members })
  );
  entries.splice(groupsAt, 0, ...groups);
  return entries;
}

// The scope variables of one role under a scope call: the results show as
// soon as the scope call is opened, the other groups are folded.
function ScopeVarGroup({
  role,
  members,
  filters,
  renderMember,
  depth,
  level,
}: {
  role: ScopeVarRole;
  members: [TraceElement, number][];
  filters: Filter[];
  depth: number;
  level: number;
  renderMember: (te: TraceElement, index: number) => ReactElement;
}): ReactElement | null {
  const intl = useIntl();
  const expected = useContext(ExpectedContext);
  const filterKind = useContext(FilterKindContext);
  const tuto = useContext(TutoContext);
  const hasMismatch =
    expected !== null && members.some(([c]) => subtreeHasMismatch(c, expected));
  const [expanded, setExpanded] = useExpanded(
    (tuto && depth < 2) || role === 'output',
    filters,
    hasMismatch
  );
  // The variables the filters keep: they alone are counted and listed.
  const shown =
    filters.length > 0
      ? members.filter(([c]) => subtreeMatches(c, filters, intl, filterKind))
      : members;
  if (shown.length === 0) {
    return null;
  }
  const color = roleColor(role);
  return (
    <li style={contentsStyle}>
      <div
        className="trace-row"
        style={{ ...rowStyle, cursor: 'pointer' }}
        onClick={() => !isSelectingText() && setExpanded((e) => !e)}
      >
        <div
          style={{
            ...treeCellStyle,
            ...indentStyle(level),
            gridColumn: '1 / -1',
          }}
        >
          <span
            className={`codicon codicon-chevron-${expanded ? 'down' : 'right'}`}
            style={chevronStyle}
          />
          <span style={{ ...labelStyle, color }}>
            <FormattedMessage id={scopeVarGroupLabel[role]} />
          </span>
          <span style={detailStyle}>({shown.length})</span>
        </div>
      </div>
      {expanded && (
        <div className="expanded" style={contentsStyle}>
          <ul style={contentsStyle}>
            {shown.map(([c, i]) => renderMember(c, i))}
          </ul>
        </div>
      )}
    </li>
  );
}

// The code of a node, short enough to be shown in its row: in place of the
// code pill, as ValueView shows a short value in place of the value pill.
function CodeView({
  code,
  pos,
  filters,
}: {
  code: { text: string; tokens: CodeToken[] };
  pos: CodeLocation;
  filters: Filter[];
}): ReactElement {
  const cwd = useContext(CwdContext);
  const intl = useIntl();
  const onClick = (e: MouseEvent): void => {
    e.stopPropagation();
    const message: TraceUpMessage = {
      kind: 'openLocation',
      files: candidatePaths(cwd, pos.file),
      start: pos.start,
      end: pos.end,
    };
    getVsCodeApi().postMessage(message);
  };
  return (
    <code
      style={inlineCodeStyle}
      title={intl.formatMessage(
        { id: 'trace.openLocation' },
        { target: posText(pos) }
      )}
      onClick={onClick}
    >
      <CodeText text={code.text} tokens={code.tokens} filters={filters} />
    </code>
  );
}

function ExceptionStatus({ te }: { te: TraceElement }): ReactElement | null {
  if (te.element.kind !== 'exception') {
    return null;
  }
  const fulfilled = te.value?.kind === 'bool' && te.value.value === true;
  return (
    <span
      style={{
        fontWeight: 600,
        color: fulfilled
          ? 'var(--vscode-testing-iconPassed, var(--vscode-charts-green))'
          : 'var(--vscode-charts-yellow, var(--vscode-descriptionForeground))',
      }}
    >
      <FormattedMessage
        id={fulfilled ? 'trace.fulfilled' : 'trace.notFulfilled'}
      />
    </span>
  );
}

function containerSummary(value: TraceValue): string | undefined {
  switch (value.kind) {
    case 'enum':
      return value.ctor;
    case 'struct':
      return '{…}';
    case 'array':
      return `[${value.values.length}]`;
    default:
      return undefined;
  }
}

export function ValueText({
  value,
  filters,
  addFilter,
  onOpen,
}: {
  value: TraceValue;
  filters: Filter[];
  addFilter: AddFilter;
  onOpen?: () => void;
}): ReactElement | null {
  const intl = useIntl();
  const text =
    value.kind === 'absent'
      ? intl.formatMessage({ id: 'trace.absent' })
      : inlineTraceValue(value, intl);
  if (text !== undefined) {
    return (
      <span
        className="trace-value"
        style={{ ...traceValueStyle(value, intl.locale), ...valueStyle }}
        title={text}
        onClick={(e) => {
          e.stopPropagation();
          addFilter(text);
        }}
      >
        <HighlightText filters={filters} text={text} />
      </span>
    );
  }
  const summary = containerSummary(value);
  if (summary === undefined) {
    return null;
  }
  return (
    <span
      style={
        onOpen !== undefined ? { ...valueStyle, ...enumCtorStyle } : valueStyle
      }
      title={formatTraceValue(value, intl, 'en', true)}
      onClick={(e) => {
        if (onOpen === undefined) return;
        e.stopPropagation();
        onOpen();
      }}
    >
      <HighlightText filters={filters} text={summary} />
    </span>
  );
}

// -- Styles -------------------------------------------------------------------

export const contentsStyle: CSSProperties = {
  display: 'contents',
};

const INDENT = 16;

const columnBorder = '1px solid var(--vscode-panel-border, transparent)';

function indentStyle(level: number): CSSProperties {
  return {
    paddingLeft: level * INDENT,
    backgroundImage: `repeating-linear-gradient(to right, transparent 0 ${INDENT / 2}px, var(--vscode-tree-indentGuidesStroke, var(--vscode-panel-border, transparent)) ${INDENT / 2}px ${INDENT / 2 + 1}px, transparent ${INDENT / 2 + 1}px ${INDENT}px)`,
    backgroundSize: `${level * INDENT}px 100%`,
    backgroundRepeat: 'no-repeat',
  };
}

function boxStyle(level: number): CSSProperties {
  return {
    ...indentStyle(level + 1),
    gridColumn: '1',
    minWidth: 0,
    overflowX: 'auto',
  };
}

const fillerCellStyle: CSSProperties = { borderLeft: columnBorder };

export const rowStyle: CSSProperties = {
  display: 'grid',
  gridColumn: '1 / -1',
  gridTemplateColumns: 'subgrid',
};

export const treeCellStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '1px 0',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  minWidth: 0,
};

export const columnCellStyle: CSSProperties = {
  padding: '1px 6px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  borderLeft: columnBorder,
};

export const editCellStyle: CSSProperties = {
  ...columnCellStyle,
  textAlign: 'center',
  color: 'var(--vscode-descriptionForeground)',
};

const enumCtorStyle: CSSProperties = {
  cursor: 'pointer',
  textDecoration: 'underline dotted',
};

const pillsStyle: CSSProperties = {
  display: 'inline-flex',
  gap: 4,
  marginLeft: 16,
};

const pillListStyle: CSSProperties = {
  display: 'inline-flex',
  gap: 4,
};

// A small framed button, so that it reads as one, darkened on hover.
const pillsToggleStyle: CSSProperties = {
  cursor: 'pointer',
  userSelect: 'none',
  alignSelf: 'center',
  padding: '0 2px',
  borderRadius: 4,
  border: '1px solid var(--vscode-widget-border, currentColor)',
  color: 'var(--vscode-descriptionForeground)',
};

const pillsToggleHoverStyle: CSSProperties = {
  background: 'var(--vscode-toolbar-hoverBackground)',
  color: 'var(--vscode-foreground)',
};

const pillStyle: CSSProperties = {
  cursor: 'pointer',
  userSelect: 'none',
  fontSize: '0.8em',
  padding: '0 6px',
  borderRadius: 8,
  border: '1px solid currentColor',
  color: 'var(--vscode-descriptionForeground)',
};

const pillActiveStyle: CSSProperties = {
  background: 'var(--vscode-badge-background)',
  color: 'var(--vscode-badge-foreground)',
};

const dependencyListStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 6,
  margin: '2px 0 4px 22px',
};

const dependencyValueStyle: CSSProperties = {
  marginLeft: 6,
  color: 'var(--vscode-debugTokenExpression-value, var(--vscode-foreground))',
};

const dependencyPillStyle: CSSProperties = {
  cursor: 'pointer',
  userSelect: 'none',
  fontFamily: 'var(--vscode-editor-font-family, monospace)',
  padding: '1px 8px',
  borderRadius: 4,
  border: '1px solid var(--vscode-widget-border, transparent)',
  background: 'var(--vscode-editorWidget-background)',
  color: 'var(--vscode-foreground)',
};

const inlineCodeStyle: CSSProperties = {
  cursor: 'pointer',
  padding: '0 4px',
  borderRadius: 2,
  fontFamily: 'var(--vscode-editor-font-family, monospace)',
  background:
    'var(--vscode-textCodeBlock-background, var(--vscode-editor-background))',
  border: '1px solid var(--vscode-panel-border, transparent)',
};

const containerValueStyle: CSSProperties = {
  margin: '2px 0 4px 22px',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  fontFamily: 'var(--vscode-editor-font-family, monospace)',
  color: 'var(--vscode-debugTokenExpression-value, var(--vscode-foreground))',
};

const chevronStyle: CSSProperties = {
  display: 'inline-block',
  width: 16,
  flex: '0 0 auto',
  textAlign: 'center',
};

const symbolStyle: CSSProperties = {
  display: 'inline-block',
  width: '1.1em',
  flex: '0 0 auto',
  textAlign: 'center',
};

// A state variable is named 'a#b': shown as 'a in state b', where only the
// variable and the state have the detail style
function DetailView({
  detail,
  filters,
}: {
  detail: string;
  filters: Filter[];
}): ReactElement {
  const i = detail.indexOf('#');
  if (i < 0) {
    return (
      <span
        className="trace-node-label"
        style={{ ...detailStyle, ...ellipsisStyle }}
      >
        <HighlightText filters={filters} text={detail} />
      </span>
    );
  }
  return (
    <span className="trace-node-label" style={ellipsisStyle}>
      <span style={detailStyle}>
        <HighlightText filters={filters} text={detail.slice(0, i)} />
      </span>{' '}
      <FormattedMessage id="trace.kind.inState" />{' '}
      <span style={detailStyle}>
        <HighlightText filters={filters} text={detail.slice(i + 1)} />
      </span>
    </span>
  );
}

const ellipsisStyle: CSSProperties = {
  flex: '0 1 auto',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

const labelStyle: CSSProperties = {
  fontWeight: 600,
};

const detailStyle: CSSProperties = {
  color:
    'var(--vscode-symbolIcon-variableForeground, var(--vscode-foreground))',
};

const valueStyle: CSSProperties = {
  color: 'var(--vscode-debugTokenExpression-value, var(--vscode-foreground))',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

const relatedStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  margin: '2px 0 4px 22px',
  fontSize: '0.9em',
};

const posLinkStyle: CSSProperties = {
  color: 'var(--vscode-textLink-foreground)',
  fontSize: '0.85em',
  marginLeft: 'auto',
  paddingLeft: 12,
  cursor: 'pointer',
  textDecoration: 'none',
};

const posLinkInlineStyle: CSSProperties = {
  color: 'var(--vscode-textLink-foreground)',
  fontSize: '0.85em',
  cursor: 'pointer',
  textDecoration: 'none',
};
