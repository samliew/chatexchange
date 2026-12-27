import Client from "../../src/Client";
import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import LoginError from "../../src/Exceptions/LoginError";
import ScrapingError from "../../src/Exceptions/ScrapingError";
import { createMockFetch, readHtmlFixture } from "../helpers/mockFetch";

describe("Authentication integration", () => {
    test("logs in with credentials, fetches user info and fkey, logs in a second client via cookie, and logs out", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://stackoverflow.com/users/login",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("login.html"),
                }),
            },
            {
                match: "https://stackoverflow.com/users/login",
                method: "POST",
                handler: () => ({
                    status: 302,
                    headers: { location: "/" },
                    setCookies: [
                        "acct=t=abc&s=xyz; Domain=.stackoverflow.com; Path=/; Secure; HttpOnly",
                    ],
                }),
            },
            {
                match: "https://stackoverflow.com/",
                method: "GET",
                handler: () => ({ status: 200, body: "<html>home</html>" }),
            },
            {
                match: "https://chat.stackoverflow.com/chats/join/favorite",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("favorite.html"),
                }),
            },
            {
                match: "https://chat.stackoverflow.com/users/10162108",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("profiles/spot.html"),
                }),
            },
            {
                match: "https://stackoverflow.com/users/logout",
                method: "GET",
                handler: () => ({
                    status: 200,
                    body: '<input type="hidden" name="fkey" value="logout-fkey" />',
                }),
            },
            {
                match: "https://stackoverflow.com/users/logout",
                method: "POST",
                handler: () => ({ status: 302, headers: { location: "/" } }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        const cookieJarJson = await client.login(
            "test@test.com",
            "testpassword"
        );
        expect(client.loggedIn).toBe(true);

        const me = await client.getMe();
        expect(me.id).toBe(10162108);
        expect(await me.name).toBe("SpotDetector");
        expect(await client.fkey).toBe("abc3a168fb58f83bb158d796b2d21c79");

        // Second client authenticates with the serialized cookie jar
        const client2 = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });
        await client2.loginCookie(cookieJarJson);
        expect(client2.loggedIn).toBe(true);
        const me2 = await client2.getMe();
        expect(me2.id).toBe(10162108);
        expect(await me2.name).toBe("SpotDetector");

        // Logout clears session cleanly
        await expect(client.logout()).resolves.toBe(true);
        expect(client.loggedIn).toBe(false);
    });

    test("rejects with LoginError when credentials do not produce an acct cookie", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://stackoverflow.com/users/login",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("login.html"),
                }),
            },
            {
                match: "https://stackoverflow.com/users/login",
                method: "POST",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("login.html"),
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        await expect(
            client.login("test@test.com", "WrongP@ssw0rd")
        ).rejects.toThrow(LoginError);
        expect(client.loggedIn).toBe(false);
    });

    test("rejects with ScrapingError when login page has no fkey input", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://stackoverflow.com/users/login",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("login_nofkey.html"),
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        await expect(
            client.login("test@test.com", "P@ssw0rd")
        ).rejects.toThrow(ScrapingError);
    });

    test("rejects with ChatExchangeError when login server returns HTTP 500", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://stackoverflow.com/users/login",
                method: "GET",
                handler: () => ({
                    status: 500,
                    body: "Internal Server Error",
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });

        await expect(
            client.login("test@test.com", "P@ssw0rd")
        ).rejects.toThrow(ChatExchangeError);
    });
});
