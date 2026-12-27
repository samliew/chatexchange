import { DeleteMessageStatus } from "../../src/Browser";
import Client from "../../src/Client";
import WebsocketEvent, { ChatEventType } from "../../src/WebsocketEvent";
import event1 from "../fixtures/events/1.json";
import event18 from "../fixtures/events/18.json";
import { createMockFetch, readHtmlFixture } from "../helpers/mockFetch";
import { FakeWebSocket } from "../helpers/mockWebSocket";

const sockets: FakeWebSocket[] = [];

jest.mock("ws", () => {
    const MockWS = jest.fn((url: unknown, opts: unknown) => {
        const sock = new FakeWebSocket(url, opts, true);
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
});

describe("End-to-end mocked room messaging & WebSocket lifecycle", () => {
    beforeEach(() => {
        sockets.length = 0;
    });

    test("joins room, watches events, replies to mention, deletes reply, and leaves cleanly", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://chat.stackoverflow.com/chats/join/favorite",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("favorite.html"),
                }),
            },
            {
                match: "https://chat.stackoverflow.com/chats/167908/events",
                method: "POST",
                handler: () => ({ status: 200, body: { time: 1540642600 } }),
            },
            {
                match: "https://chat.stackoverflow.com/ws-auth",
                method: "POST",
                handler: () => ({
                    status: 200,
                    body: {
                        url: "wss://chat.sockets.stackexchange.com/events/167908/token",
                    },
                }),
            },
            {
                match: "https://chat.stackoverflow.com/chats/167908/messages/new",
                method: "POST",
                handler: () => ({ status: 200, body: { id: 44402099 } }),
            },
            {
                match: "https://chat.stackoverflow.com/messages/44402099/delete",
                method: "POST",
                handler: () => ({ status: 200, body: '"ok"' }),
            },
            {
                match: "https://chat.stackoverflow.com/chats/leave/167908",
                method: "POST",
                handler: () => ({ status: 200, body: "" }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
            wsHeartbeatIntervalMs: 0,
        });

        const room = client.getRoom(167908);
        await expect(room.join()).resolves.toBe(true);
        await room.watch();

        expect(sockets).toHaveLength(1);

        const received: WebsocketEvent[] = [];
        room.on("message", (evt: WebsocketEvent) => received.push(evt));

        sockets[0].simulateMessage({
            r167908: {
                t: 1540642999,
                e: [event1, event18],
            },
        });

        expect(received).toHaveLength(2);
        expect(received[0].eventType).toBe(ChatEventType.MESSAGE_POSTED);
        expect(received[1].eventType).toBe(ChatEventType.MESSAGE_REPLIED);

        // Reply to the second event directly
        const replyMsg = await received[1].reply("Hello back!");
        expect(replyMsg.id).toBe(44402099);

        const newMsgReq = mockHttp.requests.find((r) =>
            r.url.endsWith("/messages/new")
        );
        expect(newMsgReq?.form?.text).toBe(":44402081 Hello back!");

        // Delete the sent reply
        const deleteStatus = await room.delete(replyMsg);
        expect(deleteStatus).toBe(DeleteMessageStatus.SUCCESS);

        // Leave room cleanly
        const closed = jest.fn();
        room.on("close", closed);
        await expect(room.leave()).resolves.toBe(true);
        expect(closed).toHaveBeenCalledTimes(1);
    });
});
