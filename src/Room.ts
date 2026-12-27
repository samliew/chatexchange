import { EventEmitter } from "events";
import WebSocket from "ws";
import { DeleteMessageStatus, type IRoomSave } from "./Browser";
import type Client from "./Client";
import InvalidArgumentError from "./Exceptions/InvalidArgumentError";
import type Message from "./Message";
import type User from "./User";
import { ChatEventType } from "./WebsocketEvent";

const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Represents a Stack Exchange chatroom.
 */
class Room extends EventEmitter {
    #client: Client;

    #socket?: WebSocket;
    #socketTeardown?: () => void;
    #watchPromise?: Promise<Room>;
    #ignored: Set<ChatEventType> = new Set();
    #blocked: Map<number, NodeJS.Timeout | null> = new Map();

    public leaving = false;

    /**
     * Validates a chat message string according to Stack Exchange rules:
     * - Must be a string
     * - Cannot be empty or whitespace-only
     * - Single-line messages cannot exceed 500 characters (multi-line messages may)
     */
    public static validateMessage(message: string): void {
        if (typeof message !== "string") {
            throw new InvalidArgumentError("Message should be a string.");
        }
        if (message.trim().length === 0) {
            throw new InvalidArgumentError(
                "Unable to send message because it was empty."
            );
        }
        if (!message.includes("\n") && message.length > 500) {
            throw new InvalidArgumentError(
                "Unable to send message because it was longer than 500 characters."
            );
        }
    }

    /**
     * Creates an instance of Room.
     *
     * @param client The Client instance
     * @param id The ID of the room
     */
    constructor(client: Client, public id: number) {
        super();
        this.#client = client;
    }

    /**
     * Returns the room's transcript URL.
     */
    get transcriptURL(): string {
        const { host } = this.#client;
        const { id } = this;
        return `https://chat.${host}/transcript/${id}`;
    }

    /**
     * Returns whether this room currently has an active WebSocket connection.
     */
    get isWatching(): boolean {
        return (
            this.#socket !== undefined &&
            (this.#socket.readyState === WebSocket.CONNECTING ||
                this.#socket.readyState === WebSocket.OPEN)
        );
    }

    /**
     * Attaches a managed WebSocket and its teardown callback (used internally by Client).
     * Tears down any previously attached socket to prevent leaks.
     *
     * @internal
     */
    public attachSocket(socket: WebSocket, teardown: () => void): void {
        if (this.#socketTeardown && this.#socket !== socket) {
            this.#socketTeardown();
        }
        this.#socket = socket;
        this.#socketTeardown = teardown;
    }

    /**
     * Disconnects any active WebSocket and cancels pending reconnect/heartbeat timers.
     *
     * @internal
     */
    public disconnectSocket(): void {
        const teardown = this.#socketTeardown;
        this.#socketTeardown = undefined;
        const socket = this.#socket;
        this.#socket = undefined;

        if (teardown) {
            teardown();
        } else if (socket) {
            socket.on("error", () => {});
            socket.close();
        }
    }

    /**
     * Clears all active user blocks and cancels their pending unblock timers.
     */
    public clearBlocks(): void {
        for (const timer of this.#blocked.values()) {
            if (timer) {
                clearTimeout(timer);
            }
        }
        this.#blocked.clear();
    }

    /**
     * Attempts to update this room's metadata.
     * Throws on failure.
     */
    public async update(config: Omit<IRoomSave, "host">): Promise<boolean> {
        await this.#client.updateRoom(this, config);
        return true;
    }

    /**
     * Blocks a user from emitting events in this room for `howLong` seconds (or forever).
     * Calling `block` again for the same user replaces any previous timer.
     *
     * @param user User or user ID to block
     * @param howLong Duration in seconds (default: `Infinity`)
     */
    public block(user: number | User, howLong = Infinity): void {
        if (typeof howLong !== "number" || Number.isNaN(howLong) || howLong < 0) {
            throw new InvalidArgumentError(
                "Block duration must be a non-negative number."
            );
        }

        const uid = typeof user === "number" ? user : user.id;

        const existingTimer = this.#blocked.get(uid);
        if (existingTimer) {
            clearTimeout(existingTimer);
        }

        if (howLong === 0) {
            this.#blocked.delete(uid);
            return;
        }

        if (howLong === Infinity) {
            this.#blocked.set(uid, null);
            return;
        }

        const scheduleUnblock = (remainingMs: number) => {
            const stepMs = Math.min(remainingMs, MAX_TIMEOUT_MS);
            const timer = setTimeout(() => {
                const nextRemaining = remainingMs - stepMs;
                if (nextRemaining > 0) {
                    scheduleUnblock(nextRemaining);
                } else {
                    this.unblock(uid);
                }
            }, stepMs);
            timer.unref?.();
            this.#blocked.set(uid, timer);
        };

        scheduleUnblock(howLong * 1_000);
    }

    /**
     * Unblocks one or more users and cancels any pending unblock timers.
     */
    public unblock(...users: (number | User)[]): void {
        users.forEach((u) => {
            const uid = typeof u === "number" ? u : u.id;
            const timer = this.#blocked.get(uid);
            if (timer) {
                clearTimeout(timer);
            }
            this.#blocked.delete(uid);
        });
    }

    /**
     * Checks if a user is currently blocked in this room.
     */
    public isBlocked(user: number | User): boolean {
        const uid = typeof user === "number" ? user : user.id;
        return this.#blocked.has(uid);
    }

    /**
     * Adds one or more chat event types to the ignore list.
     */
    public ignore(...eventType: ChatEventType[]): void {
        eventType.forEach((type) => {
            this.#ignored.add(type);
        });
    }

    /**
     * Removes one or more event types from the ignore list.
     */
    public unignore(...eventType: ChatEventType[]): void {
        eventType.forEach((type) => {
            this.#ignored.delete(type);
        });
    }

    /**
     * Checks if an event type is currently ignored.
     */
    public isIgnored(eventType: ChatEventType): boolean {
        return this.#ignored.has(eventType);
    }

    /**
     * Exclusively subscribes to the specified event types, replacing any previous ignore rules.
     */
    public only(...eventType: ChatEventType[]): void {
        const allow = new Set(eventType);
        this.#ignored.clear();

        const numericEventTypes = Object.values(ChatEventType).filter(
            (v): v is ChatEventType => typeof v === "number"
        );

        const toIgnore = numericEventTypes.filter((v) => !allow.has(v));
        this.ignore(...toIgnore);
    }

    /**
     * Joins this chatroom.
     */
    public join(): Promise<boolean> {
        this.leaving = false;
        return this.#client.joinRoom(this);
    }

    /**
     * Leaves this chatroom, closes its WebSocket connection, and clears block timers.
     */
    public leave(): Promise<boolean> {
        this.leaving = true;
        this.disconnectSocket();
        this.clearBlocks();
        return this.#client.leaveRoom(this);
    }

    /**
     * Connects to the chatroom WebSocket and watches for new events.
     * Idempotent: returns `this` immediately if already watching.
     */
    public async watch(): Promise<Room> {
        if (this.isWatching) {
            return this;
        }

        if (this.#watchPromise) {
            return this.#watchPromise;
        }

        this.leaving = false;
        this.#watchPromise = (async () => {
            await this.#client.watch(this);
            return this;
        })().finally(() => {
            this.#watchPromise = undefined;
        });

        return this.#watchPromise;
    }

    /**
     * Deletes a given message.
     */
    public async delete(
        message: number | Message
    ): Promise<DeleteMessageStatus> {
        return this.#client.delete(message);
    }

    /**
     * Returns a list of users currently in the room.
     */
    public async listUsers(): Promise<User[]> {
        return this.#client.listUsers(this);
    }

    /**
     * Sends a message to this room.
     *
     * @throws {InvalidArgumentError} If message is empty/whitespace, non-string, or single-line > 500 chars.
     */
    public async sendMessage(message: string): Promise<Message> {
        Room.validateMessage(message);
        return this.#client.send(message, this);
    }
}

export default Room;
