import type { IProfileData } from "./Browser";
import type Client from "./Client";
import type { Host } from "./Client";
import { lazy } from "./utils";

/**
 * Represents a chat user. Most properties return promises to lazily load
 * full profile data from the server when not already present.
 */
class User {
    #client: Client;
    #profileData?: Omit<Partial<IProfileData>, "id">;
    #scraped = false;
    #scrapePromise?: Promise<void>;

    constructor(
        client: Client,
        public id: number,
        profileData?: Omit<Partial<IProfileData>, "id">
    ) {
        this.#client = client;
        this.#profileData = profileData ? { ...profileData } : undefined;
    }

    /**
     * The display name of the user.
     */
    get name(): Promise<string> {
        return lazy(
            () => this.#profileData?.name,
            () => this.scrapeProfile()
        );
    }

    /**
     * The about section of the user's chat profile (empty string if unset).
     */
    get about(): Promise<string> {
        return lazy(
            () => {
                if (this.#profileData?.about !== undefined) {
                    return this.#profileData.about;
                }
                if (this.#scraped) {
                    return "";
                }
                return undefined;
            },
            () => this.scrapeProfile()
        );
    }

    /**
     * True if the user is a moderator, false otherwise.
     */
    get isModerator(): Promise<boolean> {
        return lazy(
            () => this.#profileData?.isModerator,
            () => this.scrapeProfile()
        );
    }

    /**
     * All-time number of messages this user has sent.
     */
    get messageCount(): Promise<number> {
        return lazy(
            () => this.#profileData?.messageCount,
            () => this.scrapeProfile()
        );
    }

    /**
     * All-time number of rooms this user has been a part of.
     */
    get roomCount(): Promise<number> {
        return lazy(
            () => this.#profileData?.roomCount,
            () => this.scrapeProfile()
        );
    }

    /**
     * Number of seconds since this user was last seen (`-1` if unavailable).
     */
    get lastSeen(): Promise<number> {
        return lazy(
            () => this.#profileData?.lastSeen,
            () => this.scrapeProfile()
        );
    }

    /**
     * Number of seconds since this user posted a message in any chat (`-1` if unavailable).
     */
    get lastMessage(): Promise<number> {
        return lazy(
            () => this.#profileData?.lastMessage,
            () => this.scrapeProfile()
        );
    }

    /**
     * User's current reputation.
     */
    get reputation(): Promise<number> {
        return lazy(
            () => this.#profileData?.reputation,
            () => this.scrapeProfile()
        );
    }

    /**
     * Gets this user's parent site account info.
     */
    get parent(): Promise<{ id?: number; host?: Host; site?: string }> {
        return lazy(
            () => {
                const profile = this.#profileData;
                const hasParentData =
                    profile?.parentId !== undefined ||
                    profile?.parentHost !== undefined ||
                    profile?.parentSite !== undefined;

                if (!this.#scraped && !hasParentData) {
                    return undefined;
                }

                return {
                    id: profile?.parentId,
                    host: profile?.parentHost,
                    site: profile?.parentSite,
                };
            },
            () => this.scrapeProfile()
        );
    }

    /**
     * Merges newly discovered partial profile fields without overwriting
     * already-populated or scraped values.
     *
     * @internal
     */
    public mergeProfileData(data: Omit<Partial<IProfileData>, "id">): void {
        if (!this.#profileData) {
            this.#profileData = { ...data };
            return;
        }

        const target = this.#profileData as Record<string, unknown>;
        for (const [key, value] of Object.entries(data)) {
            if (value !== undefined && target[key] === undefined) {
                target[key] = value;
            }
        }
    }

    /**
     * Fetches the user's profile and updates cached fields. Concurrent calls
     * share a single in-flight request.
     */
    public async scrapeProfile(): Promise<void> {
        if (!this.#scrapePromise) {
            this.#scrapePromise = (async () => {
                this.#profileData = await this.#client.getProfile(this);
                this.#scraped = true;
            })().finally(() => {
                this.#scrapePromise = undefined;
            });
        }

        return this.#scrapePromise;
    }
}

export default User;
