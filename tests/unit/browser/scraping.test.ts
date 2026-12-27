import Browser from "../../../src/Browser";
import Client, { type Host } from "../../../src/Client";
import ChatExchangeError from "../../../src/Exceptions/ChatExchangeError";
import ScrapingError from "../../../src/Exceptions/ScrapingError";
import { createMockFetch, type MockRoute } from "../../helpers/mockFetch";

const createBrowser = (
    host: Host = "stackoverflow.com",
    routes: MockRoute[] = []
) => {
    const mockHttp = createMockFetch(routes);
    const client = new Client(host, { fetch: mockHttp.fetch });
    const browser = new Browser(client);
    return { client, browser, mockHttp };
};

describe("Browser — HTML scraping edge cases", () => {
    describe("getProfile", () => {
        test("parses moderator flag, comma-formatted numbers, multi-space about, and non-SO parentSite", async () => {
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

            const { browser } = createBrowser("stackexchange.com", [
                {
                    match: "https://chat.stackexchange.com/users/10",
                    handler: () => ({ status: 200, body: modHtml }),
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
        });

        test("handles bare stat cells, invalid counts/dates, and meta.stackoverflow.com parentHost", async () => {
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

            const { browser } = createBrowser("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/users/200",
                    handler: () => ({ status: 200, body: bareProfileHtml }),
                },
                {
                    match: "https://chat.stackoverflow.com/users/201",
                    handler: () => ({ status: 200, body: "<h1>Empty</h1>" }),
                },
                {
                    match: "https://chat.stackoverflow.com/users/404",
                    handler: () => ({ status: 404, body: "Not found" }),
                },
            ]);

            const bare = await browser.getProfile(200);
            expect(bare.roomCount).toBe(0);
            expect(bare.reputation).toBe(1);
            expect(bare.lastSeen).toBe(-1);
            expect(bare.parentId).toBe(99);
            expect(bare.parentSite).toBe("meta.stackoverflow.com");
            expect(bare.parentHost).toBe("stackoverflow.com");

            const empty = await browser.getProfile(201);
            expect(empty.reputation).toBe(1);
            expect(empty.about).toBe("");
            expect(empty.parentId).toBeUndefined();

            await expect(browser.getProfile(404)).rejects.toThrow(ScrapingError);
        });
    });

    describe("getTranscript", () => {
        test("supports monologue fallback with negative user ID and edited flag", async () => {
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

            const { browser } = createBrowser("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/transcript/message/77",
                    handler: () => ({ status: 200, body: fallbackHtml }),
                },
            ]);

            const transcript = await browser.getTranscript(77);
            expect(transcript.id).toBe(77);
            expect(transcript.roomId).toBe(100);
            expect(transcript.roomName).toBe("Test Room");
            expect(transcript.user.id).toBe(-2);
            expect(transcript.edited).toBe(true);
            expect(transcript.content).toBe("Feed <b>item</b>");
            expect(transcript.parentMessageId).toBeUndefined();
        });

        test("throws on invalid ID, 404, missing highlight, missing room, and missing author", async () => {
            const { browser } = createBrowser("stackoverflow.com", [
                {
                    match: "https://chat.stackoverflow.com/transcript/message/404",
                    handler: () => ({ status: 404, body: "Not found" }),
                },
                {
                    match: "https://chat.stackoverflow.com/transcript/message/500",
                    handler: () => ({
                        status: 200,
                        body: "<div>no highlight</div>",
                    }),
                },
                {
                    match: "https://chat.stackoverflow.com/transcript/message/501",
                    handler: () => ({
                        status: 200,
                        body: '<div class="message highlight"><div class="content">hi</div></div>',
                    }),
                },
                {
                    match: "https://chat.stackoverflow.com/transcript/message/502",
                    handler: () => ({
                        status: 200,
                        body: '<div class="room-name"><a href="/rooms/10/r">Room</a></div><div class="message highlight"><div class="content">hi</div></div>',
                    }),
                },
            ]);

            await expect(browser.getTranscript(0)).rejects.toThrow(
                ChatExchangeError
            );
            await expect(browser.getTranscript(1.5)).rejects.toThrow(
                ChatExchangeError
            );
            await expect(browser.getTranscript(404)).rejects.toThrow(
                ScrapingError
            );
            await expect(browser.getTranscript(500)).rejects.toThrow(
                ScrapingError
            );
            await expect(browser.getTranscript(501)).rejects.toThrow(
                ScrapingError
            );
            await expect(browser.getTranscript(502)).rejects.toThrow(
                ScrapingError
            );
        });
    });

    describe("listUsers", () => {
        test("sends tab=general, handles negative IDs, avoids false-positive mod detection on ♦ inside name, and skips malformed cards", async () => {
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
                        <div class="user-header" title="Diamond♦Lover">
                            <a href="/users/101/diamond-lover">Diamond♦Lover</a>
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

            const { browser, mockHttp } = createBrowser("stackoverflow.com", [
                {
                    match: /^https:\/\/chat\.stackoverflow\.com\/rooms\/info\/42\?/,
                    handler: () => ({ status: 200, body: roomHtml }),
                },
            ]);

            const users = await browser.listUsers(42);

            expect(mockHttp.requests[0].url).toContain("tab=general");
            expect(mockHttp.requests[0].url).not.toContain("tag=general");
            expect(users).toHaveLength(3);

            expect(users[0].id).toBe(100);
            expect(await users[0].name).toBe("Mod User");
            expect(await users[0].isModerator).toBe(true);
            expect(await users[0].about).toBe("Keeping peace");

            // Non-mod user with ♦ in the middle of their username must NOT be flagged as moderator
            expect(users[1].id).toBe(101);
            expect(await users[1].name).toBe("Diamond♦Lover");
            expect(await users[1].isModerator).toBe(false);

            expect(users[2].id).toBe(-2);
            expect(await users[2].name).toBe("Feeds");
            expect(await users[2].isModerator).toBe(false);
        });
    });
});
