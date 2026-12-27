import type WebSocket from "ws";
import { DeleteMessageStatus, type IRoomSave } from "../../src/Browser";
import Client from "../../src/Client";
import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import InvalidArgumentError from "../../src/Exceptions/InvalidArgumentError";
import Message from "../../src/Message";
import Room from "../../src/Room";
import User from "../../src/User";
import { ChatEventType } from "../../src/WebsocketEvent";
import updateRoomBody from "../fixtures/update_room_body.json";
import { createDeferred } from "../helpers/deferred";
import { createMockFetch } from "../helpers/mockFetch";
import { FakeWebSocket } from "../helpers/mockWebSocket";

describe("Room", () => {
    const createClient = () =>
        new Client("stackoverflow.com", { fetch: createMockFetch().fetch });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe("instantiation and getters", () => {
        test("instantiates with id and computes transcriptURL", () => {
            const client = new Client("stackexchange.com", {
                fetch: createMockFetch().fetch,
            });
            const room = new Room(client, 42);

            expect(room.id).toBe(42);
            expect(room.transcriptURL).toBe(
                "https://chat.stackexchange.com/transcript/42"
            );
            expect(room.isWatching).toBe(false);
        });
    });

    describe("sendMessage validation", () => {
        test("sends valid single-line message and returns Message", async () => {
            const client = createClient();
            const expected = new Message(client, 42, {
                content: "Hello!",
                roomId: 5,
            });
            const sendSpy = jest
                .spyOn(client, "send")
                .mockResolvedValue(expected);

            const room = new Room(client, 5);
            const result = await room.sendMessage("Hello!");

            expect(sendSpy).toHaveBeenCalledWith("Hello!", room);
            expect(result).toBe(expected);
            expect(await result.content).toBe("Hello!");
        });

        test("rejects single-line message exceeding 500 characters", async () => {
            const room = new Room(createClient(), 5);
            const longSingleLine = "a".repeat(501);

            await expect(room.sendMessage(longSingleLine)).rejects.toThrow(
                InvalidArgumentError
            );
        });

        test("allows multi-line message exceeding 500 characters", async () => {
            const client = createClient();
            const expected = new Message(client, 43, { roomId: 5 });
            const sendSpy = jest
                .spyOn(client, "send")
                .mockResolvedValue(expected);

            const room = new Room(client, 5);
            const longMultiLine = `${"a".repeat(300)}\n${"b".repeat(300)}`;

            const result = await room.sendMessage(longMultiLine);

            expect(sendSpy).toHaveBeenCalledWith(longMultiLine, room);
            expect(result).toBe(expected);
        });

        test("rejects empty, whitespace-only, and non-string messages", async () => {
            const room = new Room(createClient(), 5);

            await expect(room.sendMessage("")).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(room.sendMessage("   \n\t  ")).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(
                room.sendMessage(undefined as unknown as string)
            ).rejects.toThrow(InvalidArgumentError);
        });
    });

    describe("room actions", () => {
        test("update delegates to client.updateRoom and propagates errors", async () => {
            const client = createClient();
            const room = new Room(client, 42);
            const updateSpy = jest
                .spyOn(client, "updateRoom")
                .mockResolvedValueOnce(room)
                .mockRejectedValueOnce(new ChatExchangeError("update failed"));

            await expect(
                room.update(updateRoomBody as Omit<IRoomSave, "host">)
            ).resolves.toBe(true);
            expect(updateSpy).toHaveBeenCalledWith(room, updateRoomBody);

            await expect(
                room.update(updateRoomBody as Omit<IRoomSave, "host">)
            ).rejects.toThrow(ChatExchangeError);
        });

        test("join resets leaving flag and delegates to client.joinRoom", async () => {
            const client = createClient();
            const joinSpy = jest
                .spyOn(client, "joinRoom")
                .mockResolvedValue(true);

            const room = new Room(client, 5);
            room.leaving = true;

            await expect(room.join()).resolves.toBe(true);
            expect(room.leaving).toBe(false);
            expect(joinSpy).toHaveBeenCalledWith(room);
        });

        test("leave marks leaving, disconnects socket, and delegates to client.leaveRoom", async () => {
            const client = createClient();
            const leaveSpy = jest
                .spyOn(client, "leaveRoom")
                .mockResolvedValue(true);

            const room = new Room(client, 5);
            const teardown = jest.fn();
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();
            room.attachSocket(fakeWs as unknown as WebSocket, teardown);

            await expect(room.leave()).resolves.toBe(true);
            expect(room.leaving).toBe(true);
            expect(teardown).toHaveBeenCalledTimes(1);
            expect(room.isWatching).toBe(false);
            expect(leaveSpy).toHaveBeenCalledWith(room);
        });

        test("delete and listUsers delegate to client", async () => {
            const client = createClient();
            const deleteSpy = jest
                .spyOn(client, "delete")
                .mockResolvedValue(DeleteMessageStatus.SUCCESS);
            const listSpy = jest
                .spyOn(client, "listUsers")
                .mockResolvedValue([new User(client, 42)]);

            const room = new Room(client, 5);

            await expect(room.delete(100)).resolves.toBe(
                DeleteMessageStatus.SUCCESS
            );
            expect(deleteSpy).toHaveBeenCalledWith(100);

            const users = await room.listUsers();
            expect(users).toHaveLength(1);
            expect(users[0].id).toBe(42);
            expect(listSpy).toHaveBeenCalledWith(room);
        });
    });

    describe("watch idempotency", () => {
        test("returns immediately without reconnecting if already watching", async () => {
            const client = createClient();
            const fakeWs = new FakeWebSocket();
            fakeWs.simulateOpen();

            const room = new Room(client, 5);
            const watchSpy = jest
                .spyOn(client, "watch")
                .mockImplementation(async () => {
                    room.attachSocket(
                        fakeWs as unknown as WebSocket,
                        () => fakeWs.close()
                    );
                    return fakeWs as unknown as WebSocket;
                });

            await room.watch();
            await room.watch();

            expect(watchSpy).toHaveBeenCalledTimes(1);
            expect(room.isWatching).toBe(true);

            room.disconnectSocket();
        });

        test("deduplicates concurrent in-flight watch() calls", async () => {
            const client = createClient();
            const fakeWs = new FakeWebSocket();
            const room = new Room(client, 5);
            const deferred = createDeferred<void>();

            const watchSpy = jest
                .spyOn(client, "watch")
                .mockImplementation(async () => {
                    await deferred.promise;
                    fakeWs.simulateOpen();
                    room.attachSocket(
                        fakeWs as unknown as WebSocket,
                        () => fakeWs.close()
                    );
                    return fakeWs as unknown as WebSocket;
                });

            const pending = Promise.all([room.watch(), room.watch()]);
            deferred.resolve();
            const [r1, r2] = await pending;

            expect(r1).toBe(room);
            expect(r2).toBe(room);
            expect(watchSpy).toHaveBeenCalledTimes(1);

            room.disconnectSocket();
        });

        test("leave() clears active block timers so no timers outlive a left room", async () => {
            jest.useFakeTimers();

            const client = createClient();
            jest.spyOn(client, "leaveRoom").mockResolvedValue(true);

            const room = new Room(client, 5);
            room.block(10, 60);
            expect(room.isBlocked(10)).toBe(true);
            expect(jest.getTimerCount()).toBe(1);

            await room.leave();

            expect(room.isBlocked(10)).toBe(false);
            expect(jest.getTimerCount()).toBe(0);
        });
    });

    describe("blocking users", () => {
        test("blocks and unblocks by User instance or numeric ID", () => {
            const client = createClient();
            const room = new Room(client, 42);
            const user1 = new User(client, -1);
            const user2 = new User(client, 100);

            room.block(user1);
            room.block(user2.id);

            expect(room.isBlocked(user1)).toBe(true);
            expect(room.isBlocked(user2)).toBe(true);

            room.unblock(user1, user2.id);

            expect(room.isBlocked(user1)).toBe(false);
            expect(room.isBlocked(user2)).toBe(false);
        });

        test("unblocks automatically after timeout and cancels stale timer on re-block", () => {
            jest.useFakeTimers();

            const client = createClient();
            const room = new Room(client, 42);

            room.block(10, 5);
            expect(room.isBlocked(10)).toBe(true);

            // Advance 3s, then extend block to 20s
            jest.advanceTimersByTime(3_000);
            room.block(10, 20);

            // Original 5s timer would have fired at t=5s; user must still be blocked
            jest.advanceTimersByTime(5_000);
            expect(room.isBlocked(10)).toBe(true);

            // Advance remaining 15s -> now unblocked
            jest.advanceTimersByTime(15_000);
            expect(room.isBlocked(10)).toBe(false);
        });

        test("handles durations exceeding 32-bit setTimeout limit without immediate overflow", () => {
            jest.useFakeTimers();

            const room = new Room(createClient(), 42);
            const thirtyDaysSec = 30 * 24 * 60 * 60;

            room.block(77, thirtyDaysSec);
            expect(room.isBlocked(77)).toBe(true);

            // Advance 1 day -> still blocked (not immediately unblocked by 32-bit overflow)
            jest.advanceTimersByTime(24 * 60 * 60 * 1_000);
            expect(room.isBlocked(77)).toBe(true);

            // Advance remaining 29 days -> unblocked
            jest.advanceTimersByTime(29 * 24 * 60 * 60 * 1_000);
            expect(room.isBlocked(77)).toBe(false);
        });

        test("handles zero duration and rejects negative/NaN durations", () => {
            const room = new Room(createClient(), 42);

            room.block(5);
            expect(room.isBlocked(5)).toBe(true);
            room.block(5, 0);
            expect(room.isBlocked(5)).toBe(false);

            expect(() => room.block(5, -1)).toThrow(InvalidArgumentError);
            expect(() => room.block(5, Number.NaN)).toThrow(InvalidArgumentError);
        });
    });

    describe("ignoring events", () => {
        test("ignores and unignores specific event types", () => {
            const room = new Room(createClient(), 42);

            room.ignore(ChatEventType.FILE_ADDED, ChatEventType.USER_JOINED);
            expect(room.isIgnored(ChatEventType.FILE_ADDED)).toBe(true);
            expect(room.isIgnored(ChatEventType.USER_JOINED)).toBe(true);

            room.unignore(ChatEventType.FILE_ADDED);
            expect(room.isIgnored(ChatEventType.FILE_ADDED)).toBe(false);
            expect(room.isIgnored(ChatEventType.USER_JOINED)).toBe(true);
        });

        test("only() allows specified events, excludes reverse-mapping strings, and resets prior ignores", () => {
            const room = new Room(createClient(), 5);

            room.only(ChatEventType.FILE_ADDED);

            const numericTypes = Object.values(ChatEventType).filter(
                (v): v is ChatEventType => typeof v === "number"
            );

            for (const t of numericTypes) {
                if (t === ChatEventType.FILE_ADDED) {
                    expect(room.isIgnored(t)).toBe(false);
                } else {
                    expect(room.isIgnored(t)).toBe(true);
                }
            }

            // Reverse-mapping string keys must NOT be treated as ignored types
            expect(
                room.isIgnored("MESSAGE_POSTED" as unknown as ChatEventType)
            ).toBe(false);

            // Calling only() a second time replaces prior rules cleanly
            room.only(ChatEventType.MESSAGE_POSTED);
            expect(room.isIgnored(ChatEventType.MESSAGE_POSTED)).toBe(false);
            expect(room.isIgnored(ChatEventType.FILE_ADDED)).toBe(true);
        });
    });
});
