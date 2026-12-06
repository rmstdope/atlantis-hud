import { describe, expect, it } from "vitest";

import { initialTidyState, tidyStep, type TidyEvent, type TidyState } from "./orderTidy";

const inputs = (
  orderOcd: boolean,
  vocabularyReady = true,
  editorReady = true
): TidyEvent => ({ kind: "inputs", orderOcd, vocabularyReady, editorReady });

/** Runs the events in order and returns whether each one tidied. */
function run(start: TidyState, events: TidyEvent[]): boolean[] {
  let state = start;
  return events.map((event) => {
    const step = tidyStep(state, event);
    state = step.state;
    return step.tidyNow;
  });
}

describe("tidyStep", () => {
  it("does not tidy on mount when the setting was already on", () => {
    expect(run(initialTidyState(true), [inputs(true)])).toEqual([false]);
  });

  it("tidies when the setting is switched on with the vocabulary ready", () => {
    expect(run(initialTidyState(false), [inputs(false), inputs(true)])).toEqual([false, true]);
  });

  it("tidies only once per switch-on", () => {
    expect(run(initialTidyState(false), [inputs(true), inputs(true)])).toEqual([true, false]);
  });

  // ah-1znc: a switch made before the vocabulary lands is answered when it does.
  it("waits for the vocabulary and tidies when it arrives", () => {
    expect(run(initialTidyState(false), [inputs(true, false), inputs(true, true)])).toEqual([
      false,
      true
    ]);
  });

  it("keeps the debt while there is no editor yet", () => {
    expect(
      run(initialTidyState(false), [inputs(true, true, false), inputs(true, true, true)])
    ).toEqual([false, true]);
  });

  // ah-bdx8b: opening a unit is looking, not editing.
  it("never tidies on selecting a unit, whatever the setting", () => {
    expect(
      run(initialTidyState(true), [inputs(true), { kind: "unit-opened" }, inputs(true)])
    ).toEqual([false, false, false]);
  });

  // ah-bdx8b on its real path: a unit opens with the setting on before the vocabulary has landed.
  it("does not tidy when the vocabulary arrives after a unit opened with the setting on", () => {
    expect(run(initialTidyState(true), [inputs(true, false), inputs(true, true)])).toEqual([
      false,
      false
    ]);
  });

  it("lets another unit opening settle a switch-on still waiting for the vocabulary", () => {
    expect(
      run(initialTidyState(false), [inputs(true, false), { kind: "unit-opened" }, inputs(true)])
    ).toEqual([false, false, false]);
  });

  it("drops the debt when the setting is switched off again", () => {
    expect(
      run(initialTidyState(false), [inputs(true, false), inputs(false, false), inputs(false)])
    ).toEqual([false, false, false]);
  });

  it("tidies again on a second switch-on", () => {
    expect(
      run(initialTidyState(false), [inputs(true), inputs(false), inputs(true)])
    ).toEqual([true, false, true]);
  });
});
