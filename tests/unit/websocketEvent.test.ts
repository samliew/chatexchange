import Client from "../../src/Client";
import WebsocketEvent, {
    ChatEventType,
    type ChatEvent,
} from "../../src/WebsocketEvent";
import event1 from "../fixtures/events/1.json";
import event10 from "../fixtures/events/10.json";
import event15 from "../fixtures/events/15.json";
import event18 from "../fixtures/events/18.json";
import event2 from "../fixtures/events/2.json";
import event3 from "../fixtures/events/3.json";
import event4 from "../fixtures/events/4.json";
import event6 from "../fixtures/events/6.json";
import event8 from "../fixtures/events/8.json";

describe("WebsocketEvent", () => {
    const createClient = () => new Client("stackoverflow.com");

    test.each([
        ["MESSAGE_POSTED (1)", event1, ChatEventType.MESSAGE_POSTED],
        ["MESSAGE_EDITED (2)", event2, ChatEventType.MESSAGE_EDITED],
        ["USER_JOINED (3)", event3, ChatEventType.USER_JOINED],
        ["USER_LEFT (4)", event4, ChatEventType.USER_LEFT],
        ["STARS_CHANGED (6)", event6, ChatEventType.STARS_CHANGED],
        ["USER_MENTIONED (8)", event8, ChatEventType.USER_MENTIONED],
        ["MESSAGE_DELETED (10)", event10, ChatEventType.MESSAGE_DELETED],
        ["ACCESS_LEVEL_CHANGED (15)", event15, ChatEventType.ACCESS_LEVEL_CHANGED],
        ["MESSAGE_REPLIED (18)", event18, ChatEventType.MESSAGE_REPLIED],
    ])("parses real fixture %s accurately", async (_label, fixture, expectedType) => {
        const client = createClient();
        const getTranscriptSpy = jest.spyOn(client, "getTranscript");

        const raw = fixture as unknown as ChatEvent;
        const evt = new WebsocketEvent(client, raw);

        expect(evt.eventType).toBe(expectedType);
        expect(evt.timeStamp).toBe(raw.time_stamp);
        expect(evt.id).toBe(raw.message_id);
        expect(evt.userId).toBe(raw.user_id);
        expect(evt.userName).toBe(raw.user_name);
        expect(evt.targetUserId).toBe(raw.target_user_id);
        expect(await evt.roomId).toBe(raw.room_id);

        if (raw.content !== undefined) {
            expect(await evt.content).toBe(raw.content);
        }

        if (raw.parent_id !== undefined) {
            expect(await evt.parentMessageId).toBe(raw.parent_id);
        }

        if (raw.user_id !== undefined) {
            const user = await evt.user;
            expect(user.id).toBe(raw.user_id);
            if (raw.user_name) {
                expect(await user.name).toBe(raw.user_name);
            }
        }

        // Accessing pre-populated fields must not trigger unnecessary HTTP transcript scrapes
        expect(getTranscriptSpy).not.toHaveBeenCalled();
    });

    test("decodes HTML content cleanly via plainContent on STARS_CHANGED fixture", async () => {
        const client = createClient();
        const evt = new WebsocketEvent(client, event6 as unknown as ChatEvent);

        expect(evt.userId).toBeUndefined();
        expect(evt.userName).toBeUndefined();
        expect(await evt.content).toContain("<a href=");
        expect(await evt.plainContent).toBe(
            "[ SpotDetector ] Initializing nose, starting the hunt."
        );
    });
});
