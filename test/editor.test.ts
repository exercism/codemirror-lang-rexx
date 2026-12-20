import { toggleComment } from "@codemirror/commands";
import { describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import {
  IndentContext,
  ensureSyntaxTree,
  foldable,
  getIndentation,
  indentUnit,
  syntaxTree,
} from "@codemirror/language";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { rexx } from "../src/index.js";

function stateOf(doc: string, unit = "  ") {
  const state = EditorState.create({ doc, extensions: [rexx(), indentUnit.of(unit)] });
  ensureSyntaxTree(state, doc.length, 5000);
  return state.update({}).state;
}

// Lists each highlighted piece of text with its classes.
function highlights(doc: string) {
  const found: string[] = [];
  highlightTree(syntaxTree(stateOf(doc)), classHighlighter, (from, to, classes) => {
    found.push(`${doc.slice(from, to)}: ${classes}`);
  });
  return found;
}

// Reads the indentation that Enter gives at the `|` in the document.
function indentAfterEnter(source: string, unit = "  ") {
  const pos = source.indexOf("|");
  const state = stateOf(source.slice(0, pos) + source.slice(pos + 1), unit);
  return getIndentation(new IndentContext(state, { simulateBreak: pos }), pos);
}

// Indents every line from scratch, and returns the columns.
function indentation(doc: string) {
  const state = stateOf(doc);
  return Array.from({ length: state.doc.lines }, (_, i) =>
    getIndentation(state, state.doc.line(i + 1).from));
}

const columns = (doc: string) => doc.split("\n").map((line) => line.search(/\S|$/));

describe("highlighting", () => {
  test("marks keywords, names, calls, strings, numbers and comments", () => {
    const found = highlights(`/* Adds the squares */
Total : procedure expose count
  parse arg numbers ',' limit .
  sum = 0
  do i = 1 to WORDS(numbers)
    if sum >= 1.5E+3 & \\done then leave i  -- enough
    sum = sum + Square(WORD(numbers, i))
  end
  say 'Total' "0A"x || sum .RC
  call Show sum
return sum`);
    for (const expected of [
      "/* Adds the squares */: tok-comment",
      "Total: tok-variableName tok-definition",
      "procedure: tok-keyword",
      "expose: tok-keyword",
      "count: tok-variableName",
      "parse: tok-keyword",
      "arg: tok-keyword",
      "numbers: tok-variableName tok-definition",
      "',': tok-string",
      ".: tok-variableName2",
      "=: tok-operator",
      "0: tok-number",
      "to: tok-keyword",
      "WORDS: tok-variableName",
      ">=: tok-operator",
      "1.5E+3: tok-number",
      "&: tok-operator",
      "\\: tok-operator",
      "-- enough: tok-comment",
      '"0A"x: tok-string2',
      "||: tok-operator",
      ".RC: tok-variableName2",
      "Show: tok-variableName",
      "return: tok-keyword",
    ])
      expect(found).toContain(expected);
  });

  test("marks a word as a keyword only where the clause allows one", () => {
    const found = highlights("to = 5\ndo i = 1 to to\n  say end\nend");
    expect(found.filter((x) => x.startsWith("to: "))).toEqual([
      "to: tok-variableName tok-definition", "to: tok-keyword", "to: tok-variableName",
    ]);
    expect(found).toContain("end: tok-variableName");
    expect(found).toContain("end: tok-keyword");
  });
});

describe("indentation", () => {
  test("keeps code in the track's layout as it is", () => {
    const doc = `say 1
if a > 1 then do
  say 2
end
else do
  say 3
end
if b then
  say 4
else
  say 5

Sum : procedure
  parse arg n
  do i = 1 to n
    select
      when i == 1 then say 'one'
      when i == 2 then do
        say 'two'
      end
      otherwise
        say 'many'
        say 'more'
    end
    if i > 3 then return 3
  end
  text = 'a' || ,
    'b' || ,
    'c'
  if n == 1 then
    return 1
return text`;
    const expected = columns(doc);
    indentation(doc).forEach((column, i) => {
      if (doc.split("\n")[i]) expect([i + 1, column]).toEqual([i + 1, expected[i]]);
    });
  });

  test("indents after Enter in unfinished code", () => {
    expect(indentAfterEnter("do i = 1 to 3|")).toBe(2);
    expect(indentAfterEnter("if a then|")).toBe(2);
    expect(indentAfterEnter("if a then do|")).toBe(2);
    expect(indentAfterEnter("if a then b = 1\nelse|")).toBe(2);
    expect(indentAfterEnter("select|")).toBe(2);
    expect(indentAfterEnter("select\n  when a then do|\nend")).toBe(4);
    expect(indentAfterEnter("select\n  when a then b = 1\n  otherwise|\nend")).toBe(4);
    expect(indentAfterEnter("Square : procedure|")).toBe(2);
    expect(indentAfterEnter("Square : procedure\n  parse arg n|")).toBe(2);
  });

  test("goes back after a finished IF, END and RETURN", () => {
    expect(indentAfterEnter("if a then b = 1|")).toBe(0);
    expect(indentAfterEnter("if a then\n  b = 1|")).toBe(0);
    expect(indentAfterEnter("do 3\n  say 1\nend|")).toBe(0);
    expect(indentAfterEnter("Square : procedure\n  parse arg n\nreturn n * n|")).toBe(0);
    expect(indentAfterEnter("Square : procedure\n  if a then return 1|")).toBe(2);
  });

  test("indents after a comma that continues the clause", () => {
    expect(indentAfterEnter("say a ,|")).toBe(2);
    expect(indentAfterEnter("say a ,\n  b ,|\nsay c")).toBe(2);
    expect(indentAfterEnter("say f(a,| b)")).toBe(2);
    expect(indentAfterEnter("say 'a,'|")).toBe(0);
  });

  test("uses the editor's indent unit", () => {
    expect(indentAfterEnter("do 3|", "    ")).toBe(4);
  });
});

describe("folding", () => {
  const foldedLines = (doc: string) => {
    const state = stateOf(doc);
    const found: Record<number, string> = {};
    for (let i = 1; i <= state.doc.lines; i++) {
      const line = state.doc.line(i);
      const range = foldable(state, line.from, line.to);
      if (range) found[i] = doc.slice(0, range.from).split("\n").pop() + "…" +
        doc.slice(range.to).split("\n")[0];
    }
    return found;
  };

  test("folds blocks, routines and comments from the line that opens them", () => {
    expect(foldedLines(`/* A
   comment */
if a then do
  select
    when b then nop
    otherwise
      nop
  end
end

Square : procedure
  parse arg n
return n * n

/* Cubes a number */
Cube : procedure
return 1`)).toEqual({
      1: "/* A…*/",
      3: "if a then do…end",
      4: "  select…end",
      11: "Square : procedure…",
      16: "Cube : procedure…",
    });
  });

  test("doesn't fold a block on one line or without an END", () => {
    expect(foldedLines("do 3; say 1; end\ndo 3\n  say 1")).toEqual({});
  });
});

test("toggles a comment with /* */", () => {
  let state = EditorState.create({ doc: "say 1", extensions: [rexx()] });
  const toggle = () =>
    toggleComment({ state, dispatch: (transaction) => (state = transaction.state) });

  toggle();
  expect(state.doc.toString()).toBe("/* say 1 */");
  toggle();
  expect(state.doc.toString()).toBe("say 1");
});
