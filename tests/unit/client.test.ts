import type WebSocket from "ws";
import Browser, { DeleteMessageStatus, type IRoomSave } from "../../src/Browser";
import Client, { AllowedHosts, isAllowedHost, type Host } from "../../src/Client";
import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import InvalidArgumentError from "../../src/Exceptions/InvalidArgumentError";
import Message from "../../src/Message";
import Room from "../../src/Room";
import User from "../../src/User";
import WebsocketEvent, { ChatEventType } from "../../src/WebsocketEvent";
import createRoomBody from "../fixtures/create_room_body.json";
import chatEvent6 from "../fixtures/events/6.json";
import updateRoomBody from "../fixtures/update_room_body.json";
import { createDeferred } from "../helpers/deferred";
import { createMockFetch } from "../helpers/mockFetch";
import { FakeWebSocket } from "../helpers/mockWebSocket";

describe("Client", () => {
    const createClient = (host: Host = "stackoverflow.com", options = {}) =>
        new Client(host, { fetch: createMockFetch().fetch, ...options });

    const createClientWithBrowser = (
        host: Host = "stackoverflow.com",
        options = {}
    ) => {
        const client = createClient(host, options);
        const browser = new Browser(client);
        return { client, browser };
    };

    afterEach(() => {
        jest.useRealTimers();
    });

    describe("instantiation and host helpers", () => {
        test("throws InvalidArgumentError for disallowed host", () => {
            expect(
                () => new Client("example.com" as unknown as Host)
            ).toThrow(InvalidArgumentError);
        });

        test("computes chat root URL for every allowed host", () => {
            const roots = AllowedHosts.map((host) => createClient(host).root);
            expect(roots).toEqual([
                "https://chat.stackexchange.com/",
                "https://chat.meta.stackexchange.com/",
                "https://chat.stackoverflow.com/",
            ]);
        });

        test("isAllowedHost validates hosts accurately", () => {
            expect(isAllowedHost("example.com")).toBe(false);
            expect(isAllowedHost(undefined)).toBe(false);
            for (const host of AllowedHosts) {
                expect(isAllowedHost(host)).toBe(true);
            }
        });
    });

    describe("auth and session lifecycle", () => {
        test("login validates missing email, missing password, and invalid email", async () => {
            const client = createClient();

            await expect(client.login("", "secret")).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(
                client.login("test@example.com", "")
            ).rejects.toThrow(InvalidArgumentError);
            await expect(client.login("not-an-email", "secret")).rejects.toThrow(
                InvalidArgumentError
            );
        });

        test("login delegates to browser.login when credentials are valid", async () => {
            const client = createClient();
            const loginSpy = jest
                .spyOn(Browser.prototype, "login")
                .mockResolvedValue('{"cookies":[]}');

            const result = await client.login("bot@example.com", "secret");
            expect(result).toBe('{"cookies":[]}');
            expect(loginSpy).toHaveBeenCalledWith("bot@example.com", "secret");
        });

        test("loginCookie validates empty/invalid input and accepts string or serialized jar", async () => {
            const client = createClient();
            const loginCookieSpy = jest
                .spyOn(Browser.prototype, "loginCookie")
                .mockResolvedValue();

            await expect(client.loginCookie("")).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(client.loginCookie("   ")).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(
                client.loginCookie(null as unknown as string)
            ).rejects.toThrow(InvalidArgumentError);

            await client.loginCookie('{"cookies":[]}');
            expect(loginCookieSpy).toHaveBeenLastCalledWith('{"cookies":[]}');
        });

        test("logout returns true immediately when not logged in", async () => {
            const client = createClient();
            const logoutSpy = jest.spyOn(Browser.prototype, "logout");

            await expect(client.logout()).resolves.toBe(true);
            expect(logoutSpy).not.toHaveBeenCalled();
        });

        test("logout disconnects active room sockets and clears caches on success", async () => {
            const client = createClient();
            const browser = new Browser(client);
            browser.loggedIn = true;

            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();
            jest.spyOn(browser, "joinRoom").mockResolvedValue(true);
            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );
            jest.spyOn(browser, "logout").mockResolvedValue(true);

            const room = client.getRoom(42);
            await client.joinRoom(room);
            await room.watch();
            client.getUser(10, { name: "Alice" });

            await expect(client.logout()).resolves.toBe(true);
            expect(fakeWs.close).toHaveBeenCalled();
            expect(room.leaving).toBe(true);
            expect(client.getRooms().size).toBe(0);
        });

        test("getMe throws when not logged in and returns cached User when logged in", async () => {
            const client = createClient();
            await expect(client.getMe()).rejects.toThrow(ChatExchangeError);

            const browser = new Browser(client);
            browser.loggedIn = true;
            jest.spyOn(browser, "userId", "get").mockResolvedValue(123);
            jest.spyOn(browser, "userName", "get").mockResolvedValue("BotUser");

            const me = await client.getMe();
            expect(me).toBeInstanceOf(User);
            expect(me.id).toBe(123);
            expect(await me.name).toBe("BotUser");
            expect(client.getUser(123)).toBe(me);
        });

        test("fkey delegates to browser.chatFKey", async () => {
            const client = createClient();
            const browser = new Browser(client);
            jest.spyOn(browser, "chatFKey", "get").mockResolvedValue("fkey-42");

            await expect(client.fkey).resolves.toBe("fkey-42");
        });
    });

    describe("rooms and users caches", () => {
        test("getRooms returns a shallow snapshot that cannot mutate internal map", () => {
            const client = createClient();
            const r1 = client.getRoom(42);
            const r2 = client.getRoom(new Room(client, 24));

            expect(client.getRoom(42)).toBe(r1);
            expect(client.getRoomsAsArray()).toEqual([r1, r2]);

            const snapshot = client.getRooms() as Map<number, Room>;
            snapshot.clear();
            expect(client.getRooms().size).toBe(2);
        });

        test("getUser enforces LRU maxCachedUsers cap and merges partial data on hit", async () => {
            const client = createClient("stackoverflow.com", {
                maxCachedUsers: 2,
            });

            const u1 = client.getUser(1, { name: "One" });
            const u2 = client.getUser(2, { name: "Two" });

            // Touch u1 so u2 becomes least-recently-used; also merge isModerator
            const u1Again = client.getUser(1, { isModerator: true });
            expect(u1Again).toBe(u1);
            expect(await u1.isModerator).toBe(true);

            // Adding u3 evicts u2, keeping u1 and u3
            client.getUser(3, { name: "Three" });

            expect(client.getUser(1)).toBe(u1);
            expect(client.getUser(2)).not.toBe(u2);
        });

        test("createRoom and updateRoom register rooms in client cache", async () => {
            const client = createClient("meta.stackexchange.com");
            jest.spyOn(Browser.prototype, "createRoom").mockResolvedValue(42);
            jest.spyOn(Browser.prototype, "updateRoom").mockResolvedValue(42);

            const created = await client.createRoom(
                createRoomBody as Omit<IRoomSave, "host">
            );
            expect(created.id).toBe(42);
            expect(client.getRooms().get(42)).toBe(created);

            const updated = await client.updateRoom(
                created,
                updateRoomBody as Omit<IRoomSave, "host">
            );
            expect(updated).toBe(created);
        });

        test("leaveRoom does not register unknown room on failure and closes socket on tracked room", async () => {
            const client = createClient("meta.stackexchange.com");
            const browser = new Browser(client);
            jest.spyOn(browser, "leaveRoom")
                .mockResolvedValueOnce(false)
                .mockResolvedValueOnce(true);

            // Leaving an untracked room when server rejects must NOT insert it into #rooms
            await expect(client.leaveRoom(999)).resolves.toBe(false);
            expect(client.getRooms().has(999)).toBe(false);

            // Leaving a tracked room disconnects its socket and removes it on success
            jest.spyOn(browser, "joinRoom").mockResolvedValue(true);
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();
            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );

            const room = client.getRoom(42);
            await client.joinRoom(room);
            await room.watch();

            await expect(client.leaveRoom(42)).resolves.toBe(true);
            expect(fakeWs.close).toHaveBeenCalled();
            expect(client.getRooms().has(42)).toBe(false);
        });

        test("leaveAll disconnects sockets, calls browser.leaveAllRooms, and clears tracked rooms", async () => {
            const client = createClient("meta.stackexchange.com");
            const browser = new Browser(client);
            jest.spyOn(browser, "joinRoom").mockResolvedValue(true);
            const leaveAllSpy = jest
                .spyOn(browser, "leaveAllRooms")
                .mockResolvedValue(true);

            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();
            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );

            await client.joinRoom(1);
            await client.joinRoom(2);
            await client.getRoom(1).watch();

            await expect(client.leaveAll()).resolves.toBe(true);
            expect(leaveAllSpy).toHaveBeenCalledTimes(1);
            expect(fakeWs.close).toHaveBeenCalled();
            expect(client.getRooms().size).toBe(0);
        });
    });

    describe("messaging and broadcast", () => {
        test("send validates message and returns Message directly", async () => {
            const client = createClient();
            const browser = new Browser(client);
            const sent = new Message(client, 77, { roomId: 5 });
            const sendSpy = jest
                .spyOn(browser, "sendMessage")
                .mockResolvedValue(sent);

            await expect(client.send("", 5)).rejects.toThrow(
                InvalidArgumentError
            );

            const result = await client.send("hello", 5);
            expect(result).toBe(sent);
            expect(sendSpy).toHaveBeenCalledWith(5, "hello");
        });

        test("delete returns UNKNOWN for invalid message IDs and delegates valid ones", async () => {
            const client = createClient();
            const deleteSpy = jest
                .spyOn(Browser.prototype, "deleteMessage")
                .mockResolvedValue(DeleteMessageStatus.SUCCESS);

            await expect(client.delete(0)).resolves.toBe(
                DeleteMessageStatus.UNKNOWN
            );
            await expect(
                client.delete(new Message(client, undefined))
            ).resolves.toBe(DeleteMessageStatus.UNKNOWN);
            expect(deleteSpy).not.toHaveBeenCalled();

            await expect(client.delete(new Message(client, 42))).resolves.toBe(
                DeleteMessageStatus.SUCCESS
            );
            expect(deleteSpy).toHaveBeenCalledWith(42);
        });

        test("getMessage, getProfile, getTranscript, and listUsers delegate properly", async () => {
            const { client, browser } = createClientWithBrowser();
            const msg = client.getMessage(29);
            expect(msg).toBeInstanceOf(Message);
            expect(msg.id).toBe(29);

            const profileSpy = jest
                .spyOn(browser, "getProfile")
                .mockResolvedValue({
                    id: 7,
                    name: "Alice",
                    about: "",
                    isModerator: false,
                    roomCount: 1,
                    messageCount: 1,
                    reputation: 100,
                    lastSeen: 0,
                    lastMessage: 0,
                });
            const transcriptSpy = jest
                .spyOn(browser, "getTranscript")
                .mockResolvedValue({
                    id: 29,
                    user: new User(client, 7),
                    content: "hi",
                    roomId: 10,
                    roomName: "Room",
                    edited: false,
                });
            const listSpy = jest
                .spyOn(browser, "listUsers")
                .mockResolvedValue([new User(client, 42)]);

            expect((await client.getProfile(7)).name).toBe("Alice");
            expect(profileSpy).toHaveBeenCalledWith(7);

            expect((await client.getTranscript(29)).content).toBe("hi");
            expect(transcriptSpy).toHaveBeenCalledWith(29);

            const users = await client.listUsers(10);
            expect(users).toHaveLength(1);
            expect(listSpy).toHaveBeenCalledWith(10);
        });

        test("logout preserves active room sockets when browser.logout returns false", async () => {
            const { client, browser } = createClientWithBrowser();
            browser.loggedIn = true;

            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();
            jest.spyOn(browser, "joinRoom").mockResolvedValue(true);
            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );
            jest.spyOn(browser, "logout").mockResolvedValue(false);

            const room = client.getRoom(42);
            await client.joinRoom(room);
            await room.watch();

            await expect(client.logout()).resolves.toBe(false);
            expect(fakeWs.close).not.toHaveBeenCalled();
            expect(room.leaving).toBe(false);
            expect(client.getRooms().has(42)).toBe(true);

            room.disconnectSocket();
        });

        test("leaveRoom disconnects socket on an untracked Room instance passed directly", async () => {
            const { client, browser } = createClientWithBrowser();
            jest.spyOn(browser, "leaveRoom").mockResolvedValue(true);

            const untrackedRoom = new Room(client, 777);
            const teardown = jest.fn();
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();
            untrackedRoom.attachSocket(
                fakeWs as unknown as WebSocket,
                teardown
            );

            await expect(client.leaveRoom(untrackedRoom)).resolves.toBe(true);
            expect(teardown).toHaveBeenCalledTimes(1);
            expect(untrackedRoom.leaving).toBe(true);
        });

        test("broadcast sends only to joined rooms, handles per-room errors, and skips trailing delay", async () => {
            jest.useFakeTimers();

            const client = createClient("meta.stackexchange.com");
            const browser = new Browser(client);
            jest.spyOn(browser, "joinRoom").mockResolvedValue(true);

            // Room 99 is fetched via getRoom() but NEVER joined -> must be skipped
            client.getRoom(99);
            await client.joinRoom(1);
            await client.joinRoom(2);
            await client.joinRoom(3);

            const sendSpy = jest
                .spyOn(browser, "sendMessage")
                .mockResolvedValueOnce(new Message(client, 101, { roomId: 1 }))
                .mockRejectedValueOnce(new ChatExchangeError("room 2 failed"))
                .mockResolvedValueOnce(new Message(client, 103, { roomId: 3 }));

            const statusPromise = client.broadcast("Announcement");
            await jest.runAllTimersAsync();
            const statusMap = await statusPromise;

            expect(statusMap.has(99)).toBe(false);
            expect(statusMap.get(1)).toBe(true);
            expect(statusMap.get(2)).toBe(false);
            expect(statusMap.get(3)).toBe(true);
            expect(sendSpy).toHaveBeenCalledTimes(3);
        });

        test("broadcast with 3 joined rooms spaces sends after burst without trailing delay", async () => {
            jest.useFakeTimers();

            const client = createClient("meta.stackexchange.com");
            const browser = new Browser(client);
            jest.spyOn(browser, "joinRoom").mockResolvedValue(true);
            jest.spyOn(browser, "sendMessage").mockImplementation(
                async (roomId) => new Message(client, roomId * 10, { roomId })
            );

            await client.joinRoom(1);
            await client.joinRoom(2);
            await client.joinRoom(3);

            const broadcastPromise = client.broadcast("Hello all");
            await jest.advanceTimersByTimeAsync(1_500);
            const statusMap = await broadcastPromise;

            expect(statusMap.get(1)).toBe(true);
            expect(statusMap.get(2)).toBe(true);
            expect(statusMap.get(3)).toBe(true);
            expect(jest.getTimerCount()).toBe(0);
        });
    });

    describe("WebSocket watch lifecycle, filtering, heartbeat, and reconnect", () => {
        test("processes room events, updates room timestamp, and filters blocked users & ignored types", async () => {
            const client = createClient("stackexchange.com", {
                wsHeartbeatIntervalMs: 0,
            });
            const browser = new Browser(client);
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();

            const updateTimeSpy = jest.spyOn(browser, "updateRoomTime");
            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );

            const room = client.getRoom(42);
            room.block(24);
            room.ignore(ChatEventType.USER_LEFT);

            await room.watch();

            const received: WebsocketEvent[] = [];
            room.on("message", (evt: WebsocketEvent) => received.push(evt));

            fakeWs.simulateMessage({
                r42: {
                    t: 987654321,
                    e: [
                        // Blocked user -> skipped
                        {
                            id: 1,
                            event_type: ChatEventType.MESSAGE_POSTED,
                            time_stamp: 100,
                            room_id: 42,
                            room_name: "Test",
                            user_id: 24,
                            user_name: "Blocked",
                            message_id: 10,
                            content: "nope",
                        },
                        // Ignored event type -> skipped
                        {
                            id: 2,
                            event_type: ChatEventType.USER_LEFT,
                            time_stamp: 101,
                            room_id: 42,
                            room_name: "Test",
                            user_id: 99,
                            user_name: "Leaving",
                        },
                        // Allowed event -> emitted
                        chatEvent6,
                    ],
                },
            });

            expect(updateTimeSpy).toHaveBeenCalledWith(42, 987654321);
            expect(received).toHaveLength(1);
            expect(received[0]).toBeInstanceOf(WebsocketEvent);
            expect(received[0].id).toBe(44396284);

            room.disconnectSocket();
        });

        test("forwards malformed JSON and socket errors safely without crashing", async () => {
            const client = createClient("stackexchange.com", {
                wsHeartbeatIntervalMs: 0,
            });
            const browser = new Browser(client);
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();

            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );

            const room = client.getRoom(42);
            await room.watch();

            // With no error listener, neither malformed JSON nor socket error should throw
            expect(() => fakeWs.simulateMessage("not valid json")).not.toThrow();
            expect(() =>
                fakeWs.simulateError(new Error("transient ECONNRESET"))
            ).not.toThrow();

            // With an error listener, both are forwarded
            const errors: Error[] = [];
            room.on("error", (err: Error) => errors.push(err));

            fakeWs.simulateMessage("{broken");
            fakeWs.simulateError(new Error("socket broke"));

            expect(errors).toHaveLength(2);
            expect(errors[0]).toBeInstanceOf(ChatExchangeError);
            expect(errors[1].message).toBe("socket broke");

            room.disconnectSocket();
        });

        test("pings periodically and terminates dead sockets that miss pong", async () => {
            jest.useFakeTimers();

            const client = createClient("stackexchange.com", {
                wsHeartbeatIntervalMs: 1_000,
                wsHeartbeatTimeoutMs: 500,
                wsReconnectBaseDelayMs: 10_000,
            });
            const browser = new Browser(client);
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();

            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                fakeWs as unknown as WebSocket
            );

            const room = client.getRoom(42);
            await room.watch();

            // First ping gets a pong -> socket stays open
            jest.advanceTimersByTime(1_000);
            expect(fakeWs.ping).toHaveBeenCalledTimes(1);
            fakeWs.simulatePong();
            jest.advanceTimersByTime(600);
            expect(fakeWs.terminate).not.toHaveBeenCalled();

            // Second ping receives NO pong -> terminated after heartbeatTimeoutMs
            jest.advanceTimersByTime(400);
            expect(fakeWs.ping).toHaveBeenCalledTimes(2);
            jest.advanceTimersByTime(500);
            expect(fakeWs.terminate).toHaveBeenCalledTimes(1);

            room.leaving = true;
            room.disconnectSocket();
        });

        test("reconnects with exponential backoff on unexpected close and stops cleanly on leave", async () => {
            jest.useFakeTimers();
            jest.spyOn(Math, "random").mockReturnValue(0.5); // jitter factor = 1.0

            const client = createClient("stackexchange.com", {
                wsHeartbeatIntervalMs: 0,
                wsReconnectBaseDelayMs: 1_000,
                wsReconnectMaxDelayMs: 8_000,
            });
            const browser = new Browser(client);

            const ws1 = new FakeWebSocket();
            ws1.simulateOpen();
            const ws2 = new FakeWebSocket();
            ws2.simulateOpen();

            const watchRoomSpy = jest
                .spyOn(browser, "watchRoom")
                .mockResolvedValueOnce(ws1 as unknown as WebSocket)
                .mockRejectedValueOnce(new ChatExchangeError("server down"))
                .mockResolvedValueOnce(ws2 as unknown as WebSocket);

            const room = client.getRoom(42);
            const errors: Error[] = [];
            room.on("error", (err: Error) => errors.push(err));

            await room.watch();
            expect(watchRoomSpy).toHaveBeenCalledTimes(1);

            // Unexpected disconnect triggers backoff attempt 0 (1000ms)
            ws1.simulateClose(1006);
            await jest.advanceTimersByTimeAsync(1_000);

            // Attempt 1 failed -> error emitted, attempt 2 scheduled at 2000ms
            expect(watchRoomSpy).toHaveBeenCalledTimes(2);
            expect(errors).toHaveLength(1);

            await jest.advanceTimersByTimeAsync(2_000);
            expect(watchRoomSpy).toHaveBeenCalledTimes(3);

            // Now leave intentionally -> emits "close" and does NOT reconnect
            const closedSpy = jest.fn();
            room.on("close", closedSpy);
            jest.spyOn(browser, "leaveRoom").mockResolvedValue(true);

            await room.leave();
            await jest.advanceTimersByTimeAsync(10_000);

            expect(closedSpy).toHaveBeenCalledTimes(1);
            expect(watchRoomSpy).toHaveBeenCalledTimes(3);
        });

        test("ignores frames for other rooms or without event arrays and cancels reconnect if left mid-backoff", async () => {
            jest.useFakeTimers();

            const client = createClient("stackexchange.com", {
                wsHeartbeatIntervalMs: 0,
                wsReconnectBaseDelayMs: 2_000,
            });
            const browser = new Browser(client);
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();

            const updateTimeSpy = jest.spyOn(browser, "updateRoomTime");
            const watchRoomSpy = jest
                .spyOn(browser, "watchRoom")
                .mockResolvedValue(fakeWs as unknown as WebSocket);
            jest.spyOn(browser, "leaveRoom").mockResolvedValue(true);

            const room = client.getRoom(42);
            await room.watch();

            const received: WebsocketEvent[] = [];
            room.on("message", (evt: WebsocketEvent) => received.push(evt));

            // Frame for a different room -> ignored
            fakeWs.simulateMessage({ r999: { t: 111, e: [chatEvent6] } });
            // Frame for this room with only timestamp (no events array) -> updates time, emits nothing
            fakeWs.simulateMessage({ r42: { t: 555 } });

            expect(received).toHaveLength(0);
            expect(updateTimeSpy).toHaveBeenCalledWith(42, 555);

            // Disconnect unexpectedly, then leave BEFORE backoff timer fires
            fakeWs.simulateClose(1006);
            await room.leave();
            await jest.advanceTimersByTimeAsync(5_000);

            expect(watchRoomSpy).toHaveBeenCalledTimes(1);
        });

        test("closes zombie socket immediately if room.leave() is called while watchRoom() is in flight", async () => {
            const { client, browser } = createClientWithBrowser(
                "stackexchange.com",
                { wsHeartbeatIntervalMs: 0 }
            );
            const deferred = createDeferred<WebSocket>();
            jest.spyOn(browser, "watchRoom").mockReturnValue(deferred.promise);
            jest.spyOn(browser, "leaveRoom").mockResolvedValue(true);

            const room = client.getRoom(42);
            const watchPromise = client.watch(room);

            // User leaves while watchRoom() is still pending
            await room.leave();

            const lateWs = new FakeWebSocket();
            lateWs.simulateOpen();
            deferred.resolve(lateWs as unknown as WebSocket);
            await watchPromise;

            expect(lateWs.close).toHaveBeenCalledTimes(1);
            expect(room.isWatching).toBe(false);
        });

        test("calling client.watch(room) twice disconnects previous socket and avoids duplicate events", async () => {
            const { client, browser } = createClientWithBrowser(
                "stackexchange.com",
                { wsHeartbeatIntervalMs: 0 }
            );
            const ws1 = new FakeWebSocket();
            ws1.simulateOpen();
            const ws2 = new FakeWebSocket();
            ws2.simulateOpen();

            jest.spyOn(browser, "watchRoom")
                .mockResolvedValueOnce(ws1 as unknown as WebSocket)
                .mockResolvedValueOnce(ws2 as unknown as WebSocket);

            const room = client.getRoom(42);
            const received: WebsocketEvent[] = [];
            room.on("message", (evt: WebsocketEvent) => received.push(evt));

            await client.watch(room);
            await client.watch(room);

            expect(ws1.close).toHaveBeenCalledTimes(1);

            ws1.simulateMessage({ r42: { e: [chatEvent6] } });
            ws2.simulateMessage({ r42: { e: [chatEvent6] } });

            expect(received).toHaveLength(1);
            room.disconnectSocket();
        });

        test("teardown safely absorbs nextTick error when closing a CONNECTING socket", async () => {
            const { client, browser } = createClientWithBrowser(
                "stackexchange.com",
                { wsHeartbeatIntervalMs: 0 }
            );
            const connectingWs = new FakeWebSocket(); // readyState === CONNECTING
            jest.spyOn(browser, "watchRoom").mockResolvedValue(
                connectingWs as unknown as WebSocket
            );

            const room = client.getRoom(42);
            await client.watch(room);

            // Disconnecting a CONNECTING socket triggers nextTick "error" in ws
            room.disconnectSocket();
            await new Promise<void>((r) => process.nextTick(r));

            expect(connectingWs.close).toHaveBeenCalledTimes(1);
        });
    });
});
