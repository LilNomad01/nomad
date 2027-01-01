import { describe, expect, it } from "vitest";
import { createRetryGate } from "../packages/orchestrator/src/retry-gate";
import { shouldFollowConsole, CONSOLE_IDLE_MS } from "../apps/web/lib/console-activity";

describe("idle database economy", () => {
  it("coalesces background outbox checks, without delaying the first check or hiding failures", async () => {
    let now = 0, calls = 0;
    const gate = createRetryGate(30_000, () => now);
    let release!: (value: number) => void;
    const check = () => { calls++; return new Promise<number>(r => { release = r; }); };
    const first = gate(check), second = gate(check);
    expect(calls).toBe(1);
    release(1);
    expect(await first).toBe(1); expect(await second).toBe(0);
    now = 29_999;
    expect(await gate(check)).toBe(0); expect(calls).toBe(1);
    now = 30_000;
    await expect(gate(async () => { calls++; throw new Error("offline"); })).rejects.toThrow("offline");
    expect(await gate(async () => { calls++; return 1; })).toBe(1);
    expect(calls).toBe(3);
  });
  it("only keeps a visible console awake during meaningful activity or actual work", () => {
    expect(CONSOLE_IDLE_MS).toBe(60_000);
    expect(shouldFollowConsole(false, false, 0, CONSOLE_IDLE_MS - 1)).toBe(true);
    expect(shouldFollowConsole(false, false, 0, CONSOLE_IDLE_MS)).toBe(false);
    expect(shouldFollowConsole(false, true, 0, 600_000)).toBe(true);
    expect(shouldFollowConsole(true, true, 0, 1)).toBe(false);
    expect(shouldFollowConsole(false, false, 600_000, 600_001)).toBe(true);
  });
});
