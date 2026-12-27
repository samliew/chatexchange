import Client from "../../src/Client";
import User from "../../src/User";
import { createMockFetch, readHtmlFixture } from "../helpers/mockFetch";

describe("HTML scraping integration (real Stack Exchange snapshots)", () => {
    test("scrapes profile.html accurately", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://chat.stackoverflow.com/users/5",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("profile.html"),
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        const profile = await client.getProfile(5);

        expect(profile).toEqual({
            name: "FrankerZ",
            id: 5,
            isModerator: false,
            roomCount: 44,
            reputation: 15026,
            lastSeen: 14,
            lastMessage: 2940,
            messageCount: 8671,
            parentId: 4875631,
            parentHost: "stackoverflow.com",
            parentSite: "stackoverflow.com",
            about: "You're awesome!",
        });
    });

    test("scrapes profiles/spot.html accurately", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://chat.stackoverflow.com/users/10162108",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("profiles/spot.html"),
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        const profile = await client.getProfile(10162108);
        expect(profile.name).toBe("SpotDetector");
        expect(profile.roomCount).toBe(4);
        expect(profile.reputation).toBe(72);
        expect(profile.isModerator).toBe(false);
    });

    test("scrapes transcript.html returning raw HTML content and decoded plainContent", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://chat.stackoverflow.com/transcript/message/5",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("transcript.html"),
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        const transcript = await client.getTranscript(5);

        expect(transcript.id).toBe(5);
        expect(transcript.roomId).toBe(167908);
        expect(transcript.roomName).toBe("SOBotics Workshop");
        expect(transcript.edited).toBe(false);
        expect(transcript.parentMessageId).toBe(44430856);
        expect(transcript.user).toBeInstanceOf(User);
        expect(transcript.user.id).toBe(4875631);
        expect(await transcript.user.name).toBe("FrankerZ");
        expect(transcript.content).toContain("<code>");

        const msg = client.getMessage(5);
        expect(await msg.plainContent).toBe(
            "@JonClements Well, when you're working with JavaScript all day, it slowly destro҉ys your will to keep fighting. I'm starting to lose it"
        );
    });

    test("scrapes room_info.html usercards accurately", async () => {
        const mockHttp = createMockFetch([
            {
                match: /^https:\/\/chat\.stackoverflow\.com\/rooms\/info\/42\?/,
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("room_info.html"),
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        const users = await client.listUsers(42);
        expect(users).toHaveLength(7);
        expect(users[0].id).toBe(11407695);
        expect(await users[0].name).toBe("Oleg Valter is with Ukraine");
        expect(await users[0].isModerator).toBe(false);
        expect(await users[0].about).toBe("☕ and code");
    });
});
