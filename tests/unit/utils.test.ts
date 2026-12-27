import ChatExchangeError from "../../src/Exceptions/ChatExchangeError";
import {
    arrayToKvp,
    decodeHtmlToText,
    delay,
    lazy,
    parseAgoString,
    parseThrottleDelay,
} from "../../src/utils";

describe("utils", () => {
    describe("lazy", () => {
        test("returns cached value immediately without calling updater", async () => {
            const getter = jest.fn(() => "cached");
            const updater = jest.fn(async () => {});

            const result = await lazy(getter, updater);

            expect(result).toBe("cached");
            expect(getter).toHaveBeenCalledTimes(1);
            expect(updater).not.toHaveBeenCalled();
        });

        test("calls updater when undefined and returns newly populated value", async () => {
            let value: string | undefined;
            const getter = jest.fn(() => value);
            const updater = jest.fn(async () => {
                value = "populated";
            });

            const result = await lazy(getter, updater);

            expect(result).toBe("populated");
            expect(getter).toHaveBeenCalledTimes(2);
            expect(updater).toHaveBeenCalledTimes(1);
        });

        test("throws ChatExchangeError when updater fails to populate value", async () => {
            const getter = jest.fn(() => undefined);
            const updater = jest.fn(async () => {});

            await expect(lazy(getter, updater)).rejects.toThrow(
                ChatExchangeError
            );
        });

        test("returns undefined when allowUndefined is true and field remains unset", async () => {
            const getter = jest.fn(() => undefined);
            const updater = jest.fn(async () => {});

            const result = await lazy(getter, updater, { allowUndefined: true });

            expect(result).toBeUndefined();
            expect(updater).toHaveBeenCalledTimes(1);
        });
    });

    describe("delay", () => {
        afterEach(() => {
            jest.useRealTimers();
        });

        test("resolves after the specified duration using fake timers", async () => {
            jest.useFakeTimers();

            let resolved = false;
            const promise = delay(250).then(() => {
                resolved = true;
            });

            jest.advanceTimersByTime(249);
            await Promise.resolve();
            expect(resolved).toBe(false);

            jest.advanceTimersByTime(1);
            await promise;
            expect(resolved).toBe(true);
        });
    });

    describe("parseAgoString", () => {
        test.each([
            ["5s ago", 5],
            ["5s", 5],
            ["2m ago", 120],
            ["3h ago", 10_800],
            ["2d ago", 172_800],
            ["1y ago", 31_536_000],
            ["just now", 0],
            ["Just Now", 0],
            ["  n/a  ", -1],
            ["N/A", -1],
        ])("parses %p to %i seconds", (input, expected) => {
            expect(parseAgoString(input)).toBe(expected);
        });

        test.each([
            "5e",
            "abcs",
            "s",
            "",
            "toString",
            "constructor",
            "__proto__",
            "2020-05-01",
        ])("throws ChatExchangeError on invalid input %p", (invalid) => {
            expect(() => parseAgoString(invalid)).toThrow(ChatExchangeError);
        });
    });

    describe("arrayToKvp", () => {
        test("converts alternating elements into key-value pairs", () => {
            expect(arrayToKvp(["foo", "bar", "meow", "rawr"])).toEqual({
                foo: "bar",
                meow: "rawr",
            });
        });

        test("ignores trailing unpaired key on odd-length arrays", () => {
            expect(arrayToKvp(["a", "1", "dangling"])).toEqual({ a: "1" });
        });

        test("uses a null-prototype object safe from prototype key collisions", () => {
            const result = arrayToKvp(["__proto__", "polluted", "toString", "ok"]);
            expect(Object.getPrototypeOf(result)).toBeNull();
            expect(result.toString).toBe("ok");
            expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        });
    });

    describe("parseThrottleDelay", () => {
        test("parses Stack Exchange throttle messages into milliseconds", () => {
            expect(
                parseThrottleDelay("You can perform this action again in 3 seconds.")
            ).toBe(3_000);
            expect(
                parseThrottleDelay("You can perform this action again in 1 second.")
            ).toBe(1_000);
        });

        test("returns undefined for non-throttle responses", () => {
            expect(parseThrottleDelay("Conflict")).toBeUndefined();
            expect(parseThrottleDelay("")).toBeUndefined();
        });
    });

    describe("decodeHtmlToText", () => {
        test("decodes HTML entities and strips tags cleanly", () => {
            expect(
                decodeHtmlToText(
                    "  @User <code>I&#39;m &amp; ready</code> &lt;ok&gt;  "
                )
            ).toBe("@User I'm & ready <ok>");
        });
    });
});
