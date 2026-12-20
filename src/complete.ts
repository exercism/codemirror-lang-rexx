import {
  Completion,
  CompletionContext,
  CompletionResult,
  snippetCompletion,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { functionSignatures } from "./builtins.js";
import { clauseBefore, endsValue, isAssignment, wordBeforeCursor } from "./clause.js";
import { callersVariablesAt, FileNames, namesIn, variablesAt } from "./names.js";

const keywords = (...labels: string[]): readonly Completion[] =>
  labels.map((label) => ({ label, type: "keyword" }));

const constants = (...labels: string[]): readonly Completion[] =>
  labels.map((label) => ({ label, type: "constant" }));

/// The words that can start a clause.
export const instructions = keywords(
  "address", "arg", "call", "do", "drop", "else", "end", "exit", "if", "interpret",
  "iterate", "leave", "nop", "numeric", "options", "otherwise", "parse", "procedure",
  "pull", "push", "queue", "return", "say", "select", "signal", "then", "trace",
  "upper", "when",
);

const snippet = (label: string, detail: string, template: string) =>
  snippetCompletion(template, { label, detail, type: "keyword" });

const routineSnippet =
  snippet("procedure", "routine", "${Name} : procedure\n\tparse arg ${args}\n\t${}\nreturn ${result}");

const clauseSnippets: readonly Completion[] = [
  snippet("if", "then", "if ${condition} then ${}"),
  snippet("if", "block", "if ${condition} then do\n\t${}\nend"),
  snippet("if", "/ else block", "if ${condition} then do\n\t${}\nend\nelse do\n\t${}\nend"),
  snippet("do", "counting loop", "do ${i} = ${1} to ${n}\n\t${}\nend"),
  snippet("do", "while loop", "do while ${condition}\n\t${}\nend"),
  snippet("do", "until loop", "do until ${condition}\n\t${}\nend"),
  snippet("do", "forever loop", "do forever\n\tif ${condition} then leave\n\t${}\nend"),
  snippet("do", "loop over words", "do ${i} = 1 to WORDS(${list})\n\t${word} = WORD(${list}, ${i})\n\t${}\nend"),
  snippet("select", "block", "select\n\twhen ${condition} then ${}\n\totherwise ${nop}\nend"),
  snippet("parse", "arg, a routine's arguments", "parse arg ${args}"),
  snippet("parse", "var, split a variable", "parse var ${name} ${first} ${rest}"),
  snippet("parse", "value, split a value", "parse value ${value} with ${names}"),
  snippet("signal", "on, handle a condition", "signal on ${syntax} name ${Handler}"),
];

/// The snippets offered where a clause starts.
export const snippets: readonly Completion[] = [routineSnippet, ...clauseSnippets];

/// The built-in functions, with their arguments.
export const builtinFunctions: readonly Completion[] = functionSignatures.map(([label, args]) => ({
  label,
  type: "function",
  detail: `(${args})`,
}));

/// The variables set by Rexx itself.
export const specialVariables: readonly Completion[] = [
  ["RC", "a command's return code"],
  ["RESULT", "the value returned to CALL"],
  ["SIGL", "the line of the last jump"],
  [".RC", "a command's return code"],
  [".RS", "a command's status"],
  [".RESULT", "the value returned to CALL"],
  [".MN", "a syntax error's number"],
  [".LINE", "the current line"],
  [".FILE", "the program's file name"],
  [".ENDOFLINE", "the line ending"],
  [".DIRSEP", "the directory separator"],
].map(([label, detail]) => ({ label, detail, type: "variable" }));

const callConditions = constants("error", "failure", "halt", "notready");
const signalConditions = [...callConditions, ...constants("lostdigits", "novalue", "syntax")];
const environments = constants("system", "command", "rexx");
const traceSettings = constants(
  "all", "commands", "errors", "failures", "intermediates", "labels", "normal", "off", "results",
);

const then = keywords("then");
const withKeyword = keywords("with");
const trapWords = keywords("on", "off");
const valueWord = keywords("value");
const nameWord = keywords("name");
const exposeWord = keywords("expose");
const parseOptions = keywords("upper", "lower", "caseless");
const parseSources = keywords("arg", "linein", "pull", "source", "value", "var", "version");
const numericWords = keywords("digits", "form", "fuzz");
const numericForms = keywords("scientific", "engineering", "value");
const loopStarts = keywords("forever", "while", "until");
const loopConditions = keywords("while", "until");
const loopBounds = keywords("to", "by", "for", "while", "until");
const redirections = keywords(
  "input", "output", "error", "normal", "append", "replace", "noeof", "stream", "stem", "fifo", "lifo",
);

interface Names {
  file: FileNames;
  variables: () => Completion[];
  labels: () => Completion[];
  callersVariables: () => Completion[];
  loopVariables: () => Completion[];
}

const asVariables = (labels: string[]): Completion[] =>
  labels.map((label) => ({ label, type: "variable" }));

// The control variables of the loops around the cursor, for END and LEAVE.
function loopVariablesAround(node: SyntaxNode | null, context: CompletionContext) {
  const found = new Set<string>();
  for (; node; node = node.parent) {
    const variable = node.name == "DoBlock" && node.getChild("VariableDefinition");
    if (variable) found.add(context.state.sliceDoc(variable.from, variable.to));
  }
  return [...found];
}

function namesAt(context: CompletionContext, node: SyntaxNode): Names {
  const file = namesIn(syntaxTree(context.state), context.state.doc);
  return {
    file,
    variables: () => asVariables(variablesAt(file, context.pos)),
    callersVariables: () => asVariables(callersVariablesAt(file, context.pos)),
    loopVariables: () => asVariables(loopVariablesAround(node, context)),
    labels: () =>
      file.routines.map(({ name, parameters }) => ({
        label: name,
        type: "function",
        detail: parameters ? `(${parameters})` : "routine",
        boost: 1,
      })),
  };
}

type Options = readonly Completion[];

// What can be written after `tokens`, the part of the clause that is before
// the cursor.
function optionsAfter(tokens: string[], afterLabel: boolean, depth: number, names: Names): Options {
  const value = (...extra: Options[]) => [
    ...names.variables(),
    ...names.labels(),
    ...functionsNotIn(names.file),
    ...specialVariables,
    // A keyword such as THEN or TO comes after a value, outside brackets.
    ...(depth == 0 && endsValue(tokens[tokens.length - 1]) ? extra.flat() : []),
  ];

  const count = tokens.length;
  if (!count) {
    return afterLabel
      ? [...clauseSnippets, ...instructions, ...names.variables()]
      : [...snippets, ...instructions, ...names.variables()];
  }
  if (isAssignment(tokens)) return value();

  const [first, second, third] = tokens;
  const isTrap = second == "on" || second == "off";
  switch (first) {
    case "if":
    case "when":
      return count == 1 ? value() : value(then);

    case "do":
      if (count == 1) return [...loopStarts, ...value()];
      if (second == "forever") return count == 2 ? loopConditions : value();
      if (tokens.includes("while") || tokens.includes("until")) return value();
      return value(third == "=" ? loopBounds : loopConditions);

    case "call":
      if (count == 1) return [...trapWords, ...names.labels(), ...functionsNotIn(names.file)];
      if (!isTrap) return value();
      return trapOptions(count, callConditions, names);

    case "signal":
      if (count == 1) return [...trapWords, ...valueWord, ...names.labels()];
      if (second == "value") return value();
      return isTrap ? trapOptions(count, signalConditions, names) : [];

    case "parse": {
      const at = tokens.findIndex((word, i) => i > 0 && !/^(upper|lower|caseless)$/.test(word));
      if (at < 0) return [...parseOptions, ...parseSources];
      if (tokens[at] == "value" && !tokens.includes("with"))
        return at == count - 1 ? value() : value(withKeyword);
      return names.variables();
    }

    case "arg":
    case "pull":
    case "drop":
    case "upper":
      return names.variables();

    case "procedure":
      return count == 1 ? exposeWord : names.callersVariables();

    case "end":
    case "iterate":
    case "leave":
      return count == 1 ? names.loopVariables() : [];

    case "numeric":
      if (count == 1) return numericWords;
      if (second == "form" && count == 2) return numericForms;
      return value();

    case "trace":
      if (count == 1) return [...traceSettings, ...valueWord];
      return second == "value" ? value() : [];

    case "address":
      if (count == 1) return [...environments, ...valueWord];
      if (tokens.includes("with")) return [...redirections, ...names.variables()];
      return value(withKeyword);

    case "nop":
    case "select":
      return [];

    case "exit":
    case "interpret":
    case "options":
    case "push":
    case "queue":
    case "return":
    case "say":
    default:
      return value();
  }
}

function trapOptions(count: number, conditions: Options, names: Names): Options {
  if (count == 2) return conditions;
  if (count == 3) return nameWord;
  return count == 4 ? names.labels() : [];
}

// A routine in the file replaces a built-in function with the same name.
function functionsNotIn(file: FileNames): Options {
  return builtinFunctions.filter(({ label }) => !file.regionOfLabel.has(label.toLowerCase()));
}

// In `grid.row.|`, offers the variables that can be the next part of the name,
// and the parts already used after `grid.row.` in the file.
function tailOptions(stem: string, names: Names): Options {
  const found = new Map<string, Completion>();
  for (const option of names.variables()) {
    const label = option.label;
    if (!label.includes(".")) {
      found.set(label.toLowerCase(), option);
    } else if (label.length > stem.length && label.toLowerCase().startsWith(stem)) {
      const tail = label.slice(stem.length).split(".")[0];
      const key = tail.toLowerCase();
      if (tail && !found.has(key)) found.set(key, { label: tail, type: "property" });
    }
  }
  return [...found.values()];
}

// `sums.total` also offers `sums.`, the name of every `sums` value together.
function withStems(options: Options): Options {
  const labels = new Set(options.map(({ label }) => label.toLowerCase()));
  const stems: Completion[] = [];
  for (const { label, type } of options) {
    const dot = label.indexOf(".");
    if (type != "variable" || dot < 1 || dot == label.length - 1) continue;
    const stem = label.slice(0, dot + 1);
    if (labels.has(stem.toLowerCase())) continue;
    labels.add(stem.toLowerCase());
    stems.push({ label: stem, type });
  }
  return [...options, ...stems];
}

const noCompletion = /^(BlockComment|LineComment|Shebang|String|HexString|BinaryString)$/;

/// Completes keywords, built-in functions, snippets, and the routines and
/// variables in the file.
export function completion(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  const node = syntaxTree(state).resolveInner(pos, -1);
  if (noCompletion.test(node.name)) return null;

  const line = state.doc.lineAt(pos);
  const word = wordBeforeCursor.exec(line.text.slice(0, pos - line.from))![0];
  if (/^(\d|\.\d)/.test(word) || (!word && !context.explicit)) return null;

  const names = namesAt(context, node);
  const dot = word.lastIndexOf(".");
  if (dot > 0) {
    const from = pos - word.length + dot + 1;
    if (from == pos && !context.explicit) return null;
    const options = tailOptions(word.slice(0, dot + 1).toLowerCase(), names);
    return options.length ? { from, options, validFor: /^[\w!?#$@]*$/ } : null;
  }

  const from = pos - word.length;
  const { tokens, afterLabel, depth } = clauseBefore(state, from);
  const options = withStems(optionsAfter(tokens, afterLabel, depth, names));
  return options.length ? { from, options, validFor: /^\.?[\w!?#$@]*$/ } : null;
}
