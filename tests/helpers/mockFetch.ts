import fs from "fs/promises";
import path from "path";

export interface MockResponseSpec {
    status?: number;
    body?: string | object;
    headers?: Record<string, string>;
    setCookies?: string[];
}

export interface RecordedRequest {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    form?: Record<string, string>;
    redirect?: RequestInit["redirect"];
    hasSignal: boolean;
}

export type RouteHandler = (
    req: RecordedRequest
) => MockResponseSpec | Promise<MockResponseSpec>;

export interface MockRoute {
    match: string | RegExp;
    method?: string;
    handler: RouteHandler;
    once?: boolean;
}

export const readHtmlFixture = (relativePath: string): Promise<string> => {
    const fullPath = path.resolve(
        process.cwd(),
        "tests/fixtures/html",
        relativePath
    );
    return fs.readFile(fullPath, { encoding: "utf-8" });
};

export const buildResponse = (spec: MockResponseSpec): Response => {
    const status = spec.status ?? 200;
    const headers = new Headers(spec.headers);

    if (spec.setCookies) {
        for (const cookie of spec.setCookies) {
            headers.append("set-cookie", cookie);
        }
    }

    const bodyText =
        typeof spec.body === "object" && spec.body !== null
            ? JSON.stringify(spec.body)
            : (spec.body ?? "");

    if (typeof spec.body === "object" && !headers.has("content-type")) {
        headers.set("content-type", "application/json");
    }

    return new Response(bodyText, { status, headers });
};

/**
 * Creates a faithful mock `fetch` implementation that records requests,
 * validates form/header/redirect semantics, and throws loudly on unmocked URLs.
 */
export const createMockFetch = (initialRoutes: MockRoute[] = []) => {
    const routes: MockRoute[] = [...initialRoutes];
    const requests: RecordedRequest[] = [];

    const mockFetch = jest.fn(
        async (
            input: Parameters<typeof fetch>[0],
            init?: Parameters<typeof fetch>[1]
        ): Promise<Response> => {
            const url = typeof input === "string" ? input : input.toString();
            const method = (init?.method ?? "GET").toUpperCase();

            const rawHeaders = new Headers(init?.headers);
            const headers: Record<string, string> = {};
            rawHeaders.forEach((value, key) => {
                headers[key.toLowerCase()] = value;
            });

            const body =
                typeof init?.body === "string" ? init.body : undefined;
            let form: Record<string, string> | undefined;
            if (
                body &&
                headers["content-type"]?.includes(
                    "application/x-www-form-urlencoded"
                )
            ) {
                form = Object.fromEntries(new URLSearchParams(body).entries());
            }

            const recorded: RecordedRequest = {
                url,
                method,
                headers,
                body,
                form,
                redirect: init?.redirect,
                hasSignal: Boolean(init?.signal),
            };
            requests.push(recorded);

            const routeIdx = routes.findIndex((route) => {
                if (route.method && route.method.toUpperCase() !== method) {
                    return false;
                }
                return typeof route.match === "string"
                    ? route.match === url
                    : route.match.test(url);
            });

            if (routeIdx === -1) {
                throw new Error(
                    `Unexpected unmocked HTTP ${method} request to: ${url}`
                );
            }

            const route = routes[routeIdx];
            if (route.once) {
                routes.splice(routeIdx, 1);
            }

            const spec = await route.handler(recorded);
            return buildResponse(spec);
        }
    );

    return {
        fetch: mockFetch as unknown as typeof fetch,
        mockFn: mockFetch,
        requests,
        addRoute: (route: MockRoute) => {
            routes.unshift(route);
        },
        reset: () => {
            requests.length = 0;
            mockFetch.mockClear();
        },
    };
};

export const FAVORITE_HTML_VALID = `
    <span class="topbar-menu-links">
        <a href="/users/10162108/spotdetector" title="SpotDetector">SpotDetector</a>
    </span>
    <input name="fkey" value="valid-chat-fkey" />
`;

export const favoriteRoute = (
    host = "stackoverflow.com",
    body = FAVORITE_HTML_VALID
): MockRoute => ({
    match: `https://chat.${host}/chats/join/favorite`,
    method: "GET",
    handler: () => ({ status: 200, body }),
});

