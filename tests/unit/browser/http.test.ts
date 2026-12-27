import Browser from "../../../src/Browser";
import Client from "../../../src/Client";
import ChatExchangeError from "../../../src/Exceptions/ChatExchangeError";
import Message from "../../../src/Message";
import { createMockFetch, favoriteRoute } from "../../helpers/mockFetch";

describe("Browser — HTTP transport, redirects, retries & error handling", () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    test("automatically retries SE HTTP 409 throttle responses and succeeds", async () => {
        jest.useFakeTimers();

        const mockHttp = createMockFetch([
            favoriteRoute("stackoverflow.com"),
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
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
            autoRetryOnThrottle: true,
            maxThrottleRetries: 2,
        });
        const browser = new Browser(client);

        const sendPromise = browser.sendMessage(5, "Hello after throttle");
        await jest.advanceTimersByTimeAsync(2_200);
        const msg = await sendPromise;

        expect(msg).toBeInstanceOf(Message);
        expect(msg.id).toBe(555);
        expect(
            mockHttp.requests.filter((r) => r.url.endsWith("/messages/new"))
        ).toHaveLength(2);
    });

    test("throws ChatExchangeError on non-throttle HTTP 409 when autoRetryOnThrottle is disabled", async () => {
        const mockHttp = createMockFetch([
            favoriteRoute("stackoverflow.com"),
            {
                match: "https://chat.stackoverflow.com/chats/5/messages/new",
                method: "POST",
                handler: () => ({ status: 409, body: "Generic conflict" }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
            autoRetryOnThrottle: false,
        });
        const browser = new Browser(client);

        await expect(browser.sendMessage(5, "hi")).rejects.toThrow(/409 error/i);
    });

    test("wraps fetch network failures in ChatExchangeError", async () => {
        const failingFetch = jest
            .fn()
            .mockRejectedValue(new TypeError("fetch failed"));
        const client = new Client("stackoverflow.com", {
            fetch: failingFetch as unknown as typeof fetch,
        });
        const browser = new Browser(client);

        await expect(browser.getProfile(1)).rejects.toThrow(ChatExchangeError);
    });

    test("wraps mid-stream response.text() failures in ChatExchangeError", async () => {
        const brokenBodyFetch = jest.fn().mockResolvedValue({
            status: 200,
            headers: new Headers(),
            text: () => Promise.reject(new Error("socket hang up mid-body")),
        });
        const client = new Client("stackoverflow.com", {
            fetch: brokenBodyFetch as unknown as typeof fetch,
        });
        const browser = new Browser(client);

        await expect(browser.getProfile(1)).rejects.toThrow(
            /socket hang up mid-body/
        );
    });

    test("refuses to follow redirects to untrusted external hosts (protects cookies)", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://chat.stackoverflow.com/chats/join/favorite",
                method: "GET",
                handler: () => ({
                    status: 302,
                    headers: { location: "https://evil.example.com/steal" },
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });
        const browser = new Browser(client);

        await expect(browser.chatFKey).rejects.toThrow(
            /untrusted host: evil\.example\.com/
        );
        expect(mockHttp.requests).toHaveLength(1);
    });

    test("throws ChatExchangeError when redirect hops exceed MAX_REDIRECT_HOPS", async () => {
        const mockHttp = createMockFetch([
            {
                match: "https://chat.stackoverflow.com/chats/join/favorite",
                method: "GET",
                handler: () => ({
                    status: 302,
                    headers: {
                        location:
                            "https://chat.stackoverflow.com/chats/join/favorite",
                    },
                }),
            },
        ]);

        const client = new Client("stackoverflow.com", {
            fetch: mockHttp.fetch,
        });
        const browser = new Browser(client);

        await expect(browser.chatFKey).rejects.toThrow(
            /Exceeded maximum redirect hops/
        );
    });
});
