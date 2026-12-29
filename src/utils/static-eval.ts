import { EvaluatedValue, StaticValue, ConditionalValue, Node } from './types';
type Walk = (node: Node) => Promise<EvaluatedValue> | undefined;
type State = { computeBranches: boolean; vars: Record<string, any> };

export async function evaluate(
  ast: Node,
  vars = {},
  computeBranches = true,
): Promise<EvaluatedValue> {
  const state: State = {
    computeBranches,
    vars,
  };
  const cache = new Map<Node, ReturnType<Walk>>();
  return walk(ast);

  // walk returns:
  // 1. Single known value: { value: value }
  // 2. Conditional value: { test, ifTrue, else }
  // 3. Unknown value: undefined
  function walk(node: Node) {
    if (cache.has(node)) {
      return cache.get(node);
    }
    const result = visitors[node.type]?.call(state, node, walk);
    if (node.type === 'CallExpression') {
      cache.set(node, result);
    }
    return result;
  }
}

export const UNKNOWN = Symbol();
export const FUNCTION = Symbol();
export const WILDCARD = '\x1a';
export const wildcardRegEx = /\x1a/g;
const MAX_REPLACE_RESULT_LENGTH = 32 * 1024;
const MAX_GLOBAL_REPLACE_INPUT_LENGTH = 1024;

const regExpSource = Object.getOwnPropertyDescriptor(
  RegExp.prototype,
  'source',
)!.get!;
const regExpFlags = (
  [
    ['d', 'hasIndices'],
    ['g', 'global'],
    ['i', 'ignoreCase'],
    ['m', 'multiline'],
    ['s', 'dotAll'],
    ['u', 'unicode'],
    ['v', 'unicodeSets'],
    ['y', 'sticky'],
  ] as const
).flatMap(([flag, name]) => {
  const get = Object.getOwnPropertyDescriptor(RegExp.prototype, name)?.get;
  return get ? [{ flag, get }] : [];
});

function cloneRegExp(value: unknown): RegExp | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    const source: unknown = regExpSource.call(value);
    if (typeof source !== 'string') return undefined;
    let flags = '';
    for (const { flag, get } of regExpFlags) {
      const set: unknown = get.call(value);
      if (typeof set !== 'boolean') return undefined;
      if (set) flags += flag;
    }
    return new RegExp(source, flags);
  } catch {
    return undefined;
  }
}

function countWildcards(str: string) {
  wildcardRegEx.lastIndex = 0;
  let cnt = 0;
  while (wildcardRegEx.exec(str)) cnt++;
  return cnt;
}

function hasUnknownBranch(value: EvaluatedValue) {
  return (
    value &&
    'test' in value &&
    (value.hasUnknownOverride ||
      value.ifTrue === UNKNOWN ||
      value.else === UNKNOWN)
  );
}

const visitors: Record<
  string,
  (this: State, node: Node, walk: Walk) => Promise<EvaluatedValue>
> = {
  ArrayExpression: async function ArrayExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const arr = [];
    for (let i = 0, l = node.elements.length; i < l; i++) {
      if (node.elements[i] === null) {
        arr.push(null);
        continue;
      }
      const x = await walk(node.elements[i]);
      if (!x) return;
      if ('value' in x === false) return;
      arr.push((x as StaticValue).value);
    }
    return { value: arr };
  },
  ArrowFunctionExpression: async function (
    this: State,
    node: Node,
    walk: Walk,
  ) {
    // () => val support only
    if (
      node.params.length === 0 &&
      !node.generator &&
      !node.async &&
      node.expression
    ) {
      const innerValue = await walk(node.body);
      if (!innerValue || !('value' in innerValue)) return;
      return {
        value: {
          [FUNCTION]: () => innerValue.value,
        },
      };
    }
    return undefined;
  },
  BinaryExpression: async function BinaryExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const op = node.operator;

    let l = await walk(node.left);
    if (op !== '??' && hasUnknownBranch(l)) l = undefined;

    if (!l && op !== '+' && op !== '??') return;

    if (op === '??' && l) {
      if ('value' in l) return l.value == null ? walk(node.right) : l;
      if (l.ifTrue != null && l.else != null) return l;
      if (l.ifTrue == null && l.else == null) return walk(node.right);
    }

    let r = await walk(node.right);
    if (op !== '??' && hasUnknownBranch(r)) r = undefined;

    if (!l && !r) return;

    if (!l) {
      // Keep known module fallbacks for tracing without folding the override.
      if (op === '??' && this.computeBranches && r) {
        if ('value' in r && typeof r.value === 'string')
          return { test: node, ifTrue: UNKNOWN, else: r.value };
        if (
          'test' in r &&
          typeof r.ifTrue === 'string' &&
          typeof r.else === 'string'
        )
          return { ...r, hasUnknownOverride: true };
      }
      // UNKNOWN + 'str' -> wildcard string value
      if (
        op === '+' &&
        this.computeBranches &&
        r &&
        'value' in r &&
        typeof r.value === 'string'
      )
        return {
          value: WILDCARD + r.value,
          wildcards: [node.left, ...(r.wildcards || [])],
        };
      return;
    }

    if (!r) {
      // 'str' + UKNOWN -> wildcard string value
      if (this.computeBranches && op === '+') {
        if (l && 'value' in l && typeof l.value === 'string')
          return {
            value: l.value + WILDCARD,
            wildcards: [...(l.wildcards || []), node.right],
          };
      }
      // A || UNKNOWN -> A if A is truthy
      if (!('test' in l) && op === '||' && l.value) return l;
      return;
    }

    // Operations on a partially unknown conditional must not treat the
    // UNKNOWN marker as a concrete JavaScript value.
    if (hasUnknownBranch(l) || hasUnknownBranch(r)) return;

    if ('test' in l && 'value' in r) {
      const v: any = r.value;
      if (op === '==')
        return { test: l.test, ifTrue: l.ifTrue == v, else: l.else == v };
      if (op === '===')
        return { test: l.test, ifTrue: l.ifTrue === v, else: l.else === v };
      if (op === '!=')
        return { test: l.test, ifTrue: l.ifTrue != v, else: l.else != v };
      if (op === '!==')
        return { test: l.test, ifTrue: l.ifTrue !== v, else: l.else !== v };
      if (op === '+')
        return { test: l.test, ifTrue: l.ifTrue + v, else: l.else + v };
      if (op === '-')
        return { test: l.test, ifTrue: l.ifTrue - v, else: l.else - v };
      if (op === '*')
        return { test: l.test, ifTrue: l.ifTrue * v, else: l.else * v };
      if (op === '/')
        return { test: l.test, ifTrue: l.ifTrue / v, else: l.else / v };
      if (op === '%')
        return { test: l.test, ifTrue: l.ifTrue % v, else: l.else % v };
      if (op === '<')
        return { test: l.test, ifTrue: l.ifTrue < v, else: l.else < v };
      if (op === '<=')
        return { test: l.test, ifTrue: l.ifTrue <= v, else: l.else <= v };
      if (op === '>')
        return { test: l.test, ifTrue: l.ifTrue > v, else: l.else > v };
      if (op === '>=')
        return { test: l.test, ifTrue: l.ifTrue >= v, else: l.else >= v };
      if (op === '|')
        return { test: l.test, ifTrue: l.ifTrue | v, else: l.else | v };
      if (op === '&')
        return { test: l.test, ifTrue: l.ifTrue & v, else: l.else & v };
      if (op === '^')
        return { test: l.test, ifTrue: l.ifTrue ^ v, else: l.else ^ v };
      if (op === '&&')
        return { test: l.test, ifTrue: l.ifTrue && v, else: l.else && v };
      if (op === '||')
        return { test: l.test, ifTrue: l.ifTrue || v, else: l.else || v };
      if (op === '??')
        return { test: l.test, ifTrue: l.ifTrue ?? v, else: l.else ?? v };
    } else if ('test' in r && 'value' in l) {
      const v: any = l.value;
      if (op === '==')
        return { test: r.test, ifTrue: v == r.ifTrue, else: v == r.else };
      if (op === '===')
        return { test: r.test, ifTrue: v === r.ifTrue, else: v === r.else };
      if (op === '!=')
        return { test: r.test, ifTrue: v != r.ifTrue, else: v != r.else };
      if (op === '!==')
        return { test: r.test, ifTrue: v !== r.ifTrue, else: v !== r.else };
      if (op === '+')
        return { test: r.test, ifTrue: v + r.ifTrue, else: v + r.else };
      if (op === '-')
        return { test: r.test, ifTrue: v - r.ifTrue, else: v - r.else };
      if (op === '*')
        return { test: r.test, ifTrue: v * r.ifTrue, else: v * r.else };
      if (op === '/')
        return { test: r.test, ifTrue: v / r.ifTrue, else: v / r.else };
      if (op === '%')
        return { test: r.test, ifTrue: v % r.ifTrue, else: v % r.else };
      if (op === '<')
        return { test: r.test, ifTrue: v < r.ifTrue, else: v < r.else };
      if (op === '<=')
        return { test: r.test, ifTrue: v <= r.ifTrue, else: v <= r.else };
      if (op === '>')
        return { test: r.test, ifTrue: v > r.ifTrue, else: v > r.else };
      if (op === '>=')
        return { test: r.test, ifTrue: v >= r.ifTrue, else: v >= r.else };
      if (op === '|')
        return { test: r.test, ifTrue: v | r.ifTrue, else: v | r.else };
      if (op === '&')
        return { test: r.test, ifTrue: v & r.ifTrue, else: v & r.else };
      if (op === '^')
        return { test: r.test, ifTrue: v ^ r.ifTrue, else: v ^ r.else };
      if (op === '&&')
        return { test: r.test, ifTrue: v && r.ifTrue, else: v && r.else };
      if (op === '||')
        return { test: r.test, ifTrue: v || r.ifTrue, else: v || r.else };
    } else if ('value' in l && 'value' in r) {
      if (op === '==') return { value: l.value == r.value };
      if (op === '===') return { value: l.value === r.value };
      if (op === '!=') return { value: l.value != r.value };
      if (op === '!==') return { value: l.value !== r.value };
      if (op === '+') {
        const val: StaticValue = { value: l.value + r.value };
        let wildcards: string[] = [];
        if ('wildcards' in l && l.wildcards) {
          wildcards = wildcards.concat(l.wildcards);
        }
        if ('wildcards' in r && r.wildcards) {
          wildcards = wildcards.concat(r.wildcards);
        }
        if (wildcards.length > 0) {
          val.wildcards = wildcards;
        }
        return val;
      }
      if (op === '-') return { value: l.value - r.value };
      if (op === '*') return { value: l.value * r.value };
      if (op === '/') return { value: l.value / r.value };
      if (op === '%') return { value: l.value % r.value };
      if (op === '<') return { value: l.value < r.value };
      if (op === '<=') return { value: l.value <= r.value };
      if (op === '>') return { value: l.value > r.value };
      if (op === '>=') return { value: l.value >= r.value };
      if (op === '|') return { value: l.value | r.value };
      if (op === '&') return { value: l.value & r.value };
      if (op === '^') return { value: l.value ^ r.value };
      if (op === '&&') return { value: l.value && r.value };
      if (op === '||') return { value: l.value || r.value };
    }
    return;
  },
  CallExpression: async function CallExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const callee = await walk(node.callee);
    if (!callee || 'test' in callee) return;
    let fn: any = callee.value;
    if (typeof fn === 'object' && fn !== null) fn = fn[FUNCTION];
    if (typeof fn !== 'function') return;

    let ctx = null;
    if (node.callee.object) {
      ctx = await walk(node.callee.object);
      ctx = ctx && 'value' in ctx && ctx.value ? ctx.value : null;
    }

    // we allow one conditional argument to create a conditional expression
    let predicate;
    let args = [];
    let argsElse;
    let allWildcards =
      node.arguments.length > 0 && node.callee.property?.name !== 'concat';
    const wildcards: string[] = [];
    for (let i = 0, l = node.arguments.length; i < l; i++) {
      let x = await walk(node.arguments[i]);
      if (hasUnknownBranch(x)) x = undefined;
      if (x) {
        allWildcards = false;
        if ('value' in x && typeof x.value === 'string' && x.wildcards)
          x.wildcards.forEach((w) => wildcards.push(w));
      } else {
        if (!this.computeBranches) return;
        // this works because provided static functions
        // operate on known string inputs
        x = { value: WILDCARD };
        wildcards.push(node.arguments[i]);
      }
      if ('test' in x) {
        if (wildcards.length) return;
        if (predicate) return;
        predicate = x.test;
        argsElse = args.concat([]);
        args.push(x.ifTrue);
        argsElse.push(x.else);
      } else {
        args.push(x.value);
        if (argsElse) argsElse.push(x.value);
      }
    }
    if (allWildcards) return;
    try {
      const result = await fn.apply(ctx, args);
      if (result === UNKNOWN) return;
      if (!predicate) {
        if (wildcards.length) {
          if (
            typeof result !== 'string' ||
            countWildcards(result) !== wildcards.length
          )
            return;
          return { value: result, wildcards };
        }
        return { value: result };
      }
      const resultElse = await fn.apply(ctx, argsElse);
      if (result === UNKNOWN) return;
      return { test: predicate, ifTrue: result, else: resultElse };
    } catch (e) {
      return;
    }
  },
  ConditionalExpression: async function ConditionalExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const val = await walk(node.test);
    if (val && 'value' in val)
      return val.value ? walk(node.consequent) : walk(node.alternate);

    if (!this.computeBranches) return;

    const thenValue = await walk(node.consequent);
    if (!thenValue || 'wildcards' in thenValue || 'test' in thenValue) return;
    const elseValue = await walk(node.alternate);
    if (!elseValue || 'wildcards' in elseValue || 'test' in elseValue) return;

    return {
      test: node.test,
      ifTrue: thenValue.value,
      else: elseValue.value,
    };
  },
  ExpressionStatement: async function ExpressionStatement(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    return walk(node.expression);
  },
  Identifier: async function Identifier(this: State, node: Node, _walk: Walk) {
    if (Object.hasOwnProperty.call(this.vars, node.name))
      return this.vars[node.name];
    return undefined;
  },
  Literal: async function Literal(this: State, node: Node, _walk: Walk) {
    return { value: node.value };
  },
  MemberExpression: async function MemberExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const obj = await walk(node.object);
    if (!obj || 'test' in obj || typeof obj.value === 'function') {
      return undefined;
    }
    if (node.property.type === 'Identifier') {
      if (typeof obj.value === 'string' && node.property.name === 'concat') {
        return {
          value: {
            [FUNCTION]: (...args: string[]) => obj.value.concat(args),
          },
        };
      }
      if (typeof obj.value === 'string' && node.property.name === 'replace') {
        return {
          value: {
            [FUNCTION]: (pattern: unknown, replacement: unknown) => {
              if (typeof replacement !== 'string') return UNKNOWN;
              const safePattern =
                typeof pattern === 'string' ? pattern : cloneRegExp(pattern);
              if (safePattern === undefined) return UNKNOWN;
              const patternText =
                typeof safePattern === 'string'
                  ? safePattern
                  : safePattern.source;
              if (
                (typeof safePattern !== 'string' &&
                  /[*+?{|]/.test(patternText)) ||
                [obj.value, patternText, replacement].some((v) =>
                  v.includes(WILDCARD),
                )
              )
                return UNKNOWN;
              const isGlobal =
                typeof safePattern !== 'string' && safePattern.global;
              if (
                isGlobal &&
                obj.value.length > MAX_GLOBAL_REPLACE_INPUT_LENGTH
              )
                return UNKNOWN;
              const matches = isGlobal ? obj.value.length + 1 : 1;
              if (
                replacement.includes('$') ||
                obj.value.length + matches * replacement.length >
                  MAX_REPLACE_RESULT_LENGTH
              )
                return UNKNOWN;
              return obj.value.replace(safePattern, replacement);
            },
          },
        };
      }
      if (typeof obj.value === 'object' && obj.value !== null) {
        const objValue = obj.value as any;
        if (node.computed) {
          // See if we can compute the computed property
          const computedProp = await walk(node.property);
          if (computedProp && 'value' in computedProp && computedProp.value) {
            const val = objValue[computedProp.value];
            if (val === UNKNOWN) return undefined;
            return { value: val };
          }
          // Special case for empty object
          if (!objValue[UNKNOWN] && Object.keys(obj).length === 0) {
            return { value: undefined };
          }
        } else if (node.property.name in objValue) {
          const val = objValue[node.property.name];
          if (val === UNKNOWN) return undefined;
          return { value: val };
        } else if (objValue[UNKNOWN]) return undefined;
      } else {
        return { value: undefined };
      }
    }
    const prop = await walk(node.property);
    if (!prop || 'test' in prop) return undefined;
    if (typeof obj.value === 'object' && obj.value !== null) {
      //@ts-ignore
      if (prop.value in obj.value) {
        //@ts-ignore
        const val = obj.value[prop.value];
        if (val === UNKNOWN) return undefined;
        return { value: val };
      }
      //@ts-ignore
      else if (obj.value[UNKNOWN]) {
        return undefined;
      }
    } else {
      return { value: undefined };
    }
    return undefined;
  },
  MetaProperty: async function MetaProperty(this: State, node: Node) {
    if (node.meta.name === 'import' && node.property.name === 'meta')
      return { value: this.vars['import.meta'] };
    return undefined;
  },
  NewExpression: async function NewExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    // new URL('./local', parent)
    const cls = await walk(node.callee);
    if (cls && 'value' in cls && cls.value === URL && node.arguments.length) {
      const arg = await walk(node.arguments[0]);
      if (!arg || hasUnknownBranch(arg)) return undefined;
      let parent = null;
      if (node.arguments[1]) {
        parent = await walk(node.arguments[1]);
        if (!parent || !('value' in parent)) return undefined;
      }
      if ('value' in arg) {
        if (parent) {
          try {
            return { value: new URL(arg.value, parent.value) };
          } catch {
            return undefined;
          }
        }
        try {
          return { value: new URL(arg.value) };
        } catch {
          return undefined;
        }
      } else {
        const test = arg.test;
        if (parent) {
          try {
            return {
              test,
              ifTrue: new URL(arg.ifTrue, parent.value),
              else: new URL(arg.else, parent.value),
            };
          } catch {
            return undefined;
          }
        }
        try {
          return {
            test,
            ifTrue: new URL(arg.ifTrue),
            else: new URL(arg.else),
          };
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  },
  ObjectExpression: async function ObjectExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const obj: any = {};
    for (let i = 0; i < node.properties.length; i++) {
      const prop = node.properties[i];
      const keyValue = prop.computed
        ? await walk(prop.key)
        : prop.key && { value: prop.key.name || prop.key.value };
      if (!keyValue || 'test' in keyValue) {
        if (prop.computed) continue;
        return;
      }
      const value = await walk(prop.value);
      if (!value || 'test' in value) return;
      //@ts-ignore
      if (value.value === UNKNOWN) return;
      //@ts-ignore
      obj[keyValue.value] = value.value;
    }
    return { value: obj };
  },
  SequenceExpression: async function SequenceExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    if (
      'expressions' in node &&
      node.expressions.length === 2 &&
      node.expressions[0].type === 'Literal' &&
      node.expressions[0].value === 0 &&
      node.expressions[1].type === 'MemberExpression'
    ) {
      const arg = await walk(node.expressions[1]);
      return arg;
    }
    return undefined;
  },
  TemplateLiteral: async function TemplateLiteral(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    let val: StaticValue | ConditionalValue = { value: '' };
    for (var i = 0; i < node.expressions.length; i++) {
      if ('value' in val) {
        val.value += node.quasis[i].value.cooked;
      } else {
        val.ifTrue += node.quasis[i].value.cooked;
        val.else += node.quasis[i].value.cooked;
      }
      let exprValue = await walk(node.expressions[i]);
      if (!exprValue || hasUnknownBranch(exprValue)) {
        if (!this.computeBranches) return undefined;
        exprValue = { value: WILDCARD, wildcards: [node.expressions[i]] };
      }
      if ('value' in exprValue) {
        if ('value' in val) {
          val.value += exprValue.value;
          if (exprValue.wildcards)
            val.wildcards = [...(val.wildcards || []), ...exprValue.wildcards];
        } else {
          if (exprValue.wildcards) return;
          val.ifTrue += exprValue.value;
          val.else += exprValue.value;
        }
      } else if ('value' in val) {
        if ('wildcards' in val) {
          // only support a single branch in a template
          return;
        }
        val = {
          test: exprValue.test,
          ifTrue: val.value + exprValue.ifTrue,
          else: val.value + exprValue.else,
        };
      } else {
        // only support a single branch in a template
        return;
      }
    }
    if ('value' in val) {
      val.value += node.quasis[i].value.cooked;
    } else {
      val.ifTrue += node.quasis[i].value.cooked;
      val.else += node.quasis[i].value.cooked;
    }
    return val;
  },
  ThisExpression: async function ThisExpression(
    this: State,
    _node: Node,
    _walk: Walk,
  ) {
    if (Object.hasOwnProperty.call(this.vars, 'this')) return this.vars['this'];
    return undefined;
  },
  UnaryExpression: async function UnaryExpression(
    this: State,
    node: Node,
    walk: Walk,
  ) {
    const val = await walk(node.argument);
    if (!val || hasUnknownBranch(val)) return undefined;
    if ('value' in val && 'wildcards' in val === false) {
      if (node.operator === '+') return { value: +val.value };
      if (node.operator === '-') return { value: -val.value };
      if (node.operator === '~') return { value: ~val.value };
      if (node.operator === '!') return { value: !val.value };
    } else if ('test' in val && 'wildcards' in val === false) {
      if (node.operator === '+')
        return { test: val.test, ifTrue: +val.ifTrue, else: +val.else };
      if (node.operator === '-')
        return { test: val.test, ifTrue: -val.ifTrue, else: -val.else };
      if (node.operator === '~')
        return { test: val.test, ifTrue: ~val.ifTrue, else: ~val.else };
      if (node.operator === '!')
        return { test: val.test, ifTrue: !val.ifTrue, else: !val.else };
    }
    return undefined;
  },
};
visitors.LogicalExpression = visitors.BinaryExpression;
