import { config } from "dotenv";

// Integration tests run against the local Supabase stack (`npx supabase start`).
// .env.test (optional) overrides .env.local.
config({ path: ".env.test", override: false, quiet: true });
config({ path: ".env.local", override: false, quiet: true });
process.env.APP_ENV = "test";
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? "silent";
