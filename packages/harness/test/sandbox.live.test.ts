/** Proves isolation against a real daemon. Needs SANDBOX_TEST_IMAGE (a local image with sh, tar, sleep). */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sandbox } from "../src/index.ts";

const image = process.env.SANDBOX_TEST_IMAGE;
if (!image) console.warn("SKIPPED: live sandbox tests need SANDBOX_TEST_IMAGE; isolation is NOT verified by this run");

describe.skipIf(!image)("live sandbox", () => {
  let box: Sandbox;
  let root: string;
  const sh = (script: string) => box.exec(["sh", "-c", script]);

  beforeAll(async () => {
    process.env.HOST_CANARY = "canary-should-not-leak";
    root = realpathSync(mkdtempSync(join(tmpdir(), "box-")));
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, "src/a.ts"), "hello");
    writeFileSync(join(root, "-C"), "odd name");
    writeFileSync(join(root, ".env"), "SECRET=fake");
    writeFileSync(join(root, ".env.local"), "SECRET=fake");
    writeFileSync(join(root, ".git/config"), "x");
    symlinkSync("/etc/hosts", join(root, "link"));
    box = await Sandbox.start(image!);
  }, 60_000);
  afterAll(async () => {
    await box?.destroy();
    if (root) rmSync(root, { recursive: true, force: true });
    delete process.env.HOST_CANARY;
  });

  test("copies only permitted files, byte for byte", async () => {
    const { skipped } = await box.copyIn(root);
    expect(skipped.map((s) => s.path).sort()).toEqual([".env", ".env.local", "link"]);
    const found = await sh("cd /work && find . -mindepth 1 | sort");
    expect(found.stdout.trim().split("\n")).toEqual(["./-C", "./src", "./src/a.ts"]);
    expect((await sh("cat /work/src/a.ts")).stdout).toBe("hello");
  });
  test("has only a loopback interface and no routes", async () => {
    const interfaces = (await sh("tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '")).stdout.trim().split("\n");
    // Kernels may list inert tunnel devices even with --network none; none of them can be up.
    const up = (await sh('for i in /sys/class/net/*; do f=$(cat $i/flags); [ $((f & 1)) -eq 1 ] && basename $i; done; true')).stdout.trim();
    expect(interfaces).toContain("lo");
    expect(up).toBe("lo");
    expect((await sh("tail -n +2 /proc/net/route")).stdout.trim()).toBe("");
  });
  test("has no host mounts or docker socket", async () => {
    const mounts = (await sh("cat /proc/mounts")).stdout;
    expect(mounts).not.toMatch(/virtiofs|osxfs|fakeowner|\/Users\/|\/mnt\/mac/);
    expect((await sh("test -e /var/run/docker.sock || test -e /Users || test -e /mnt/mac")).exitCode).not.toBe(0);
  });
  test("does not receive host environment variables", async () => {
    const env = (await sh("env")).stdout;
    expect(env).not.toContain("canary-should-not-leak");
    expect(env).not.toContain("HOST_CANARY");
  });
  test("is unprivileged with a read-only root", async () => {
    expect((await sh("id -u")).stdout.trim()).toBe("1000");
    const status = (await sh("cat /proc/self/status")).stdout;
    expect(status).toMatch(/CapEff:\s+0000000000000000/);
    expect(status).toMatch(/NoNewPrivs:\s+1/);
    expect((await sh("touch /etc/x")).exitCode).not.toBe(0);
    expect((await sh("touch /work/ok")).exitCode).toBe(0);
  });
  test("caps output", async () => {
    const result = await sh("head -c 1000000 /dev/zero");
    expect(result.truncated).toBe(true);
    expect(result.stdout.length).toBe(200_000);
  });
  test("a timeout destroys the container", async () => {
    const result = await box.exec(["sleep", "30"], 1_000);
    expect(result.timedOut).toBe(true);
    expect(box.exec(["true"])).rejects.toThrow("destroyed");
  }, 30_000);
});
