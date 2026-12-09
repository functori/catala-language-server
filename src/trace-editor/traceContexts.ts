import { createContext } from 'react';
import type { FilterKind } from '../FilterPin';
import type { DependencyGraphs, TraceData } from '../generated/catala_types';
import type { Expected, TraceElement } from './traceUtils';

/** Expand/collapse request broadcast to a whole tree. */
export type ExpandCommand = { open: boolean; nonce: number };

/** Workspace directory the trace locations are relative to. */
export const CwdContext = createContext<string>('');

/** Expected values for the scope under test, or `null` when not testing. */
export const ExpectedContext = createContext<Expected | null>(null);

export type EditTargets = {
  testing_scope: string;
  targets: Map<TraceElement, TraceData>;
};

export const EditContext = createContext<EditTargets | null>(null);

/** Last expand/collapse request, or `null` when nodes decide for themselves.
 *  The nonce makes a repeated click count after filters reset the nodes. */
export const ExpandContext = createContext<ExpandCommand | null>(null);

/** How the include pins of the enclosing panel combine. */
export const FilterKindContext = createContext<FilterKind>('and');

/** Dependency graphs of the program, or `null` until the server answers. */
export const DependenciesContext = createContext<DependencyGraphs | null>(null);

/** Boolean to know if the tutorial is activated. */
export const TutoContext = createContext<boolean>(false);
