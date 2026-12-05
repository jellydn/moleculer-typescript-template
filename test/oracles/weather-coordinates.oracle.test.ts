/*
This oracle owns the promise of `GET /api/weather` about coordinates: which
latitude and longitude values `weather.getCurrentWeather` accepts, and the
exact query it sends to Open-Meteo for them. It owns the coordinate schema,
the action's `before` hook, and the query that `fetchWeatherData` builds in
`services/weather.service.ts`.

```ts
call({ latitude: "0x10", longitude: "4.2e1" }) // → Open-Meteo gets latitude=16, longitude=42
call({ latitude: 90, longitude: -180 })        // → succeeds: the bounds are inclusive
call({ latitude: 90.0000001, longitude: 0 })   // → 422 VALIDATION_ERROR, no upstream request
call({ latitude: " ", longitude: 1 })          // → 422 VALIDATION_ERROR, no upstream request
call({ latitude: ["5", "6"], longitude: 0 })   // → 422 (a repeated query parameter)
```

`"0x10"` is accepted as 16, so why is `"-0x10"` rejected? Because the README
promises JavaScript `Number` syntax, and `Number("-0x10")` is `NaN`: a sign
is legal before a decimal or an exponent form, never before a hex, octal or
binary prefix. A reader who thinks "numeric string" means "what parseFloat
reads" gets both `"-0x10"` and `"1_0"` wrong.

Three parts decide every answer. The coercion turns a coordinate into a
number: a number stays as it is, a string that is not blank goes through
`Number`, and every other value (an array from a repeated query parameter, a
boolean, `null`, an object, a bigint, or a missing key) has no number. The
range is [-90, 90] for latitude and [-180, 180] for longitude, closed, and
applies after the coercion. The forwarded query is what Open-Meteo receives.

Acceptance: for every latitude and longitude that the coercion turns into a
finite number inside its range, the call succeeds while Open-Meteo answers
with a valid payload (README, "Weather API and tests": "Latitude must be
between -90 and 90 and longitude between -180 and 180. Non-blank numeric
strings use JavaScript Number syntax, including scientific and hexadecimal
notation; bounds apply after conversion.").

Rejection: for every other pair, the call fails with code 422 and type
`VALIDATION_ERROR`, and Open-Meteo gets no request (the 422 response in the
action's JSDoc: "Missing, blank, non-numeric or out-of-range coordinate").
Decision by Huynh Duc Dung (GitHub jellydn), 2026-12-05: a rejected call
never calls Open-Meteo, and a repeated query parameter is rejected.

Exact forwarding: for every accepted pair, Open-Meteo gets exactly one
request at its forecast URL, whose `latitude` and `longitude`, read back with
`Number`, are the accepted numbers, in that order, and whose only other key
is the fixed `current` list (README: "Test mocks deliberately echo the query
to detect forwarding errors"). Decision by Huynh Duc Dung (GitHub
jellydn), 2026-12-05: a coordinate is a number, so `-0` and `0` are the same
coordinate, and a `-0` that reaches Open-Meteo as `0` is forwarded exactly.

How the oracle knows. The model is the coercion and the range written
from the README, with `Number` as the named authority for string syntax; it
never imports the service's schemas. Histories pick each coordinate from
three shapes: a number (any double, including `NaN`, the infinities and
`-0`, and values at and just past each bound), text (a body in decimal,
exponent, hex, octal, binary or junk syntax, between whitespace that `Number`
skips or does not skip), or a value that is neither. The driver calls the
action on a real broker with `fetch` replaced by a recorder that answers with
a valid Open-Meteo payload, and records the call's outcome and every request
URL. Each law has its own property and its own check over the same trace.

Limits: the oracle calls the action through the broker, not through the HTTP
gateway, so it does not judge how moleculer-web parses a query string into
params. It does not judge what the action returns for each upstream answer;
that mapping is another promise of the same file.
*/

import { differs, type Observation, oracleProperty, pass, type Verdict } from "@tanstack/oracles";
import fc from "fast-check";
import { ServiceBroker, type ServiceSchema } from "moleculer";
import { afterAll } from "vitest";
import { mockWeatherData } from "../../tests/mocks/fixtures";

// --- Histories -------------------------------------------------------------

const others = [
    "missing",
    "one-item array",
    "repeated",
    "true",
    "false",
    "null",
    "object",
    "bigint",
] as const;
type Other = (typeof others)[number];
type Coordinate =
    | { kind: "number"; value: number }
    | { kind: "text"; lead: string; body: string; trail: string }
    | { kind: "other"; value: Other };
type History = { latitude: Coordinate; longitude: Coordinate };

const bounds = [
    90, -90, 180, -180, 90.00000000000001, -90.00000000000001, 180.00000000000003,
    -180.00000000000003,
];
const numberCoordinate = fc.record({
    kind: fc.constant("number" as const),
    value: fc.oneof(
        fc.double(),
        fc.constantFrom(0, -0, 5e-324, ...bounds),
        fc.double({ min: -200, max: 200 }),
    ),
});

// A string form and its inverse, so every fixed or constructed history can
// be taken back through the arbitrary.
const written = (
    arb: fc.Arbitrary<number>,
    write: (n: number) => string,
    read: (s: string) => number,
) =>
    arb.map(write, (s) => {
        const n = read(s as string);
        if (typeof s !== "string" || write(n) !== s) throw new Error("not this form");
        return n;
    });
const near = fc.double({ min: -200, max: 200, noNaN: true });
const radix = (prefix: string, base: number) =>
    written(
        fc.integer({ min: -300, max: 300 }),
        (i) => `${i < 0 ? "-" : ""}${prefix}${Math.abs(i).toString(base)}`,
        (s) => (s.startsWith("-") ? -1 : 1) * Number.parseInt(s.replace(/^-?0./, ""), base),
    );
const body = fc.oneof(
    written(near, String, Number),
    written(near, (n) => n.toExponential(), Number),
    radix("0x", 16),
    radix("0o", 8),
    radix("0b", 2),
    fc.constantFrom(
        "",
        ".",
        "+5",
        ".5",
        "5.",
        "00012",
        "-0",
        "1e400",
        "1e-400",
        "-1e-400",
        "1_0",
        "1,5",
        "Infinity",
        "-Infinity",
        "NaN",
        "0x",
        "٣",
        "90",
        "-180",
        "9e1",
    ),
    fc.string({ unit: "binary", maxLength: 6 }),
);
// Whitespace that Number skips, then two characters it does not skip.
const pad = fc.constantFrom(
    "",
    " ",
    "\t",
    "\n",
    "\u00a0",
    "\u2003",
    "\u2028",
    "\ufeff",
    "\u200b",
    "x",
);
const textCoordinate = fc.record({
    kind: fc.constant("text" as const),
    lead: pad,
    body,
    trail: pad,
});
const otherCoordinate = fc.record({
    kind: fc.constant("other" as const),
    value: fc.constantFrom(...others),
});
const coordinate: fc.Arbitrary<Coordinate> = fc.oneof(
    { arbitrary: numberCoordinate, weight: 3 },
    { arbitrary: textCoordinate, weight: 4 },
    { arbitrary: otherCoordinate, weight: 1 },
);
const arbitrary: fc.Arbitrary<History> = fc.record({ latitude: coordinate, longitude: coordinate });

// The plan is the params object a caller passes, beside its history.
type Plan = { history: History; params: Record<string, unknown> };
const otherValue: Record<Exclude<Other, "missing">, unknown> = {
    "one-item array": ["5"],
    repeated: ["5", "6"],
    true: true,
    false: false,
    null: null,
    object: { valueOf: () => 5 },
    bigint: BigInt(10),
};
const paramValue = (c: Coordinate): unknown =>
    c.kind === "number"
        ? c.value
        : c.kind === "text"
          ? c.lead + c.body + c.trail
          : otherValue[c.value as Exclude<Other, "missing">];
function resolve(history: History): Plan {
    const params: Record<string, unknown> = {};
    for (const key of ["latitude", "longitude"] as const) {
        const c = history[key];
        if (!(c.kind === "other" && c.value === "missing")) params[key] = paramValue(c);
    }
    return { history, params };
}

// --- Model -----------------------------------------------------------------

type Expected =
    | { outcome: "accepted"; latitude: number; longitude: number }
    | { outcome: "rejected" };

// The coercion and the range, from the README. `Number` is the authority it
// names for string syntax; a blank string (only characters that `\s`
// matches, the same set Number skips) has no number.
function coerce(value: unknown, limit: number): number | undefined {
    const n =
        typeof value === "number"
            ? value
            : typeof value === "string" && /\S/.test(value)
              ? Number(value)
              : undefined;
    return n !== undefined && Number.isFinite(n) && n >= -limit && n <= limit ? n : undefined;
}
function model(plan: Plan): Expected {
    const latitude = coerce(plan.params.latitude, 90);
    const longitude = coerce(plan.params.longitude, 180);
    return latitude === undefined || longitude === undefined
        ? { outcome: "rejected" }
        : { outcome: "accepted", latitude, longitude };
}

// --- Driver ----------------------------------------------------------------

// One broker for the file: starting one costs about 120 ms, and the action
// keeps no state between calls. The service module loads inside the driver,
// so a module that throws while it loads is an observed outcome that the
// laws judge, not a file that cannot run.
let started: Promise<ServiceBroker> | undefined;
const broker = () => {
    started ??= (async () => {
        const { default: weatherService } = await import("../../services/weather.service");
        const b = new ServiceBroker({ logger: false });
        b.createService(weatherService as unknown as ServiceSchema);
        await b.start();
        return b;
    })();
    return started;
};
afterAll(async () => {
    const b = await started?.catch(() => undefined);
    await b?.stop();
});

type Requests = Array<{ url: string; query: Array<[string, string]> }>;
async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
    const requests: Requests = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        requests.push({ url: url.origin + url.pathname, query: [...url.searchParams.entries()] });
        return new Response(JSON.stringify(mockWeatherData), {
            headers: { "content-type": "application/json" },
        });
    }) as typeof fetch;
    try {
        const b = await broker();
        await b.call("weather.getCurrentWeather", plan.params);
        observe("outcome", { kind: "resolved" });
    } catch (error) {
        const e = error as { code?: unknown; type?: unknown };
        observe("outcome", { kind: "rejected", code: e.code, type: e.type });
    } finally {
        globalThis.fetch = realFetch;
    }
    observe("upstream requests", requests);
}

// --- Checks ----------------------------------------------------------------

const read = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
    trace.find((o) => o.checkpoint === checkpoint)?.value;

const acceptance = "acceptance";
function checkAcceptance(
    _plan: Plan,
    trace: ReadonlyArray<Observation>,
    expected: Expected,
): Verdict {
    if (expected.outcome !== "accepted") return pass;
    return differs("outcome", acceptance, read(trace, "outcome"), { kind: "resolved" }) ?? pass;
}

const rejection = "rejection";
function checkRejection(
    _plan: Plan,
    trace: ReadonlyArray<Observation>,
    expected: Expected,
): Verdict {
    if (expected.outcome !== "rejected") return pass;
    return (
        differs("outcome", rejection, read(trace, "outcome"), {
            kind: "rejected",
            code: 422,
            type: "VALIDATION_ERROR",
        }) ??
        differs(
            "upstream requests",
            rejection,
            (read(trace, "upstream requests") as Requests).length,
            0,
        ) ??
        pass
    );
}

const forwarding = "exact forwarding";
// The decision that -0 and 0 are the same coordinate: compare after `+ 0`,
// which turns -0 into 0 and leaves every other number as it is.
const sameZero = (n: number) => n + 0;
function checkForwarding(
    _plan: Plan,
    trace: ReadonlyArray<Observation>,
    expected: Expected,
): Verdict {
    if (expected.outcome !== "accepted") return pass;
    const requests = read(trace, "upstream requests") as Requests;
    const lengthDiffers = differs(
        "upstream requests",
        forwarding,
        requests.length,
        1,
        "Open-Meteo did not get exactly one request",
    );
    if (lengthDiffers) return lengthDiffers;
    const [request] = requests;
    const query = Object.fromEntries(request.query);
    return (
        differs(
            "upstream requests",
            forwarding,
            request.url,
            "https://api.open-meteo.com/v1/forecast",
        ) ??
        differs("upstream requests", forwarding, request.query.map(([k]) => k).sort(), [
            "current",
            "latitude",
            "longitude",
        ]) ??
        differs(
            "upstream requests",
            forwarding,
            {
                latitude: sameZero(Number(query.latitude)),
                longitude: sameZero(Number(query.longitude)),
            },
            { latitude: sameZero(expected.latitude), longitude: sameZero(expected.longitude) },
            "the forwarded coordinates do not read back as the accepted numbers",
        ) ??
        differs(
            "upstream requests",
            forwarding,
            query.current,
            "temperature_2m,relative_humidity_2m,rain,weather_code",
        ) ??
        pass
    );
}

// --- Reach -----------------------------------------------------------------

const isBound = (n: number) => Math.abs(n) === 90 || Math.abs(n) === 180;
const pastBound = (n: number) => bounds.slice(4).includes(n);
function reached(
    plan: Plan,
    _trace: ReadonlyArray<Observation>,
    expected: Expected,
): Array<string> {
    const states: Array<string> = [expected.outcome];
    const { latitude, longitude } = plan.history;
    const both = [latitude, longitude];
    if (expected.outcome === "accepted") {
        if (isBound(expected.latitude) || isBound(expected.longitude)) states.push("at a bound");
        if (Object.is(expected.latitude, -0) || Object.is(expected.longitude, -0))
            states.push("negative zero");
        if (both.some((c) => c.kind === "text" && /^-?0[xob]|e/i.test(c.body)))
            states.push("non-decimal syntax");
        if (both.some((c) => c.kind === "text" && (c.lead + c.trail).length > 0))
            states.push("padded text");
    }
    if (both.some((c) => c.kind === "number" && pastBound(c.value)))
        states.push("just past a bound");
    if (both.some((c) => c.kind === "text" && !/\S/.test(c.lead + c.body + c.trail)))
        states.push("blank text");
    if (both.some((c) => c.kind === "other" && c.value === "repeated"))
        states.push("repeated parameter");
    if (both.some((c) => c.kind === "other" && c.value === "missing")) states.push("missing");
    if (both.some((c) => c.kind === "other" && c.value !== "missing" && c.value !== "repeated"))
        states.push("not a number or string");
    return states;
}

const num = (value: number): Coordinate => ({ kind: "number", value });
const text = (b: string, lead = "", trail = ""): Coordinate => ({
    kind: "text",
    lead,
    body: b,
    trail,
});
const other = (value: Other): Coordinate => ({ kind: "other", value });
const constructed = [
    {
        name: "at the bounds",
        enters: ["accepted", "at a bound"],
        build: (): History => ({ latitude: num(-90), longitude: num(180) }),
    },
    {
        name: "just past a bound",
        enters: ["rejected", "just past a bound"],
        build: (base: History): History => ({
            latitude: num(90.00000000000001),
            longitude: base.longitude,
        }),
    },
    {
        name: "hex and exponent text",
        enters: ["accepted", "non-decimal syntax"],
        build: (): History => ({ latitude: text("0x10"), longitude: text("4.2e1") }),
    },
    {
        name: "padded text",
        enters: ["accepted", "padded text"],
        build: (): History => ({
            latitude: text("5", "\u2003", "\ufeff"),
            longitude: text("-7.5", "\n"),
        }),
    },
    {
        name: "blank text",
        enters: ["rejected", "blank text"],
        build: (base: History): History => ({
            latitude: text("", " ", "\t"),
            longitude: base.longitude,
        }),
    },
    {
        name: "repeated parameter",
        enters: ["rejected", "repeated parameter"],
        build: (): History => ({ latitude: other("repeated"), longitude: num(0) }),
    },
    {
        name: "missing",
        enters: ["rejected", "missing"],
        build: (base: History): History => ({
            latitude: base.latitude,
            longitude: other("missing"),
        }),
    },
    {
        name: "not a number or string",
        enters: ["rejected", "not a number or string"],
        build: (): History => ({ latitude: num(1), longitude: other("object") }),
    },
    {
        name: "negative zero",
        enters: ["accepted", "negative zero"],
        build: (): History => ({ latitude: text("-0"), longitude: num(-0) }),
    },
];

const histories = {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261205],
    states: [
        "accepted",
        "rejected",
        "at a bound",
        "just past a bound",
        "non-decimal syntax",
        "padded text",
        "blank text",
        "repeated parameter",
        "missing",
        "not a number or string",
        "negative zero",
    ],
    constructed,
};
// Every law reads the same histories, model and driver; only the check differs.
const shared = { histories, resolve, model, reached, driver };
const limits = "Called through the broker, not the HTTP gateway's query parsing.";

oracleProperty({
    id: "weather-coordinates-acceptance",
    owns: ["services/weather.service.ts#before", "services/weather.service.ts#fetchWeatherData"],
    law: {
        statement:
            "For every latitude and longitude that the coercion turns into a finite number inside [-90, 90] and [-180, 180], the call succeeds while Open-Meteo answers with a valid payload.",
        authority: 'README.md, "Weather API and tests"',
        limits,
    },
    ...shared,
    check: checkAcceptance,
    calibrations: [
        {
            name: "a bound rejected",
            law: acceptance,
            history: { constructed: "at the bounds" },
            corrupt: (trace) =>
                trace.map((o) =>
                    o.checkpoint === "outcome"
                        ? { ...o, value: { kind: "rejected", code: 422, type: "VALIDATION_ERROR" } }
                        : o,
                ),
        },
    ],
});

oracleProperty({
    id: "weather-coordinates-rejection",
    owns: ["services/weather.service.ts#before", "services/weather.service.ts#fetchWeatherData"],
    law: {
        statement:
            "For every pair where a coordinate has no number, a non-finite one, or one outside its range, the call fails with 422 VALIDATION_ERROR and Open-Meteo gets no request.",
        authority:
            "The 422 response in the action's JSDoc (services/weather.service.ts); decision by Huynh Duc Dung (GitHub jellydn), 2026-12-05: a rejected call never calls Open-Meteo, and a repeated query parameter is rejected.",
        limits,
    },
    ...shared,
    check: checkRejection,
    calibrations: [
        {
            name: "a request sent before rejecting",
            law: rejection,
            history: { constructed: "just past a bound" },
            corrupt: (trace) =>
                trace.map((o) =>
                    o.checkpoint === "upstream requests"
                        ? {
                              ...o,
                              value: [{ url: "https://api.open-meteo.com/v1/forecast", query: [] }],
                          }
                        : o,
                ),
        },
    ],
});

oracleProperty({
    id: "weather-coordinates-forwarding",
    owns: ["services/weather.service.ts#before", "services/weather.service.ts#fetchWeatherData"],
    law: {
        statement:
            "For every accepted pair, Open-Meteo gets exactly one request at its forecast URL whose latitude and longitude read back with Number as exactly the accepted numbers (with -0 and 0 the same coordinate), in order, and whose only other key is the fixed current list.",
        authority:
            'README.md, "Weather API and tests": "Test mocks deliberately echo the query to detect forwarding errors."; decision by Huynh Duc Dung (GitHub jellydn), 2026-12-05: -0 and 0 are the same coordinate.',
        limits,
    },
    ...shared,
    check: checkForwarding,
    calibrations: [
        {
            name: "coordinates swapped",
            law: forwarding,
            history: { constructed: "hex and exponent text" },
            corrupt: (trace) =>
                trace.map((o) =>
                    o.checkpoint === "upstream requests"
                        ? {
                              ...o,
                              value: (o.value as Requests).map((r) => ({
                                  ...r,
                                  query: r.query.map(([k, v]): [string, string] => [
                                      k === "latitude"
                                          ? "longitude"
                                          : k === "longitude"
                                            ? "latitude"
                                            : k,
                                      v,
                                  ]),
                              })),
                          }
                        : o,
                ),
        },
    ],
});
