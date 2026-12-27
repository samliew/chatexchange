import { validate } from "email-validator";
import type { SerializedCookieJar } from "tough-cookie";
import type WebSocket from "ws";
import Browser, {
    DeleteMessageStatus,
    type IProfileData,
    type IRoomSave,
    type ITranscriptData,
} from "./Browser";
import ChatExchangeError from "./Exceptions/ChatExchangeError";
import InvalidArgumentError from "./Exceptions/InvalidArgumentError";
import Message from "./Message";
import Room from "./Room";
import {
    resolveClientOptions,
    type ClientOptions,
    type ResolvedClientOptions,
} from "./types";
import User from "./User";
import { delay } from "./utils";
import WebsocketEvent, { type ChatEvent } from "./WebsocketEvent";

export type Host =
    | "stackexchange.com"
    | "meta.stackexchange.com"
    | "stackoverflow.com";

export const AllowedHosts: Host[] = [
    "stackexchange.com",
    "meta.stackexchange.com",
    "stackoverflow.com",
];

/**
 * Checks if a given host string is an allowed Stack Exchange chat {@link Host}.
 */
export const isAllowedHost = (host?: string): host is Host => {
    return AllowedHosts.some((h) => h === host);
};

interface RoomFramePayload {
    e?: ChatEvent[];
    t?: number;
}

/**
 * Represents the main chatexchange Client class.
 */
export class Client {
    public readonly options: ResolvedClientOptions;

    #browser: Browser;
    #rooms = new Map<number, Room>();
    #joinedRooms = new Set<number>();
    #users = new Map<number, User>();

    /**
     * Creates an instance of Client.
     *
     * @param host The host to connect to (`stackexchange.com`, `meta.stackexchange.com`, or `stackoverflow.com`)
     * @param options Optional client configuration (timeouts, WebSocket resilience, cache bounds, custom fetch)
     * @throws {InvalidArgumentError} If the host is invalid
     */
    constructor(public readonly host: Host, options: ClientOptions = {}) {
        if (!AllowedHosts.includes(host)) {
            throw new InvalidArgumentError(
                `Invalid host. Must be one of ${AllowedHosts.join(", ")}`
            );
        }

        this.options = resolveClientOptions(options);
        this.#browser = new Browser(this);
    }

    /**
     * Swaps out the internal {@link Browser} instance.
     */
    public set browser(browser: Browser) {
        this.#browser = browser;
    }

    /**
     * Returns the chat host root URL.
     */
    public get root(): string {
        const { host } = this;
        return `https://chat.${host}/`;
    }

    /**
     * Gets the current user's chat fkey.
     */
    public get fkey(): Promise<string> {
        return this.#browser.chatFKey;
    }

    /**
     * Gets user login status.
     */
    public get loggedIn(): boolean {
        return this.#browser.loggedIn;
    }

    /**
     * Fetches the current logged-in user.
     *
     * @throws {ChatExchangeError} If no user is currently logged in
     */
    public async getMe(): Promise<User> {
        if (!this.loggedIn) {
            throw new ChatExchangeError("Cannot get user, not logged in.");
        }

        const [id, name] = await Promise.all([
            this.#browser.userId,
            this.#browser.userName,
        ]);

        return this.getUser(id, name ? { name } : undefined);
    }

    public getMessage(id: number): Message {
        return new Message(this, id);
    }

    /**
     * Returns a shallow read-only snapshot of tracked rooms.
     */
    public getRooms(): ReadonlyMap<number, Room> {
        return new Map(this.#rooms);
    }

    public getRoomsAsArray(): Room[] {
        return [...this.#rooms.values()];
    }

    /**
     * Gets the chat profile of a given {@link User}.
     */
    public getProfile(user: number | User): Promise<IProfileData> {
        return this.#browser.getProfile(user);
    }

    /**
     * Attempts to create a new {@link Room}.
     */
    public async createRoom(config: Omit<IRoomSave, "host">): Promise<Room> {
        const { host } = this;
        const roomId = await this.#browser.createRoom({ ...config, host });
        return this.getRoom(roomId);
    }

    /**
     * Attempts to update an existing {@link Room}.
     */
    public async updateRoom(
        room: number | Room,
        config: Omit<IRoomSave, "host">
    ): Promise<Room> {
        const { host } = this;
        const roomId = typeof room === "number" ? room : room.id;
        const updatedRoomId = await this.#browser.updateRoom(roomId, {
            ...config,
            host,
        });
        return this.getRoom(updatedRoomId);
    }

    /**
     * Gets or registers a {@link Room} instance on the client.
     */
    public getRoom(room: number | Room): Room {
        const rooms = this.#rooms;
        const isId = typeof room === "number";
        const roomId = isId ? room : room.id;

        const existingRoom = rooms.get(roomId);
        if (existingRoom) {
            return existingRoom;
        }

        const newRoom = isId ? new Room(this, roomId) : room;
        rooms.set(roomId, newRoom);
        return newRoom;
    }

    /**
     * Gets transcript metadata for a given chat message.
     */
    public getTranscript(message: number | Message): Promise<ITranscriptData> {
        return this.#browser.getTranscript(message);
    }

    /**
     * Gets or caches a {@link User} instance with LRU eviction.
     */
    public getUser(
        id: number,
        existingData?: Omit<Partial<IProfileData>, "id">
    ): User {
        const cached = this.#users.get(id);
        if (cached) {
            // Refresh LRU order
            this.#users.delete(id);
            this.#users.set(id, cached);
            if (existingData) {
                cached.mergeProfileData(existingData);
            }
            return cached;
        }

        const user = new User(this, id, existingData);
        this.#users.set(id, user);

        const maxUsers = this.options.maxCachedUsers;
        if (Number.isFinite(maxUsers) && maxUsers >= 0) {
            while (this.#users.size > maxUsers) {
                const oldestKey = this.#users.keys().next().value;
                if (oldestKey === undefined) {
                    break;
                }
                this.#users.delete(oldestKey);
            }
        }

        return user;
    }

    /**
     * Lists users currently in a given room.
     */
    public async listUsers(room: number | Room): Promise<User[]> {
        return this.#browser.listUsers(room);
    }

    /**
     * Attempts to log in to the Stack Exchange network with email and password.
     *
     * @returns Serialized cookie jar string suitable for {@link Client.loginCookie}
     */
    public async login(email: string, password: string): Promise<string> {
        if (!email || !password) {
            throw new InvalidArgumentError("Email and password are required.");
        }

        if (!validate(email)) {
            throw new InvalidArgumentError("Invalid email");
        }

        return this.#browser.login(email, password);
    }

    /**
     * Attempts to log out from the Stack Exchange network and closes active room sockets on success.
     */
    public async logout(): Promise<boolean> {
        const browser = this.#browser;

        if (!browser.loggedIn) {
            return true;
        }

        const status = await browser.logout();
        if (status) {
            for (const room of this.#rooms.values()) {
                room.leaving = true;
                room.disconnectSocket();
                room.clearBlocks();
            }
            this.#rooms.clear();
            this.#joinedRooms.clear();
            this.#users.clear();
        }

        return status;
    }

    /**
     * Attempts to log in to Stack Exchange using a serialized cookie jar.
     */
    public async loginCookie(
        cookie: string | SerializedCookieJar
    ): Promise<void> {
        const isValidString = typeof cookie === "string" && cookie.trim() !== "";
        const isValidObject =
            typeof cookie === "object" && cookie !== null && !Array.isArray(cookie);

        if (!isValidString && !isValidObject) {
            throw new InvalidArgumentError("cookieString is required.");
        }

        return this.#browser.loginCookie(cookie);
    }

    /**
     * Joins a given room and marks it as joined for {@link Client.broadcast}.
     */
    public async joinRoom(room: number | Room): Promise<boolean> {
        const targetRoom = this.getRoom(room);
        targetRoom.leaving = false;
        const joined = await this.#browser.joinRoom(targetRoom);
        if (joined) {
            this.#joinedRooms.add(targetRoom.id);
        }
        return joined;
    }

    /**
     * Leaves a given room, closing its WebSocket and removing it from tracked rooms on success.
     */
    public async leaveRoom(room: number | Room): Promise<boolean> {
        const roomId = typeof room === "number" ? room : room.id;
        const trackedRoom = this.#rooms.get(roomId);
        const roomInstance =
            trackedRoom ?? (typeof room !== "number" ? room : undefined);

        if (roomInstance) {
            roomInstance.leaving = true;
            roomInstance.disconnectSocket();
            roomInstance.clearBlocks();
        }

        const status = await this.#browser.leaveRoom(roomInstance ?? roomId);
        if (status) {
            this.#rooms.delete(roomId);
            this.#joinedRooms.delete(roomId);
        }
        return status;
    }

    /**
     * Leaves all rooms on the current chat server and disconnects all tracked sockets.
     */
    public async leaveAll(): Promise<boolean> {
        for (const room of this.#rooms.values()) {
            room.leaving = true;
            room.disconnectSocket();
            room.clearBlocks();
        }

        const status = await this.#browser.leaveAllRooms();
        if (status) {
            this.#rooms.clear();
            this.#joinedRooms.clear();
        }
        return status;
    }

    /**
     * Broadcasts a message to all explicitly joined rooms, respecting Stack Exchange's
     * burst/throttle cadence without adding a trailing delay after the final room.
     */
    public async broadcast(message: string): Promise<Map<number, boolean>> {
        Room.validateMessage(message);

        const joinedIds = [...this.#joinedRooms];
        const statusMap: Map<number, boolean> = new Map();

        let sentCount = 0;
        for (let idx = 0; idx < joinedIds.length; idx++) {
            const roomId = joinedIds[idx];
            const room = this.#rooms.get(roomId);
            if (!room) {
                continue;
            }

            try {
                await room.sendMessage(message);
                statusMap.set(roomId, true);
                sentCount++;

                const isLast = idx === joinedIds.length - 1;
                // First two messages can burst; wait between subsequent sends
                // https://meta.stackexchange.com/a/167749/786798
                // https://meta.stackexchange.com/a/164900/786798
                if (!isLast && sentCount >= 2) {
                    await delay(1_500);
                }
            } catch {
                statusMap.set(roomId, false);
            }
        }

        return statusMap;
    }

    /**
     * Deletes a given message.
     */
    public async delete(
        message: number | Message
    ): Promise<DeleteMessageStatus> {
        const messageId = typeof message === "number" ? message : message.id;
        if (!messageId) {
            return DeleteMessageStatus.UNKNOWN;
        }

        return this.#browser.deleteMessage(messageId);
    }

    /**
     * Validates and sends a message to a given room.
     */
    public async send(message: string, room: number | Room): Promise<Message> {
        Room.validateMessage(message);
        const roomId = typeof room === "number" ? room : room.id;
        return this.#browser.sendMessage(roomId, message);
    }

    /**
     * Watches a given {@link Room} for WebSocket events with heartbeat monitoring,
     * safe JSON parsing, error forwarding, and exponential backoff reconnection.
     */
    public async watch(room: number | Room): Promise<WebSocket> {
        const watched = typeof room === "number" ? this.getRoom(room) : room;
        // Tear down any previously attached socket to prevent leaks/duplicate events
        if (watched.isWatching) {
            watched.disconnectSocket();
        }
        watched.leaving = false;

        return this.#connectRoomSocket(watched, 0);
    }

    async #connectRoomSocket(
        watched: Room,
        reconnectAttempt: number
    ): Promise<WebSocket> {
        const ws = await this.#browser.watchRoom(watched);

        // Guard against race: room.leave() was called while watchRoom() was in flight
        if (watched.leaving) {
            ws.on("error", () => {});
            ws.close();
            return ws;
        }

        let heartbeatInterval: NodeJS.Timeout | undefined;
        let heartbeatTimeout: NodeJS.Timeout | undefined;
        let reconnectTimer: NodeJS.Timeout | undefined;
        let tornDown = false;

        const clearTimers = () => {
            if (heartbeatInterval) {
                clearInterval(heartbeatInterval);
                heartbeatInterval = undefined;
            }
            if (heartbeatTimeout) {
                clearTimeout(heartbeatTimeout);
                heartbeatTimeout = undefined;
            }
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = undefined;
            }
        };

        const emitRoomError = (err: unknown) => {
            if (watched.listenerCount("error") > 0) {
                watched.emit("error", err);
            }
        };

        const teardown = () => {
            if (tornDown) {
                return;
            }
            tornDown = true;
            clearTimers();
            ws.removeListener("message", onMessage);
            ws.removeListener("error", onError);
            ws.removeListener("pong", onPong);
            // Closing a CONNECTING or resetting socket in ws can emit "error" on nextTick;
            // keep a no-op error listener attached until close completes.
            ws.on("error", () => {});
            if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
                ws.close();
            }
        };

        const onPong = () => {
            if (heartbeatTimeout) {
                clearTimeout(heartbeatTimeout);
                heartbeatTimeout = undefined;
            }
        };

        const { wsHeartbeatIntervalMs, wsHeartbeatTimeoutMs } = this.options;
        if (wsHeartbeatIntervalMs > 0 && Number.isFinite(wsHeartbeatIntervalMs)) {
            ws.on("pong", onPong);
            heartbeatInterval = setInterval(() => {
                if (ws.readyState !== ws.OPEN) {
                    return;
                }
                ws.ping();
                if (
                    wsHeartbeatTimeoutMs > 0 &&
                    Number.isFinite(wsHeartbeatTimeoutMs)
                ) {
                    if (heartbeatTimeout) {
                        clearTimeout(heartbeatTimeout);
                    }
                    heartbeatTimeout = setTimeout(() => {
                        ws.terminate();
                    }, wsHeartbeatTimeoutMs);
                    heartbeatTimeout.unref?.();
                }
            }, wsHeartbeatIntervalMs);
            heartbeatInterval.unref?.();
        }

        const onMessage = (rawMsg: WebSocket.RawData) => {
            let json: Record<string, RoomFramePayload | undefined>;
            try {
                json = JSON.parse(rawMsg.toString());
            } catch (err) {
                emitRoomError(
                    new ChatExchangeError(
                        `Failed to parse WebSocket message for room ${watched.id}.`,
                        { cause: err }
                    )
                );
                return;
            }

            const roomPayload = json[`r${watched.id}`];
            if (!roomPayload) {
                return;
            }

            if (typeof roomPayload.t === "number") {
                this.#browser.updateRoomTime(watched.id, roomPayload.t);
            }

            if (!Array.isArray(roomPayload.e)) {
                return;
            }

            for (const event of roomPayload.e) {
                const msg = new WebsocketEvent(this, event);

                const isIgnored = watched.isIgnored(msg.eventType);
                const isBlocked =
                    typeof msg.userId === "number" &&
                    watched.isBlocked(msg.userId);

                if (isIgnored || isBlocked) {
                    continue;
                }

                watched.emit("message", msg);
            }
        };

        const onError = (err: Error) => {
            emitRoomError(err);
        };

        const scheduleReconnect = (attempt: number) => {
            if (watched.leaving) {
                return;
            }

            const { wsReconnectBaseDelayMs, wsReconnectMaxDelayMs } =
                this.options;
            const exponential = Math.min(
                wsReconnectBaseDelayMs * Math.pow(2, attempt),
                wsReconnectMaxDelayMs
            );
            // Apply +-20% jitter to avoid thundering herds
            const jitterFactor = 0.8 + Math.random() * 0.4;
            const waitMs = Math.max(0, Math.round(exponential * jitterFactor));

            reconnectTimer = setTimeout(() => {
                reconnectTimer = undefined;
                if (watched.leaving) {
                    return;
                }

                this.#connectRoomSocket(watched, attempt + 1).catch((err) => {
                    emitRoomError(err);
                    scheduleReconnect(attempt + 1);
                });
            }, waitMs);
            reconnectTimer.unref?.();
        };

        const openedAt = Date.now();

        const onClose = () => {
            clearTimers();
            ws.removeAllListeners();

            if (watched.leaving) {
                watched.emit("close");
                return;
            }

            const stableDurationMs = Math.max(
                5_000,
                this.options.wsReconnectBaseDelayMs
            );
            const nextAttempt =
                Date.now() - openedAt >= stableDurationMs
                    ? 0
                    : reconnectAttempt;
            scheduleReconnect(nextAttempt);
        };

        ws.on("message", onMessage);
        ws.on("error", onError);
        ws.once("close", onClose);

        watched.attachSocket(ws, teardown);

        return ws;
    }
}

export default Client;
