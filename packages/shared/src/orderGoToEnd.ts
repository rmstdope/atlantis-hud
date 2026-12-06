import { EditorSelection, type StateCommand } from "@codemirror/state";
import { withoutTrailingBlankLines } from "./ordersDocument";

/**
 * Go-to-end in a unit's orders box (ah-3vdep).
 *
 * A saved block is shown ending in a newline (`shownUnitText`, and Order OCD's
 * `trailingNewlineChange`), so clicking below the last order lands on a fresh line. CodeMirror's
 * own go-to-end landed on that empty line too, and Enter then left a blank line between orders.
 * The navigator kept the newline and moved the keystroke (2026-12-06): go-to-end stops at the end
 * of the last order. Pressed again from there (or from the empty line itself) it goes on to the
 * document's end, so the empty line is never out of reach and the caret never moves backwards.
 */

/** Where the last order ends: the offset before any trailing blank lines. */
export function ordersEnd(text: string): number {
  return withoutTrailingBlankLines(text).length;
}

/** The go-to-end target for a caret at `head`. */
function target(text: string, head: number): number {
  const end = ordersEnd(text);
  // At or past the last order's end it goes on to the document's end: go-to-end never moves back.
  return head >= end ? text.length : end;
}

/** Moves the caret to the end of the last order (Mod-End, and Cmd-ArrowDown on macOS). */
export const cursorOrdersEnd: StateCommand = ({ state, dispatch }) => {
  const to = target(state.doc.toString(), state.selection.main.head);
  dispatch(state.update({ selection: EditorSelection.cursor(to), scrollIntoView: true, userEvent: "select" }));
  return true;
};

/** Extends the selection to the end of the last order (the same keys with Shift). */
export const selectOrdersEnd: StateCommand = ({ state, dispatch }) => {
  const { anchor, head } = state.selection.main;
  const to = target(state.doc.toString(), head);
  dispatch(state.update({ selection: EditorSelection.single(anchor, to), scrollIntoView: true, userEvent: "select" }));
  return true;
};
