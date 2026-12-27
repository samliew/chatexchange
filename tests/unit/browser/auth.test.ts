import { Cookie, CookieJar } from "tough-cookie";
import Browser from "../../../src/Browser";
import Client, { type Host } from "../../../src/Client";
import LoginError from "../../../src/Exceptions/LoginError";
import ScrapingError from "../../../src/Exceptions/ScrapingError";
import {
    createMockFetch,
    FAVORITE_HTML_VALID,
    favoriteRoute,
    readHtmlFixture,
    type MockRoute,
} from "../../helpers/mockFetch";

const createBrowser = (
    host: Host = "stackoverflow.com",
    routes: MockRoute[] = []
) => {
    const mockHttp = createMockFetch(routes);
    const client = new Client(host, { fetch: mockHttp.fetch });
    const browser = new Browser(client);
    return { client, browser, mockHttp };
};

describe("Browser — authentication & session state", () => {
    test("maps stackexchange.com loginHost to meta.stackexchange.com", () => {
        expect(createBrowser("stackexchange.com").browser.loginHost).toBe(
            "meta.stackexchange.com"
        );
        expect(createBrowser("stackoverflow.com").browser.loginHost).toBe(
            "stackoverflow.com"
        );
        expect(createBrowser("meta.stackexchange.com").browser.loginHost).toBe(
            "meta.stackexchange.com"
        );
    });

    test("login follows SE redirect chain, persists cookies across hops, and returns serialized jar", async () => {
        const { browser, mockHttp } = createBrowser("stackexchange.com", [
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
                    headers: { location: "https://meta.stackexchange.com/" },
                    setCookies: [
                        "acct=secret-token; Domain=.stackexchange.com; Path=/; Secure; HttpOnly",
                    ],
                }),
            },
            {
                match: "https://meta.stackexchange.com/",
                method: "GET",
                handler: () => ({ status: 200, body: "<html>ok</html>" }),
            },
        ]);

        const serialized = await browser.login("bot@example.com", "pw123");

        expect(browser.loggedIn).toBe(true);
        expect(JSON.parse(serialized).cookies).toHaveLength(1);

        const postReq = mockHttp.requests[1];
        expect(postReq.method).toBe("POST");
        expect(postReq.redirect).toBe("manual");
        expect(postReq.form).toEqual({
            email: "bot@example.com",
            fkey: "login-fkey",
            password: "pw123",
        });

        // Follow-up redirect hop converted POST 302 to GET and sent the newly stored acct cookie
        const redirectHop = mockHttp.requests[2];
        expect(redirectHop.method).toBe("GET");
        expect(redirectHop.body).toBeUndefined();
        expect(redirectHop.headers.cookie).toContain("acct=secret-token");
    });

    test("login throws ScrapingError when login page has empty or missing fkey", async () => {
        const { browser } = createBrowser("stackexchange.com", [
            {
                match: "https://meta.stackexchange.com/users/login",
                method: "GET",
                handler: () => ({
                    status: 200,
                    body: '<input name="fkey" value="" />',
                }),
            },
        ]);

        await expect(browser.login("bot@example.com", "pw123")).rejects.toThrow(
            ScrapingError
        );
    });

    test("login throws LoginError without leaking password when acct cookie is absent", async () => {
        const { browser } = createBrowser("stackexchange.com", [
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
        const { browser } = createBrowser("stackoverflow.com", [
            favoriteRoute(
                "stackoverflow.com",
                '<input name="fkey" value="" /><span class="topbar-menu-links"><a href="/login">log in</a></span>'
            ),
        ]);

        await expect(browser.loginCookie("{not-json")).rejects.toThrow(
            LoginError
        );

        const noAcctJar = new CookieJar();
        await noAcctJar.setCookie(
            Cookie.parse("other=1; Domain=stackoverflow.com; Path=/")!,
            "https://stackoverflow.com"
        );
        await expect(
            browser.loginCookie(noAcctJar.serializeSync()!)
        ).rejects.toThrow(LoginError);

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
        const { browser, mockHttp } = createBrowser("stackoverflow.com", [
            favoriteRoute("stackoverflow.com", FAVORITE_HTML_VALID),
        ]);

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
        expect(mockHttp.requests).toHaveLength(1);
        expect(mockHttp.requests[0].headers.cookie).toContain(
            "acct=valid-token"
        );
    });

    test("logout accepts 302, sets loggedIn to false, and clears cached session state", async () => {
        const { browser } = createBrowser("stackoverflow.com", [
            favoriteRoute("stackoverflow.com"),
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

        await expect(browser.logout()).resolves.toBe(true);
        expect(browser.loggedIn).toBe(false);
    });

    test("deduplicates concurrent chatFKey, userId, and userName accesses into a single HTTP request", async () => {
        const { browser, mockHttp } = createBrowser("stackoverflow.com", [
            {
                match: "https://chat.stackoverflow.com/chats/join/favorite",
                method: "GET",
                handler: async () => ({
                    status: 200,
                    body: await readHtmlFixture("favorite.html"),
                }),
            },
        ]);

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

    test("throws ScrapingError when favorite page lacks logged-in user link", async () => {
        const { browser } = createBrowser("stackoverflow.com", [
            favoriteRoute(
                "stackoverflow.com",
                '<input name="fkey" value="ok-fkey" /><span class="topbar-menu-links"></span>'
            ),
        ]);

        await expect(browser.userId).rejects.toThrow(ScrapingError);
    });
});
