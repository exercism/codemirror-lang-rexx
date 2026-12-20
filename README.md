# Rexx language support for CodeMirror

![NPM Version](https://img.shields.io/npm/v/@exercism/codemirror-lang-rexx)

This package gives the [CodeMirror 6](https://codemirror.net/) editor a [Lezer](https://lezer.codemirror.net/) grammar for Rexx, with highlighting, indentation, folding and completion.
It is written for the online editor of Exercism's Rexx track, and follows [Regina Rexx](https://regina-rexx.sourceforge.io/), the interpreter used by the track.

To keep the package working on the Exercism website, don't change the versions of these packages:

```json
"@codemirror/language": "^6.10.1",
"@lezer/highlight": "^1.2.0",
"@lezer/lr": "^1.4.0"
```

## Install

- npm: `npm install @exercism/codemirror-lang-rexx`
- Yarn: `yarn add @exercism/codemirror-lang-rexx`
- Bun: `bun add @exercism/codemirror-lang-rexx`

## Usage

```js
import { EditorView, basicSetup } from "codemirror";
import { rexx } from "@exercism/codemirror-lang-rexx";

new EditorView({
  extensions: [basicSetup, rexx()],
  parent: document.body,
});
```

`rexx()` includes the completion.
The package also exports `rexxLanguage`, the `completion` source on its own, and the lists used by it (`instructions`, `snippets`, `builtinFunctions` and `specialVariables`).

## What the completion offers

- Where a clause starts, it offers the instructions (`say`, `parse`, `do` and the others), the variables in scope, and snippets.
  The snippets cover a routine, `if`, the kinds of `do` loop, `select`, `parse` and `signal on`.
- Inside a clause, it offers the keywords that can come next.
  For example, it offers `then` after the condition of an `if`, `to` and `by` after `do i = 1`, and `with` after `parse value x`.
- In a value, it offers Regina's built-in functions with their arguments, the routines in the file, the variables in scope, and the variables set by Rexx (such as `RESULT` and `.RC`).
- After the dot in `grid.row`, it offers the variables in scope and the parts already used with `grid.` in the file.
- After `call` and `signal`, it offers the routines in the file.
  After `leave`, `iterate` and `end`, it offers the control variables of the loops around the cursor.

Instructions are offered in lower case and built-in functions in upper case, as in the track's own code.
It offers nothing inside strings and comments.

### Which variables are in scope

A routine that starts with `procedure` has its own variables, so it is offered only those and the ones named after `expose`.
A routine without `procedure` shares the variables of the routines that call it, so both are offered each other's variables.
After `expose`, the variables of the routine's callers are offered.

## How the grammar reads Rexx

Rexx has no reserved words.
`to` is a keyword in `do i = 1 to 5`, and a variable in `say to`.
`src/tokens.ts` decides what each word is, from what the parser can accept at that point and from the characters after the word:

- `say = 5` is an assignment to a variable called `say`, because of the `=`.
- `Square :` is a label, because of the `:`.
- `f(x)` is a function call, and `f (x)` is two values joined by a space.

Two values next to each other are joined, as in `say 'Total:' sum`.
The tokenizer puts an empty token between them, so the grammar treats the join like any other operator.

A routine runs from its label to the next label outside a block, and has a `Routine` node.
The last `return` of a routine is indented to the same level as its label, which is the layout used by the track.

A comma at the end of a line continues the clause, and gives a `Continuation` node.
Comments can be nested, and `--` starts a comment that runs to the end of the line.

## Known gaps

- The text given to `interpret` is read as a plain string.
- A blank is allowed inside an operator such as `\ =`, but not inside an assignment operator such as `| |=`, and a comment isn't allowed inside either.
- The functions added by `rxfuncadd`, such as RexxUtil's `SysFileTree`, aren't offered by the completion.
- The ARexx functions, such as `READLN`, aren't offered either, because Regina turns them on only on the Amiga.
- Syntax from Open Object Rexx, such as `~` messages and `::routine`, isn't supported.

## Setup

Run `bun install` to install all dependencies.

## Developing

Run `bun run dev` to start a [Vite](https://vite.dev/) dev server (usually at http://localhost:5173/).
It shows `index.html`, which puts a sample program in an editor that uses the grammar.

## Testing

Run `bun run test`.
It builds the parser from `src/syntax.grammar`, then runs the grammar cases in `test/cases` and the completion and editor tests.

## Building

Run `bun run prepare` to build the package into `dist/`.
`bun install` runs the same command, so a fresh install also builds the package.

## Publishing

To publish a new version, set `version` in `package.json`, add an entry to `CHANGELOG.md`, and commit both.
Then push a tag made of `v` followed by that version, for example `v1.0.0`.
The tag starts the Publish workflow, which builds and tests the package and publishes it to npm.
If the tag differs from `version`, the workflow stops before it publishes.
