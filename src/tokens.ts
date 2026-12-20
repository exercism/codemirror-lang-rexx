import { ContextTracker, ExternalTokenizer, InputStream, Stack } from "@lezer/lr";
import * as terms from "./parser.terms.js";

const tab = 9, newline = 10, space = 32, bang = 33, doubleQuote = 34, hash = 35,
  singleQuote = 39, openParen = 40, star = 42, plus = 43, comma = 44, dash = 45,
  dot = 46, slash = 47, colon = 58, semicolon = 59, equals = 61;

const isBlank = (ch: number) =>
  ch == space || (ch >= tab && ch <= 13 && ch != newline) || ch == 0xfeff;

const isDigit = (ch: number) => ch >= 48 && ch <= 57;

// Letters, digits and . _ ! ? # $ @
const isSymbolChar = (ch: number) =>
  isDigit(ch) || (ch >= 64 && ch <= 90) || (ch >= 97 && ch <= 122) || ch == dot ||
  ch == 95 || ch == bang || ch == 63 || ch == hash || ch == 36;

// \ ^ ~ ¬
const isNegator = (ch: number) => ch == 92 || ch == 94 || ch == 126 || ch == 172;

const isSeparator = (ch: number) => ch == newline || ch == semicolon;

// The functions below read ahead from `offset` and return the offset after
// what they read.

// Comments nest, so the first */ doesn't always end a comment.
function skipBlockComment(input: InputStream, offset: number) {
  let depth = 0;
  for (;;) {
    const ch = input.peek(offset);
    if (ch < 0) return offset;
    if (ch == slash && input.peek(offset + 1) == star) {
      depth++;
      offset += 2;
    } else if (ch == star && input.peek(offset + 1) == slash) {
      depth--;
      offset += 2;
      if (!depth) return offset;
    } else {
      offset++;
    }
  }
}

function skipLine(input: InputStream, offset: number) {
  for (let ch = input.peek(offset); ch >= 0 && ch != newline; ch = input.peek(offset)) offset++;
  return offset;
}

function skipBlanksAndComments(input: InputStream, offset: number) {
  for (;;) {
    const ch = input.peek(offset);
    if (isBlank(ch)) offset++;
    else if (ch == slash && input.peek(offset + 1) == star) offset = skipBlockComment(input, offset);
    else if (ch == dash && input.peek(offset + 1) == dash) offset = skipLine(input, offset);
    else return offset;
  }
}

// A comma continues the clause when nothing else follows it on the line. At the
// end of the file, the next line is still to be typed.
function continuesLine(input: InputStream, offset: number) {
  if (input.peek(offset) != comma) return false;
  const after = input.peek(skipBlanksAndComments(input, offset + 1));
  return after == newline || after < 0;
}

function skipWithinClause(input: InputStream, offset: number) {
  for (;;) {
    offset = skipBlanksAndComments(input, offset);
    if (!continuesLine(input, offset)) return offset;
    offset = skipBlanksAndComments(input, offset + 1) + 1;
  }
}

function skipToNextClause(input: InputStream, offset: number) {
  for (;;) {
    offset = skipWithinClause(input, offset);
    const ch = input.peek(offset);
    if (!isSeparator(ch)) return offset;
    offset++;
  }
}

function wordAt(input: InputStream, offset: number) {
  let word = "";
  for (let ch = input.peek(offset); isSymbolChar(ch); ch = input.peek(++offset))
    word += String.fromCharCode(ch);
  return word;
}

// True after a comma that continues the clause, until the end of its line.
export const trackContinuation = new ContextTracker<boolean>({
  start: false,
  shift(continued, term) {
    if (term == terms.Continuation) return true;
    if (term == terms.continuedLineEnd) return false;
    return continued;
  },
  hash: (continued) => (continued ? 1 : 0),
});

export const comments = new ExternalTokenizer((input, stack) => {
  const ch = input.next;
  if (ch == slash && input.peek(1) == star)
    input.acceptToken(terms.BlockComment, skipBlockComment(input, 0));
  else if (ch == dash && input.peek(1) == dash)
    input.acceptToken(terms.LineComment, skipLine(input, 0));
  else if (ch == comma && continuesLine(input, 0))
    input.acceptToken(terms.Continuation, 1);
  else if (ch == newline && stack.context)
    input.acceptToken(terms.continuedLineEnd, 1);
}, { contextual: true });

export const separators = new ExternalTokenizer((input, stack) => {
  const ch = input.next;
  if (ch < 0) {
    if (stack.canShift(terms.endOfFile)) input.acceptToken(terms.endOfFile);
    return;
  }
  if (!isSeparator(ch)) return;
  for (const [term, keyword] of [
    [terms.thenSeparator, "then"],
    [terms.elseSeparator, "else"],
  ] as const) {
    if (stack.canShift(term) &&
        wordAt(input, skipToNextClause(input, 1)).toLowerCase() == keyword) {
      // One token takes all the blank lines, so they are read ahead only once.
      let length = 1;
      while (isBlank(input.peek(length)) || isSeparator(input.peek(length))) length++;
      input.acceptToken(term, length);
      return;
    }
  }
  input.acceptToken(terms.separator, 1);
}, { contextual: true });

export const strings = new ExternalTokenizer((input, stack) => {
  const quote = input.next;
  if (quote != singleQuote && quote != doubleQuote) return;
  if (stack.canShift(terms.implicitConcat)) return;

  let offset = 1;
  for (;; offset++) {
    const ch = input.peek(offset);
    // A string can't cross lines, so an unclosed one ends with its line.
    if (ch < 0 || ch == newline) {
      input.acceptToken(terms.String, offset);
      return;
    }
    if (ch != quote) continue;
    if (input.peek(offset + 1) != quote) break;
    offset++;
  }
  offset++;

  // "0A"x is a hexadecimal string, and "0A"xy is a string joined to a variable.
  const suffix = input.peek(offset) | 32;
  if ((suffix == 120 || suffix == 98) && !isSymbolChar(input.peek(offset + 1))) {
    input.acceptToken(suffix == 120 ? terms.HexString : terms.BinaryString, offset + 1);
    return;
  }
  const isFunction = input.peek(offset) == openParen && stack.canShift(terms.functionString);
  input.acceptToken(isFunction ? terms.functionString : terms.String, offset);
}, { contextual: true });

const instructions = new Map<string, number>([
  ["address", terms.kwAddress], ["arg", terms.kwArg], ["call", terms.kwCall],
  ["do", terms.kwDo], ["drop", terms.kwDrop], ["else", terms.kwElse],
  ["end", terms.kwEnd], ["exit", terms.kwExit], ["if", terms.kwIf],
  ["interpret", terms.kwInterpret], ["iterate", terms.kwIterate],
  ["leave", terms.kwLeave], ["nop", terms.kwNop], ["numeric", terms.kwNumeric],
  ["options", terms.kwOptions], ["otherwise", terms.kwOtherwise],
  ["parse", terms.kwParse], ["procedure", terms.kwProcedure],
  ["pull", terms.kwPull], ["push", terms.kwPush], ["queue", terms.kwQueue],
  ["return", terms.kwReturn], ["say", terms.kwSay], ["select", terms.kwSelect],
  ["signal", terms.kwSignal], ["then", terms.kwThen], ["trace", terms.kwTrace],
  ["upper", terms.kwUpper], ["when", terms.kwWhen],
]);

const subkeywords = new Map<string, number>([
  ["append", terms.kwAppend], ["arg", terms.kwParseArg], ["by", terms.kwBy],
  ["caseless", terms.kwCaseless], ["digits", terms.kwDigits],
  ["engineering", terms.kwEngineering], ["error", terms.kwError],
  ["expose", terms.kwExpose], ["fifo", terms.kwFifo], ["for", terms.kwFor],
  ["forever", terms.kwForever], ["form", terms.kwForm], ["fuzz", terms.kwFuzz],
  ["input", terms.kwInput], ["lifo", terms.kwLifo], ["linein", terms.kwLinein],
  ["lower", terms.kwLower], ["name", terms.kwName], ["noeof", terms.kwNoeof],
  ["normal", terms.kwNormal], ["off", terms.kwOff], ["on", terms.kwOn],
  ["output", terms.kwOutput], ["pull", terms.kwParsePull],
  ["replace", terms.kwReplace], ["scientific", terms.kwScientific],
  ["source", terms.kwSource], ["stem", terms.kwStem], ["stream", terms.kwStream],
  ["then", terms.kwThen], ["to", terms.kwTo], ["until", terms.kwUntil],
  ["upper", terms.kwParseUpper], ["value", terms.kwValue], ["var", terms.kwVar],
  ["version", terms.kwVersion], ["while", terms.kwWhile], ["with", terms.kwWith],
]);

const specialVariables = new Set([
  ".mn", ".rc", ".rs", ".result", ".line", ".file", ".endofline", ".dirsep",
]);

const number = /^(\d+\.?\d*|\.\d+)(e\d+)?$/i;
const numberBeforeExponentSign = /^(\d+\.?\d*|\.\d+)e$/i;

// Whether `=`, or an operator such as `+=` or `||=`, is at `offset`.
function isAssignOp(input: InputStream, offset: number) {
  const ch = input.peek(offset), next = input.peek(offset + 1);
  if (ch == equals) return true;
  // | & / can be doubled, as in ||= &&= and //=
  if ((ch == 124 || ch == 38 || ch == slash) && next == ch) return input.peek(offset + 2) == equals;
  // + - * / % | &
  return next == equals &&
    (ch == plus || ch == dash || ch == star || ch == slash || ch == 37 || ch == 124 || ch == 38);
}

// In these places a word is a name, even if it looks like a number or a call.
const namePlaces = [
  terms.LabelName, terms.ConditionName, terms.EnvironmentName, terms.templateVariable,
];

function termFor(input: InputStream, stack: Stack, word: string, length: number): number {
  const lower = word.toLowerCase();
  // After a routine, the parser takes only a label.
  const atClauseStart = stack.canShift(terms.kwSay) || stack.canShift(terms.routineLabel);

  if (atClauseStart) {
    const after = skipWithinClause(input, length);
    if (input.peek(after) == colon) {
      const next = wordAt(input, skipWithinClause(input, after + 1)).toLowerCase();
      return next == "procedure" ? terms.routineLabel : terms.LabelDefinition;
    }
    if (isAssignOp(input, after)) return terms.assignTarget;
  } else if (stack.canShift(terms.controlVariable)) {
    if (input.peek(skipWithinClause(input, length)) == equals) return terms.controlVariable;
  }

  const instruction = instructions.get(lower);
  if (instruction !== undefined && (atClauseStart || stack.canShift(instruction))) return instruction;

  const subkeyword = subkeywords.get(lower);
  if (subkeyword !== undefined && stack.canShift(subkeyword)) return subkeyword;

  if (stack.canShift(terms.implicitConcat)) return terms.implicitConcat;
  if (word == "." && stack.canShift(terms.Placeholder)) return terms.Placeholder;

  const isNumber = number.test(word);
  if (isNumber && stack.canShift(terms.Number)) return terms.Number;
  if (stack.canShift(terms.TraceSetting)) return terms.TraceSetting;
  for (const term of namePlaces) if (stack.canShift(term)) return term;
  if (input.peek(length) == openParen && stack.canShift(terms.FunctionName)) return terms.FunctionName;
  if (isNumber) return terms.Number;
  if (specialVariables.has(lower)) return terms.SpecialVariable;
  if (isDigit(word.charCodeAt(0)) || word[0] == ".") return terms.ConstantSymbol;
  return terms.VariableName;
}

export const words = new ExternalTokenizer((input, stack) => {
  const ch = input.next;

  if (input.pos == 0 && ch == hash && input.peek(1) == bang) {
    input.acceptToken(terms.Shebang, skipLine(input, 0));
    return;
  }

  if (!isSymbolChar(ch)) {
    const startsValue = ch == singleQuote || ch == doubleQuote || ch == openParen ||
      (isNegator(ch) && !comparesAt(input, 1));
    if (startsValue && stack.canShift(terms.implicitConcat)) input.acceptToken(terms.implicitConcat);
    return;
  }

  let word = wordAt(input, 0);
  let length = word.length;
  // 1.5E+3 is one number, although + isn't a symbol character.
  const sign = input.peek(length);
  if ((sign == plus || sign == dash) && isDigit(input.peek(length + 1)) &&
      numberBeforeExponentSign.test(word)) {
    const digits = /^\d*/.exec(wordAt(input, length + 1))![0];
    word += digits;
    length += 1 + digits.length;
  }

  const term = termFor(input, stack, word, length);
  input.acceptToken(term, term == terms.implicitConcat ? 0 : length);
}, { contextual: true });

// Whether a negator before `offset` is the start of an operator such as \=
function comparesAt(input: InputStream, offset: number) {
  while (isBlank(input.peek(offset))) offset++;
  const ch = input.peek(offset);
  return ch == equals || ch == 60 || ch == 62;
}
