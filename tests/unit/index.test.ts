import DefaultClient, {
    AllowedHosts,
    Browser,
    ChatEventType,
    ChatExchangeError,
    Client,
    DeleteMessageStatus,
    InternalError,
    InvalidArgumentError,
    isAllowedHost,
    LoginError,
    Message,
    Room,
    ScrapingError,
    User,
    WebsocketEvent,
} from "../../src";

describe("Package entrypoint exports", () => {
    test("exports Client as default and named export", () => {
        expect(DefaultClient).toBe(Client);
    });

    test("exports all public classes, enums, helpers, and error types", () => {
        expect(Browser).toBeDefined();
        expect(Room).toBeDefined();
        expect(Message).toBeDefined();
        expect(User).toBeDefined();
        expect(WebsocketEvent).toBeDefined();
        expect(ChatEventType.MESSAGE_POSTED).toBe(1);
        expect(DeleteMessageStatus.SUCCESS).toBe(0);
        expect(AllowedHosts).toEqual([
            "stackexchange.com",
            "meta.stackexchange.com",
            "stackoverflow.com",
        ]);
        expect(isAllowedHost("stackoverflow.com")).toBe(true);
        expect(ChatExchangeError).toBeDefined();
        expect(InternalError).toBeDefined();
        expect(InvalidArgumentError).toBeDefined();
        expect(LoginError).toBeDefined();
        expect(ScrapingError).toBeDefined();
    });
});
