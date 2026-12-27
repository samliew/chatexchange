import * as cheerio from "cheerio";
import { Cookie, CookieJar, type SerializedCookieJar } from "tough-cookie";
import { URL, URLSearchParams } from "url";
import WebSocket from "ws";
import Client, { isAllowedHost, type Host } from "./Client";
import ChatExchangeError from "./Exceptions/ChatExchangeError";
import InvalidArgumentError from "./Exceptions/InvalidArgumentError";
import LoginError from "./Exceptions/LoginError";
import ScrapingError from "./Exceptions/ScrapingError";
import Message from "./Message";
import type Room from "./Room";
import type { ResolvedClientOptions } from "./types";
import User from "./User";
import { delay, lazy, parseAgoString, parseThrottleDelay } from "./utils";
import type { ChatEventsResponse } from "./WebsocketEvent";

export interface IProfileData {
    id: number;
    name: string;
    about: string;
    isModerator: boolean;
    roomCount: number;
    messageCount: number;
    reputation: number;
    lastSeen: number;
    lastMessage: number;
    parentId?: number;
    parentHost?: Host;
    parentSite?: string;
}

export interface ITranscriptData {
    id: number;
    user: User;
    content: string;
    roomId: number;
    roomName: string;
    edited: boolean;
    parentMessageId?: number;
}

export interface IRoomSave {
    defaultAccess?: "read-only" | "read-write";
    description: string;
    host: Host;
    name: string;
    tags?: string[];
}

type ContentType = "json" | "text";

export enum DeleteMessageStatus {
    SUCCESS = 0,
    TOO_OLD = 1,
    DELETED = 2,
    UNKNOWN = 4,
}

const DELETE_STATUS_MAP = new Map<string, DeleteMessageStatus>([
    ["ok", DeleteMessageStatus.SUCCESS],
    ["It is too late to delete this message", DeleteMessageStatus.TOO_OLD],
    ["This message has already been deleted.", DeleteMessageStatus.DELETED],
]);

interface RequestOptions {
    /** HTTP method (defaults to "GET") */
    method?: string;
    /** Form body fields for non-GET requests */
    data?: Record<string, unknown>;
    /** HTTP error status codes (>= 400) to not throw on */
    mutedStatusCodes?: number[];
    /** Query string parameters */
    params?: Record<string, string | number | boolean>;
    /** Expected response body format (JSON or plain text) */
    type?: ContentType;
    /** Optional cookie jar override (used for atomic login verification) */
    cookieJar?: CookieJar;
    /** Whether to follow allowlisted SE redirects manually while preserving cookies (default: false) */
    followRedirects?: boolean;
}

interface HttpResponse<T> {
    statusCode: number;
    headers: Headers;
    body: T;
}

const MAX_REDIRECT_HOPS = 5;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

const isTrustedRedirectHost = (hostname: string): boolean => {
    const lower = hostname.toLowerCase();
    return (
        lower === "stackexchange.com" ||
        lower.endsWith(".stackexchange.com") ||
        lower === "stackoverflow.com" ||
        lower.endsWith(".stackoverflow.com") ||
        lower === "stackauth.com" ||
        lower.endsWith(".stackauth.com")
    );
};

const assertPositiveInt = (value: number, label: string): number => {
    if (!Number.isInteger(value) || value <= 0) {
        throw new InvalidArgumentError(
            `${label} must be a positive integer.`
        );
    }
    return value;
};

const assertInt = (value: number, label: string): number => {
    if (!Number.isInteger(value)) {
        throw new InvalidArgumentError(`${label} must be an integer.`);
    }
    return value;
};

const parseFormattedNumber = (raw: string | undefined, fallback = 0): number => {
    if (!raw) {
        return fallback;
    }

    const cleaned = raw.replace(/,/g, "").trim();
    if (!cleaned) {
        return fallback;
    }

    const parsed = Number(cleaned);
    return Number.isNaN(parsed) ? fallback : parsed;
};

const resolveParentHost = (parentSite?: string): Host | undefined => {
    if (!parentSite) {
        return undefined;
    }

    if (isAllowedHost(parentSite)) {
        return parentSite;
    }

    if (parentSite.endsWith(".stackoverflow.com")) {
        return "stackoverflow.com";
    }

    return "stackexchange.com";
};

/**
 * Used internally by {@link Client} to provide the low-level
 * HTTP, scraping, and WebSocket interaction with Stack Exchange servers.
 */
export class Browser {
    public loggedIn = false;

    #client: Client;
    #options: ResolvedClientOptions;
    #cookieJar: CookieJar;
    #fkey?: string;
    #userId?: number;
    #userName?: string;
    #authUpdatePromise?: Promise<void>;

    /**
     * Internal `<roomId, time>` map needed for `watchRoom`.
     */
    #times: Map<number, number> = new Map();

    constructor(client: Client) {
        this.#client = client;
        this.#options = client.options;
        this.#cookieJar = new CookieJar();
        client.browser = this;
    }

    /**
     * Getter for login host domain name.
     */
    public get loginHost(): Host {
        const { host } = this.#client;
        return host === "stackexchange.com" ? "meta.stackexchange.com" : host;
    }

    /**
     * Proxy getter for the chat host URL.
     */
    public get root(): string {
        return this.#client.root;
    }

    /**
     * The chat key for use with `ws-auth` and other authenticated endpoints.
     */
    public get chatFKey(): Promise<string> {
        return lazy<string>(
            () => this.#fkey,
            () => this.#updateChatFKeyAndUser()
        );
    }

    /**
     * The user ID of the logged-in user.
     */
    public get userId(): Promise<number> {
        return lazy<number>(
            () => this.#userId,
            () => this.#updateChatFKeyAndUser()
        );
    }

    /**
     * The display name of the logged-in user.
     */
    public get userName(): Promise<string> {
        return lazy<string>(
            () => this.#userName,
            () => this.#updateChatFKeyAndUser()
        );
    }

    /**
     * Updates the cached last-event timestamp for a room (used on WebSocket reconnects).
     */
    public updateRoomTime(roomId: number, time: number): void {
        if (Number.isFinite(time) && time > 0) {
            this.#times.set(roomId, time);
        }
    }

    /**
     * Attempts to log in to Stack Exchange using a serialized cookie jar
     * previously returned by {@link Browser.login}.
     *
     * Verifies both the presence of an `acct` cookie and an authenticated chat
     * session via `chats/join/favorite`, committing state atomically only on success.
     */
    public async loginCookie(
        cookie: string | SerializedCookieJar
    ): Promise<void> {
        let candidateJar: CookieJar;
        try {
            candidateJar = CookieJar.deserializeSync(cookie);
        } catch (err) {
            throw new LoginError(
                `Invalid cookie jar format: ${err instanceof Error ? err.message : String(err)}`
            );
        }

        const acctCookie = await this.#findCookieInJar(candidateJar, "acct");
        if (!acctCookie) {
            throw new LoginError(
                "Login with cookie jar failed: missing acct cookie."
            );
        }

        const [, $] = await this.#get$("chats/join/favorite", {
            cookieJar: candidateJar,
            followRedirects: true,
        });

        let fkey: string;
        let user: { id: number; name: string };
        try {
            fkey = this.#extractFKey($);
            user = this.#extractUser($);
        } catch {
            throw new LoginError(
                "Login with cookie jar could not be verified, try credential login instead."
            );
        }

        this.#cookieJar = candidateJar;
        this.#fkey = fkey;
        this.#userId = user.id;
        this.#userName = user.name;
        this.#times.clear();
        this.loggedIn = true;
    }

    /**
     * Attempts to log in to Stack Exchange using the provided email and password.
     * Returns a serialized cookie jar string suitable for {@link Browser.loginCookie}.
     */
    public async login(email: string, password: string): Promise<string> {
        const { loginHost } = this;
        const loginUrl = `https://${loginHost}/users/login`;
        const candidateJar = new CookieJar();

        const fkey = await this.#scrapeFkey("users/login", candidateJar);

        await this.#post<string>(loginUrl, {
            data: { email, fkey, password },
            type: "text",
            cookieJar: candidateJar,
            followRedirects: true,
        });

        const acctCookie = await this.#findCookieInJar(candidateJar, "acct");
        if (!acctCookie) {
            throw new LoginError(
                "Failed to get acct cookie from Stack Exchange OpenID, check creds provided for accuracy.",
                { email }
            );
        }

        this.#cookieJar = candidateJar;
        this.#fkey = undefined;
        this.#userId = undefined;
        this.#userName = undefined;
        this.#times.clear();
        this.loggedIn = true;

        return JSON.stringify(this.#cookieJar.serializeSync());
    }

    /**
     * Attempts to log out from the Stack Exchange network and clears session state on success.
     */
    public async logout(): Promise<boolean> {
        const { loginHost } = this;
        const logoutUrl = `https://${loginHost}/users/logout`;

        const fkey = await this.#scrapeFkey("users/logout", this.#cookieJar);

        const res = await this.#post<string>(logoutUrl, {
            data: { fkey },
            type: "text",
            followRedirects: false,
        });

        const isSuccess = res.statusCode === 200 || res.statusCode === 302;
        if (isSuccess) {
            this.loggedIn = false;
            this.#fkey = undefined;
            this.#userId = undefined;
            this.#userName = undefined;
            this.#times.clear();
            this.#cookieJar = new CookieJar();
        }

        return isSuccess;
    }

    /**
     * Attempts to create a {@link Room}.
     */
    public async createRoom(config: IRoomSave): Promise<number> {
        const {
            name,
            description,
            host,
            tags = [],
            defaultAccess = "read-write",
        } = config;

        const res = await this.#postKeyed<string>("rooms/save", {
            data: {
                name,
                description,
                host: `chat.${host}`,
                defaultAccess,
                noDupeCheck: true,
                tags: tags.join(" "),
            },
            type: "text",
            followRedirects: false,
        });

        const location = res.headers.get("location");
        // SE redirects (302) to the newly created room info page on success
        if (res.statusCode !== 302 || !location) {
            throw new ChatExchangeError("Failed to create a room.");
        }

        const [, roomId] = /rooms\/info\/(\d+)/.exec(location) || [];
        const numericRoomId = Number(roomId);
        if (!numericRoomId) {
            throw new ChatExchangeError("Failed to get created room id.");
        }

        return numericRoomId;
    }

    /**
     * Attempts to update an existing {@link Room}.
     */
    public async updateRoom(
        roomId: number,
        config: IRoomSave
    ): Promise<number> {
        assertPositiveInt(roomId, "Room ID");

        const {
            name,
            description,
            host,
            tags = [],
            defaultAccess = "read-write",
        } = config;

        const res = await this.#postKeyed<string>("rooms/save", {
            data: {
                roomId,
                name,
                description,
                host: `chat.${host}`,
                defaultAccess,
                noDupeCheck: true,
                tags: tags.join(" "),
            },
            type: "text",
            followRedirects: false,
        });

        const location = res.headers.get("location");
        if (res.statusCode !== 302 || !location) {
            throw new ChatExchangeError("Failed to update a room.");
        }

        return roomId;
    }

    /**
     * Joins a given room and records its initial event timestamp.
     */
    public async joinRoom(room: number | Room): Promise<boolean> {
        const id = assertPositiveInt(
            typeof room === "number" ? room : room.id,
            "Room ID"
        );

        const { body, statusCode } = await this.#postKeyed<ChatEventsResponse>(
            `chats/${id}/events`,
            {
                data: {
                    mode: "Messages",
                    msgCount: 100,
                    since: 0,
                },
                type: "json",
            }
        );

        if (typeof body?.time !== "number") {
            throw new ChatExchangeError(
                `Missing time key in joinRoom response for room ${id}.`
            );
        }

        this.#times.set(id, body.time);
        return statusCode === 200;
    }

    /**
     * Leaves a given room.
     */
    public async leaveRoom(room: number | Room): Promise<boolean> {
        const id = assertPositiveInt(
            typeof room === "number" ? room : room.id,
            "Room ID"
        );

        const { statusCode } = await this.#postKeyed<string>(
            `chats/leave/${id}`,
            { data: { quiet: true }, type: "text" }
        );

        const isSuccess = statusCode === 200;
        if (isSuccess) {
            this.#times.delete(id);
        }
        return isSuccess;
    }

    /**
     * Leaves all rooms on the current chat server.
     */
    public async leaveAllRooms(): Promise<boolean> {
        const { statusCode } = await this.#postKeyed<string>(
            "chats/leave/all",
            { data: { quiet: true }, type: "text" }
        );

        const isSuccess = statusCode === 200;
        if (isSuccess) {
            this.#times.clear();
        }
        return isSuccess;
    }

    /**
     * Lists users currently in a given room.
     */
    public async listUsers(room: number | Room): Promise<User[]> {
        const { root } = this;
        const roomid = assertPositiveInt(
            typeof room === "number" ? room : room.id,
            "Room ID"
        );

        const [, $] = await this.#get$(`${root}rooms/info/${roomid}`, {
            params: {
                id: roomid,
                tab: "general",
                users: "current",
            },
        });

        const client = this.#client;
        const users: User[] = [];

        $("#room-usercards .usercard").each((_, card) => {
            const userName = $(card).find(".user-header").attr("title") || "";
            const hasModSuffix = /\s\u2666$/.test(userName);
            const name = userName.replace(/\s*\u2666$/, "").trim();

            const userLink =
                $(card).find('.user-header a[href*="/users/"]').attr("href") ||
                "";
            const [, rawUserId] = /\/users\/(-?\d+)/.exec(userLink) || [];
            if (!rawUserId) {
                return;
            }

            const parsedId = Number(rawUserId);
            if (Number.isNaN(parsedId)) {
                return;
            }

            const about = $(card).find(".user-message-info").attr("title") || "";
            const isModerator =
                $(card).find(".user-header .moderator").length > 0 ||
                hasModSuffix;

            users.push(
                client.getUser(parsedId, { about, isModerator, name })
            );
        });

        return users;
    }

    /**
     * Connects to a room's WebSocket and resolves once the connection is open.
     */
    public async watchRoom(room: number | Room): Promise<WebSocket> {
        const { root } = this;
        const roomid = assertPositiveInt(
            typeof room === "number" ? room : room.id,
            "Room ID"
        );

        const l = this.#times.get(roomid);
        if (!l) {
            const entries = [...this.#times];
            const report = entries
                .map(([k, v]) => `${k} : ${v || "missing"}`)
                .join("\n");
            throw new ChatExchangeError(
                `missing time key for room ${roomid}\n\nTime keys\n${report}`
            );
        }

        const { body } = await this.#postKeyed<{ url?: string }>("ws-auth", {
            data: { roomid },
            type: "json",
        });

        const url = body?.url;
        if (!url) {
            throw new ChatExchangeError(
                `Missing URL in the ws-auth response: ${JSON.stringify(body)}`
            );
        }

        const address = new URL(url);
        address.searchParams.append("l", l.toString());

        const origin = new URL(root).origin;
        const ws = new WebSocket(address, { origin });

        await this.#waitForSocketOpen(ws, roomid);

        return ws;
    }

    /**
     * Fetches and scrapes a given user's chat profile.
     */
    public async getProfile(user: number | User): Promise<IProfileData> {
        const userId = assertInt(
            typeof user === "number" ? user : user.id,
            "User ID"
        );

        const [code, $] = await this.#get$(`users/${userId}`, {
            mutedStatusCodes: [404],
        });

        if (code === 404) {
            throw new ScrapingError(`failed to get user #${userId}`, $.html());
        }

        const name = $("h1").first().text().trim();
        const isModerator = $(".user-status").first().text().includes("\u2666");

        const roomCount = parseFormattedNumber(
            $(".user-room-count-xxl").first().text()
        );
        const messageCount = parseFormattedNumber(
            $(".user-message-count-xxl").first().text()
        );

        const repElems = $(".reputation-score").first();
        const reputation =
            parseFormattedNumber(repElems.attr("title"), 1) || 1;

        const stats = new Map<string, string>();
        let parentHref: string | undefined;

        const extractKey = ($keyCell: ReturnType<cheerio.CheerioAPI>) => {
            const cloned = $keyCell.clone();
            cloned.find("#edit-message-container").remove();
            return cloned.text().trim().replace(/\s+/g, " ").toLowerCase();
        };

        const statRows = $("table.user-stats tr");
        if (statRows.length > 0) {
            statRows.each((_, row) => {
                const $keyCell = $(row).find(".user-keycell").first();
                const $valCell = $(row).find(".user-valuecell").first();
                if ($keyCell.length === 0 || $valCell.length === 0) {
                    return;
                }

                const key = extractKey($keyCell);
                stats.set(key, $valCell.text().trim());

                if (key === "parent user") {
                    parentHref = $valCell
                        .find("a[href*='/users/']")
                        .attr("href")
                        ?.trim();
                }
            });
        } else {
            $(".user-keycell").each((_, cell) => {
                const $keyCell = $(cell);
                const $valCell = $keyCell.next(".user-valuecell");
                if ($valCell.length === 0) {
                    return;
                }

                const key = extractKey($keyCell);
                stats.set(key, $valCell.text().trim());

                if (key === "parent user") {
                    parentHref = $valCell
                        .find("a[href*='/users/']")
                        .attr("href")
                        ?.trim();
                }
            });
        }

        const safeParseAgo = (raw?: string): number => {
            if (raw === undefined) {
                return -1;
            }
            try {
                return parseAgoString(raw);
            } catch {
                return -1;
            }
        };

        const about = stats.get("about") ?? "";
        const lastMessage = safeParseAgo(stats.get("last message"));
        const lastSeen = safeParseAgo(stats.get("last seen"));

        const profile: IProfileData = {
            about,
            id: userId,
            isModerator,
            lastMessage,
            lastSeen,
            messageCount,
            name,
            reputation,
            roomCount,
        };

        if (parentHref) {
            const parentIdMatch = /\/users\/(-?\d+)/.exec(parentHref);
            if (parentIdMatch) {
                const parsedParentId = parseInt(parentIdMatch[1], 10);
                if (!Number.isNaN(parsedParentId)) {
                    profile.parentId = parsedParentId;
                }
            }

            try {
                const normalizedHref = parentHref.startsWith("//")
                    ? `https:${parentHref}`
                    : parentHref;
                const parentSite = new URL(
                    normalizedHref,
                    "https://stackexchange.com"
                ).hostname;
                profile.parentSite = parentSite;
                profile.parentHost = resolveParentHost(parentSite);
            } catch {
                // Ignore malformed parent user URLs
            }
        }

        return profile;
    }

    /**
     * Scrapes the transcript for a message and returns its metadata.
     * `content` is returned as raw HTML (consistent with WebSocket events).
     */
    public async getTranscript(
        message: number | Message
    ): Promise<ITranscriptData> {
        const msgId = typeof message === "number" ? message : message.id;
        if (!msgId || !Number.isInteger(msgId) || msgId <= 0) {
            throw new ChatExchangeError(
                "cannot get a transcript of an invalid message"
            );
        }

        const [code, $] = await this.#get$(`transcript/message/${msgId}`, {
            mutedStatusCodes: [404],
        });

        if (code === 404) {
            throw new ScrapingError(`failed to get message #${msgId}`, $.html());
        }

        const $msg = $(".message.highlight").first();
        if ($msg.length === 0) {
            throw new ScrapingError(
                `Unable to locate highlighted message #${msgId}`,
                $.html(),
                ".message.highlight"
            );
        }

        const $room = $(".room-name a").first();
        const roomHref = $room.attr("href");
        const roomIdMatch = roomHref
            ? /\/rooms\/(?:info\/)?(\d+)/.exec(roomHref)
            : null;
        if (!roomIdMatch) {
            throw new ScrapingError(
                `Unable to locate room info for message #${msgId}`,
                $.html(),
                ".room-name a"
            );
        }

        const roomId = Number(roomIdMatch[1]);
        const roomName = $room.text().trim();

        const $userDiv = $msg
            .parent()
            .prev(".signature")
            .find(".username a")
            .first();
        const $monologue = $msg.closest(".monologue");

        const userHref = $userDiv.attr("href");
        const userIdFromHref = userHref
            ? /\/users\/(-?\d+)/.exec(userHref)?.[1]
            : undefined;
        const userIdFromMonologue = $monologue
            .attr("class")
            ?.match(/user-(-?\d+)/)?.[1];
        const rawUserId = userIdFromHref ?? userIdFromMonologue;
        const userId = rawUserId !== undefined ? Number(rawUserId) : Number.NaN;

        if (Number.isNaN(userId)) {
            throw new ScrapingError(
                `Unable to locate author user ID for message #${msgId}`,
                $.html(),
                ".signature .username a"
            );
        }

        const userName = $userDiv.text().trim();
        const user = this.#client.getUser(
            userId,
            userName ? { name: userName } : undefined
        );

        const edited = $msg.find(".edits").length > 0;
        const content = $msg.find(".content").html()?.trim() ?? "";

        const replyInfo = $msg.find(".reply-info").first();
        let parentMessageId: number | undefined;
        if (replyInfo.length > 0) {
            const replyHref = replyInfo.attr("href") || "";
            const parentMatch = /#(\d+)/.exec(replyHref);
            if (parentMatch) {
                parentMessageId = Number(parentMatch[1]);
            }
        }

        return {
            content,
            edited,
            id: msgId,
            parentMessageId,
            roomId,
            roomName,
            user,
        };
    }

    /**
     * Deletes a message by ID.
     */
    public async deleteMessage(
        messageId: number
    ): Promise<DeleteMessageStatus> {
        assertPositiveInt(messageId, "Message ID");

        const { body } = await this.#postKeyed<string>(
            `messages/${messageId}/delete`,
            { type: "text" }
        );

        let normalized = body.trim();
        if (normalized.startsWith('"') && normalized.endsWith('"')) {
            try {
                const parsed = JSON.parse(normalized);
                if (typeof parsed === "string") {
                    normalized = parsed;
                }
            } catch {
                // Keep raw trimmed string if not valid JSON
            }
        }

        return DELETE_STATUS_MAP.get(normalized) ?? DeleteMessageStatus.UNKNOWN;
    }

    /**
     * Sends a message to a room and returns the created {@link Message}.
     */
    public async sendMessage(roomId: number, text: string): Promise<Message> {
        assertPositiveInt(roomId, "Room ID");

        const { body } = await this.#postKeyed<{ id?: number }>(
            `chats/${roomId}/messages/new`,
            { data: { text }, type: "json" }
        );

        if (typeof body?.id !== "number") {
            throw new ChatExchangeError(
                `Invalid sendMessage response for room ${roomId}: ${JSON.stringify(body)}`
            );
        }

        return new Message(this.#client, body.id, { roomId });
    }

    async #waitForSocketOpen(ws: WebSocket, roomId: number): Promise<void> {
        const timeoutMs = this.#options.wsConnectTimeoutMs;

        await new Promise<void>((resolve, reject) => {
            let timer: NodeJS.Timeout | undefined;

            const cleanup = () => {
                if (timer) {
                    clearTimeout(timer);
                    timer = undefined;
                }
                ws.removeListener("open", onOpen);
                ws.removeListener("error", onError);
                ws.removeListener("close", onClose);
            };

            const onOpen = () => {
                cleanup();
                resolve();
            };

            const onError = (err: Error) => {
                cleanup();
                reject(
                    new ChatExchangeError(
                        `WebSocket connection error for room ${roomId}: ${err.message}`,
                        { cause: err }
                    )
                );
            };

            const onClose = (code: number) => {
                cleanup();
                reject(
                    new ChatExchangeError(
                        `WebSocket closed before opening for room ${roomId} (code ${code}).`
                    )
                );
            };

            ws.once("open", onOpen);
            ws.once("error", onError);
            ws.once("close", onClose);

            if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
                timer = setTimeout(() => {
                    cleanup();
                    // ws.terminate() while CONNECTING invokes abortHandshake(),
                    // which emits "error" on process.nextTick. Keep a no-op
                    // listener attached so Node does not crash with unhandled error.
                    ws.on("error", () => {});
                    ws.terminate();
                    reject(
                        new ChatExchangeError(
                            `WebSocket connection timed out after ${timeoutMs}ms for room ${roomId}.`
                        )
                    );
                }, timeoutMs);
            }
        });
    }

    #extractFKey($: cheerio.CheerioAPI): string {
        const fkeySelector = 'input[name="fkey"]';
        const rawVal = $(fkeySelector).first().val();
        const fkey = typeof rawVal === "string" ? rawVal.trim() : "";

        if (!fkey) {
            throw new ScrapingError("Unable to find fkey", $.html(), fkeySelector);
        }

        return fkey;
    }

    #extractUser($: cheerio.CheerioAPI): { id: number; name: string } {
        const selector = '.topbar-menu-links a[href*="/users/"]';
        const userLink = $(selector).first();
        const href = userLink.attr("href") || "";
        const idMatch = /\/users\/(-?\d+)/.exec(href);

        if (!idMatch) {
            throw new ScrapingError(
                "Unable to find logged-in user link",
                $.html(),
                selector
            );
        }

        const id = Number(idMatch[1]);
        const name =
            userLink.text().trim() ||
            userLink.attr("title")?.trim() ||
            href.split("/")[3] ||
            "";

        if (!name) {
            throw new ScrapingError(
                "Unable to find logged-in user name",
                $.html(),
                selector
            );
        }

        return { id, name };
    }

    async #updateChatFKeyAndUser(): Promise<void> {
        if (!this.#authUpdatePromise) {
            this.#authUpdatePromise = (async () => {
                const [, $] = await this.#get$("chats/join/favorite", {
                    followRedirects: true,
                });
                const fkey = this.#extractFKey($);
                const user = this.#extractUser($);
                this.#fkey = fkey;
                this.#userId = user.id;
                this.#userName = user.name;
            })().finally(() => {
                this.#authUpdatePromise = undefined;
            });
        }

        return this.#authUpdatePromise;
    }

    #forceAbsoluteURL(
        url: string,
        params?: Record<string, string | number | boolean>
    ): string {
        const parsed = new URL(url, this.root);
        if (params) {
            for (const [k, v] of Object.entries(params)) {
                parsed.searchParams.set(k, String(v));
            }
        }
        return parsed.toString();
    }

    async #request<T>(
        url: string,
        config: RequestOptions = {}
    ): Promise<HttpResponse<T>> {
        const {
            data,
            method = "GET",
            mutedStatusCodes = [],
            params,
            type = "text",
            cookieJar = this.#cookieJar,
            followRedirects = false,
        } = config;

        const initialUrl = this.#forceAbsoluteURL(url, params);
        const initialMethod = method.toUpperCase();
        const maxAttempts = this.#options.autoRetryOnThrottle
            ? this.#options.maxThrottleRetries + 1
            : 1;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            let currentUrl = initialUrl;
            let currentMethod = initialMethod;
            let currentData = data;
            let response!: Response;
            let rawBody = "";

            for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
                const headers: Record<string, string> = {
                    "User-Agent": this.#options.userAgent,
                };

                const cookieHeader = await cookieJar.getCookieString(currentUrl);
                if (cookieHeader) {
                    headers.Cookie = cookieHeader;
                }

                const fetchInit: RequestInit = {
                    method: currentMethod,
                    headers,
                    redirect: "manual",
                };

                if (
                    this.#options.requestTimeoutMs > 0 &&
                    Number.isFinite(this.#options.requestTimeoutMs)
                ) {
                    fetchInit.signal = AbortSignal.timeout(
                        this.#options.requestTimeoutMs
                    );
                }

                if (
                    currentMethod !== "GET" &&
                    currentMethod !== "HEAD" &&
                    currentData
                ) {
                    const formBody = new URLSearchParams();
                    for (const [key, value] of Object.entries(currentData)) {
                        if (value !== undefined) {
                            formBody.append(key, String(value));
                        }
                    }
                    headers["Content-Type"] =
                        "application/x-www-form-urlencoded";
                    fetchInit.body = formBody.toString();
                }

                try {
                    response = await this.#options.fetch(currentUrl, fetchInit);
                    rawBody = await response.text();
                } catch (err) {
                    throw new ChatExchangeError(
                        `Network request failed for ${currentUrl}: ${err instanceof Error ? err.message : String(err)}`,
                        { cause: err }
                    );
                }

                await this.#storeResponseCookies(
                    response.headers,
                    currentUrl,
                    cookieJar
                );

                const location = response.headers.get("location");
                if (
                    followRedirects &&
                    REDIRECT_STATUS_CODES.has(response.status) &&
                    location
                ) {
                    if (hop === MAX_REDIRECT_HOPS) {
                        throw new ChatExchangeError(
                            `Exceeded maximum redirect hops (${MAX_REDIRECT_HOPS}) for ${initialUrl}.`
                        );
                    }

                    const nextUrl = new URL(location, currentUrl);
                    if (!isTrustedRedirectHost(nextUrl.hostname)) {
                        throw new ChatExchangeError(
                            `Refusing to follow redirect to untrusted host: ${nextUrl.hostname}`
                        );
                    }

                    if (
                        response.status === 301 ||
                        response.status === 302 ||
                        response.status === 303
                    ) {
                        currentMethod = "GET";
                        currentData = undefined;
                    }
                    currentUrl = nextUrl.toString();
                    continue;
                }

                break;
            }

            const statusCode = response.status;

            if (statusCode === 409 && attempt < maxAttempts) {
                const throttleDelayMs = parseThrottleDelay(rawBody);
                if (throttleDelayMs !== undefined) {
                    const boundedDelay = Math.min(throttleDelayMs, 60_000) + 100;
                    await delay(boundedDelay);
                    continue;
                }
            }

            if (statusCode >= 400 && !mutedStatusCodes.includes(statusCode)) {
                throw new ChatExchangeError(
                    `Remote server threw ${statusCode} error\nURL: ${currentUrl}`
                );
            }

            if (type === "json") {
                try {
                    const parsed = JSON.parse(rawBody) as T;
                    return {
                        statusCode,
                        headers: response.headers,
                        body: parsed,
                    };
                } catch (err) {
                    throw new ChatExchangeError(
                        `Failed to parse JSON response from ${currentUrl}: ${err instanceof Error ? err.message : String(err)}`,
                        { cause: err }
                    );
                }
            }

            return {
                statusCode,
                headers: response.headers,
                body: rawBody as unknown as T,
            };
        }

        /* istanbul ignore next -- unreachable loop exit */
        throw new ChatExchangeError(`Request failed for ${initialUrl}`);
    }

    async #storeResponseCookies(
        headers: Headers,
        targetUrl: string,
        cookieJar: CookieJar
    ): Promise<void> {
        const setCookies =
            typeof headers.getSetCookie === "function"
                ? headers.getSetCookie()
                : headers.get("set-cookie")
                  ? [headers.get("set-cookie") as string]
                  : [];

        for (const rawCookie of setCookies) {
            await cookieJar.setCookie(rawCookie, targetUrl, {
                ignoreError: true,
            });
        }
    }

    async #get$(
        uri: string,
        config: Omit<RequestOptions, "method"> = {}
    ): Promise<[code: number, page: cheerio.CheerioAPI]> {
        const res = await this.#request<string>(uri, {
            ...config,
            method: "GET",
            type: "text",
        });
        return [res.statusCode, cheerio.load(res.body)];
    }

    #post<T>(uri: string, config: Omit<RequestOptions, "method">) {
        return this.#request<T>(uri, { ...config, method: "POST" });
    }

    async #postKeyed<T>(uri: string, config: Omit<RequestOptions, "method">) {
        return this.#post<T>(uri, {
            ...config,
            data: {
                ...config.data,
                fkey: await this.chatFKey,
            },
        });
    }

    async #findCookieInJar(
        jar: CookieJar,
        key: string
    ): Promise<Cookie | undefined> {
        const hostsToCheck = new Set<string>([
            `https://${this.loginHost}`,
            `https://${this.#client.host}`,
        ]);

        for (const origin of hostsToCheck) {
            const cookies = await jar.getCookies(origin);
            const found = cookies.find((cookie) => cookie.key === key);
            if (found) {
                return found;
            }
        }

        return undefined;
    }

    async #scrapeFkey(path: string, cookieJar: CookieJar): Promise<string> {
        const { loginHost } = this;
        const url = `https://${loginHost}/${path.replace(/^\//, "")}`;

        const [, $] = await this.#get$(url, { cookieJar });

        const fkeySelector = 'input[name="fkey"]';
        const rawVal = $(fkeySelector).first().val();
        const fkey = typeof rawVal === "string" ? rawVal.trim() : "";

        if (!fkey) {
            throw new ScrapingError(`fkey missing (${path})`, $.html(), fkeySelector);
        }

        return fkey;
    }
}

export default Browser;
