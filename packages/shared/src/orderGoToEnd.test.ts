import { EditorSelection, EditorState, type Transaction } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { cursorOrdersEnd, ordersEnd, selectOrdersEnd } from "./orderGoToEnd";

/** Runs a state command on `doc` with the caret at `at`, and returns the selection it leaves. */
function run(command: typeof cursorOrdersEnd, doc: string, anchor: number, head = anchor) {
  let state = EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });
  const handled = command({
    state,
    dispatch: (transaction: Transaction) => {
      state = transaction.state;
    }
  });
  return { handled, anchor: state.selection.main.anchor, head: state.selection.main.head };
}

describe("ordersEnd (ah-3vdep)", () => {
  it("is the end of the last order, before the trailing newline a saved draft shows", () => {
    expect(ordersEnd("@work\n@tax\n")).toBe("@work\n@tax".length);
  });

  it("skips every trailing blank line, whitespace-only ones included", () => {
    expect(ordersEnd("@work\n\n  \n")).toBe("@work".length);
  });

  it("is the document's end when nothing trails the last order", () => {
    expect(ordersEnd("@work")).toBe(5);
  });

  it("is zero for an empty or blank block", () => {
    expect(ordersEnd("")).toBe(0);
    expect(ordersEnd("\n\n")).toBe(0);
  });
});

describe("cursorOrdersEnd (ah-3vdep)", () => {
  it("puts the caret after the last order, not on the empty line below it", () => {
    expect(run(cursorOrdersEnd, "@work\n@tax\n", 0)).toEqual({
      handled: true,
      anchor: 10,
      head: 10
    });
  });

  it("goes on to the document's end from the end of the last order, so the empty line stays reachable", () => {
    expect(run(cursorOrdersEnd, "@work\n@tax\n", 10)).toEqual({
      handled: true,
      anchor: 11,
      head: 11
    });
  });
});

describe("cursorOrdersEnd from the trailing empty line (ah-3vdep review)", () => {
  it("stays at the document's end rather than moving back up to the last order", () => {
    expect(run(cursorOrdersEnd, "@work\n@tax\n\n", 11)).toEqual({ handled: true, anchor: 12, head: 12 });
    expect(run(cursorOrdersEnd, "@work\n@tax\n", 11)).toEqual({ handled: true, anchor: 11, head: 11 });
  });
});

describe("selectOrdersEnd (ah-3vdep)", () => {
  it("extends the selection to the end of the last order", () => {
    expect(run(selectOrdersEnd, "@work\n@tax\n", 2)).toEqual({ handled: true, anchor: 2, head: 10 });
  });
});
