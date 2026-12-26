// @vitest-environment node
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  hasDatabaseUri,
  isConcurrentDeployRace,
  isLoopbackPostgresUri,
  isTransientDbError,
  runDbSetup,
  withBuildSecret,
} from "./db-setup.mjs";

const scriptPath = fileURLToPath(new URL("./db-setup.mjs", import.meta.url));

type CommandResult = { status: number; output: string };

function recordsCalls(results: CommandResult[]) {
  const calls: string[][] = [];
  let index = 0;
  const runCommand = async (args: string[]) => {
    calls.push(args);
    const result = results[index] ?? { status: 0, output: "" };
    index += 1;
    return result;
  };
  return { calls, runCommand };
}

describe("runDbSetup", () => {
  it("no-ops without DATABASE_URI and runs no commands", async () => {
    const { calls, runCommand } = recordsCalls([]);
    const lines: string[] = [];
    const result = await runDbSetup({
      env: {},
      runCommand,
      log: (line: string) => lines.push(line),
    });

    expect(result).toEqual({ status: "skipped" });
    expect(calls).toEqual([]);
    expect(lines.join("\n")).toContain("DATABASE_URI is not set");
  });

  it("treats a blank DATABASE_URI as absent", async () => {
    const { calls, runCommand } = recordsCalls([]);
    const result = await runDbSetup({
      env: { DATABASE_URI: "   " },
      runCommand,
      log: () => {},
    });

    expect(result.status).toBe("skipped");
    expect(calls).toEqual([]);
  });

  it("runs migrations then the bootstrap seed when DATABASE_URI is set", async () => {
    const { calls, runCommand } = recordsCalls([
      { status: 0, output: "" },
      { status: 0, output: "Bootstrap seed complete: 13 products created" },
    ]);
    const lines: string[] = [];
    const result = await runDbSetup({
      env: { DATABASE_URI: "postgres://localhost/gemprint" },
      runCommand,
      log: (line: string) => lines.push(line),
    });

    expect(result).toEqual({ status: "ok" });
    expect(calls).toEqual([["migrate"], ["bootstrap-seed"]]);
    expect(lines.join("\n")).toContain("13 products created");
  });

  it("injects a build-only PAYLOAD_SECRET for the child commands", async () => {
    const envs: (Record<string, string | undefined> | undefined)[] = [];
    const runCommand = async (
      _args: string[],
      options?: { env?: Record<string, string | undefined> }
    ) => {
      envs.push(options?.env);
      return { status: 0, output: "" };
    };

    await runDbSetup({
      env: { DATABASE_URI: "postgres://localhost/gemprint" },
      runCommand,
      log: () => {},
    });

    expect(envs).toHaveLength(2);
    for (const env of envs) {
      expect(env?.PAYLOAD_SECRET).toBeTruthy();
      expect(env?.DATABASE_URI).toBe("postgres://localhost/gemprint");
    }
  });

  it("auto-confirms the migrate dev-mode prompt via stdin", async () => {
    const inputs: (string | undefined)[] = [];
    const runCommand = async (
      _args: string[],
      options?: { env?: Record<string, string | undefined>; input?: string }
    ) => {
      inputs.push(options?.input);
      return { status: 0, output: "" };
    };

    await runDbSetup({
      env: { DATABASE_URI: "postgres://localhost/gemprint" },
      runCommand,
      log: () => {},
    });

    // The migrate step answers the interactive "dev-mode push" confirmation;
    // the bootstrap seed never prompts, so it gets no stdin.
    expect(inputs).toEqual(["y\n", undefined]);
  });

  it("retries after a concurrent-deploy race and treats it as success", async () => {
    const { calls, runCommand } = recordsCalls([
      {
        status: 1,
        output:
          'error: duplicate key value violates unique constraint "payload_migrations_name_idx"',
      },
      { status: 0, output: "" },
      { status: 0, output: "" },
    ]);
    const result = await runDbSetup({
      env: { DATABASE_URI: "postgres://localhost/gemprint" },
      runCommand,
      log: () => {},
      sleepFn: async () => {},
    });

    expect(result.status).toBe("ok");
    expect(calls.map((args) => args[0])).toEqual([
      "migrate",
      "migrate",
      "bootstrap-seed",
    ]);
  });

  it("fails without retrying on a real error and never seeds", async () => {
    const runCommand = vi.fn(async () => ({
      status: 1,
      output: 'syntax error at or near "CREAT"',
    }));

    await expect(
      runDbSetup({
        env: { DATABASE_URI: "postgres://localhost/gemprint" },
        runCommand,
        log: () => {},
        sleepFn: async () => {},
      })
    ).rejects.toThrow(/migrations failed/);
    expect(runCommand).toHaveBeenCalledTimes(1);
  });

  it("retries after a transient database error and treats it as success", async () => {
    const { calls, runCommand } = recordsCalls([
      { status: 1, output: "connect ECONNREFUSED 127.0.0.1:5432" },
      { status: 0, output: "" },
      { status: 0, output: "" },
    ]);
    const result = await runDbSetup({
      env: { DATABASE_URI: "postgres://localhost/gemprint" },
      runCommand,
      log: () => {},
      sleepFn: async () => {},
    });

    expect(result.status).toBe("ok");
    expect(calls.map((args) => args[0])).toEqual([
      "migrate",
      "migrate",
      "bootstrap-seed",
    ]);
  });

  it("fails after exhausting retries on a persistent transient error", async () => {
    const runCommand = vi.fn(async () => ({
      status: 1,
      output: "Connection terminated unexpectedly",
    }));

    await expect(
      runDbSetup({
        env: { DATABASE_URI: "postgres://localhost/gemprint" },
        runCommand,
        log: () => {},
        sleepFn: async () => {},
      })
    ).rejects.toThrow(/migrations failed/);
    expect(runCommand).toHaveBeenCalledTimes(3);
  });
});

describe("isLoopbackPostgresUri", () => {
  it("recognises loopback hosts in postgres connection strings", () => {
    expect(isLoopbackPostgresUri("postgres://localhost/gemprint")).toBe(true);
    expect(
      isLoopbackPostgresUri("postgresql://user:pass@127.0.0.1:5432/gemprint")
    ).toBe(true);
    expect(isLoopbackPostgresUri("postgres://[::1]:5432/gemprint")).toBe(true);
  });

  it("ignores remote hosts and invalid strings", () => {
    expect(
      isLoopbackPostgresUri(
        "postgres://user:pass@ep-abc-123.us-east-2.aws.neon.tech:5432/gemprint"
      )
    ).toBe(false);
    expect(isLoopbackPostgresUri("not a url")).toBe(false);
    expect(isLoopbackPostgresUri(undefined)).toBe(false);
  });
});

describe("hasDatabaseUri", () => {
  it("treats a loopback DATABASE_URI as absent on Vercel builds", () => {
    expect(
      hasDatabaseUri({
        DATABASE_URI: "postgres://localhost/gemprint",
        VERCEL: "1",
      })
    ).toBe(false);
    expect(
      hasDatabaseUri({
        DATABASE_URI: "postgres://127.0.0.1:5432/gemprint",
        VERCEL: "1",
      })
    ).toBe(false);
  });

  it("keeps a remote DATABASE_URI on Vercel builds", () => {
    expect(
      hasDatabaseUri({
        DATABASE_URI:
          "postgres://user:pass@ep-abc-123.us-east-2.aws.neon.tech:5432/gemprint",
        VERCEL: "1",
      })
    ).toBe(true);
  });

  it("keeps a loopback DATABASE_URI for local builds", () => {
    expect(
      hasDatabaseUri({ DATABASE_URI: "postgres://localhost/gemprint" })
    ).toBe(true);
  });
});

describe("isConcurrentDeployRace", () => {
  it("recognises duplicate / already-exists errors", () => {
    expect(isConcurrentDeployRace("duplicate key value violates")).toBe(true);
    expect(isConcurrentDeployRace('relation "products" already exists')).toBe(
      true
    );
    expect(isConcurrentDeployRace("UNIQUE constraint failed")).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(isConcurrentDeployRace("connection refused")).toBe(false);
    expect(isConcurrentDeployRace(undefined)).toBe(false);
  });
});

describe("isTransientDbError", () => {
  it("recognises transient connection errors", () => {
    expect(isTransientDbError("connect ECONNREFUSED 127.0.0.1:5432")).toBe(
      true
    );
    expect(isTransientDbError("Connection terminated unexpectedly")).toBe(true);
    expect(
      isTransientDbError("could not connect to server: Connection timed out")
    ).toBe(true);
    expect(
      isTransientDbError("command timed out after 300000ms (ETIMEDOUT)")
    ).toBe(true);
    expect(isTransientDbError("the database system is starting up")).toBe(true);
    expect(isTransientDbError("too many connections")).toBe(true);
  });

  it("ignores non-transient errors", () => {
    expect(isTransientDbError('syntax error at or near "CREAT"')).toBe(false);
    expect(isTransientDbError("password authentication failed")).toBe(false);
    expect(isTransientDbError(undefined)).toBe(false);
  });
});

describe("withBuildSecret", () => {
  it("keeps a configured PAYLOAD_SECRET", () => {
    const env = { PAYLOAD_SECRET: "a-real-secret-of-32-or-more-chars" };
    expect(withBuildSecret(env)).toBe(env);
  });

  it("injects a build-only secret when PAYLOAD_SECRET is absent", () => {
    const env = { DATABASE_URI: "postgres://localhost/gemprint" };
    const result = withBuildSecret(env);
    const secret = result.PAYLOAD_SECRET;
    expect(secret).toBeTruthy();
    expect(secret?.length).toBeGreaterThanOrEqual(32);
    expect(result.DATABASE_URI).toBe(env.DATABASE_URI);
  });

  it("treats a blank PAYLOAD_SECRET as absent without mutating input", () => {
    const env = { PAYLOAD_SECRET: "   " };
    const result = withBuildSecret(env);
    expect(result.PAYLOAD_SECRET).toBeTruthy();
    expect(env.PAYLOAD_SECRET).toBe("   ");
  });
});

describe("db-setup.mjs CLI", () => {
  it("exits 0 as a no-op when DATABASE_URI is absent", () => {
    const output = execFileSync(process.execPath, [scriptPath], {
      env: { ...process.env, DATABASE_URI: "" },
      encoding: "utf8",
    });
    expect(output).toContain("skipping Payload migrations");
  });
});
