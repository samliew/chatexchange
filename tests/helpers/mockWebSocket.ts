import { EventEmitter } from "events";

export class FakeWebSocket extends EventEmitter {
    public static readonly CONNECTING = 0;
    public static readonly OPEN = 1;
    public static readonly CLOSING = 2;
    public static readonly CLOSED = 3;

    public readonly CONNECTING = 0;
    public readonly OPEN = 1;
    public readonly CLOSING = 2;
    public readonly CLOSED = 3;

    public readyState: number = FakeWebSocket.CONNECTING;
    public readonly url: unknown;
    public readonly options: unknown;

    public readonly close = jest.fn(() => {
        if (this.readyState === FakeWebSocket.CLOSED) {
            return;
        }
        const wasConnecting = this.readyState === FakeWebSocket.CONNECTING;
        this.readyState = FakeWebSocket.CLOSED;

        if (wasConnecting) {
            // Mirror real ws abortHandshake(): closing while CONNECTING emits
            // "error" followed by "close" on process.nextTick.
            process.nextTick(() => {
                this.emit(
                    "error",
                    new Error(
                        "WebSocket was closed before the connection was established"
                    )
                );
                this.emit("close", 1006, Buffer.alloc(0));
            });
            return;
        }

        this.emit("close", 1000, Buffer.alloc(0));
    });

    public readonly terminate = jest.fn(() => {
        if (this.readyState === FakeWebSocket.CLOSED) {
            return;
        }
        const wasConnecting = this.readyState === FakeWebSocket.CONNECTING;
        this.readyState = FakeWebSocket.CLOSED;

        if (wasConnecting) {
            // Mirror real ws abortHandshake(): terminating while CONNECTING emits
            // "error" followed by "close" on process.nextTick.
            process.nextTick(() => {
                this.emit(
                    "error",
                    new Error(
                        "WebSocket was closed before the connection was established"
                    )
                );
                this.emit("close", 1006, Buffer.alloc(0));
            });
            return;
        }

        this.emit("close", 1006, Buffer.alloc(0));
    });

    public readonly ping = jest.fn();
    public readonly send = jest.fn();

    constructor(url?: unknown, options?: unknown, autoOpen = false) {
        super();
        this.url = url;
        this.options = options;

        if (autoOpen) {
            queueMicrotask(() => {
                if (this.readyState === FakeWebSocket.CONNECTING) {
                    this.simulateOpen();
                }
            });
        }
    }

    public simulateOpen(): void {
        this.readyState = FakeWebSocket.OPEN;
        this.emit("open");
    }

    public simulateMessage(payload: string | object): void {
        const raw =
            typeof payload === "string" ? payload : JSON.stringify(payload);
        this.emit("message", Buffer.from(raw, "utf-8"));
    }

    public simulatePong(): void {
        this.emit("pong");
    }

    public simulateError(err: Error): void {
        this.emit("error", err);
    }

    public simulateClose(code = 1006): void {
        this.readyState = FakeWebSocket.CLOSED;
        this.emit("close", code, Buffer.alloc(0));
    }
}

export interface WsMockController {
    calls: { url: unknown; opts: unknown }[];
    sockets: FakeWebSocket[];
    setFactory: (fn: (url: unknown, opts: unknown) => FakeWebSocket) => void;
    reset: () => void;
    mockModule: ReturnType<typeof createWsModuleMock>;
}

const createWsModuleMock = (
    calls: { url: unknown; opts: unknown }[],
    sockets: FakeWebSocket[],
    getFactory: () => (url: unknown, opts: unknown) => FakeWebSocket
) => {
    const MockWS = jest.fn((url: unknown, opts: unknown) => {
        calls.push({ url, opts });
        const sock = getFactory()(url, opts);
        sockets.push(sock);
        return sock;
    });

    return Object.assign(MockWS, {
        CONNECTING: 0,
        OPEN: 1,
        CLOSING: 2,
        CLOSED: 3,
        default: MockWS,
    });
};

export const createWsMockController = (): WsMockController => {
    const calls: { url: unknown; opts: unknown }[] = [];
    const sockets: FakeWebSocket[] = [];
    const defaultFactory = (url: unknown, opts: unknown) =>
        new FakeWebSocket(url, opts, true);
    let factory = defaultFactory;

    const mockModule = createWsModuleMock(calls, sockets, () => factory);

    return {
        calls,
        sockets,
        setFactory: (fn) => {
            factory = fn;
        },
        reset: () => {
            calls.length = 0;
            sockets.length = 0;
            factory = defaultFactory;
            mockModule.mockClear();
        },
        mockModule,
    };
};

export type MockedWsModule = ReturnType<typeof createWsMockModule>;

export const createWsMockModule = () => {
    const controller = createWsMockController();
    return Object.assign(controller.mockModule, { __controller: controller });
};

