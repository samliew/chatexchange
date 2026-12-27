import Browser, {
    DeleteMessageStatus,
    type IProfileData,
    type IRoomSave,
    type ITranscriptData,
} from "./Browser";
import Client, { AllowedHosts, isAllowedHost, type Host } from "./Client";
import ChatExchangeError from "./Exceptions/ChatExchangeError";
import InternalError from "./Exceptions/InternalError";
import InvalidArgumentError from "./Exceptions/InvalidArgumentError";
import LoginError, { type LoginErrorInfo } from "./Exceptions/LoginError";
import ScrapingError from "./Exceptions/ScrapingError";
import Message from "./Message";
import Room from "./Room";
import type { ClientOptions, ResolvedClientOptions } from "./types";
import User from "./User";
import WebsocketEvent, {
    ChatEventType,
    type ChatEvent,
    type ChatEventsResponse,
} from "./WebsocketEvent";

export {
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
};

export type {
    ChatEvent,
    ChatEventsResponse,
    ClientOptions,
    Host,
    IProfileData,
    IRoomSave,
    ITranscriptData,
    LoginErrorInfo,
    ResolvedClientOptions,
};

export default Client;
