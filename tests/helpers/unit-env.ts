// Minimal, valid environment for unit tests (no network services are contacted).
process.env.DATABASE_URL ??= "postgresql://unit:unit@127.0.0.1:1/unit";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "unit-test-anon-key-0000000000";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "unit-test-service-key-000000000";
process.env.APP_ENV = "test";
process.env.REDIS_URL = "";
process.env.LOG_LEVEL = "silent";
process.env.TRUST_PROXY_HEADERS = "true";
