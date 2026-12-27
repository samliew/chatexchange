jest.mock("ws", () =>
    jest.requireActual("../../helpers/mockWebSocket").createWsMockModule()
);

import type { URL } from "url";
import WebSocket from "ws";
import {
    Browser,
    DeleteMessageStatus,
    type IRoomSave,
} from "../../../src/Browser";
import Client, { type Host } from "../../../src/Client";
import ChatExchangeError from "../../../src/Exceptions/ChatExchangeError";
import InvalidArgumentError from "../../../src/Exceptions/InvalidArgumentError";
import Message from "../../../src/Message";
import createRoomBody from "../../fixtures/create_room_body.json";
import updateRoomBody from "../../fixtures/update_room_body.json";
import {
    createMockFetch,
    favoriteRoute,
    type MockRoute,
} from "../../helpers/mockFetch";
import {
    FakeWebSocket,
    type MockedWsModule,
} from "../../helpers/mockWebSocket";

const wsMock = (WebSocket as unknown as MockedWsModule).__controller;

const createBrowser = (
    host: Host = "stackoverflow.com",
    routes: MockRoute[] = [],
    options: Record<string, unknown> = {}
) => {
    const mockHttp = createMockFetch(routes);
    const client = new Client(host, { fetch: mockHttp.fetch, ...options });
    const browser = new Browser(client);
    return { client, browser, mockHttp };
};

describe("Browser — rooms, messaging & WebSocket handshake", () => {
    beforeEach(() => {
        wsMock.reset();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe("createRoom & updateRoom", () => {
        test("createRoom posts explicit form fields and extracts room ID from 302 Location", async () => {
            const { browser, mockHttp } = createBrowser("stackexchange.com", [
                favoriteRoute("stackexchange.com"),
                {
                    match: "https://chat.stackexchange.com/rooms/save",
                    method: "POST",
                    handler: () => ({
                        status: 302,
                        headers: {
                            location: "/rooms/info/42/test-room?tab=general",
                        },
                    }),
                },
            ]);

            const payloadWithExtra = {
                ...(createRoomBody as Omit<IRoomSave, "host">),
                host: "stackexchange.com" as const,
                extraUntrustedField: "must-not-be-sent",
            };

            const id = await browser.createRoom(payloadWithExtra as IRoomSave);

            expect(id).toBe(42);
            const saveReq = mockHttp.requests[1];
            expect(saveReq.redirect).toBe("manual");
            expect(saveReq.form).toEqual({
                name: "ChatExchange",
                description: "Test room for CE",
                defaultAccess: "read-only",
                host: "chat.stackexchange.com",
                tags: "chat chatbot",
                noDupeCheck: "true",
                fkey: "valid-chat-fkey",
            });
        });

        test("createRoom throws on non-302 response or unparseable Location", async () => {
            const { browser } = createBrowser("stackexchange.com", [
                favoriteRoute("stackexchange.com"),
                {
                    match: "https://chat.stackexchange.com/rooms/save",
                    method: "POST",
                    once: true,
                    handler: () => ({ status: 200, body: "Validation failed" }),
                },
                {
                    match: "https://chat.stackexchange.com/rooms/save",
                    method: "POST",
                    handler: () => ({
                        status: 302,
                        headers: { location: "/rooms/unexpected" },
                    }),
                },
            ]);

            const payload: IRoomSave = {
                ...(createRoomBody as Omit<IRoomSave, "host">),
                host: "stackexchange.com",
            };

            await expect(browser.createRoom(payload)).rejects.toThrow(
                "Failed to create a room."
            );
            await expect(browser.createRoom(payload)).rejects.toThrow(
                "Failed to get created room id."
            );
        });

        test("updateRoom sends roomId, rejects invalid IDs, and throws on non-302", async () => {
            const { browser, mockHttp } = createBrowser("stackexchange.com", [
                favoriteRoute("stackexchange.com"),
                {
                    match: "https://chat.stackexchange.com/rooms/save",
                    method: "POST",
                    once: true,
                    handler: () => ({
                        status: 302,
                        headers: { location: "/rooms/info/42/updated" },
                    }),
                },
                {
                    match: "https://chat.stackexchange.com/rooms/save",
                    method: "POST",
                    handler: () => ({ status: 200, body: "invalid" }),
                },
            ]);

            const payload: IRoomSave = {
                ...(updateRoomBody as Omit<IRoomSave, "host">),
                host: "stackexchange.com",
            };

            await expect(browser.updateRoom(0, payload)).rejects.toThrow(
                InvalidArgumentError
            );

            await expect(browser.updateRoom(42, payload)).resolves.toBe(42);
            expect(mockHttp.requests[1].form?.roomId).toBe("42");

            await expect(browser.updateRoom(42, payload)).rejects.toThrow(
                "Failed to update a room."
            );
        });
    });

    describe("joinRoom, leaveRoom, leaveAllRooms & ID validation", () => {
        test("rejects non-positive or non-integer IDs across room/message/user endpoints", async () => {
            const { browser } = createBrowser("stackoverflow.com", []);

            await expect(browser.joinRoom(Number.NaN)).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(browser.leaveRoom(-5)).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(browser.listUsers(1.5)).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(browser.watchRoom(0)).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(
                browser.sendMessage(Infinity, "hi")
            ).rejects.toThrow(InvalidArgumentError);
            await expect(browser.deleteMessage(0)).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(browser.getProfile(1.25)).rejects.toThrow(
                InvalidArgumentError
            );
        });

        test("handles joinRoom malformed JSON, missing time, success, leaveRoom, and leaveAllRooms", async () => {
            const { browser } = createBrowser("meta.stackexchange.com", [
                favoriteRoute("meta.stackexchange.com"),
                {
                    match: "https://chat.meta.stackexchange.com/chats/29/events",
                    method: "POST",
                    once: true,
                    handler: () => ({
                        status: 200,
                        body: "<html>not json</html>",
                    }),
                },
                {
                    match: "https://chat.meta.stackexchange.com/chats/29/events",
                    method: "POST",
                    once: true,
                    handler: () => ({ status: 200, body: {} }),
                },
                {
                    match: "https://chat.meta.stackexchange.com/chats/29/events",
                    method: "POST",
                    handler: () => ({ status: 200, body: { time: 1700000000 } }),
                },
                {
                    match: "https://chat.meta.stackexchange.com/chats/leave/29",
                    method: "POST",
                    handler: () => ({ status: 200, body: "" }),
                },
                {
                    match: "https://chat.meta.stackexchange.com/chats/leave/all",
                    method: "POST",
                    handler: () => ({ status: 200, body: "" }),
                },
            ]);

            await expect(browser.joinRoom(29)).rejects.toThrow(
                ChatExchangeError
            );
            await expect(browser.joinRoom(29)).rejects.toThrow(
                /Missing time key/i
            );
            await expect(browser.joinRoom(29)).resolves.toBe(true);
            await expect(browser.leaveRoom(29)).resolves.toBe(true);
            await expect(browser.leaveAllRooms()).resolves.toBe(true);
        });
    });

    describe("watchRoom WebSocket handshake", () => {
        test("throws ChatExchangeError when time key is missing without calling ws-auth", async () => {
            const { browser, mockHttp } = createBrowser("stackexchange.com", []);

            await expect(browser.watchRoom(999)).rejects.toThrow(
                /missing time key/i
            );
            expect(mockHttp.requests).toHaveLength(0);
        });

        test("connects with ?l= param and RFC 6454 origin without trailing slash", async () => {
            const { browser } = createBrowser("stackoverflow.com", [
                favoriteRoute("stackoverflow.com"),
                {
                    match: "https://chat.stackoverflow.com/chats/29/events",
                    method: "POST",
                    handler: () => ({ status: 200, body: { time: 123456 } }),
                },
                {
                    match: "https://chat.stackoverflow.com/ws-auth",
                    method: "POST",
                    handler: () => ({
                        status: 200,
                        body: {
                            url: "wss://chat.sockets.stackexchange.com/events/29/token",
                        },
                    }),
                },
            ]);

            await browser.joinRoom(29);
            const ws = await browser.watchRoom(29);

            expect(ws).toBeDefined();
            expect(wsMock.calls).toHaveLength(1);
            const { url, opts } = wsMock.calls[0];
            expect((url as URL).protocol).toBe("wss:");
            expect((url as URL).searchParams.get("l")).toBe("123456");
            expect(opts).toEqual({ origin: "https://chat.stackoverflow.com" });
        });

        test("rejects on missing ws-auth url, socket error, premature close, and handshake timeout without unhandled error crash", async () => {
            jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask"] });

            const { browser } = createBrowser(
                "stackoverflow.com",
                [
                    favoriteRoute("stackoverflow.com"),
                    {
                        match: "https://chat.stackoverflow.com/chats/29/events",
                        method: "POST",
                        handler: () => ({ status: 200, body: { time: 123456 } }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/ws-auth",
                        method: "POST",
                        once: true,
                        handler: () => ({ status: 200, body: {} }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/ws-auth",
                        method: "POST",
                        handler: () => ({
                            status: 200,
                            body: {
                                url: "wss://chat.sockets.stackexchange.com/events/29/token",
                            },
                        }),
                    },
                ],
                { wsConnectTimeoutMs: 500 }
            );

            await browser.joinRoom(29);

            // Missing url
            await expect(browser.watchRoom(29)).rejects.toThrow(
                ChatExchangeError
            );

            // Error before open
            wsMock.setFactory((u, o) => {
                const sock = new FakeWebSocket(u, o, false);
                queueMicrotask(() => sock.simulateError(new Error("ECONNREFUSED")));
                return sock;
            });
            await expect(browser.watchRoom(29)).rejects.toThrow(/ECONNREFUSED/);

            // Close before open
            wsMock.setFactory((u, o) => {
                const sock = new FakeWebSocket(u, o, false);
                queueMicrotask(() => sock.simulateClose(1006));
                return sock;
            });
            await expect(browser.watchRoom(29)).rejects.toThrow(
                /closed before opening/
            );

            // Handshake timeout: FakeWebSocket.terminate() emits nextTick "error"
            // just like real ws — this verifies no uncaught error crashes Node!
            let timedOutSocket: FakeWebSocket | undefined;
            wsMock.setFactory((u, o) => {
                timedOutSocket = new FakeWebSocket(u, o, false);
                return timedOutSocket;
            });
            const watchPromise = browser.watchRoom(29);
            const rejectionAssertion =
                expect(watchPromise).rejects.toThrow(/timed out/i);
            await jest.advanceTimersByTimeAsync(500);
            await rejectionAssertion;

            // Flush process.nextTick to ensure abortHandshake "error" was absorbed safely
            await new Promise<void>((r) => process.nextTick(r));
            expect(timedOutSocket?.terminate).toHaveBeenCalledTimes(1);
        });
    });

    describe("sendMessage & deleteMessage", () => {
        test("sendMessage posts text + fkey, parses numeric ID, and throws on invalid body", async () => {
            const { browser, mockHttp } = createBrowser("stackexchange.com", [
                favoriteRoute("stackexchange.com"),
                {
                    match: "https://chat.stackexchange.com/chats/29/messages/new",
                    method: "POST",
                    once: true,
                    handler: () => ({
                        status: 200,
                        body: { id: 98765, time: 1700000000 },
                    }),
                },
                {
                    match: "https://chat.stackexchange.com/chats/29/messages/new",
                    method: "POST",
                    handler: () => ({ status: 200, body: {} }),
                },
            ]);

            const msg = await browser.sendMessage(29, "It's alive!");
            expect(msg).toBeInstanceOf(Message);
            expect(msg.id).toBe(98765);
            expect(await msg.roomId).toBe(29);
            expect(mockHttp.requests[1].form).toEqual({
                text: "It's alive!",
                fkey: "valid-chat-fkey",
            });

            await expect(browser.sendMessage(29, "bad")).rejects.toThrow(
                /Invalid sendMessage response/i
            );
        });

        test.each([
            ["ok", DeleteMessageStatus.SUCCESS],
            ['"ok"', DeleteMessageStatus.SUCCESS],
            [
                '"It is too late to delete this message"',
                DeleteMessageStatus.TOO_OLD,
            ],
            [
                "This message has already been deleted.",
                DeleteMessageStatus.DELETED,
            ],
            ["Unexpected error", DeleteMessageStatus.UNKNOWN],
            ["toString", DeleteMessageStatus.UNKNOWN],
        ])("deleteMessage maps response %p to status %i", async (body, expected) => {
            const { browser } = createBrowser("meta.stackexchange.com", [
                favoriteRoute("meta.stackexchange.com"),
                {
                    match: "https://chat.meta.stackexchange.com/messages/42/delete",
                    method: "POST",
                    handler: () => ({ status: 200, body }),
                },
            ]);

            await expect(browser.deleteMessage(42)).resolves.toBe(expected);
        });
    });
});
