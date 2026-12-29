import { Node as ESTreeNode } from 'estree';
export type Ast = { body: ESTreeNode[] };

export interface StaticValue {
  value: any;
  wildcards?: string[];
}

export interface ConditionalValue {
  test: string | Node;
  ifTrue: any;
  else: any;
  // Both branches are possible fallbacks of ??, but the override is unknown.
  hasUnknownOverride?: boolean;
}

export type EvaluatedValue = StaticValue | ConditionalValue | undefined;

/**
 * A more lax version of the 'estree' Node type
 */
export interface Node {
  start: number;
  end: number;
  type: ESTreeNode['type'];
  [propName: string]: any;
}
