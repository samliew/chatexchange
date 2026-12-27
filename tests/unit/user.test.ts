import type { IProfileData } from "../../src/Browser";
import Client from "../../src/Client";
import User from "../../src/User";
import { createDeferred } from "../helpers/deferred";

const SAMPLE_PROFILE: IProfileData = {
    id: 4,
    name: "FrankerZ",
    about: "Just a test user",
    isModerator: true,
    messageCount: 8671,
    roomCount: 51,
    lastSeen: 50,
    lastMessage: 120,
    reputation: 2048,
    parentId: 42,
    parentHost: "stackoverflow.com",
    parentSite: "stackoverflow.com",
};

describe("User", () => {
    test("creates a user with ID", () => {
        const client = new Client("stackoverflow.com");
        const user = new User(client, 4);
        expect(user.id).toBe(4);
    });

    test("fetches and exposes all profile properties lazily", async () => {
        const client = new Client("stackoverflow.com");
        const getProfileSpy = jest
            .spyOn(client, "getProfile")
            .mockResolvedValue(SAMPLE_PROFILE);

        const user = new User(client, 4);

        expect(await user.name).toBe("FrankerZ");
        expect(await user.about).toBe("Just a test user");
        expect(await user.isModerator).toBe(true);
        expect(await user.messageCount).toBe(8671);
        expect(await user.roomCount).toBe(51);
        expect(await user.lastSeen).toBe(50);
        expect(await user.lastMessage).toBe(120);
        expect(await user.reputation).toBe(2048);
        expect(await user.parent).toEqual({
            id: 42,
            host: "stackoverflow.com",
            site: "stackoverflow.com",
        });

        expect(getProfileSpy).toHaveBeenCalledTimes(1);
        expect(getProfileSpy).toHaveBeenCalledWith(user);
    });

    test("deduplicates concurrent property accesses into a single scrapeProfile call", async () => {
        const client = new Client("stackoverflow.com");
        const deferred = createDeferred<IProfileData>();
        const getProfileSpy = jest
            .spyOn(client, "getProfile")
            .mockReturnValue(deferred.promise);

        const user = new User(client, 4);

        const pending = Promise.all([
            user.name,
            user.about,
            user.reputation,
            user.parent,
        ]);

        deferred.resolve(SAMPLE_PROFILE);
        const [name, about, rep, parent] = await pending;

        expect(name).toBe("FrankerZ");
        expect(about).toBe("Just a test user");
        expect(rep).toBe(2048);
        expect(parent.id).toBe(42);
        expect(getProfileSpy).toHaveBeenCalledTimes(1);
    });

    test("scrapes profile for user.parent when initialized with only partial profileData", async () => {
        const client = new Client("stackoverflow.com");
        const getProfileSpy = jest
            .spyOn(client, "getProfile")
            .mockResolvedValue(SAMPLE_PROFILE);

        const user = new User(client, 4, { name: "FrankerZ" });

        // Name is cached, parent is NOT cached yet
        expect(await user.name).toBe("FrankerZ");
        expect(getProfileSpy).not.toHaveBeenCalled();

        const parent = await user.parent;
        expect(parent).toEqual({
            id: 42,
            host: "stackoverflow.com",
            site: "stackoverflow.com",
        });
        expect(getProfileSpy).toHaveBeenCalledTimes(1);
    });

    test("returns empty string for about and undefined parent fields when profile lacks them without re-scraping", async () => {
        const client = new Client("stackoverflow.com");
        const getProfileSpy = jest.spyOn(client, "getProfile").mockResolvedValue({
            id: 99,
            name: "MinimalUser",
            about: "",
            isModerator: false,
            roomCount: 1,
            messageCount: 0,
            reputation: 1,
            lastSeen: -1,
            lastMessage: -1,
        });

        const user = new User(client, 99);

        expect(await user.about).toBe("");
        expect(await user.parent).toEqual({
            id: undefined,
            host: undefined,
            site: undefined,
        });
        expect(await user.parent).toEqual({
            id: undefined,
            host: undefined,
            site: undefined,
        });
        expect(getProfileSpy).toHaveBeenCalledTimes(1);
    });

    test("mergeProfileData initializes data when empty and fills missing fields without overwriting existing ones", async () => {
        const client = new Client("stackoverflow.com");
        const emptyUser = new User(client, 11);
        emptyUser.mergeProfileData({ name: "Initialized" });
        expect(await emptyUser.name).toBe("Initialized");

        const user = new User(client, 10, { name: "Original" });
        user.mergeProfileData({ name: "OverwriteAttempt", isModerator: true });

        expect(await user.name).toBe("Original");
        expect(await user.isModerator).toBe(true);
    });

    test.each([
        ["about", SAMPLE_PROFILE.about],
        ["isModerator", SAMPLE_PROFILE.isModerator],
        ["messageCount", SAMPLE_PROFILE.messageCount],
        ["roomCount", SAMPLE_PROFILE.roomCount],
        ["lastSeen", SAMPLE_PROFILE.lastSeen],
        ["lastMessage", SAMPLE_PROFILE.lastMessage],
    ] as const)("accessing %s first lazily triggers scrapeProfile once", async (prop, expected) => {
        const client = new Client("stackoverflow.com");
        const getProfileSpy = jest
            .spyOn(client, "getProfile")
            .mockResolvedValue(SAMPLE_PROFILE);

        const user = new User(client, 4);
        expect(await user[prop]).toBe(expected);
        expect(getProfileSpy).toHaveBeenCalledTimes(1);
    });
});
