import { type ReactElement, useState } from 'react';
import { useIntl } from 'react-intl';
import type { PathSegment, TestIo } from '../generated/catala_types';
import ValueEditor, {
  createRuntimeValue,
  getDefaultValue,
} from './ValueEditors';
import { confirm } from '../messaging/confirm';
import { ElipsisIdentifier, Identifier } from './Identifier';
import { focusTargetId } from '../shared/focusTarget';

type InputFieldProps = {
  testing_scope?: string;
  inputName: string;
  testIo: TestIo;
  isContext: boolean;
  /** A test's input, or an input of a call in it. */
  path: PathSegment[];
  readOnly?: boolean;
  onTestInputChange(newValue: TestIo): void;
  editorHook?: (editor: ReactElement, path: PathSegment[]) => ReactElement;
};

export function InputField({
  testing_scope,
  inputName,
  testIo,
  isContext,
  path,
  readOnly,
  onTestInputChange,
  editorHook,
}: InputFieldProps): ReactElement {
  const intl = useIntl();
  // false iff the context var is NotOverridden (using scope-computed default)
  const [overriding, setOverriding] = useState(
    () => testIo.value?.value.value.kind !== 'NotOverridden'
  );

  function startOverride(): void {
    setOverriding(true);
    onTestInputChange({
      ...testIo,
      value: { value: getDefaultValue(testIo.typ), pos: undefined },
    });
  }

  async function resetToDefault(): Promise<void> {
    const hasData = testIo.value?.value.value.kind !== 'NotOverridden';
    if (hasData) {
      const confirmed = await confirm('ResetContextVar');
      if (!confirmed) return;
    }
    setOverriding(false);
    onTestInputChange({
      ...testIo,
      value: {
        value: createRuntimeValue({ kind: 'NotOverridden' }),
        pos: undefined,
      },
    });
  }

  if (!overriding) {
    return (
      <div
        id={focusTargetId({ kind: 'Input', value: inputName }, testing_scope)}
        className="context-var-placeholder"
      >
        <span className="context-var-default-text">
          {intl.formatMessage({ id: 'testEditor.usingComputedDefault' })}
        </span>
        {!readOnly && (
          <button className="button-action-dvp body-b3" onClick={startOverride}>
            {intl.formatMessage({ id: 'testEditor.override' })}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={isContext ? 'context-var-editor' : undefined}>
      <ValueEditor
        id={focusTargetId({ kind: 'Input', value: inputName }, testing_scope)}
        testIO={testIo}
        onValueChange={onTestInputChange}
        editable={!readOnly}
        editorHook={editorHook}
        currentPath={path}
        diffs={[]}
      />
      {isContext && !readOnly && (
        <button
          className="context-var-reset-btn"
          onClick={resetToDefault}
          title={intl.formatMessage({ id: 'testEditor.resetToDefault' })}
        >
          <span className="codicon codicon-trash"></span>
        </button>
      )}
    </div>
  );
}

export function InputLabel({
  name,
  isContext,
  kind,
}: {
  name: string;
  isContext: boolean;
  kind: string;
}): ReactElement {
  const intl = useIntl();
  const identifier =
    kind === 'TArray' ? (
      <Identifier name={name} />
    ) : (
      <ElipsisIdentifier name={name} />
    );
  if (!isContext) return identifier;
  return (
    <span className="context-var-label">
      <span
        className="context-var-badge"
        title={intl.formatMessage({ id: 'testEditor.contextVarTitle' })}
        aria-hidden="true"
      >
        C
      </span>
      {identifier}
    </span>
  );
}
