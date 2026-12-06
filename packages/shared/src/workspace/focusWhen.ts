import { useEffect, useRef, type RefObject } from "react";

/**
 * Focus for an element that appears after a state change, and focus handed back on dismiss
 * (ah-ohdaj).
 *
 * React's `autoFocus` fires only when the element mounts with a fresh tree. A Close that replaces a
 * footer already on screen, a Try again that replaces the question, or a list that stays mounted
 * while the player tries again never gets it (docs/retrospectives/ah-9vmbx.2.md). Each of those
 * once built its own ref plus effect; this is the one copy.
 */

type Focusable = { focus(): void };

/** Anything but null, undefined or false asks for focus. */
export function isFocusTrigger(trigger: unknown): boolean {
  return trigger !== null && trigger !== undefined && trigger !== false;
}

/** Focuses `element` if it can take focus and is still in the document. */
export function focusIfConnected(element: unknown): void {
  if (
    typeof element === "object" &&
    element !== null &&
    "focus" in element &&
    typeof element.focus === "function" &&
    "isConnected" in element &&
    element.isConnected === true
  ) {
    (element as Focusable).focus();
  }
}

/**
 * Focuses `target` each time `trigger` takes a new value that asks for focus (see
 * `isFocusTrigger`). A value, not a boolean, so a second outcome of the same kind - another failure,
 * another still-missing count - moves focus again.
 */
export function useFocusWhen(target: RefObject<Focusable | null>, trigger: unknown): void {
  useEffect(() => {
    if (isFocusTrigger(trigger)) {
      target.current?.focus();
    }
    // `target` is a ref object, stable across renders, so only `trigger` ever re-runs this.
  }, [target, trigger]);
}

/**
 * Gives focus back, on unmount, to whatever held it when the surface first rendered - captured
 * during that render, before any effect of the surface's own has moved focus inside it.
 */
export function useRestoreFocusOnDismiss(): void {
  const before = useRef<Element | null | undefined>(undefined);
  if (before.current === undefined) {
    before.current = typeof document === "undefined" ? null : document.activeElement;
  }
  useEffect(() => {
    const element = before.current;
    return () => focusIfConnected(element);
  }, []);
}

/**
 * Focuses `target` a frame later, for a surface dismissed by a press. A backdrop dismisses on
 * pointerdown, and that press's own mousedown would then move focus to the body once the backdrop
 * is gone, so focus is handed over after the press (ah-pbyfh).
 */
export function focusAfterPress(target: RefObject<Focusable | null>): void {
  requestAnimationFrame(() => target.current?.focus());
}
