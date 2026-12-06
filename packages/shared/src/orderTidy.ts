/**
 * When the orders editor tidies the whole block - the rule, kept out of the effects so it can be
 * unit tested (packages/shared has no jsdom; see testing/README.md).
 *
 * The tidy runs when the player switches the setting on with a unit already open (ah-1znc), and
 * only then. Opening a unit is looking, not editing: a tidy on open rewrote a template the player
 * had not touched and reported "unsaved changes" they never made, which the navigator ruled out
 * (ah-bdx8b). What the player types or pastes is shouted as it lands, elsewhere.
 *
 * A switch-on is a debt: it waits for the vocabulary, which arrives from the core asynchronously,
 * so a switch made before it lands is answered when it does rather than spent on an empty set
 * (ah-1znc). Another unit opening settles it, so a selection never tidies.
 */

export interface TidyState {
  /** A switch-on not yet answered. */
  readonly owed: boolean;
  /** The setting as last seen, to tell a switch-on from the setting merely being on. */
  readonly wasOn: boolean;
}

export type TidyEvent =
  | { readonly kind: "unit-opened" }
  | {
      readonly kind: "inputs";
      readonly orderOcd: boolean;
      readonly vocabularyReady: boolean;
      readonly editorReady: boolean;
    };

export interface TidyStep {
  readonly state: TidyState;
  /** Tidy the block now. */
  readonly tidyNow: boolean;
}

/** The state an editor starts in: nothing owed, so mounting with the setting on does not tidy. */
export function initialTidyState(orderOcd: boolean): TidyState {
  return { owed: false, wasOn: orderOcd };
}

export function tidyStep(state: TidyState, event: TidyEvent): TidyStep {
  if (event.kind === "unit-opened") {
    return { state: { ...state, owed: false }, tidyNow: false };
  }
  const { orderOcd, vocabularyReady, editorReady } = event;
  const owed = orderOcd && (state.owed || !state.wasOn);
  if (owed && vocabularyReady && editorReady) {
    return { state: { owed: false, wasOn: orderOcd }, tidyNow: true };
  }
  return { state: { owed, wasOn: orderOcd }, tidyNow: false };
}
