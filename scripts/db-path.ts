import { loadEnvConfig, resetEnv, updateInitialEnv } from "@next/env";
import { resolveDbPath } from "../src/lib/db/client";

const log = {
  info() {},
  error(message: string) { throw new Error(`DB 경로의 환경 설정을 읽을 수 없습니다. ${message}`); },
};

/** Next.js가 dev/start 명령에 맞춰 읽은 환경에서 DB 경로를 구한다. */
export function resolveCliDbPath(): string {
  if (process.env.DATABASE_PATH !== undefined) return resolveDbPath();
  const mode: string | undefined = process.env.NODE_ENV;
  if (mode) {
    if (mode !== "development" && mode !== "production" && mode !== "test") {
      throw new Error("NODE_ENV는 development, production, test 중 하나로 지정하거나 DATABASE_PATH를 지정해 주세요.");
    }
    loadEnvConfig(process.cwd(), mode === "development", log, true);
    return resolveDbPath();
  }

  const pathFor = (mode: "development" | "production") => {
    // Next CLI가 설정하는 NODE_ENV는 .env 파일의 변수 확장에도 사용된다.
    Object.assign(process.env, { NODE_ENV: mode });
    updateInitialEnv({ NODE_ENV: mode });
    loadEnvConfig(process.cwd(), mode === "development", log, true);
    return resolveDbPath();
  };
  try {
    const dev = pathFor("development");
    const prod = pathFor("production");
    if (dev !== prod) {
      throw new Error("개발·운영 설정의 DB 경로가 다릅니다. NODE_ENV=development, NODE_ENV=production 또는 DATABASE_PATH로 대상을 지정해 주세요.");
    }
    return dev;
  } finally {
    updateInitialEnv({ NODE_ENV: mode });
    resetEnv();
  }
}
