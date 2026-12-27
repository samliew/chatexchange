import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import InternalError from "../../src/Exceptions/InternalError";
import InvalidArgumentError from "../../src/Exceptions/InvalidArgumentError";
import LoginError from "../../src/Exceptions/LoginError";
import ScrapingError from "../../src/Exceptions/ScrapingError";

describe("ChatExchange Errors", () => {
    test("all custom errors preserve instanceof hierarchy and set Error.name", () => {
        const errors = [
            [new ChatExchangeError("base"), "ChatExchangeError"],
            [new InternalError("internal"), "InternalError"],
            [new InvalidArgumentError("invalid"), "InvalidArgumentError"],
            [new LoginError("login"), "LoginError"],
            [new ScrapingError("scrape", "<html/>"), "ScrapingError"],
        ] as const;

        for (const [err, expectedName] of errors) {
            expect(err).toBeInstanceOf(Error);
            expect(err).toBeInstanceOf(ChatExchangeError);
            expect(err.name).toBe(expectedName);
        }
    });

    describe("ScrapingError", () => {
        test("stores message, html, and optional selector accurately", () => {
            const expectedMessage = "missing element";
            const expectedHtml = "<html><body></body></html>";
            const expectedSelector = ".non-existent";

            const err = new ScrapingError(
                expectedMessage,
                expectedHtml,
                expectedSelector
            );

            expect(err.message).toBe(expectedMessage);
            expect(err.html).toBe(expectedHtml);
            expect(err.selector).toBe(expectedSelector);
        });
    });

    describe("LoginError", () => {
        test("records non-sensitive email and never attaches secret credentials", () => {
            const err = new LoginError("Auth failed", {
                email: "bot@example.com",
            });

            expect(err.message).toBe("Auth failed");
            expect(err.email).toBe("bot@example.com");
            expect("password" in err).toBe(false);
            expect("cookie" in err).toBe(false);
            expect(JSON.stringify(err)).not.toContain("password");
            expect(JSON.stringify(err)).not.toContain("cookie");
        });

        test("works without info argument", () => {
            const err = new LoginError("Auth failed");
            expect(err.email).toBeUndefined();
        });
    });
});
