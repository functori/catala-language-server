import { readFile } from 'fs/promises';
import { join } from 'path';
import { INITIAL, Registry, parseRawGrammar } from 'vscode-textmate';
import type { IGrammar, IRawGrammar, StateStack } from 'vscode-textmate';
import { OnigScanner, OnigString, loadWASM } from 'vscode-oniguruma';
import type { CodeToken } from '../trace-editor/messages';

const LANGUAGE = /\.catala_(en|fr|pl)(?:\.md)?$/;

let registry: Registry | undefined;

function getRegistry(extensionPath: string): Registry {
  registry ??= new Registry({
    onigLib: readFile(join(extensionPath, 'dist', 'onig.wasm'))
      .then((wasm) => loadWASM(wasm))
      .then(() => ({
        createOnigScanner: (patterns: string[]): OnigScanner =>
          new OnigScanner(patterns),
        createOnigString: (s: string): OnigString => new OnigString(s),
      })),
    loadGrammar: async (scopeName): Promise<IRawGrammar | null> => {
      const match = /^(source|code)\.catala_(en|fr|pl)$/.exec(scopeName);
      if (match === null) return null;
      const [, kind, lang] = match;
      const path = join(
        extensionPath,
        'syntaxes',
        `catala_${kind}_${lang}.tmLanguage.json`
      );
      return parseRawGrammar(await readFile(path, 'utf8'), path);
    },
  });
  return registry;
}

function lineTokens(
  grammar: IGrammar,
  line: string,
  state: StateStack,
  lang: string
): [CodeToken[], StateStack] {
  const result = grammar.tokenizeLine(line, state);
  const suffix = `.catala_${lang}`;
  const tokens: CodeToken[] = [];
  for (const { startIndex, endIndex, scopes } of result.tokens) {
    const last = scopes[scopes.length - 1];
    const scope = last.endsWith(suffix) ? last.slice(0, -suffix.length) : last;
    if (scopes.length === 1 || scope.startsWith('text')) continue;
    const previous = tokens[tokens.length - 1];
    if (previous?.scope === scope && previous.end === startIndex) {
      previous.end = endIndex;
    } else {
      tokens.push({ start: startIndex, end: endIndex, scope });
    }
  }
  return [tokens, result.ruleStack];
}

async function tokenizeFile(
  extensionPath: string,
  file: string
): Promise<CodeToken[][] | null> {
  const lang = LANGUAGE.exec(file)?.[1];
  if (lang === undefined) return null;
  const grammar = await getRegistry(extensionPath).loadGrammar(
    `source.catala_${lang}`
  );
  if (grammar === null) return null;
  const lines = (await readFile(file, 'utf8')).split(/\r?\n/);
  let state = INITIAL;
  return lines.map((line) => {
    const [tokens, next] = lineTokens(grammar, line, state, lang);
    state = next;
    return tokens;
  });
}

const fileTokens = new Map<string, Promise<CodeToken[][] | null>>();

export async function snippetTokens(
  extensionPath: string,
  file: string,
  line: number
): Promise<CodeToken[] | undefined> {
  let tokens = fileTokens.get(file);
  if (tokens === undefined) {
    tokens = tokenizeFile(extensionPath, file).catch(() => null);
    fileTokens.set(file, tokens);
  }
  return (await tokens)?.[line - 1];
}
