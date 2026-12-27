import type { ITranscriptData } from "../../src/Browser";
import Client from "../../src/Client";
import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import InvalidArgumentError from "../../src/Exceptions/InvalidArgumentError";
import Message from "../../src/Message";
import Room from "../../src/Room";
import User from "../../src/User";
import { createDeferred } from "../helpers/deferred";

describe("Message", () => {
    const createClient = () => new Client("stackoverflow.com");

    test("uses pre-populated attributes without scraping transcript", async () => {
        const client = createClient();
        const getTranscriptSpy = jest.spyOn(client, "getTranscript");

        const message = new Message(client, 29, {
            roomId: 5,
            content: "Hello <b>world</b>",
        });

        expect(message.id).toBe(29);
        expect(await message.roomId).toBe(5);
        expect(await message.room).toBeInstanceOf(Room);
        expect((await message.room).id).toBe(5);
        expect(await message.content).toBe("Hello <b>world</b>");
        expect(await message.plainContent).toBe("Hello world");
        expect(getTranscriptSpy).not.toHaveBeenCalled();
    });

    test("lazily scrapes transcript and deduplicates concurrent property accesses", async () => {
        const client = createClient();
        const transcript: ITranscriptData = {
            id: 29,
            user: new User(client, 5, { name: "Tester" }),
            content: "Hello <code>code</code>",
            roomId: 10,
            roomName: "Test Room",
            edited: false,
            parentMessageId: 42,
        };

        const deferred = createDeferred<ITranscriptData>();
        const getTranscriptSpy = jest
            .spyOn(client, "getTranscript")
            .mockReturnValue(deferred.promise);

        const msg = new Message(client, 29);

        const pending = Promise.all([
            msg.content,
            msg.plainContent,
            msg.parentMessageId,
            msg.roomId,
            msg.user,
        ]);

        deferred.resolve(transcript);
        const [content, plain, parentId, roomId, user] = await pending;

        expect(content).toBe("Hello <code>code</code>");
        expect(plain).toBe("Hello code");
        expect(parentId).toBe(42);
        expect(roomId).toBe(10);
        expect(user.id).toBe(5);
        expect(getTranscriptSpy).toHaveBeenCalledTimes(1);
        expect(getTranscriptSpy).toHaveBeenCalledWith(msg);
    });

    test("parent() returns parent Message when parentMessageId is present", async () => {
        const client = createClient();
        const msg = new Message(client, 29, { parentMessageId: 42 });

        const parent = await msg.parent();
        expect(parent).toBeInstanceOf(Message);
        expect(parent?.id).toBe(42);
    });

    test("parent() and parentMessageId resolve to undefined (not throw) for non-reply messages", async () => {
        const client = createClient();
        const getTranscriptSpy = jest
            .spyOn(client, "getTranscript")
            .mockResolvedValue({
                id: 29,
                user: new User(client, 5),
                content: "Standalone message",
                roomId: 10,
                roomName: "Test Room",
                edited: false,
                parentMessageId: undefined,
            });

        const msg = new Message(client, 29);

        expect(await msg.parentMessageId).toBeUndefined();
        expect(await msg.parent()).toBeUndefined();
        // Second check must not trigger another scrape
        expect(getTranscriptSpy).toHaveBeenCalledTimes(1);
    });

    test("throws ChatExchangeError when scraping a message with undefined ID", async () => {
        const client = createClient();
        const msg = new Message(client, undefined);

        await expect(msg.content).rejects.toThrow(ChatExchangeError);
    });

    describe("reply", () => {
        test("prepends :id prefix and sends to the message's room", async () => {
            const client = createClient();
            const sendSpy = jest
                .spyOn(client, "send")
                .mockResolvedValue(new Message(client, 99, { roomId: 5 }));

            const msg = new Message(client, 29, { roomId: 5 });
            const replyMsg = await msg.reply("Testing");

            expect(sendSpy).toHaveBeenCalledWith(":29 Testing", expect.any(Room));
            expect(replyMsg.id).toBe(99);
        });

        test("throws ChatExchangeError when message has no ID", async () => {
            const client = createClient();
            const msg = new Message(client, undefined);

            await expect(msg.reply("Hi")).rejects.toThrow(ChatExchangeError);
        });

        test("throws InvalidArgumentError for empty, whitespace-only, or non-string replies", async () => {
            const client = createClient();
            const msg = new Message(client, 29, { roomId: 5 });

            await expect(msg.reply("")).rejects.toThrow(InvalidArgumentError);
            await expect(msg.reply("   \t  ")).rejects.toThrow(
                InvalidArgumentError
            );
            await expect(
                msg.reply(undefined as unknown as string)
            ).rejects.toThrow(InvalidArgumentError);
        });
    });
});
