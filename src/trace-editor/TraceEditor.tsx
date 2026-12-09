import {
  type ReactElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import type { WebviewApi } from 'vscode-webview';
import {
  VscodeButton,
  VscodeOption,
  VscodeProgressRing,
  VscodeSingleSelect,
  VscodeTabHeader,
  VscodeTabPanel,
  VscodeTabs,
  VscodeTextfield,
  VscodeToolbarButton,
} from '@vscode-elements/react-elements';
import { setVsCodeApi } from '../shared/webviewApi';
import type { DependencyGraphs } from '../generated/catala_types';
import { readDependencyGraphs } from '../generated/catala_types';
import { DependenciesContext, TutoContext } from './traceContexts';
import type { TraceDownMessage, TraceUpMessage } from './messages';
import type { TraceElement, TraceTest } from './traceUtils';
import { fieldValue, readTraceTest } from './traceUtils';
import TracePanel, { preStyle } from './TracePanel';
import { useJoyride } from 'react-joyride';
import {
  HelpButton,
  TutoLoader,
  TutoMenu,
  tutoLocale,
  tutoOptions,
} from '../shared/Tutorial';
import { tutoChapters, tutoSteps } from './tutorial';

type RunState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'success'; trace: TraceElement[] }
  | { status: 'error'; message: string };

type Props = {
  vscode: WebviewApi<unknown>;
};

type ScopeWithInfo = {
  scopeName: string;
  test: TraceTest | undefined;
};

const BOTTOM_MARGIN = 12;

export default function TraceEditor({ vscode }: Props): ReactElement {
  const intl = useIntl();
  const [cwd, setCwd] = useState('');
  const [dependencies, setDependencies] = useState<DependencyGraphs | null>(
    null
  );
  const [scopes, setScopes] = useState<Map<string, TraceTest | undefined>>(
    new Map()
  );
  const [scope, setScope] = useState<ScopeWithInfo>({
    scopeName: '',
    test: undefined,
  });
  const [scopePreset, setScopePreset] = useState(false);
  const [runState, setRunState] = useState<RunState>({ status: 'idle' });
  const [initialized, setInitialized] = useState(false);
  const [copied, setCopied] = useState(false);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => (): void => {
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    },
    []
  );
  const markCopied = (): void => {
    setCopied(true);
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  const {
    controls,
    state: tutoState,
    Tour,
  } = useJoyride({
    continuous: true,
    steps: tutoSteps,
    options: tutoOptions,
    locale: tutoLocale(intl),
    loaderComponent: TutoLoader,
  });

  // The tour starts in three renders: the tree opens what the tutorial points
  // at, then Joyride is handed the steps, then it is started on them.
  const [tutoPhase, setTutoPhase] = useState<'idle' | 'open' | 'start'>('idle');
  const [tuto, setTuto] = useState(false);

  const startTuto = (): void => {
    setTuto(true);
    setTutoPhase('open');
  };
  useEffect(() => {
    if (tutoPhase === 'open') {
      setTutoPhase('start');
    } else if (tutoPhase === 'start') {
      // Joyride has been handed the steps just computed.
      setTutoPhase('idle');
      controls.start();
    }
  }, [tutoPhase, controls]);
  useEffect(() => {
    if (tutoState.status === 'finished' || tutoState.status === 'skipped') {
      setTuto(false);
    }
  }, [tutoState.status]);

  useEffect(() => {
    setVsCodeApi(vscode);
  }, [vscode]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      const message = event.data as TraceDownMessage;
      switch (message.kind) {
        case 'init': {
          const scopeMap = new Map<string, TraceTest | undefined>(
            message.scopes.map(([s, json]) => {
              return [s, json !== null ? readTraceTest(json) : undefined];
            })
          );
          setCwd(message.cwd);
          setScopes(scopeMap);
          setScopePreset(message.scope !== undefined);
          setScope((prev: ScopeWithInfo): ScopeWithInfo => {
            // Preselect the requested scope if one was provided.
            if (message.scope !== undefined) {
              return {
                scopeName: message.scope,
                test: scopeMap.get(message.scope),
              };
            }
            if (prev.scopeName !== '') {
              return prev;
            }
            const first = scopeMap.entries().next().value;
            return first
              ? { scopeName: first[0], test: first[1] }
              : { scopeName: '', test: undefined };
          });
          setInitialized(true);
          // Show a pre-computed trace directly, if one was provided.
          if (message.trace !== undefined) {
            setRunState({ status: 'success', trace: message.trace });
          }
          // Or run the trace immediately if requested.
          if (message.run) {
            const runScope =
              message.scope ?? scopeMap.keys().next().value ?? '';
            if (runScope) {
              setRunState({ status: 'running' });
              post(vscode, { kind: 'run', scope: runScope });
            }
          }
          break;
        }
        case 'scopes': {
          const extra = new Map<string, TraceTest | undefined>(
            message.scopes.map(([s, json]) => [
              s,
              json !== null ? readTraceTest(json) : undefined,
            ])
          );
          setScopes((prev) => {
            const merged = new Map(prev);
            for (const [name, test] of extra) {
              if (!merged.has(name)) merged.set(name, test);
            }
            return merged;
          });
          setScope((prev: ScopeWithInfo): ScopeWithInfo => {
            if (prev.scopeName !== '') {
              return prev;
            }
            const first = extra.entries().next().value;
            return first ? { scopeName: first[0], test: first[1] } : prev;
          });
          break;
        }
        case 'tests': {
          const fresh = new Map<string, TraceTest | undefined>(
            message.scopes.map(([s, json]) => [
              s,
              json !== null ? readTraceTest(json) : undefined,
            ])
          );
          setScopes((prev) => new Map([...prev, ...fresh]));
          setScope(
            (prev: ScopeWithInfo): ScopeWithInfo =>
              fresh.has(prev.scopeName)
                ? { ...prev, test: fresh.get(prev.scopeName) }
                : prev
          );
          break;
        }
        case 'dependencies':
          setDependencies(readDependencyGraphs(message.graphs));
          break;
        case 'result':
          if (message.ok) {
            setRunState({ status: 'success', trace: message.trace });
          } else {
            setRunState({ status: 'error', message: message.error });
          }
          break;
      }
    };

    window.addEventListener('message', handleMessage);
    post(vscode, { kind: 'ready' });

    return (): void => {
      window.removeEventListener('message', handleMessage);
    };
  }, [vscode]);

  const onRunScope = (): void => {
    const trimmed = scope.scopeName.trim();
    if (!trimmed) {
      setRunState({
        status: 'error',
        message: intl.formatMessage({ id: 'trace.noScope' }),
      });
      return;
    }
    setRunState({ status: 'running' });
    post(vscode, { kind: 'run', scope: trimmed });
  };

  const running = runState.status === 'running';

  const resultsRef = useRef<HTMLDivElement>(null);
  const [panelHeight, setPanelHeight] = useState<string>();
  useLayoutEffect(() => {
    const element = resultsRef.current;
    if (element === null) {
      return;
    }
    const measure = (): void => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      setPanelHeight(`calc(100vh - ${Math.round(top)}px - ${BOTTOM_MARGIN}px)`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return (): void => observer.disconnect();
  }, [initialized, scopePreset, scopes.size]);

  if (!initialized) {
    return (
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8 }}
      >
        <VscodeProgressRing />
        <FormattedMessage id="trace.loading" />
      </div>
    );
  }

  return (
    <DependenciesContext.Provider value={dependencies}>
      <TutoContext.Provider value={tuto}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {Tour}
          <HelpButton onStart={startTuto} />
          {tutoState.status === 'running' && (
            <TutoMenu
              state={tutoState}
              controls={controls}
              chapters={tutoChapters}
              corner="bottom"
            />
          )}

          <div style={titleRowStyle}>
            <h2 style={{ margin: 0 }}>
              <FormattedMessage id="trace.viewer.title" />
              {(scopePreset || scopes.size === 1) &&
                scope.scopeName &&
                `  —  ${scope.scopeName}`}
            </h2>
            <VscodeButton
              id="traceRun"
              icon="play"
              disabled={running}
              onClick={onRunScope}
            >
              <FormattedMessage id={running ? 'trace.running' : 'trace.run'} />
            </VscodeButton>
            <VscodeButton
              id="traceOpenGui"
              icon="tools"
              onClick={(event) => {
                event.preventDefault();
                post(vscode, { kind: 'openInTestEditor' });
              }}
            >
              <FormattedMessage id={'tooltip.openGui'} />
            </VscodeButton>
            {runState.status === 'success' && (
              <VscodeButton
                icon={copied ? 'check' : 'copy'}
                secondary
                title={intl.formatMessage({
                  id: copied ? 'trace.copiedJson' : 'trace.copyJson',
                })}
                onClick={() => {
                  void navigator.clipboard.writeText(
                    JSON.stringify(runState.trace, null, 2)
                  );
                  markCopied();
                }}
              >
                <FormattedMessage
                  id={copied ? 'trace.copiedJson' : 'trace.copyJson'}
                />
              </VscodeButton>
            )}
            <VscodeButton
              icon="question"
              secondary
              style={{ marginLeft: 'auto' }}
              title={intl.formatMessage({ id: 'generalTests.tooltip.help' })}
              onClick={(event) => {
                event.preventDefault();
                controls.start();
              }}
            >
              <FormattedMessage id="generalTests.help" />
            </VscodeButton>
            <VscodeButton
              icon="settings-gear"
              secondary
              title={intl.formatMessage({ id: 'trace.openSettings' })}
              onClick={() => post(vscode, { kind: 'openSettings' })}
            />
          </div>

          {!scopePreset && scopes.size !== 1 && (
            <label style={fieldStyle}>
              <span style={{ fontWeight: 600 }}>
                <FormattedMessage id="trace.scope" />
              </span>
              {scopes.size > 0 ? (
                <VscodeSingleSelect
                  value={scope.scopeName}
                  onChange={(e) => {
                    const s = fieldValue(e);
                    setScope({ scopeName: s, test: scopes.get(s) });
                  }}
                  style={{ width: '100%' }}
                >
                  {[...scopes.keys()].map((s) => (
                    <VscodeOption key={s} value={s}>
                      {s}
                    </VscodeOption>
                  ))}
                </VscodeSingleSelect>
              ) : (
                <VscodeTextfield
                  value={scope.scopeName}
                  placeholder={intl.formatMessage({
                    id: 'trace.scopePlaceholder',
                  })}
                  onInput={(e) => {
                    const s = fieldValue(e);
                    setScope({ scopeName: s, test: scopes.get(s) });
                  }}
                  style={{ width: '100%' }}
                />
              )}
            </label>
          )}

          <div
            ref={resultsRef}
            style={{ ...resultsStyle, height: panelHeight }}
          >
            <TraceResult runState={runState} cwd={cwd} test={scope.test} />
          </div>
        </div>
      </TutoContext.Provider>
    </DependenciesContext.Provider>
  );
}

type Tab = { id: number; initialFilter?: string };

function TraceResult({
  runState,
  cwd,
  test,
}: {
  runState: RunState;
  cwd: string;
  test?: TraceTest;
}): ReactElement | null {
  const intl = useIntl();
  // One id per tab, used as its key so that each tab keeps its own state
  const [tabs, setTabs] = useState<Tab[]>([{ id: 0 }]);
  const [selectedTab, setSelectedTab] = useState(0);
  const addTab = (initialFilter?: string): void => {
    setTabs((ts) => [
      ...ts,
      { id: Math.max(...ts.map((tab) => tab.id)) + 1, initialFilter },
    ]);
    setSelectedTab(tabs.length);
  };
  // The selected tab stays the same one, or its left neighbour if it is closed
  const closeTab = (index: number): void => {
    setTabs((ts) => ts.filter((_, i) => i !== index));
    setSelectedTab((sel) =>
      index < sel || (index === sel && sel === tabs.length - 1) ? sel - 1 : sel
    );
  };
  switch (runState.status) {
    case 'idle':
      return null;
    case 'running':
      return (
        <p>
          <FormattedMessage id="trace.running" />
        </p>
      );
    case 'error':
      return (
        <div style={resultsStyle}>
          <p style={{ color: 'var(--vscode-errorForeground)' }}>
            <FormattedMessage id="trace.error" />
          </p>
          <pre style={preStyle}>{runState.message}</pre>
        </div>
      );
    case 'success':
      return (
        <VscodeTabs
          className="trace-tabs"
          selectedIndex={selectedTab}
          onVscTabsSelect={(e) => setSelectedTab(e.detail.selectedIndex)}
        >
          {tabs.map((tab, index) => [
            <VscodeTabHeader key={`header-${tab.id}`} slot="header">
              {tab.initialFilter !== undefined ? (
                <span style={tabFilterStyle} title={tab.initialFilter}>
                  {tab.initialFilter}
                </span>
              ) : (
                <FormattedMessage
                  id="trace.tab"
                  values={{ index: index + 1 }}
                />
              )}
              {tabs.length > 1 && (
                <VscodeToolbarButton
                  slot="content-after"
                  style={{ marginLeft: 6 }}
                  icon="close"
                  label={intl.formatMessage({ id: 'trace.closeTab' })}
                  onClick={(e) => {
                    // Do not select the tab being closed
                    e.stopPropagation();
                    closeTab(index);
                  }}
                />
              )}
            </VscodeTabHeader>,
            <VscodeTabPanel key={`panel-${tab.id}`} className="trace-tab-panel">
              <TracePanel
                trace={runState.trace}
                cwd={cwd}
                test={test}
                spawnPanel={(filter) => addTab(filter)}
                initialFilter={tab.initialFilter}
              />
            </VscodeTabPanel>,
          ])}
          <VscodeToolbarButton
            slot="header"
            icon="add"
            label={intl.formatMessage({ id: 'trace.newTab' })}
            onClick={(e) => {
              e.preventDefault();
              addTab();
            }}
          />
        </VscodeTabs>
      );
  }
}

function post(vscode: WebviewApi<unknown>, message: TraceUpMessage): void {
  vscode.postMessage(message);
}

const resultsStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
};

const tabFilterStyle: React.CSSProperties = {
  display: 'inline-block',
  maxWidth: '16em',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  verticalAlign: 'bottom',
};

const titleRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 16,
};

const fieldStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};
