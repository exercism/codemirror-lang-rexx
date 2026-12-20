// Reads the clause up to the cursor, so that completion can tell what may come
// next. It works on the text, because the tree of a half-typed clause changes
// with every key.
import type { EditorState } from "@codemirror/state";

export interface ClauseStart {
  // The clause's tokens before the cursor, in lower case.
  tokens: string[];
  // True straight after a label, as in `Square : |`
  afterLabel: boolean;
  // How many brackets are open at the cursor.
  depth: number;
}

const token =
  /\/\*(?:[^*]|\*(?!\/))*(?:\*\/|$)|\*\/|--.*|'(?:[^'\n]|'')*'?|"(?:[^"\n]|"")*"?|[\w.!?#$@]+|[ \t\r]+|[^]/g;
const isWord = (text: string | undefined) => text !== undefined && /^[\w.!?#$@]/.test(text);
const isContinued = /,[ \t]*(?:\/\*.*\*\/[ \t]*|--.*)?$/;

export const wordBeforeCursor = /[\w.!?#$@]*$/;

export function clauseBefore(state: EditorState, pos: number): ClauseStart {
  let line = state.doc.lineAt(pos);
  while (line.number > 1 && isContinued.test(state.doc.line(line.number - 1).text))
    line = state.doc.line(line.number - 1);

  let tokens: string[] = [], afterLabel = false, depth = 0;
  const start = (label = false) => {
    tokens = [];
    afterLabel = label;
    depth = 0;
  };

  for (const [text] of state.sliceDoc(line.from, pos).matchAll(token)) {
    if (/^(\/\*|--|[ \t\r])/.test(text)) continue;
    if (text == "\n") {
      if (tokens[tokens.length - 1] == ",") tokens.pop();
      else start();
    } else if (text == ";" || text == "*/") {
      start();
    } else if (text == ":" && tokens.length == 1 && isWord(tokens[0])) {
      start(true);
    } else {
      const word = text.toLowerCase();
      const first = tokens[0];
      if (word == "then" && depth == 0 && (!first || first == "if" || first == "when")) start();
      else if (!first && (word == "else" || word == "otherwise")) start();
      else tokens.push(word);
      if (word == "(") depth++;
      else if (word == ")" && depth) depth--;
    }
  }
  return { tokens, afterLabel, depth };
}

/// Whether the token can end a value, so that a keyword can come after it.
export function endsValue(text: string | undefined) {
  return text !== undefined && (isWord(text) || text == ")" || /^['"]/.test(text));
}

/// Whether the clause is an assignment, such as `total = ` or `text ||= `
export function isAssignment(tokens: string[]) {
  return isWord(tokens[0]) && /^(=|[-+*%]=|([|&/])\2?=)/.test(tokens.slice(1, 4).join(""));
}
