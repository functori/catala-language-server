import {
  type CSSProperties,
  Fragment,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';
import { useIntl } from 'react-intl';
import { VscodeToolbarButton } from '@vscode-elements/react-elements';
import { getVsCodeApi } from '../shared/webviewApi';
import { filterMatchStyle } from '../shared/Highlight';
import { splitOnTerms } from '../shared/util';
import type { Filter } from '../FilterPin';
import type { CodeToken, TraceDownMessage, TraceUpMessage } from './messages';
import type { CodeLocation } from './traceUtils';
import { isAbsolutePath, posText, resolvePath } from './traceUtils';
import { CwdContext } from './traceContexts';

export function candidatePaths(cwd: string, file: string): string[] {
  const direct = resolvePath(cwd, file);
  if (isAbsolutePath(file)) {
    return [direct];
  }
  return [direct, resolvePath(cwd, `_build/${file}`)];
}

// -- Fetching the source lines ------------------------------------------------

type SourceLine = { text: string; tokens: CodeToken[] };

type Extract = ({ file: string } & SourceLine) | null;

const extractCache = new Map<string, Extract>();
const pendingExtracts = new Map<number, (extract: Extract) => void>();
let extractSeq = 0;
let extractListenerAttached = false;

function ensureExtractListener(): void {
  if (extractListenerAttached) {
    return;
  }
  extractListenerAttached = true;
  window.addEventListener('message', (event: MessageEvent): void => {
    const m = event.data as TraceDownMessage;
    if (m?.kind === 'extract') {
      const callback = pendingExtracts.get(m.id);
      if (callback) {
        pendingExtracts.delete(m.id);
        callback(
          m.text === null || m.file === undefined
            ? null
            : { file: m.file, text: m.text, tokens: m.tokens ?? [] }
        );
      }
    }
  });
}

function fetchExtract(files: string[], line: number): Promise<Extract> {
  const key = `${files.join('\u0000')}:${line}`;
  const cached = extractCache.get(key);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }
  ensureExtractListener();
  const id = extractSeq++;
  return new Promise<Extract>((resolve) => {
    pendingExtracts.set(id, resolve);
    const message: TraceUpMessage = {
      kind: 'requestExtract',
      id,
      files,
      line,
    };
    getVsCodeApi().postMessage(message);
  }).then((result) => {
    extractCache.set(key, result);
    return result;
  });
}

// -- Rule headers --------------------------------------------------------------

// A rule's position starts at its condition, which can sit a few lines below
// `definition x under condition`: the header is recovered from the source.
const RULE_PREFIX_WORD = '(?:label|étiquette|etykieta|exception|wyjątek)';
const RULE_KEYWORD = '(?:definition|définition|definicja|rule|règle|zasada)';
const RULE_HEADER = new RegExp(
  `^\\s*(?:${RULE_PREFIX_WORD}\\s.*\\s)?${RULE_KEYWORD}(?:\\s|$)`
);
const RULE_PREFIX = new RegExp(`^\\s*${RULE_PREFIX_WORD}(?:\\s|$)`);
const HEADER_LOOKBACK = 4;

/** How many of the lines [above] the snippet, nearest last, start its rule. */
function headerLines(above: string[], first: string): number {
  let top = above.length;
  if (!RULE_HEADER.test(first)) {
    top--;
    while (
      top >= 0 &&
      above[top].trim() !== '' &&
      !RULE_HEADER.test(above[top])
    )
      top--;
    if (top < 0 || above[top].trim() === '') return 0;
  }
  while (top > 0 && RULE_PREFIX.test(above[top - 1])) top--;
  return above.length - top;
}

// -- Cutting the snippet to its columns ---------------------------------------

function clipTokens(
  tokens: CodeToken[],
  from: number,
  to: number
): CodeToken[] {
  return tokens.flatMap((t) => {
    const start = Math.max(t.start, from);
    const end = Math.min(t.end, to);
    return start < end ? [{ ...t, start, end }] : [];
  });
}

function shiftTokens(tokens: CodeToken[], by: number): CodeToken[] {
  return tokens.map((t) => ({ ...t, start: t.start + by, end: t.end + by }));
}

/** The [lines] of a snippet, its last one being [pos.end.line], cut to the
    columns of [pos] (counted from 1, the end one excluded): what comes before
    the start is blanked rather than removed, so that the next lines stay
    aligned, then the indentation the lines share is replaced by one space.
    Without [cutStart], the first line is kept whole. */
function cutToColumns(
  lines: SourceLine[],
  pos: CodeLocation,
  cutStart: boolean
): SourceLine[] {
  const last = lines.length - 1;
  const cut = lines.map((line, i) => {
    let { text, tokens } = line;
    if (i === last && pos.end.character > 0) {
      text = text.slice(0, pos.end.character - 1);
      tokens = clipTokens(tokens, 0, text.length);
    }
    if (i === 0 && cutStart && pos.start.character > 0) {
      const from = Math.min(pos.start.character - 1, text.length);
      text = ' '.repeat(from) + text.slice(from);
      tokens = clipTokens(tokens, from, text.length);
    }
    return { text, tokens };
  });
  // The indentation the lines share, blank lines aside: it is removed below.
  const indent = Math.min(
    ...cut
      .filter((l) => l.text.trim() !== '')
      .map((l) => l.text.length - l.text.trimStart().length)
  );
  const dedented = Number.isFinite(indent)
    ? cut.map((l) => ({
        text: l.text.slice(indent),
        tokens: shiftTokens(clipTokens(l.tokens, indent, Infinity), -indent),
      }))
    : cut;
  // One space before each line, added once the indentation is removed: taking
  // it from the indentation could cut the code of a line that has none.
  return dedented.map((l) => ({
    text: ` ${l.text}`,
    tokens: shiftTokens(l.tokens, 1),
  }));
}

function joinLines(lines: SourceLine[]): SourceLine {
  let at = 0;
  const tokens: CodeToken[] = [];
  for (const line of lines) {
    tokens.push(...shiftTokens(line.tokens, at));
    at += line.text.length + 1;
  }
  return { text: lines.map((l) => l.text).join('\n'), tokens };
}

// -- Coloring the code ---------------------------------------------------------

const typeColor =
  'var(--vscode-debugTokenExpression-type, var(--vscode-symbolIcon-classForeground))';

const TOKEN_STYLES: [string, CSSProperties | undefined][] = [
  [
    'comment',
    { color: 'var(--vscode-descriptionForeground)', fontStyle: 'italic' },
  ],
  ['string', { color: 'var(--vscode-debugTokenExpression-string)' }],
  ['constant.numeric', { color: 'var(--vscode-debugTokenExpression-number)' }],
  ['constant', { color: 'var(--vscode-debugTokenExpression-boolean)' }],
  ['keyword.operator', undefined],
  ['keyword.control', { color: 'var(--vscode-debugTokenExpression-name)' }],
  ['keyword', { color: 'var(--vscode-debugTokenExpression-boolean)' }],
  [
    'entity.name.function',
    { color: 'var(--vscode-symbolIcon-functionForeground)' },
  ],
  ['entity.name.class', { color: typeColor }],
  ['support.type', { color: typeColor }],
];

function tokenStyle(scope: string): CSSProperties | undefined {
  return TOKEN_STYLES.find(
    ([prefix]) => scope === prefix || scope.startsWith(`${prefix}.`)
  )?.[1];
}

export function CodeText({
  text,
  tokens,
  filters,
}: SourceLine & { filters: Filter[] }): ReactElement {
  const marks: [number, number][] = [];
  let at = 0;
  for (const chunk of splitOnTerms(text, filters)) {
    if (chunk.match) marks.push([at, at + chunk.text.length]);
    at += chunk.text.length;
  }
  const cuts = new Set([0, text.length]);
  for (const t of tokens) cuts.add(t.start).add(t.end);
  for (const [start, end] of marks) cuts.add(start).add(end);
  const bounds = [...cuts].sort((a, b) => a - b);
  return (
    <>
      {bounds.slice(1).map((end, i) => {
        const start = bounds[i];
        const piece = text.slice(start, end);
        const token = tokens.find((t) => t.start <= start && start < t.end);
        const style = token === undefined ? undefined : tokenStyle(token.scope);
        const colored =
          style === undefined ? piece : <span style={style}>{piece}</span>;
        return marks.some(([s, e]) => s <= start && start < e) ? (
          <mark key={start} style={filterMatchStyle}>
            {colored}
          </mark>
        ) : (
          <Fragment key={start}>{colored}</Fragment>
        );
      })}
    </>
  );
}

// -- Components ----------------------------------------------------------------

function SnippetBlock({
  pos,
  file,
  children,
}: {
  pos: CodeLocation;
  file: string;
  children: ReactNode;
}): ReactElement {
  const intl = useIntl();
  const openLocation = (e: MouseEvent): void => {
    e.stopPropagation();
    const message: TraceUpMessage = {
      kind: 'openLocation',
      files: [file],
      start: pos.start,
      end: pos.end,
    };
    getVsCodeApi().postMessage(message);
  };
  const label = intl.formatMessage(
    { id: 'trace.openLocation' },
    { target: posText(pos) }
  );
  return (
    <div style={snippetStyle}>
      <pre style={sourceStyle}>{children}</pre>
      <VscodeToolbarButton
        icon="go-to-file"
        label={label}
        title={label}
        style={openButtonStyle}
        onClick={openLocation}
      />
    </div>
  );
}

/** The code at [pos], cut to its columns, and the file it was found in:
    undefined while it is fetched, null when it is not found or without
    [pos]. */
export function useSnippet(
  pos: CodeLocation | undefined,
  withRuleHeader = false
): ({ file: string } & SourceLine) | null | undefined {
  const cwd = useContext(CwdContext);
  const startLine = pos?.start.line ?? 0;
  const endLine = Math.max(startLine, pos?.end.line ?? 0);
  const firstLine = withRuleHeader
    ? Math.max(1, startLine - HEADER_LOOKBACK)
    : startLine;
  const [extracts, setExtracts] = useState<Extract[] | null>(null);
  // The callers build [pos] anew at each render: the fetch depends on what it
  // locates, not on the object.
  const key = pos === undefined ? '' : `${pos.file}:${firstLine}-${endLine}`;
  useEffect(() => {
    setExtracts(null);
    if (pos === undefined) return;
    let cancelled = false;
    const nums: number[] = [];
    for (let l = firstLine; l <= endLine; l++) nums.push(l);
    void Promise.all(
      nums.map((l) => fetchExtract(candidatePaths(cwd, pos.file), l))
    ).then((found) => {
      if (!cancelled) setExtracts(found);
    });
    return (): void => {
      cancelled = true;
    };
  }, [cwd, key]);

  if (pos === undefined) return null;
  if (extracts === null) return undefined;
  const asLine = (e: Extract): SourceLine =>
    e === null ? { text: '', tokens: [] } : { text: e.text, tokens: e.tokens };
  const above = extracts.slice(0, startLine - firstLine).map(asLine);
  const body = extracts.slice(startLine - firstLine);
  const file = body.find((e) => e !== null)?.file;
  if (file === undefined) return null;
  const lines = body.map(asLine);
  const header = above.slice(
    above.length -
      headerLines(
        above.map((l) => l.text),
        lines[0].text
      )
  );
  // A rule header, above or on the first line, is shown whole.
  const cutStart =
    header.length === 0 && !(withRuleHeader && RULE_HEADER.test(lines[0].text));
  return {
    file,
    ...joinLines(cutToColumns([...header, ...lines], pos, cutStart)),
  };
}

// The longest code shown in the row of a node, rather than behind a pill.
const INLINE_CODE_MAX = 20;

/** The code of a snippet, when it is short enough to be shown in the row of
    its node: on one line, of at most INLINE_CODE_MAX characters. */
export function inlineCode({
  text,
  tokens,
}: SourceLine): SourceLine | undefined {
  const code = text.trim();
  const leading = text.length - text.trimStart().length;
  return code !== '' &&
    !code.includes('\n') &&
    (code.length <= INLINE_CODE_MAX || !code.includes(' '))
    ? {
        text: code,
        tokens: shiftTokens(
          clipTokens(tokens, leading, leading + code.length),
          -leading
        ),
      }
    : undefined;
}

export function LocationSnippet({
  pos,
  filters,
  withRuleHeader = false,
}: {
  pos: CodeLocation;
  filters: Filter[];
  withRuleHeader?: boolean;
}): ReactElement | null {
  const snippet = useSnippet(pos, withRuleHeader);
  if (!snippet) {
    return null;
  }
  return (
    <SnippetBlock pos={pos} file={snippet.file}>
      <CodeText text={snippet.text} tokens={snippet.tokens} filters={filters} />
    </SnippetBlock>
  );
}

// -- Styles --------------------------------------------------------------------

const snippetStyle: CSSProperties = {
  display: 'inline-block',
  position: 'relative',
  margin: '2px 0 4px 22px',
  maxWidth: 'calc(100% - 22px)',
};

// The open button (22×22 px, placed 2 px from the top and 4 px from the right)
// must fit in the code: the code leaves room on its right for it, and is at
// least as high, even on a single line.
const sourceStyle: CSSProperties = {
  margin: 0,
  padding: '2px 32px 2px 6px',
  minHeight: 26,
  boxSizing: 'border-box',
  background:
    'var(--vscode-textCodeBlock-background, var(--vscode-editor-background))',
  border: '1px solid var(--vscode-panel-border, transparent)',
  borderRadius: 2,
  overflowX: 'auto',
  whiteSpace: 'pre',
  userSelect: 'text',
  fontFamily: 'var(--vscode-editor-font-family, monospace)',
};

// Placed over the corner of the code.
const openButtonStyle: CSSProperties = {
  position: 'absolute',
  top: 2,
  right: 4,
  background: 'var(--vscode-button-background)',
  borderRadius: 5,
  ['--vscode-icon-foreground' as string]: 'var(--vscode-button-foreground)',
};
