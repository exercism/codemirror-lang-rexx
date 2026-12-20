import { parser } from "./parser.js";
import {
  LRLanguage,
  LanguageSupport,
  TreeIndentContext,
  delimitedIndent,
  foldNodeProp,
  indentNodeProp,
  indentService,
  syntaxTree,
} from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { styleTags, tags as t } from "@lezer/highlight";
import { completion } from "./complete.js";
import { lastClause } from "./names.js";

export {
  builtinFunctions,
  completion,
  instructions,
  snippets,
  specialVariables,
} from "./complete.js";

function indentBlock(context: TreeIndentContext) {
  return context.baseIndent + (/^\s*end\b/i.test(context.textAfter) ? 0 : context.unit);
}

// A line that starts with THEN or ELSE lines up with its IF or WHEN.
function indentBranch(context: TreeIndentContext) {
  return context.baseIndent + (/^\s*(then|else)\b/i.test(context.textAfter) ? 0 : context.unit);
}

// END closes the SELECT around OTHERWISE, and WHEN belongs to it too.
function indentOtherwise(context: TreeIndentContext) {
  if (/^\s*(end|when|otherwise)\b/i.test(context.textAfter)) return context.continue();
  return context.baseIndent + context.unit;
}

// The last RETURN of a routine lines up with its label, as in the track's code:
//
//   Square : procedure
//     parse arg n
//   return n * n
function indentRoutine(context: TreeIndentContext, routine = context.node) {
  const base = context.lineIndent(routine.from);
  if (/^\s*(return\b|[\w.!?#$@]+\s*:)/i.test(context.textAfter)) return base;
  const before = routine.childBefore(context.pos);
  const last = before && lastClause(before);
  return base + (last?.name == "ReturnInstruction" ? 0 : context.unit);
}

// A new line at the end of the file still belongs to the last routine.
function indentProgram(context: TreeIndentContext) {
  const before = context.node.childBefore(context.pos);
  return before?.name == "Routine" ? indentRoutine(context, before) : 0;
}

// After a comma that continues the clause, the next line is one unit further
// in than the clause's first line.
const indentContinuation = indentService.of((context, pos) => {
  const { state } = context;
  const line = state.doc.lineAt(pos);
  if (/^\s*\)/.test(context.textAfterPos(pos))) return undefined;

  const endsWithContinuation = (lineNumber: number, end: number) => {
    if (lineNumber < 1) return false;
    const { from, text } = state.doc.line(lineNumber);
    const comma = text.slice(0, end - from).lastIndexOf(",");
    if (comma < 0) return false;
    const name = syntaxTree(state).resolveInner(from + comma, 1).name;
    // Enter can split a line after a comma between two arguments.
    return name == "Continuation" ||
      (name == "," && end < state.doc.line(lineNumber).to && !text.slice(comma + 1, end - from).trim());
  };

  // Enter asks for the indentation before it adds the line break at `pos`.
  const isSplit = context.simulatedBreak == pos;
  const previous = isSplit ? line.number : line.number - 1;
  if (previous < 1 || !endsWithContinuation(previous, isSplit ? pos : state.doc.line(previous).to))
    return undefined;
  const start = state.doc.line(previous).from;
  const indent = context.lineIndent(start, -1);
  return endsWithContinuation(previous - 1, start - 1) ? indent : indent + context.unit;
});

function foldTo(node: SyntaxNode, to: number, state: EditorState) {
  const from = state.doc.lineAt(node.from).to;
  return to > from ? { from, to } : null;
}

function foldBlock(node: SyntaxNode, state: EditorState) {
  const end = node.getChild("end");
  return end && foldTo(node, end.from, state);
}

// A routine folds up to its last clause. The comments after that usually
// describe the next routine, so they stay visible.
function foldRoutine(node: SyntaxNode, state: EditorState) {
  const last = node.lastChild && lastClause(node.lastChild);
  return last && foldTo(node, last.to, state);
}

export const rexxLanguage = LRLanguage.define({
  name: "rexx",
  parser: parser.configure({
    props: [
      styleTags({
        "if then else do end select when otherwise while until forever to by for": t.controlKeyword,
        "call exit iterate leave return signal": t.controlKeyword,
        "procedure expose": t.definitionKeyword,
        "address arg drop interpret nop numeric options parse pull push queue say trace upper": t.keyword,
        "append caseless digits engineering error fifo form fuzz input lifo linein lower name": t.keyword,
        "noeof normal off on output replace scientific source stem stream value var version with": t.keyword,
        BlockComment: t.blockComment,
        LineComment: t.lineComment,
        Shebang: t.meta,
        String: t.string,
        "HexString BinaryString": t.special(t.string),
        Number: t.number,
        "ConstantSymbol TraceSetting ConditionName": t.atom,
        EnvironmentName: t.namespace,
        VariableName: t.variableName,
        VariableDefinition: t.definition(t.variableName),
        "SpecialVariable Placeholder": t.special(t.variableName),
        LabelDefinition: t.definition(t.function(t.variableName)),
        "FunctionName CallInstruction/LabelName": t.function(t.variableName),
        LabelName: t.labelName,
        ArithOp: t.arithmeticOperator,
        ConcatOp: t.operator,
        CompareOp: t.compareOperator,
        "LogicOp NotOp": t.logicOperator,
        AssignOp: t.definitionOperator,
        "( )": t.paren,
        '"," ":" Continuation': t.separator,
      }),
      indentNodeProp.add({
        "DoBlock SelectBlock": indentBlock,
        "IfInstruction WhenClause": indentBranch,
        OtherwiseClause: indentOtherwise,
        Routine: (context) => indentRoutine(context),
        Program: indentProgram,
        "ArgList ParenthesizedExpression": delimitedIndent({ closing: ")", align: false }),
        BlockComment: () => null,
      }),
      foldNodeProp.add({
        "DoBlock SelectBlock": foldBlock,
        Routine: foldRoutine,
        BlockComment: (node, state) => foldTo(node, node.to - 2, state),
      }),
    ],
  }),
  languageData: {
    commentTokens: { line: "--", block: { open: "/*", close: "*/" } },
    closeBrackets: { brackets: ["(", "'", '"'] },
    indentOnInput: /^\s*(end|then|else|when|otherwise|return|[\w.!?#$@]+\s*:)$/i,
    wordChars: "!?#$@",
  },
});

/// Rexx language support, with completion for keywords, built-in functions,
/// snippets, and the routines and variables in the file.
export function rexx() {
  return new LanguageSupport(rexxLanguage, [
    rexxLanguage.data.of({ autocomplete: completion }),
    indentContinuation,
  ]);
}
