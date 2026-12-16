import ael
import ael.impl
import ael.ref

# ---------------------------------------------------------------------------
# Components
# ---------------------------------------------------------------------------

ael.Component("moleculer_services") {
    title = "Moleculer services"
    statement = "Groups the services that the broker loads from services/**/*.service.ts."
    description = "Services talk only through the broker (ctx.call, events, gateway aliases), so each one can run in its own process."
    forbids = [
        ael.Forbid(ref.component("broker_runtime")) {
            per = [ref.decision("broker_only_service_coupling")]
            reason = "Importing server.ts starts a second broker; services receive the broker through their context."
        }
        ael.Forbid(ref.component("tooling")) { reason = "Build and generation scripts write files and must never run inside a service." }
        ael.Forbid(ref.component("msw")) {
            per = [ref.constraint("production_never_loads_mocks")]
            reason = "Mocks are installed only by tests/start-server.ts."
        }
    ]
}

ael.Component("gateway") {
    parent = ref.component("moleculer_services")
    title = "API gateway"
    statement = "Serves HTTP through moleculer-web and builds REST routes from the rest fields of the services it discovers."
    implements = [ref.interface("rest_api")]
    forbids = [
        ael.Forbid(ref.component("greeter")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("product")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("weather")) { per = [ref.decision("broker_only_service_coupling")] }
    ]
}

ael.Component("greeter") {
    parent = ref.component("moleculer_services")
    title = "Greeter service"
    statement = "Demo service with the hello and welcome actions."
    forbids = [
        ael.Forbid(ref.component("gateway")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("product")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("weather")) { per = [ref.decision("broker_only_service_coupling")] }
    ]
}

ael.Component("product") {
    parent = ref.component("moleculer_services")
    title = "Product service"
    statement = "Accepts add-to-cart requests and owns the Zod DTOs that document them."
    uses = [ael.Use(ref.component("logger")) { purpose = "Logs parameter validation outside the service logger." }]
    forbids = [
        ael.Forbid(ref.component("gateway")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("greeter")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("weather")) { per = [ref.decision("broker_only_service_coupling")] }
    ]
}

ael.Component("weather") {
    parent = ref.component("moleculer_services")
    title = "Weather service"
    statement = "Validates coordinates and returns current weather from Open-Meteo."
    runtime = "moleculer_service_with_outbound_http"
    uses = [ael.Use(ref.component("open_meteo")) { purpose = "Fetches current conditions over HTTPS." }]
    forbids = [
        ael.Forbid(ref.component("gateway")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("greeter")) { per = [ref.decision("broker_only_service_coupling")] }
        ael.Forbid(ref.component("product")) { per = [ref.decision("broker_only_service_coupling")] }
    ]
    preserves = [ref.invariant("weather_coordinates_validated"), ref.invariant("weather_upstream_failures_are_502")]
}

ael.Component("broker_runtime") {
    title = "Broker runtime"
    statement = "Builds the broker options from moleculer.config.ts and the environment, starts the broker, and loads services by glob."
    description = "server.ts loads services/**/*.service.ts at runtime and never imports a service module."
    forbids = [
        ael.Forbid(ref.component("msw")) { per = [ref.constraint("production_never_loads_mocks")] }
    ]
}

ael.Component("logger") {
    title = "Shared logger"
    statement = "Pino logger for code that runs outside a broker context."
    forbids = [
        ael.Forbid(ref.component("moleculer_services")) { reason = "The logger is a leaf; services depend on it, never the reverse." }
        ael.Forbid(ref.component("msw")) {
            per = [ref.constraint("production_never_loads_mocks")]
            reason = "Services import the logger, so a mock import here would load in production."
        }
    ]
}

ael.Component("tooling") {
    title = "Build and generation tooling"
    statement = "Generates the OpenAPI document and SDK, bundles the server, and configures the Playwright run."
}

ael.Component("open_meteo") {
    external = True
    title = "Open-Meteo API"
    statement = "Public weather forecast HTTP API at api.open-meteo.com."
}

ael.Component("msw") {
    external = True
    title = "Mock Service Worker"
    statement = "HTTP mocking library used by the Playwright harness."
}

# ---------------------------------------------------------------------------
# Intent and reasoning
# ---------------------------------------------------------------------------

ael.Interface("rest_api") {
    mechanism = "api"
    title = "Public REST API"
    statement = "HTTP routes under /api built by moleculer-web autoAliases from each service's rest field, plus /api/health/check."
    compatibility = "Documented in the generated OpenAPI file and the TypeScript SDK; changing a route or response shape breaks SDK users."
}

ael.Decision("broker_only_service_coupling") {
    title = "Services couple only through the broker"
    statement = "A service never imports another service or server.ts; it reaches other services with ctx.call or events."
    rationale = "Calls through the broker are traced, can adopt the retry, circuit breaker and bulkhead policies that moleculer.config.ts defines but leaves disabled, and keep each service deployable on its own node, as the README (SERVICES) and docker-compose.yml (one container per service) intend."
    description = "server.ts currently ignores SERVICES and loads every service in each process, so per-node deployment is intended but not yet in effect."
    governs = [ref.component("moleculer_services")]
    rejected_alternatives = {
        direct_module_import = "Calls bypass the broker, so tracing no longer applies, the fault-tolerance policies cannot be turned on for them, and per-node deployment breaks."
    }
}

ael.Constraint("production_never_loads_mocks") {
    category = "policy"
    title = "Production never loads mocks"
    statement = "Production code never imports msw; only tests/start-server.ts installs the mocks before it imports server.ts."
    rationale = "README: 'production startup never loads these mocks'."
    scope = [ref.component("moleculer_services"), ref.component("broker_runtime"), ref.component("logger")]
}

ael.Invariant("weather_coordinates_validated") {
    category = "safety"
    title = "Weather coordinates are validated before any upstream call"
    statement = "getCurrentWeather rejects a missing, blank, non-numeric or out-of-range latitude or longitude with a 422 ValidationError and makes no upstream request; numeric strings are converted before the bounds apply."
    scope = [ref.component("weather")]
}

ael.Invariant("weather_upstream_failures_are_502") {
    category = "safety"
    title = "Upstream failures map to 502 without internal details"
    statement = "Every Open-Meteo failure returns WEATHER_UPSTREAM_ERROR with status 502 and only data.status or data.reason (network, timeout, invalid_json, invalid_payload)."
    description = "The Playwright suite covers the HTTP status, network, invalid_json and invalid_payload paths; only a unit test covers timeout, and it does not assert the error type."
    scope = [ref.component("weather")]
}

# ---------------------------------------------------------------------------
# Behavior
# ---------------------------------------------------------------------------

ael.Operation(ref.component("weather"), "get_current_weather") {
    interface = ref.interface("rest_api")
    title = "Get current weather"
    statement = "GET /api/weather validates coordinates, then fetches current conditions from Open-Meteo with a 5 second timeout."
    effects = ["io"]
    pre = ["latitude is in [-90, 90] and longitude in [-180, 180] after numeric conversion."]
    post = ["Returns the Open-Meteo payload; unknown upstream fields are kept and null measurements stay null."]
    errors = {
        VALIDATION_ERROR = "422 before any upstream request when a coordinate is missing, blank, non-numeric or out of range."
        WEATHER_UPSTREAM_ERROR = "502 with data.status for an HTTP error, or data.reason network, timeout, invalid_json or invalid_payload."
    }
    preserves = [ref.invariant("weather_coordinates_validated"), ref.invariant("weather_upstream_failures_are_502")]
}

ael.Operation(ref.component("product"), "add_to_cart") {
    interface = ref.interface("rest_api")
    title = "Add to cart"
    statement = "POST /api/product/cart validates the body against addCartSchema and echoes a confirmation."
    errors = {VALIDATION_ERROR = "422 when the body does not match the strict addCartSchema."}
}

# ---------------------------------------------------------------------------
# Bindings
# ---------------------------------------------------------------------------

impl.Bind(ref.component("gateway")) {
    owns = [impl.glob("services/api.service.ts")]
}

impl.Bind(ref.component("greeter")) {
    owns = [impl.glob("services/greeter.service.ts")]
}

impl.Bind(ref.component("product")) {
    owns = [impl.glob("services/product.service.ts"), impl.glob("services/dtos/**")]
}

impl.Bind(ref.component("weather")) {
    owns = [impl.glob("services/weather.service.ts")]
}

impl.Bind(ref.component("broker_runtime")) {
    owns = [impl.glob("server.ts"), impl.glob("moleculer.config.ts")]
    code = [impl.symbol("getMoleculerConfig")]
}

impl.Bind(ref.component("logger")) {
    owns = [impl.glob("logger.ts")]
}

impl.Bind(ref.component("tooling")) {
    owns = [
        impl.glob("cli.ts")
        impl.glob("openapi-ts.config.ts")
        impl.glob("tsup.config.ts")
        impl.glob("playwright.config.ts")
        impl.glob("wait-on.config.cjs")
    ]
}

impl.Bind(ref.component("msw")) {
    packages = ["msw", "msw/node"]
}

impl.Bind(ref.component("weather").operation("get_current_weather")) {
    code = [impl.symbol("weatherParamsSchema"), impl.symbol("weatherDataSchema")]
}

impl.Bind(ref.component("product").operation("add_to_cart")) {
    code = [impl.symbol("validateParams")]
}

impl.Bind(ref.invariant("weather_coordinates_validated")) {
    verified_by = [
        impl.file("test/oracles/weather-coordinates.oracle.test.ts")
        impl.symbol("test_weather_service::test_weather_getcurrentweather_action::should_reject_with_validationerror_when_coordinates_are_out_of_range", file="test/unit/services/weather.spec.ts")
    ]
}

impl.Bind(ref.invariant("weather_upstream_failures_are_502")) {
    verified_by = [
        impl.symbol("test_weather_service::test_weather_getcurrentweather_action::should_report_an_upstream_failure", file="test/unit/services/weather.spec.ts")
        impl.symbol("test_weather_service::test_weather_getcurrentweather_action::should_identify_an_upstream_timeout_without_exposing_internal_details", file="test/unit/services/weather.spec.ts")
        impl.file("tests/weather.spec.ts")
    ]
}
