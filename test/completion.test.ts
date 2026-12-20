import { describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { ensureSyntaxTree } from "@codemirror/language";
import { completion, rexx } from "../src/index.js";

// The document marks the cursor with its last `|`. The parse is finished first,
// because EditorState.create only parses for a short time and a test under
// load could otherwise see a half-parsed tree.
function complete(source: string, explicit = false) {
  const pos = source.lastIndexOf("|");
  const doc = source.slice(0, pos) + source.slice(pos + 1);
  let state = EditorState.create({ doc, extensions: [rexx()] });
  ensureSyntaxTree(state, doc.length, 5000);
  state = state.update({}).state;
  return completion(new CompletionContext(state, pos, explicit));
}

function labels(source: string, explicit = false) {
  return complete(source, explicit)?.options.map((option) => option.label) ?? [];
}

function details(source: string) {
  return complete(source)?.options.map((o) => `${o.label} ${o.detail ?? ""}`.trim()) ?? [];
}

// The names of the variables that are offered, without Rexx's own.
function variables(source: string) {
  return (complete(source)?.options ?? [])
    .filter((o) => o.type == "variable" && !o.detail)
    .map((o) => o.label);
}

describe("instructions and snippets", () => {
  test("offers instructions where a clause starts", () => {
    for (const source of ["s|", "say 1; s|", "if a then s|", "if a then b = 1\nelse s|",
      "Foo: s|", "select\n  otherwise s|\nend", "/* a\n b */ s|", "x = 1 -- one\ns|"]) {
      expect(labels(source)).toContain("say");
      expect(labels(source)).toContain("select");
    }
  });

  test("offers only values after an instruction", () => {
    expect(labels("say s|")).not.toContain("select");
    expect(labels("x = s|")).not.toContain("select");
    expect(labels("x ||= s|")).not.toContain("select");
    expect(labels("x ||= s|")).toContain("SPACE");
  });

  test("offers a snippet for each common construct", () => {
    const found = details("p|");
    for (const expected of [
      "procedure routine",
      "if then",
      "if block",
      "if / else block",
      "do counting loop",
      "do while loop",
      "do until loop",
      "do forever loop",
      "do loop over words",
      "select block",
      "parse arg, a routine's arguments",
      "parse var, split a variable",
      "parse value, split a value",
    ])
      expect(found).toContain(expected);
  });

  test("offers procedure but not a whole routine after a label", () => {
    expect(labels("Foo : p|")).toContain("procedure");
    expect(details("Foo : p|")).not.toContain("procedure routine");
  });
});

describe("keywords inside a clause", () => {
  test("offers THEN after a condition", () => {
    expect(labels("if a > 1 t|")).toContain("then");
    expect(labels("if f(a) t|")).toContain("then");
    expect(labels("select\n  when a = 'b' t|\nend")).toContain("then");
    expect(labels("if a > 1\n  t|")).toContain("then");
    expect(labels("if a > t|")).not.toContain("then");
    expect(labels("if f(a t|)")).not.toContain("then");
    expect(labels("say a t|")).not.toContain("then");
  });

  test("offers the words of a loop", () => {
    expect(labels("do f|")).toContain("forever");
    expect(labels("do w|")).toContain("while");
    expect(labels("do i = 1 t|")).toContain("to");
    expect(labels("do i = 1 to 5 b|")).toContain("by");
    expect(labels("do i = 1 to 5 w|")).toContain("while");
    expect(labels("do 5 u|")).toContain("until");
    expect(labels("do while a t|")).not.toContain("to");
  });

  test("offers the words of PARSE", () => {
    for (const word of ["arg", "var", "value", "pull", "upper"])
      expect(labels("parse u|")).toContain(word);
    expect(labels("parse upper a|")).toContain("arg");
    expect(labels("parse upper a|")).not.toContain("ABS");
    expect(labels("parse value a w|")).toContain("with");
    expect(labels("parse value a ,\n  w|")).toContain("with");
    expect(labels("parse value a with w|")).not.toContain("with");
  });

  test("offers the words of the other instructions", () => {
    expect(labels("numeric d|")).toContain("digits");
    expect(labels("numeric form s|")).toContain("scientific");
    expect(labels("call o|")).toContain("on");
    expect(labels("call on e|")).toEqual(["error", "failure", "halt", "notready"]);
    expect(labels("signal on s|")).toContain("syntax");
    expect(labels("signal on syntax n|")).toEqual(["name"]);
    expect(labels("address s|")).toContain("system");
    expect(labels("address system 'ls' w|")).toContain("with");
    expect(labels("address system 'ls' with output s|")).toContain("stem");
    expect(labels("Foo: procedure e|")).toEqual(["expose"]);
    expect(labels("trace r|")).toContain("results");
  });
});

describe("functions", () => {
  test("offers the built-in functions with their arguments", () => {
    const found = details("say c|");
    expect(found).toContain("CHANGESTR (needle, haystack, newneedle)");
    expect(found).toContain("WORDPOS (phrase, string [, start])");
    expect(found).toContain("QUEUED ()");
    expect(labels("call l|")).toContain("LINEOUT");
  });

  test("leaves out the ARexx functions, which Regina turns off by default", () => {
    expect(labels("say r|")).not.toContain("READLN");
  });

  test("offers the file's routines in values, after CALL and after SIGNAL", () => {
    const routine = "\nexit\nSquare : procedure\n  parse arg n, power\nreturn n ** power";
    for (const start of ["say s|", "call s|", "signal s|", "x = 1 + s|", "signal on syntax name s|"])
      expect(details(start + routine)).toContain("Square (n, power)");
  });

  test("offers a routine in place of the built-in function with its name", () => {
    const found = labels("say t|\nexit\nTranslate : procedure\nreturn 1");
    expect(found).toContain("Translate");
    expect(found).not.toContain("TRANSLATE");
  });
});

describe("variables", () => {
  test("offers names from assignments, loops and templates", () => {
    expect(variables(`parse arg first ',' rest .
total = 0
do i = 1 to 3
  total += i
end
address system 'ls' with output stem files.
say |x`.replace("|x", "x|"))).toEqual(["first", "rest", "total", "i", "files."]);
  });

  test("offers each name once, whatever its case", () => {
    expect(variables("Total = 1\ntotal = 2\nsay t|")).toEqual(["Total"]);
  });

  test("doesn't offer the name that is being typed", () => {
    expect(variables("parse arg coun|")).toEqual([]);
    expect(variables("count = 1\ncoun|")).toEqual(["count"]);
    expect(variables("coun|")).toEqual([]);
    expect(labels("Squar|: procedure")).not.toContain("Squar");
  });

  test("keeps the variables of a PROCEDURE to itself", () => {
    const file = `outer = 1
call One
exit
One : procedure
  inner = 2
  say I
return
Two : procedure
  other = 3
  say T
return`;
    expect(variables(file.replace("say I", "say i|"))).toEqual(["inner"]);
    expect(variables(file.replace("say T", "say t|"))).toEqual(["other"]);
    expect(variables(file.replace("call One", "say o|"))).toEqual(["outer"]);
  });

  test("offers exposed names, and the callers' names after EXPOSE", () => {
    const file = `count = 0
sums. = 0
call One
exit
One : procedure expose X
  inner = 1
  Y
return
Two : procedure
  hidden = 1
return`;
    expect(variables(file.replace("X", "c|"))).toEqual(["count", "sums."]);
    expect(variables(file.replace("X", "count sums.").replace("Y", "say c|")))
      .toEqual(["count", "sums.", "inner"]);
  });

  test("shares variables with a routine that has no PROCEDURE", () => {
    const file = `total = 0
exit
One : procedure
  inner = 2
  call Helper
  A
return
Helper :
  temp = 1
  B
return`;
    expect(variables(file.replace("A", "say t|").replace("B", "nop"))).toEqual(["inner", "temp"]);
    expect(variables(file.replace("B", "say t|").replace("A", "nop"))).toEqual(["inner", "temp"]);
  });

  test("offers the parts of a compound variable after a dot", () => {
    const file = "grid.1.2 = 5\ngrid.row.col = 5\nrow = 1\nother.x = 1\n";
    expect(labels(file + "say g|")).toContain("grid.");
    expect(labels(file + "say g|")).toContain("grid.row.col");
    expect(labels(file + "say grid.r|")).toEqual(["1", "row"]);
    expect(labels(file + "say grid.row.|", true)).toEqual(["col", "row"]);
    expect(complete(file + "say grid.r|")!.from).toBe((file + "say grid.").length);
    expect(labels(file + "say grid.|")).toEqual([]);
  });

  test("offers the loops around the cursor after LEAVE, ITERATE and END", () => {
    const file = "do i = 1 to 3\n  do j = 1 to 3\n    leave x|\n  end\nend\ndo k = 1 to 3\nend";
    expect(labels(file)).toEqual(["j", "i"]);
  });

  test("offers the variables that Rexx sets", () => {
    expect(labels("say r|")).toContain("RESULT");
    expect(labels("say .e|")).toContain(".ENDOFLINE");
    expect(complete("say .e|")!.from).toBe(4);
  });
});

describe("where nothing is offered", () => {
  test("strings, comments and numbers", () => {
    for (const source of ["say 's|'", "say 's|", 'say "a s|"', "/* s| */", "/* s|", "say 1 -- s|",
      "say 12|", "say 1.5|", "nop s|", "#!/usr/bin/s|"])
      expect(complete(source, true)).toBeNull();
  });

  test("an empty place, until it is asked for", () => {
    expect(complete("say |")).toBeNull();
    expect(labels("say |", true)).toContain("LENGTH");
    expect(labels("|", true)).toContain("say");
  });
});
