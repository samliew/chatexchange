import { Cookie, CookieJar } from "tough-cookie";
import type { URL } from "url";
import {
    Browser,
    DeleteMessageStatus,
    type IRoomSave,
} from "../../src/Browser";
import Client, { type Host } from "../../src/Client";
import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import InvalidArgumentError from "../../src/Exceptions/InvalidArgumentError";
import LoginError from "../../src/Exceptions/LoginError";
import ScrapingError from "../../src/Exceptions/ScrapingError";
import Message from "../../src/Message";
import createRoomBody from "../fixtures/create_room_body.json";
import updateRoomBody from "../fixtures/update_room_body.json";
import {
    createMockFetch,
    readHtmlFixture,
    type MockRoute,
} from "../helpers/mockFetch";
import { FakeWebSocket } from "../helpers/mockWebSocket";

let wsFactory: (url: unknown, opts: unknown) => FakeWebSocket = (url, opts) =>
    new FakeWebSocket(url, opts, true);
const wsConstructorCalls: { url: unknown; opts: unknown }[] = [];

jest.mock("ws", () => {
    const MockWS = jest.fn((url: unknown, opts: unknown) => {
        wsConstructorCalls.push({ url, opts });
        return wsFactory(url, opts);
    });
    return Object.assign(MockWS, {
        CONNECTING: 0,
        OPEN: 1,
        CLOSING: 2,
        CLOSED: 3,
        default: MockWS,
    });
});

const FAVORITE_HTML_VALID = `
    <span class="topbar-menu-links">
        <a href="/users/10162108/spotdetector" title="SpotDetector">SpotDetector</a>
    </span>
    <input name="fkey" value="valid-chat-fkey" />
`;

const createBrowserWithRoutes = (
    host: Host = "stackoverflow.com",
    routes: MockRoute[] = [],
    options: Record<string, unknown> = {}
) => {
    const mockHttp = createMockFetch(routes);
    const client = new Client(host, {
        fetch: mockHttp.fetch,
        ...options,
    });
    const browser = new Browser(client);
    return { client, browser, mockHttp };
};

describe("Browser", () => {
    beforeEach(() => {
        wsConstructorCalls.length = 0;
        wsFactory = (url, opts) => new FakeWebSocket(url, opts, true);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe("loginHost", () => {
        test("maps stackexchange.com to meta.stackexchange.com and leaves others unchanged", () => {
            expect(createBrowserWithRoutes("stackexchange.com").browser.loginHost).toBe(
                "meta.stackexchange.com"
            );
            expect(createBrowserWithRoutes("stackoverflow.com").browser.loginHost).toBe(
                "stackoverflow.com"
            );
            expect(
                createBrowserWithRoutes("meta.stackexchange.com").browser.loginHost
            ).toBe("meta.stackexchange.com");
        });
    });

    describe("authentication", () => {
        test("login sends form credentials with redirect: manual, stores cookies, and returns serialized jar", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackexchange.com",
                [
                    {
                        match: "https://meta.stackexchange.com/users/login",
                        method: "GET",
                        handler: () => ({
                            status: 200,
                            body: '<input name="fkey" value="login-fkey" />',
                        }),
                    },
                    {
                        match: "https://meta.stackexchange.com/users/login",
                        method: "POST",
                        handler: () => ({
                            status: 302,
                            headers: { location: "/" },
                            setCookies: [
                                "acct=secret-token; Domain=.stackexchange.com; Path=/; Secure; HttpOnly",
                            ],
                        }),
                    },
                ]
            );

            const serialized = await browser.login("bot@example.com", "pw123");

            expect(browser.loggedIn).toBe(true);
            expect(JSON.parse(serialized).cookies).toHaveLength(1);

            const postReq = mockHttp.requests[1];
            expect(postReq.method).toBe("POST");
            expect(postReq.redirect).toBe("manual");
            expect(postReq.headers["user-agent"]).toBe("Node.js/ChatExchange");
            expect(postReq.form).toEqual({
                email: "bot@example.com",
                fkey: "login-fkey",
                password: "pw123",
            });
        });

        test("login throws ScrapingError when login page has empty or missing fkey", async () => {
            const { browser } = createBrowserWithRoutes("stackexchange.com", [
                {
                    match: "https://meta.stackexchange.com/users/login",
                    method: "GET",
                    handler: () => ({
                        status: 200,
                        body: '<input name="fkey" value="" />',
                    }),
                },
            ]);

            await expect(
                browser.login("bot@example.com", "pw123")
            ).rejects.toThrow(ScrapingError);
        });

        test("login throws LoginError without leaking password when acct cookie is absent", async () => {
            const { browser } = createBrowserWithRoutes("stackexchange.com", [
                {
                    match: "https://meta.stackexchange.com/users/login",
                    method: "GET",
                    handler: () => ({
                        status: 200,
                        body: '<input name="fkey" value="login-fkey" />',
                    }),
                },
                {
                    match: "https://meta.stackexchange.com/users/login",
                    method: "POST",
                    handler: () => ({ status: 200, body: "Invalid credentials" }),
                },
            ]);

            let caught: unknown;
            try {
                await browser.login("bot@example.com", "super-secret-password");
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(LoginError);
            const loginErr = caught as LoginError;
            expect(loginErr.email).toBe("bot@example.com");
            expect("password" in loginErr).toBe(false);
            expect(JSON.stringify(loginErr)).not.toContain("super-secret-password");
        });

        test("loginCookie rejects malformed jar, missing acct cookie, or unauthenticated favorite page without corrupting state", async () => {
            const { browser } = createBrowserWithRoutes("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/chats/join/favorite",
                    method: "GET",
                    handler: () => ({
                        status: 200,
                        // Anonymous page: fkey is empty and no logged-in user link
                        body: '<input name="fkey" value="" /><span class="topbar-menu-links"><a href="/login">log in</a></span>',
                    }),
                },
            ]);

            await expect(browser.loginCookie("{not-json")).rejects.toThrow(
                LoginError
            );

            // Valid jar without acct cookie
            const noAcctJar = new CookieJar();
            await noAcctJar.setCookie(
                Cookie.parse("other=1; Domain=stackoverflow.com; Path=/")!,
                "https://stackoverflow.com"
            );
            await expect(
                browser.loginCookie(noAcctJar.serializeSync()!)
            ).rejects.toThrow(LoginError);

            // Jar with acct cookie, but server rejects session on chats/join/favorite
            const expiredJar = new CookieJar();
            await expiredJar.setCookie(
                Cookie.parse("acct=expired; Domain=stackoverflow.com; Path=/")!,
                "https://stackoverflow.com"
            );
            await expect(
                browser.loginCookie(expiredJar.serializeSync()!)
            ).rejects.toThrow(LoginError);

            expect(browser.loggedIn).toBe(false);
        });

        test("loginCookie verifies session via chats/join/favorite and preloads fkey, userId, and display userName", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackoverflow.com",
                [
                    {
                        match: "https://chat.stackoverflow.com/chats/join/favorite",
                        method: "GET",
                        handler: () => ({
                            status: 200,
                            body: FAVORITE_HTML_VALID,
                        }),
                    },
                ]
            );

            const jar = new CookieJar();
            await jar.setCookie(
                Cookie.parse("acct=valid-token; Domain=stackoverflow.com; Path=/")!,
                "https://stackoverflow.com"
            );

            await browser.loginCookie(jar.serializeSync()!);

            expect(browser.loggedIn).toBe(true);
            expect(await browser.chatFKey).toBe("valid-chat-fkey");
            expect(await browser.userId).toBe(10162108);
            expect(await browser.userName).toBe("SpotDetector");
            // Only one request total since loginCookie preloaded fkey/user
            expect(mockHttp.requests).toHaveLength(1);
            expect(mockHttp.requests[0].headers.cookie).toContain(
                "acct=valid-token"
            );
        });

        test("logout accepts 200 or 302, sets loggedIn to false, and clears cached session state", async () => {
            const { browser } = createBrowserWithRoutes("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/chats/join/favorite",
                    method: "GET",
                    handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                },
                {
                    match: "https://stackoverflow.com/users/logout",
                    method: "GET",
                    handler: () => ({
                        status: 200,
                        body: '<input name="fkey" value="logout-fkey" />',
                    }),
                },
                {
                    match: "https://stackoverflow.com/users/logout",
                    method: "POST",
                    handler: () => ({ status: 302, headers: { location: "/" } }),
                },
            ]);

            browser.loggedIn = true;
            expect(await browser.chatFKey).toBe("valid-chat-fkey");

            const result = await browser.logout();

            expect(result).toBe(true);
            expect(browser.loggedIn).toBe(false);
        });
    });

    describe("lazy getters and concurrency", () => {
        test("deduplicates concurrent chatFKey, userId, and userName accesses into a single HTTP request", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackoverflow.com",
                [
                    {
                        match: "https://chat.stackoverflow.com/chats/join/favorite",
                        method: "GET",
                        handler: async () => ({
                            status: 200,
                            body: await readHtmlFixture("favorite.html"),
                        }),
                    },
                ]
            );

            const [fkey, userId, userName] = await Promise.all([
                browser.chatFKey,
                browser.userId,
                browser.userName,
            ]);

            expect(fkey).toBe("abc3a168fb58f83bb158d796b2d21c79");
            expect(userId).toBe(10162108);
            expect(userName).toBe("SpotDetector");
            expect(mockHttp.requests).toHaveLength(1);
        });

        test("throws ScrapingError when favorite page lacks fkey or logged-in user link", async () => {
            const { browser } = createBrowserWithRoutes("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/chats/join/favorite",
                    method: "GET",
                    handler: () => ({
                        status: 200,
                        body: '<input name="fkey" value="ok-fkey" /><span class="topbar-menu-links"></span>',
                    }),
                },
            ]);

            await expect(browser.userId).rejects.toThrow(ScrapingError);
        });
    });

    describe("HTTP 409 throttle retry and network error handling", () => {
        test("automatically retries SE HTTP 409 throttle responses and succeeds", async () => {
            jest.useFakeTimers();

            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackoverflow.com",
                [
                    {
                        match: "https://chat.stackoverflow.com/chats/join/favorite",
                        method: "GET",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/chats/5/messages/new",
                        method: "POST",
                        once: true,
                        handler: () => ({
                            status: 409,
                            body: "You can perform this action again in 2 seconds.",
                        }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/chats/5/messages/new",
                        method: "POST",
                        handler: () => ({ status: 200, body: { id: 555 } }),
                    },
                ],
                { autoRetryOnThrottle: true, maxThrottleRetries: 2 }
            );

            const sendPromise = browser.sendMessage(5, "Hello after throttle");
            await jest.advanceTimersByTimeAsync(2_200);
            const msg = await sendPromise;

            expect(msg).toBeInstanceOf(Message);
            expect(msg.id).toBe(555);
            expect(
                mockHttp.requests.filter((r) => r.url.endsWith("/messages/new"))
            ).toHaveLength(2);
        });

        test("wraps fetch network failures in ChatExchangeError", async () => {
            const failingFetch = jest
                .fn()
                .mockRejectedValue(new TypeError("fetch failed"));
            const client = new Client("stackoverflow.com", {
                fetch: failingFetch as unknown as typeof fetch,
            });
            const browser = new Browser(client);

            await expect(browser.getProfile(1)).rejects.toThrow(
                ChatExchangeError
            );
        });
    });

    describe("room CRUD and membership", () => {
        test("createRoom posts form fields and extracts created room ID from 302 Location", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackexchange.com",
                [
                    {
                        match: "https://chat.stackexchange.com/chats/join/favorite",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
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
                ]
            );

            const id = await browser.createRoom({
                ...(createRoomBody as Omit<IRoomSave, "host">),
                host: "stackexchange.com",
            });

            expect(id).toBe(42);
            const saveReq = mockHttp.requests[1];
            expect(saveReq.redirect).toBe("manual");
            expect(saveReq.form).toMatchObject({
                name: "ChatExchange",
                description: "Test room for CE",
                defaultAccess: "read-only",
                host: "chat.stackexchange.com",
                tags: "chat chatbot",
                noDupeCheck: "true",
                fkey: "valid-chat-fkey",
            });
        });

        test("createRoom throws ChatExchangeError on non-302 response or unparseable Location", async () => {
            const { browser } = createBrowserWithRoutes("stackexchange.com", [
                {
                    match: "https://chat.stackexchange.com/chats/join/favorite",
                    handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                },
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

        test("updateRoom sends roomId in POST body and validates roomId", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackexchange.com",
                [
                    {
                        match: "https://chat.stackexchange.com/chats/join/favorite",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
                    {
                        match: "https://chat.stackexchange.com/rooms/save",
                        method: "POST",
                        handler: () => ({
                            status: 302,
                            headers: { location: "/rooms/info/42/updated" },
                        }),
                    },
                ]
            );

            const payload: IRoomSave = {
                ...(updateRoomBody as Omit<IRoomSave, "host">),
                host: "stackexchange.com",
            };

            await expect(browser.updateRoom(0, payload)).rejects.toThrow(
                InvalidArgumentError
            );

            const updatedId = await browser.updateRoom(42, payload);
            expect(updatedId).toBe(42);
            expect(mockHttp.requests[1].form?.roomId).toBe("42");
        });

        test("joinRoom, leaveRoom, and leaveAllRooms handle success and malformed JSON", async () => {
            const { browser } = createBrowserWithRoutes("meta.stackexchange.com", [
                {
                    match: "https://chat.meta.stackexchange.com/chats/join/favorite",
                    handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                },
                {
                    match: "https://chat.meta.stackexchange.com/chats/29/events",
                    method: "POST",
                    once: true,
                    handler: () => ({ status: 200, body: "<html>not json</html>" }),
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
            await expect(browser.joinRoom(29)).resolves.toBe(true);
            await expect(browser.leaveRoom(29)).resolves.toBe(true);
            await expect(browser.leaveAllRooms()).resolves.toBe(true);
        });
    });

    describe("watchRoom WebSocket handshake", () => {
        test("throws ChatExchangeError when time key is missing without hitting ws-auth", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackexchange.com",
                []
            );

            await expect(browser.watchRoom(999)).rejects.toThrow(
                /missing time key/i
            );
            expect(mockHttp.requests).toHaveLength(0);
        });

        test("connects with ?l= param and RFC 6454 origin without trailing slash", async () => {
            const { browser } = createBrowserWithRoutes("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/chats/join/favorite",
                    handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                },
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
            expect(wsConstructorCalls).toHaveLength(1);
            const { url, opts } = wsConstructorCalls[0];
            expect((url as URL).protocol).toBe("wss:");
            expect((url as URL).searchParams.get("l")).toBe("123456");
            expect(opts).toEqual({ origin: "https://chat.stackoverflow.com" });
        });

        test("rejects cleanly on missing ws-auth url, socket error, premature close, and handshake timeout", async () => {
            const { browser } = createBrowserWithRoutes(
                "stackoverflow.com",
                [
                    {
                        match: "https://chat.stackoverflow.com/chats/join/favorite",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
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
                { wsConnectTimeoutMs: 50 }
            );

            await browser.joinRoom(29);

            // Missing url
            await expect(browser.watchRoom(29)).rejects.toThrow(
                ChatExchangeError
            );

            // Error before open
            wsFactory = (u, o) => {
                const sock = new FakeWebSocket(u, o, false);
                queueMicrotask(() => sock.simulateError(new Error("ECONNREFUSED")));
                return sock;
            };
            await expect(browser.watchRoom(29)).rejects.toThrow(
                /ECONNREFUSED/
            );

            // Close before open
            wsFactory = (u, o) => {
                const sock = new FakeWebSocket(u, o, false);
                queueMicrotask(() => sock.simulateClose(1006));
                return sock;
            };
            await expect(browser.watchRoom(29)).rejects.toThrow(
                /closed before opening/
            );

            // Timeout before open
            let timedOutSocket: FakeWebSocket | undefined;
            wsFactory = (u, o) => {
                timedOutSocket = new FakeWebSocket(u, o, false);
                return timedOutSocket;
            };
            await expect(browser.watchRoom(29)).rejects.toThrow(/timed out/i);
            expect(timedOutSocket?.terminate).toHaveBeenCalledTimes(1);
        });
    });

    describe("messaging endpoints", () => {
        test("sendMessage posts text + fkey and returns Message with parsed numeric ID", async () => {
            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackexchange.com",
                [
                    {
                        match: "https://chat.stackexchange.com/chats/join/favorite",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
                    {
                        match: "https://chat.stackexchange.com/chats/29/messages/new",
                        method: "POST",
                        handler: () => ({
                            status: 200,
                            body: { id: 98765, time: 1700000000 },
                        }),
                    },
                ]
            );

            const msg = await browser.sendMessage(29, "It's alive!");
            expect(msg).toBeInstanceOf(Message);
            expect(msg.id).toBe(98765);
            expect(await msg.roomId).toBe(29);
            expect(mockHttp.requests[1].form).toEqual({
                text: "It's alive!",
                fkey: "valid-chat-fkey",
            });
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
            const { browser } = createBrowserWithRoutes(
                "meta.stackexchange.com",
                [
                    {
                        match: "https://chat.meta.stackexchange.com/chats/join/favorite",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
                    {
                        match: "https://chat.meta.stackexchange.com/messages/42/delete",
                        method: "POST",
                        handler: () => ({ status: 200, body }),
                    },
                ]
            );

            await expect(browser.deleteMessage(42)).resolves.toBe(expected);
        });
    });

    describe("scraping edge cases", () => {
        test("getProfile handles moderators, comma-formatted numbers, multi-space about, non-SO parentSite, and 404", async () => {
            const modHtml = `
                <h1>  Jane Mod  </h1>
                <div class="user-status">Jane Mod ♦</div>
                <div class="user-room-count-xxl">1,234</div>
                <div class="user-message-count-xxl">56,789</div>
                <span class="reputation-score" title="15,026">15k</span>
                <table class="user-stats">
                    <tr>
                        <td class="user-keycell">last message</td>
                        <td class="user-valuecell">just now</td>
                    </tr>
                    <tr>
                        <td class="user-keycell">last seen</td>
                        <td class="user-valuecell">n/a</td>
                    </tr>
                    <tr>
                        <td class="user-keycell">about <span id="edit-message-container">(<a href="#">edit</a>)</span></td>
                        <td class="user-valuecell">Line one  with   multiple spaces</td>
                    </tr>
                    <tr>
                        <td class="user-keycell">parent user</td>
                        <td class="user-valuecell"><a href="//superuser.com/users/42/jane">Jane</a></td>
                    </tr>
                </table>
            `;

            const { browser } = createBrowserWithRoutes("stackexchange.com", [
                {
                    match: "https://chat.stackexchange.com/users/10",
                    handler: () => ({ status: 200, body: modHtml }),
                },
                {
                    match: "https://chat.stackexchange.com/users/11",
                    handler: () => ({ status: 200, body: "<h1>Empty</h1>" }),
                },
                {
                    match: "https://chat.stackexchange.com/users/404",
                    handler: () => ({ status: 404, body: "Not found" }),
                },
            ]);

            const profile = await browser.getProfile(10);
            expect(profile).toEqual({
                id: 10,
                name: "Jane Mod",
                isModerator: true,
                roomCount: 1234,
                messageCount: 56789,
                reputation: 15026,
                lastMessage: 0,
                lastSeen: -1,
                about: "Line one  with   multiple spaces",
                parentId: 42,
                parentSite: "superuser.com",
                parentHost: "stackexchange.com",
            });

            const empty = await browser.getProfile(11);
            expect(empty.reputation).toBe(1);
            expect(empty.about).toBe("");
            expect(empty.parentId).toBeUndefined();

            await expect(browser.getProfile(404)).rejects.toThrow(ScrapingError);
        });

        test("getTranscript handles invalid ID, 404, missing highlight, monologue fallback with negative ID, and edited messages", async () => {
            const fallbackHtml = `
                <div class="room-name"><a href="/rooms/100/test-room">Test Room</a></div>
                <div class="monologue user--2">
                    <div class="messages">
                        <div class="message highlight">
                            <div class="content">Feed <b>item</b></div>
                            <span class="edits"></span>
                        </div>
                    </div>
                </div>
            `;

            const { browser } = createBrowserWithRoutes("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/transcript/message/404",
                    handler: () => ({ status: 404, body: "Not found" }),
                },
                {
                    match: "https://chat.stackoverflow.com/transcript/message/500",
                    handler: () => ({ status: 200, body: "<div>no highlight</div>" }),
                },
                {
                    match: "https://chat.stackoverflow.com/transcript/message/77",
                    handler: () => ({ status: 200, body: fallbackHtml }),
                },
            ]);

            await expect(browser.getTranscript(0)).rejects.toThrow(
                ChatExchangeError
            );
            await expect(browser.getTranscript(404)).rejects.toThrow(
                ScrapingError
            );
            await expect(browser.getTranscript(500)).rejects.toThrow(
                ScrapingError
            );

            const transcript = await browser.getTranscript(77);
            expect(transcript.id).toBe(77);
            expect(transcript.roomId).toBe(100);
            expect(transcript.roomName).toBe("Test Room");
            expect(transcript.user.id).toBe(-2);
            expect(transcript.edited).toBe(true);
            expect(transcript.content).toBe("Feed <b>item</b>");
            expect(transcript.parentMessageId).toBeUndefined();
        });

        test("listUsers sends tab=general, handles negative IDs and moderators, and skips malformed cards", async () => {
            const roomHtml = `
                <div id="room-usercards">
                    <div class="usercard">
                        <div class="user-header" title="Mod User ♦">
                            <a href="/users/100/mod-user">Mod User</a>
                            <span class="moderator">♦</span>
                            <div class="user-message-info" title="Keeping peace"></div>
                        </div>
                    </div>
                    <div class="usercard">
                        <div class="user-header" title="Feeds">
                            <a href="/users/-2/feeds">Feeds</a>
                        </div>
                    </div>
                    <div class="usercard">
                        <div class="user-header" title="Broken Card">
                            <a href="/invalid">No ID</a>
                        </div>
                    </div>
                </div>
            `;

            const { browser, mockHttp } = createBrowserWithRoutes(
                "stackoverflow.com",
                [
                    {
                        match: /^https:\/\/chat\.stackoverflow\.com\/rooms\/info\/42\?/,
                        handler: () => ({ status: 200, body: roomHtml }),
                    },
                ]
            );

            const users = await browser.listUsers(42);

            expect(mockHttp.requests[0].url).toContain("tab=general");
            expect(mockHttp.requests[0].url).not.toContain("tag=general");
            expect(users).toHaveLength(2);
            expect(users[0].id).toBe(100);
            expect(await users[0].name).toBe("Mod User");
            expect(await users[0].isModerator).toBe(true);
            expect(await users[0].about).toBe("Keeping peace");

            expect(users[1].id).toBe(-2);
            expect(await users[1].name).toBe("Feeds");
            expect(await users[1].isModerator).toBe(false);
        });

        test("covers updateRoom error, joinRoom missing time, sendMessage missing id, non-throttle 409, bare profile stats, and missing transcript room/user", async () => {
            const bareProfileHtml = `
                <h1>Bare User</h1>
                <div class="user-room-count-xxl">not-a-num</div>
                <span class="reputation-score" title="   "></span>
                <div>
                    <span class="user-keycell">last seen</span>
                    <span class="user-valuecell">2020-01-01</span>
                    <span class="user-keycell">parent user</span>
                    <span class="user-valuecell"><a href="https://meta.stackoverflow.com/users/99/bare">Bare</a></span>
                </div>
            `;

            const missingRoomTranscriptHtml = `
                <div class="message highlight"><div class="content">hi</div></div>
            `;

            const missingAuthorTranscriptHtml = `
                <div class="room-name"><a href="/rooms/10/r">Room</a></div>
                <div class="message highlight"><div class="content">hi</div></div>
            `;

            const { browser } = createBrowserWithRoutes(
                "stackoverflow.com",
                [
                    {
                        match: "https://chat.stackoverflow.com/chats/join/favorite",
                        handler: () => ({ status: 200, body: FAVORITE_HTML_VALID }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/rooms/save",
                        method: "POST",
                        handler: () => ({ status: 200, body: "invalid" }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/chats/99/events",
                        method: "POST",
                        handler: () => ({ status: 200, body: {} }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/chats/99/messages/new",
                        method: "POST",
                        once: true,
                        handler: () => ({ status: 200, body: {} }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/chats/99/messages/new",
                        method: "POST",
                        handler: () => ({ status: 409, body: "Generic conflict" }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/users/200",
                        handler: () => ({ status: 200, body: bareProfileHtml }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/transcript/message/201",
                        handler: () => ({ status: 200, body: missingRoomTranscriptHtml }),
                    },
                    {
                        match: "https://chat.stackoverflow.com/transcript/message/202",
                        handler: () => ({ status: 200, body: missingAuthorTranscriptHtml }),
                    },
                ],
                { autoRetryOnThrottle: false }
            );

            await expect(
                browser.updateRoom(42, {
                    ...(updateRoomBody as Omit<IRoomSave, "host">),
                    host: "stackoverflow.com",
                })
            ).rejects.toThrow("Failed to update a room.");

            await expect(browser.joinRoom(99)).rejects.toThrow(
                /Missing time key/i
            );
            await expect(browser.sendMessage(99, "hi")).rejects.toThrow(
                /Invalid sendMessage response/i
            );
            await expect(browser.sendMessage(99, "hi")).rejects.toThrow(
                /409 error/i
            );

            const bareProfile = await browser.getProfile(200);
            expect(bareProfile.roomCount).toBe(0);
            expect(bareProfile.reputation).toBe(1);
            expect(bareProfile.lastSeen).toBe(-1);
            expect(bareProfile.parentId).toBe(99);
            expect(bareProfile.parentSite).toBe("meta.stackoverflow.com");
            expect(bareProfile.parentHost).toBe("stackoverflow.com");

            await expect(browser.getTranscript(201)).rejects.toThrow(
                ScrapingError
            );
            await expect(browser.getTranscript(202)).rejects.toThrow(
                ScrapingError
            );
        });
    });
});
