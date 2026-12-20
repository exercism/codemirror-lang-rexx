// Finds the names declared in a file, and where each one is in scope.
//
// A label starts a routine, and every routine can be called from anywhere in
// the file. A routine that starts with PROCEDURE has its own variables. One
// without it shares the variables of the routine that calls it, or that runs
// on into it:
//
//   total = 0
//   call add 5       /* add can use total */
//   call report 5    /* report can't */
//   exit
//   add: total = total + arg(1); return
//   report: procedure; say arg(1); return
import type { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

interface Definition {
  text: string;
  from: number;
  to: number;
}

interface Region {
  from: number;
  hasOwnVariables: boolean;
  // True if the region's last clause lets the next routine run.
  runsOn: boolean;
  variables: Definition[];
  // The labels that the region calls or jumps to, in lower case.
  targets: Set<string>;
}

export interface Routine {
  name: string;
  // The names in its first PARSE ARG, such as "year, month".
  parameters: string;
}

export interface FileNames {
  regions: Region[];
  regionOfLabel: Map<string, number>;
  routines: Routine[];
}

const endsRoutine = new Set(["ReturnInstruction", "ExitInstruction", "SignalInstruction"]);

const childNamed = (node: SyntaxNode, test: (name: string) => boolean) => {
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (test(child.name)) return child;
  return null;
};

function parametersOf(routine: SyntaxNode, doc: Text) {
  const parse = childNamed(routine, (name) => name == "ParseInstruction" || name == "ArgInstruction");
  if (!parse?.getChild("arg")) return "";
  return parse
    .getChildren("Template")
    .map((template) => doc.sliceString(template.from, template.to))
    .join(", ");
}

function emptyRegion(from: number, hasOwnVariables: boolean): Region {
  return { from, hasOwnVariables, runsOn: true, variables: [], targets: new Set() };
}

function collect(region: Region, node: SyntaxNode, doc: Text, names: FileNames) {
  node.cursor().iterate((ref) => {
    if (ref.name == "VariableDefinition" ||
        (ref.name == "VariableName" && ref.matchContext(["ExposeList"]))) {
      region.variables.push({ text: doc.sliceString(ref.from, ref.to), from: ref.from, to: ref.to });
    } else if (ref.name == "FunctionName" || ref.name == "LabelName" || ref.name == "ConditionName") {
      region.targets.add(doc.sliceString(ref.from, ref.to).toLowerCase());
    } else if (ref.name == "LabelDefinition") {
      const name = doc.sliceString(ref.from, ref.to);
      const key = name.toLowerCase();
      if (names.regionOfLabel.has(key)) return;
      names.regionOfLabel.set(key, names.regions.length - 1);
      const routine = node.name == "Routine" && node.firstChild!.from == ref.from;
      names.routines.push({ name, parameters: routine ? parametersOf(node, doc) : "" });
    }
  });
}

const cache = new WeakMap<Tree, FileNames>();

export function namesIn(tree: Tree, doc: Text): FileNames {
  const cached = cache.get(tree);
  if (cached) return cached;

  const main = emptyRegion(0, true);
  const names: FileNames = { regions: [main], regionOfLabel: new Map(), routines: [] };
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name == "Routine") {
      const region = emptyRegion(node.from, node.getChild("ProcedureInstruction") != null);
      names.regions.push(region);
      collect(region, node, doc, names);
      const last = node.lastChild && lastClause(node.lastChild);
      region.runsOn = !last || !endsRoutine.has(last.name);
    } else {
      // Code can only be outside a routine at the top of the file.
      collect(main, node, doc, names);
      if (!/Comment$/.test(node.name)) main.runsOn = !endsRoutine.has(node.name);
    }
  }
  cache.set(tree, names);
  return names;
}

export function lastClause(node: SyntaxNode): SyntaxNode | null {
  let last: SyntaxNode | null = node;
  while (last && /Comment$/.test(last.name)) last = last.prevSibling;
  return last;
}

// The regions that share their variables with `start`: the ones without
// PROCEDURE that it calls or runs on into, and the ones that those reach.
function sharedFrom(start: number, { regions, regionOfLabel }: FileNames) {
  const found = new Set([start]);
  for (const index of found) {
    const region = regions[index];
    const reached = [...region.targets].map((target) => regionOfLabel.get(target));
    if (region.runsOn) reached.push(index + 1);
    for (const next of reached)
      if (next !== undefined && next < regions.length && !regions[next].hasOwnVariables) found.add(next);
  }
  return found;
}

function regionAt(names: FileNames, pos: number) {
  let index = names.regions.length - 1;
  while (index > 0 && names.regions[index].from >= pos) index--;
  return index;
}

// Rexx ignores case, so `Total` and `total` are one name.
function unique(definitions: Definition[], pos: number) {
  const found = new Map<string, string>();
  for (const { text, from, to } of definitions) {
    // The name that is being typed isn't a suggestion for itself.
    if (from < pos && to >= pos) continue;
    const key = text.toLowerCase();
    if (!found.has(key)) found.set(key, text);
  }
  return [...found.values()];
}

function variablesIn(names: FileNames, regions: Iterable<number>, pos: number) {
  return unique([...regions].flatMap((index) => names.regions[index].variables), pos);
}

/// The variables that can be used at `pos`.
export function variablesAt(names: FileNames, pos: number) {
  const here = regionAt(names, pos);
  if (names.regions[here].hasOwnVariables)
    return variablesIn(names, sharedFrom(here, names), pos);

  // Nothing calls the routine yet, so it is read as called from the main code.
  let shared = ownersOf(here, names);
  if (!shared.size) shared = new Set([...sharedFrom(0, names), ...sharedFrom(here, names)]);
  return variablesIn(names, shared, pos);
}

/// The variables that a PROCEDURE EXPOSE at `pos` can take from its callers.
export function callersVariablesAt(names: FileNames, pos: number) {
  const here = regionAt(names, pos);
  const callers = new Set<number>();
  names.regions.forEach((region, index) => {
    if (index == here) return;
    const callsHere = [...region.targets].some((target) => names.regionOfLabel.get(target) == here);
    if (!callsHere) return;
    if (region.hasOwnVariables) for (const shared of sharedFrom(index, names)) callers.add(shared);
    else for (const shared of ownersOf(index, names)) callers.add(shared);
  });
  return variablesIn(names, callers.size ? callers : sharedFrom(0, names), pos);
}

// Every region that shares variables with `here`, through any caller.
function ownersOf(here: number, names: FileNames) {
  const found = new Set<number>();
  names.regions.forEach((region, index) => {
    if (!region.hasOwnVariables) return;
    const shared = sharedFrom(index, names);
    if (shared.has(here)) for (const other of shared) found.add(other);
  });
  return found;
}
