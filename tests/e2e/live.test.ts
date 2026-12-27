import dotenv from "dotenv";
import Client from "../../src/Client";
import Room from "../../src/Room";

dotenv.config();

const { SE_EMAIL, SE_PASSWORD, TEST_ROOM_ID } = process.env;
const hasCreds = Boolean(SE_EMAIL && SE_PASSWORD && TEST_ROOM_ID);

const describeLive = hasCreds ? describe : describe.skip;

describeLive("Live Stack Exchange E2E", () => {
    let sharedCookie = "";
    let loggedInUserId = 0;

    beforeAll(async () => {
        const client = new Client("stackoverflow.com");
        sharedCookie = await client.login(SE_EMAIL!, SE_PASSWORD!);
        const me = await client.getMe();
        loggedInUserId = me.id;
    }, 15_000);

    afterAll(async () => {
        if (!sharedCookie) {
            return;
        }
        const client = new Client("stackoverflow.com");
        try {
            await client.loginCookie(sharedCookie);
            await client.logout();
        } catch {
            // Session may already have been logged out
        }
    }, 15_000);

    test(
        "authenticates a fresh client with the serialized cookie jar",
        async () => {
            const client = new Client("stackoverflow.com");
            await client.loginCookie(sharedCookie);

            const me = await client.getMe();
            expect(me.id).toBe(loggedInUserId);
            expect(client.loggedIn).toBe(true);
        },
        15_000
    );

    test(
        "joins, watches, and leaves the configured test room cleanly",
        async () => {
            const client = new Client("stackoverflow.com");
            await client.loginCookie(sharedCookie);

            const room = client.getRoom(Number(TEST_ROOM_ID));
            expect(await room.join()).toBe(true);

            try {
                const watched = await room.watch();
                expect(watched).toBeInstanceOf(Room);
                expect(room.isWatching).toBe(true);
            } finally {
                await room.leave();
            }
        },
        15_000
    );
});
