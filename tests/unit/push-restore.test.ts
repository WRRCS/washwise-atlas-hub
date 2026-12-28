import { describe, expect, it } from "vitest";
import { shouldRestorePush, type PushRestoreState } from "@/lib/push-restore";

// Leslie, Dec 28 2026: phone alerts should reconnect on their own when a phone's alert
// address is dropped, without anyone tapping the alerts button again.
const allowed: PushRestoreState = { supported: true, framed: false, practice: false, permission: "granted", turnedOff: false };

describe("automatic phone alert reconnection", () => {
  it("reconnects a phone that already allowed WRRCS alerts", () => {
    expect(shouldRestorePush(allowed)).toBe(true);
  });
  it("never asks a phone that has not allowed alerts yet", () => {
    expect(shouldRestorePush({ ...allowed, permission: "default" })).toBe(false);
  });
  it("leaves a phone alone when alerts are blocked in its settings", () => {
    expect(shouldRestorePush({ ...allowed, permission: "denied" })).toBe(false);
  });
  it("respects a person who turned alerts off on this device", () => {
    expect(shouldRestorePush({ ...allowed, turnedOff: true })).toBe(false);
  });
  it("does nothing in Practice Mode", () => {
    expect(shouldRestorePush({ ...allowed, practice: true })).toBe(false);
  });
  it("does nothing where the browser cannot receive alerts", () => {
    expect(shouldRestorePush({ ...allowed, supported: false })).toBe(false);
    expect(shouldRestorePush({ ...allowed, framed: true })).toBe(false);
  });
});
