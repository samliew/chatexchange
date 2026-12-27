import InvalidArgumentError from "../../src/Exceptions/InvalidArgumentError";
import { resolveClientOptions } from "../../src/types";

describe("ClientOptions validation", () => {
    test("returns defaults when no options are provided", () => {
        const resolved = resolveClientOptions();
        expect(resolved.requestTimeoutMs).toBe(30_000);
        expect(resolved.userAgent).toBe("Node.js/ChatExchange");
        expect(resolved.wsHeartbeatIntervalMs).toBe(30_000);
        expect(resolved.wsHeartbeatTimeoutMs).toBe(10_000);
        expect(resolved.maxCachedUsers).toBe(1_000);
        expect(resolved.autoRetryOnThrottle).toBe(true);
        expect(resolved.maxThrottleRetries).toBe(3);
    });

    test("accepts valid custom overrides including disabled heartbeat and infinite user cache", () => {
        const resolved = resolveClientOptions({
            userAgent: "CustomBot/1.0",
            wsHeartbeatIntervalMs: 0,
            maxCachedUsers: Infinity,
            maxThrottleRetries: 0,
        });
        expect(resolved.userAgent).toBe("CustomBot/1.0");
        expect(resolved.wsHeartbeatIntervalMs).toBe(0);
        expect(resolved.maxCachedUsers).toBe(Infinity);
        expect(resolved.maxThrottleRetries).toBe(0);
    });

    test.each([
        ["empty userAgent", { userAgent: "   " }],
        ["negative requestTimeoutMs", { requestTimeoutMs: -1 }],
        ["NaN wsConnectTimeoutMs", { wsConnectTimeoutMs: Number.NaN }],
        ["negative maxCachedUsers", { maxCachedUsers: -5 }],
        ["negative maxThrottleRetries", { maxThrottleRetries: -1 }],
        ["non-integer maxThrottleRetries", { maxThrottleRetries: 1.5 }],
        [
            "wsReconnectMaxDelayMs < wsReconnectBaseDelayMs",
            { wsReconnectBaseDelayMs: 5_000, wsReconnectMaxDelayMs: 1_000 },
        ],
        [
            "wsHeartbeatTimeoutMs >= wsHeartbeatIntervalMs",
            { wsHeartbeatIntervalMs: 5_000, wsHeartbeatTimeoutMs: 5_000 },
        ],
    ])("rejects invalid option (%s)", (_label, opts) => {
        expect(() => resolveClientOptions(opts)).toThrow(InvalidArgumentError);
    });
});
