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

export const resolveClientOptions = (
    options: ClientOptions = {}
): ResolvedClientOptions => ({
    ...DEFAULT_CLIENT_OPTIONS,
    ...options,
    fetch: options.fetch ?? globalThis.fetch,
});
