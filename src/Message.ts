import type { ITranscriptData } from "./Browser";
import type Client from "./Client";
import ChatExchangeError from "./Exceptions/ChatExchangeError";
import InvalidArgumentError from "./Exceptions/InvalidArgumentError";
import type Room from "./Room";
import type User from "./User";
import { decodeHtmlToText, lazy } from "./utils";

/**
 * Represents a message that was sent in a chatroom.
 */
class Message {
    #client: Client;
    #room?: Room;
    #transcriptData: Partial<ITranscriptData>;
    #scraped = false;
    #scrapePromise?: Promise<void>;

    /**
     * Creates an instance of Message.
     *
     * @param client The client associated with this message
     * @param id The ID of the message (undefined for non-message WebSocket events)
     * @param attrs Extra attributes already known for this message
     */
    constructor(
        client: Client,
        public id: number | undefined,
        attrs: Partial<ITranscriptData> = {}
    ) {
        this.#client = client;
        this.#transcriptData = { ...attrs };
    }

    /**
     * The room associated with this message.
     */
    get room(): Promise<Room> {
        return lazy<Room>(
            () => this.#room,
            () => this.#setRoom()
        );
    }

    /**
     * The room ID associated with this message.
     */
    get roomId(): Promise<number> {
        return lazy<number>(
            () => this.#transcriptData.roomId,
            () => this.#scrapeTranscript()
        );
    }

    /**
     * The raw HTML content of the message as rendered by the server.
     */
    get content(): Promise<string> {
        return lazy<string>(
            () => this.#transcriptData.content,
            () => this.#scrapeTranscript()
        );
    }

    /**
     * Decoded, trimmed plain-text representation of the message content.
     */
    get plainContent(): Promise<string> {
        return this.content.then((html) => decodeHtmlToText(html));
    }

    /**
     * The user associated with this message.
     */
    get user(): Promise<User> {
        return lazy<User>(
            () => this.#transcriptData.user,
            () => this.#scrapeTranscript()
        );
    }

    /**
     * The parent message ID if this message is a reply, or `undefined` otherwise.
     */
    get parentMessageId(): Promise<number | undefined> {
        return lazy<number>(
            () => this.#transcriptData.parentMessageId,
            async () => {
                if (!this.#scraped) {
                    await this.#scrapeTranscript();
                }
            },
            { allowUndefined: true }
        );
    }

    async #setRoom(): Promise<void> {
        const roomId = await this.roomId;
        this.#room = this.#client.getRoom(roomId);
    }

    async #scrapeTranscript(): Promise<void> {
        if (!this.id) {
            throw new ChatExchangeError("This is not a valid message.");
        }

        if (!this.#scrapePromise) {
            this.#scrapePromise = (async () => {
                this.#transcriptData = await this.#client.getTranscript(this);
                this.#scraped = true;
            })().finally(() => {
                this.#scrapePromise = undefined;
            });
        }

        return this.#scrapePromise;
    }

    /**
     * Sends a reply to this message, pinging the original author.
     *
     * @param message The message text to send
     * @throws {ChatExchangeError} If this message has no valid ID
     * @throws {InvalidArgumentError} If message is not a non-empty string or exceeds single-line length limit
     */
    public async reply(message: string): Promise<Message> {
        if (!this.id) {
            throw new ChatExchangeError(
                "This is not a valid message that can be replied to."
            );
        }

        if (typeof message !== "string") {
            throw new InvalidArgumentError("Message should be a string.");
        }

        if (message.trim().length === 0) {
            throw new InvalidArgumentError(
                "Unable to send message because it was empty."
            );
        }

        const room = await this.room;
        return room.sendMessage(`:${this.id} ${message}`);
    }

    /**
     * Fetches the parent message if this message is a reply, or `undefined` otherwise.
     */
    public async parent(): Promise<Message | undefined> {
        const parentId = await this.parentMessageId;
        if (parentId) {
            return new Message(this.#client, parentId);
        }
        return undefined;
    }
}

export default Message;
