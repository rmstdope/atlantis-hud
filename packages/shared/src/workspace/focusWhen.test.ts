import { describe, expect, it, vi } from "vitest";
import { focusIfConnected, isFocusTrigger } from "./focusWhen";

describe("isFocusTrigger", () => {
  it("does not focus for an absent or false trigger", () => {
    expect(isFocusTrigger(null)).toBe(false);
    expect(isFocusTrigger(undefined)).toBe(false);
    expect(isFocusTrigger(false)).toBe(false);
  });

  it("focuses for any other value, so a second outcome of the same shape focuses again", () => {
    expect(isFocusTrigger(true)).toBe(true);
    expect(isFocusTrigger("Could not delete")).toBe(true);
    expect(isFocusTrigger({ defined: 1, of: 3 })).toBe(true);
  });
});

describe("focusIfConnected", () => {
  it("focuses an element still in the document", () => {
    const focus = vi.fn();
    focusIfConnected({ focus, isConnected: true });
    expect(focus).toHaveBeenCalledOnce();
  });

  it("leaves a removed element alone", () => {
    const focus = vi.fn();
    focusIfConnected({ focus, isConnected: false });
    expect(focus).not.toHaveBeenCalled();
  });

  it("ignores something that cannot take focus", () => {
    expect(() => focusIfConnected(null)).not.toThrow();
    expect(() => focusIfConnected({ isConnected: true })).not.toThrow();
  });
});
