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
        this.readyState = FakeWebSocket.CLOSED;
        this.emit("close", 1000, Buffer.alloc(0));
    });

    public readonly terminate = jest.fn(() => {
        if (this.readyState === FakeWebSocket.CLOSED) {
            return;
        }
        this.readyState = FakeWebSocket.CLOSED;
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
