import type Client from "./Client";
import Message from "./Message";

/**
 * Stack Exchange chat event type identifiers.
 * @see https://meta.stackexchange.com/a/218443/786798
 */
export enum ChatEventType {
    MESSAGE_POSTED = 1,
    MESSAGE_EDITED = 2,
    USER_JOINED = 3,
    USER_LEFT = 4,
    ROOM_RENAMED = 5,
    STARS_CHANGED = 6,
    USER_PROFILE_CHANGED = 7,
    USER_MENTIONED = 8,
    MESSAGE_FLAGGED = 9,
    MESSAGE_DELETED = 10,
    FILE_ADDED = 11,
    MODERATOR_FLAG = 12,
    USER_SETTINGS_CHANGED = 13,
    GLOBAL_NOTIFICATION = 14,
    ACCESS_LEVEL_CHANGED = 15,
    USER_NOTIFICATION = 16,
    INVITATION = 17,
    MESSAGE_REPLIED = 18,
    MESSAGE_MOVED_OUT = 19,
    MESSAGE_MOVED_IN = 20,
    TIME_BREAK = 21,
    FEED_TICKER = 22,
    USER_SUSPENDED = 29,
    USER_MERGED = 30,
    USER_NAME_OR_AVATAR_CHANGED = 34,
}

/**
 * Raw chat WebSocket event payload from Stack Exchange.
 */
export interface ChatEvent {
    id: number;
    event_type: ChatEventType;
    time_stamp: number;
    room_id: number;
    room_name: string;

    // Optional / omitted on certain event types (e.g. STARS_CHANGED)
    user_id?: number;
    user_name?: string;
    content?: string;
    target_user_id?: number;
    parent_id?: number;
    message_id?: number;
    message_stars?: number;
    message_edits?: number;
    show_parent?: boolean;
}

/**
 * Response payload from `/chats/<roomId>/events`.
 */
export interface ChatEventsResponse {
    ms: number;
    sync: number;
    time: number;
    events: ChatEvent[];
}

export class WebsocketEvent extends Message {
    public eventType: ChatEventType;
    public timeStamp: number;
    public userId?: number;
    public userName?: string;
    public targetUserId?: number;

    /**
     * @param client Main chatexchange Client instance
     * @param websocketMsg Raw event payload from the chat WebSocket
     */
    constructor(client: Client, websocketMsg: ChatEvent) {
        const {
            message_id,
            content,
            room_id,
            room_name,
            event_type,
            time_stamp,
            target_user_id,
            user_id,
            user_name,
            parent_id,
        } = websocketMsg;

        const user =
            typeof user_id === "number"
                ? client.getUser(
                      user_id,
                      user_name ? { name: user_name } : undefined
                  )
                : undefined;

        super(client, message_id, {
            content,
            parentMessageId: parent_id,
            roomId: room_id,
            roomName: room_name,
            user,
        });

        this.eventType = event_type;
        this.timeStamp = time_stamp;
        this.targetUserId = target_user_id;
        this.userId = user_id;
        this.userName = user_name;
    }
}

export default WebsocketEvent;
