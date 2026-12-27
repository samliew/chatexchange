import InvalidArgumentError from "./Exceptions/InvalidArgumentError";

export interface ClientOptions {
    /** HTTP request timeout in milliseconds (default: 30_000) */
    requestTimeoutMs?: number;
    /** Custom User-Agent header (default: "Node.js/ChatExchange") */
    userAgent?: string;
    /** WebSocket handshake timeout in milliseconds (default: 15_000) */
    wsConnectTimeoutMs?: number;
    /** WebSocket ping heartbeat interval in milliseconds; 0 disables (default: 30_000) */
    wsHeartbeatIntervalMs?: number;
    /** WebSocket pong timeout in milliseconds before terminating a dead socket (default: 10_000) */
    wsHeartbeatTimeoutMs?: number;
    /** Initial WebSocket reconnect backoff delay in milliseconds (default: 1_000) */
    wsReconnectBaseDelayMs?: number;
    /** Maximum WebSocket reconnect backoff delay in milliseconds (default: 30_000) */
    wsReconnectMaxDelayMs?: number;
    /** Maximum number of users cached in Client via LRU; Infinity disables eviction (default: 1_000) */
    maxCachedUsers?: number;
    /** Automatically retry on Stack Exchange HTTP 409 throttle responses (default: true) */
    autoRetryOnThrottle?: boolean;
    /** Maximum retry attempts for HTTP 409 throttle responses (default: 3) */
    maxThrottleRetries?: number;
    /** Optional custom fetch implementation (defaults to globalThis.fetch) */
    fetch?: typeof fetch;
}

export interface ResolvedClientOptions {
    requestTimeoutMs: number;
    userAgent: string;
    wsConnectTimeoutMs: number;
    wsHeartbeatIntervalMs: number;
    wsHeartbeatTimeoutMs: number;
    wsReconnectBaseDelayMs: number;
    wsReconnectMaxDelayMs: number;
    maxCachedUsers: number;
    autoRetryOnThrottle: boolean;
    maxThrottleRetries: number;
    fetch: typeof fetch;
}

export const DEFAULT_CLIENT_OPTIONS: Omit<ResolvedClientOptions, "fetch"> = {
    requestTimeoutMs: 30_000,
    userAgent: "Node.js/ChatExchange",
    wsConnectTimeoutMs: 15_000,
    wsHeartbeatIntervalMs: 30_000,
    wsHeartbeatTimeoutMs: 10_000,
    wsReconnectBaseDelayMs: 1_000,
    wsReconnectMaxDelayMs: 30_000,
    maxCachedUsers: 1_000,
    autoRetryOnThrottle: true,
    maxThrottleRetries: 3,
};

const assertNonNegativeNumber = (value: number, name: string): void => {
    if (typeof value !== "number" || Number.isNaN(value) || value < 0) {
        throw new InvalidArgumentError(
            `Client option "${name}" must be a non-negative number.`
        );
    }
};

export const resolveClientOptions = (
    options: ClientOptions = {}
): ResolvedClientOptions => {
    const resolved: ResolvedClientOptions = {
        ...DEFAULT_CLIENT_OPTIONS,
        ...options,
        fetch: options.fetch ?? globalThis.fetch,
    };

    if (typeof resolved.userAgent !== "string" || !resolved.userAgent.trim()) {
        throw new InvalidArgumentError(
            'Client option "userAgent" must be a non-empty string.'
        );
    }

    assertNonNegativeNumber(resolved.requestTimeoutMs, "requestTimeoutMs");
    assertNonNegativeNumber(resolved.wsConnectTimeoutMs, "wsConnectTimeoutMs");
    assertNonNegativeNumber(
        resolved.wsHeartbeatIntervalMs,
        "wsHeartbeatIntervalMs"
    );
    assertNonNegativeNumber(
        resolved.wsHeartbeatTimeoutMs,
        "wsHeartbeatTimeoutMs"
    );
    assertNonNegativeNumber(
        resolved.wsReconnectBaseDelayMs,
        "wsReconnectBaseDelayMs"
    );
    assertNonNegativeNumber(
        resolved.wsReconnectMaxDelayMs,
        "wsReconnectMaxDelayMs"
    );
    assertNonNegativeNumber(resolved.maxCachedUsers, "maxCachedUsers");
    assertNonNegativeNumber(resolved.maxThrottleRetries, "maxThrottleRetries");

    if (!Number.isInteger(resolved.maxThrottleRetries)) {
        throw new InvalidArgumentError(
            'Client option "maxThrottleRetries" must be a non-negative integer.'
        );
    }

    if (resolved.wsReconnectMaxDelayMs < resolved.wsReconnectBaseDelayMs) {
        throw new InvalidArgumentError(
            'Client option "wsReconnectMaxDelayMs" must be >= "wsReconnectBaseDelayMs".'
        );
    }

    if (
        resolved.wsHeartbeatIntervalMs > 0 &&
        Number.isFinite(resolved.wsHeartbeatIntervalMs) &&
        resolved.wsHeartbeatTimeoutMs >= resolved.wsHeartbeatIntervalMs
    ) {
        throw new InvalidArgumentError(
            'Client option "wsHeartbeatTimeoutMs" must be less than "wsHeartbeatIntervalMs".'
        );
    }

    return resolved;
};
