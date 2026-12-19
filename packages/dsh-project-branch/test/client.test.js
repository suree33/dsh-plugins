import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = path.dirname(import.meta.dirname);

const loadClient = () => {
  const source = readFileSync(path.join(root, "client.js"), "utf-8");
  const registrations = [];
  const previousWindow = globalThis.window;

  globalThis.window = {
    __ModuleLoader__: {
      load(entry) {
        registrations.push(entry);
      },
    },
  };

  try {
    // oxlint-disable-next-line sonarjs/code-eval -- run this package's own client bundle with a stubbed module loader
    vm.runInThisContext(source, { filename: "client.js" });
  } finally {
    if (previousWindow === undefined) {
      Reflect.deleteProperty(globalThis, "window");
    } else {
      globalThis.window = previousWindow;
    }
  }

  assert.equal(
    registrations.length,
    1,
    "client.js registers exactly one module"
  );

  const [registration] = registrations;

  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol("Fragment"),
    useEffect: () => {},
    useState: (initial) => [initial, () => {}],
  };

  const plugin = registration.factory((id) => {
    if (id === "react") {
      return React;
    }

    throw new Error(`unexpected client module request: ${id}`);
  });

  return { registration, plugin };
};

const { registration, plugin } = loadClient();

const {
  parseGitHead,
  parseGitDir,
  joinGitHeadPath,
  joinPath,
  parentPath,
  locateHeadPath,
  baseName,
  projectNameOf,
  sessionFileAddress,
} = plugin.internals;

const readMissing = async () => ({
  ok: false,
  error: { code: "workspace-file/not-found" },
});

const readerFor =
  (files, requested = []) =>
  async (filePath) => {
    requested.push(filePath);

    if (files.has(filePath)) {
      return { ok: true, value: { text: files.get(filePath) } };
    }

    return readMissing();
  };

test("module id equals the package name and declares the required client services", () => {
  assert.equal(registration.id, "dsh-project-branch");

  for (const service of [
    "slots",
    "locale",
    "remote",
    "remote.workspaceFiles",
  ]) {
    assert.ok(plugin.inject.includes(service), `plugin injects ${service}`);
  }
});

test("parseGitHead reads branch refs, nested names, and detached commits", () => {
  assert.deepEqual(parseGitHead("ref: refs/heads/main\n"), {
    kind: "branch",
    name: "main",
  });
  assert.deepEqual(parseGitHead("ref: refs/heads/feature/foo-bar\r\n"), {
    kind: "branch",
    name: "feature/foo-bar",
  });
  assert.deepEqual(parseGitHead("ref: refs/tags/v1.0\n"), {
    kind: "ref",
    name: "refs/tags/v1.0",
  });

  const sha = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(parseGitHead(`${sha}\n`), {
    kind: "detached",
    name: "0123456",
  });

  const sha256 = "a".repeat(64);
  assert.deepEqual(parseGitHead(`${sha256}\n`), {
    kind: "detached",
    name: "aaaaaaa",
  });
  assert.equal(parseGitHead(""), null);
  assert.equal(parseGitHead("ref: \n"), null);
  assert.equal(parseGitHead("not a head file"), null);
  assert.equal(parseGitHead("0123456789abcdef\n"), null);
});

test("parseGitDir reads only a gitdir pointer line", () => {
  assert.equal(
    parseGitDir("gitdir: /repo/.git/worktrees/dsh-1\n"),
    "/repo/.git/worktrees/dsh-1"
  );
  assert.equal(
    parseGitDir("gitdir: ../.git/worktrees/w\r\n"),
    "../.git/worktrees/w"
  );
  assert.equal(parseGitDir("gitdir:\n"), null);
  assert.equal(parseGitDir("ref: refs/heads/main\n"), null);
  assert.equal(parseGitDir(null), null);
});

test("joinGitHeadPath resolves absolute, Windows, and relative gitdir targets", () => {
  assert.equal(
    joinGitHeadPath("/repo/.git/worktrees/w", "/repo/.agents/worktrees/w"),
    "/repo/.git/worktrees/w/HEAD"
  );
  assert.equal(
    joinGitHeadPath("/repo/.git/worktrees/w/", "/repo"),
    "/repo/.git/worktrees/w/HEAD"
  );
  assert.equal(
    joinGitHeadPath("C:\\repo\\.git\\worktrees\\w", "C:\\repo"),
    "C:/repo/.git/worktrees/w/HEAD"
  );
  assert.equal(
    joinGitHeadPath("../../.git/worktrees/w", "/repo/.agents/worktrees/w"),
    "/repo/.agents/.git/worktrees/w/HEAD"
  );
  assert.equal(joinGitHeadPath("../../.git/worktrees/w", undefined), null);
  assert.equal(joinGitHeadPath("", "/repo"), null);
});

test("projectNameOf prefers the Workspace title and falls back through the paths", () => {
  assert.equal(
    projectNameOf("My project", "/repo", "/repo/.agents/worktrees/w"),
    "My project"
  );
  assert.equal(projectNameOf("   ", "/repo/packages/app/", "/other"), "app");
  assert.equal(
    projectNameOf(undefined, "", "/home/user/dsh-plugins"),
    "dsh-plugins"
  );
  assert.equal(projectNameOf(undefined, undefined), "");
});

test("baseName and joinPath handle POSIX, Windows, and trailing separators", () => {
  assert.equal(baseName("/home/user/dsh-plugins"), "dsh-plugins");
  assert.equal(baseName("/home/user/dsh-plugins/"), "dsh-plugins");
  assert.equal(baseName("C:\\repo\\packages\\app\\"), "app");
  assert.equal(baseName("/"), "/");
  assert.equal(baseName(""), "");
  assert.equal(joinPath("/repo", ".git/HEAD"), "/repo/.git/HEAD");
  assert.equal(joinPath("/repo/", "/etc/hosts"), "/etc/hosts");
  assert.equal(joinPath("C:\\repo", "packages\\app"), "C:/repo/packages/app");
  assert.equal(joinPath("/", "HEAD"), "/HEAD");
});

test("parentPath walks to the filesystem root and stops there", () => {
  assert.equal(parentPath("/home/user/repo/src"), "/home/user/repo");
  assert.equal(parentPath("/home"), "/");
  assert.equal(parentPath("/"), null);
  assert.equal(parentPath("C:\\repo\\src"), "C:/repo");
  assert.equal(parentPath("C:\\repo"), "C:/");
  assert.equal(parentPath("C:/"), null);
  assert.equal(parentPath("//server/share/a/b"), "//server/share/a");
  assert.equal(parentPath("//server/share/a"), "//server/share");
  assert.equal(parentPath("//server/share"), null);
  assert.equal(parentPath("relative/path"), null);
});

test("locateHeadPath finds the nearest repository above a nested directory", async () => {
  const requested = [];
  const files = new Map([["/repo/.git/HEAD", "ref: refs/heads/main\n"]]);
  const read = readerFor(files, requested);

  assert.deepEqual(await locateHeadPath("/repo/packages/app", read), {
    headPath: "/repo/.git/HEAD",
    branch: { kind: "branch", name: "main" },
  });
  assert.deepEqual(requested, [
    "/repo/packages/app/.git/HEAD",
    "/repo/packages/app/.git",
    "/repo/packages/.git/HEAD",
    "/repo/packages/.git",
    "/repo/.git/HEAD",
  ]);
});

test("locateHeadPath resolves a linked worktree through its .git file", async () => {
  const files = new Map([
    ["/repo/.agents/worktrees/w/.git", "gitdir: /repo/.git/worktrees/w\n"],
    ["/repo/.git/worktrees/w/HEAD", "ref: refs/heads/dsh-1234\n"],
  ]);

  const read = readerFor(files);

  assert.deepEqual(await locateHeadPath("/repo/.agents/worktrees/w", read), {
    headPath: "/repo/.git/worktrees/w/HEAD",
    branch: { kind: "branch", name: "dsh-1234" },
  });
});

test("locateHeadPath resolves relative worktree pointers against their directory", async () => {
  const files = new Map([
    ["/repo/sub/.git", "gitdir: ../.git/modules/sub\n"],
    ["/repo/.git/modules/sub/HEAD", "ref: refs/heads/sub-branch\n"],
  ]);

  const read = readerFor(files);

  assert.deepEqual(await locateHeadPath("/repo/sub", read), {
    headPath: "/repo/.git/modules/sub/HEAD",
    branch: { kind: "branch", name: "sub-branch" },
  });
});

test("locateHeadPath returns null without a repository and falls back to session-relative paths", async () => {
  assert.equal(await locateHeadPath("/not/a/repo", readMissing), null);

  const requested = [];

  const read = async (filePath) => {
    requested.push(filePath);

    return filePath === ".git/HEAD"
      ? { ok: true, value: { text: "ref: refs/heads/main\n" } }
      : { ok: false, error: { code: "workspace-file/not-found" } };
  };

  assert.deepEqual(await locateHeadPath(undefined, read), {
    headPath: ".git/HEAD",
    branch: { kind: "branch", name: "main" },
  });
  assert.deepEqual(requested, [".git/HEAD"]);
});

test("sessionFileAddress builds the file resource address grammar", () => {
  assert.equal(
    sessionFileAddress("s", ".git/HEAD"),
    "dsh-resource://file/session/s/.git/HEAD"
  );
  assert.equal(
    sessionFileAddress("s", "/etc/hosts"),
    "dsh-resource://file/session/s//etc/hosts"
  );
  assert.equal(
    sessionFileAddress("s", "C:\\repo\\.git\\HEAD"),
    "dsh-resource://file/session/s/C:/repo/.git/HEAD"
  );
  assert.equal(
    sessionFileAddress("s", "dir with space/a#b?c"),
    "dsh-resource://file/session/s/dir%20with%20space/a%23b%3Fc"
  );
});

test("apply registers locale dictionaries and the composer dock entry", () => {
  const calls = [];
  const remote = { read: async () => ({ ok: false, error: {} }) };

  const ctx = {
    effect(run, label) {
      const cleanup = run();
      calls.push(["effect", label, cleanup]);

      return cleanup;
    },
    locale: {
      register(namespace, dictionaries) {
        calls.push(["locale", namespace, dictionaries]);

        return () => {};
      },
    },
    slots: {
      inject(name, run) {
        calls.push(["inject", name]);

        return run();
      },
      register(options, component) {
        calls.push(["register", options, component]);

        return () => {};
      },
    },
    remote: { workspaceFiles: remote },
  };

  plugin.apply(ctx);

  const localeCall = calls.find((call) => call[0] === "locale");
  assert.ok(localeCall);
  const [, namespace, dictionaries] = localeCall;
  assert.equal(namespace, "dshProjectBranch");
  const keys = Object.keys(dictionaries.en).toSorted();

  for (const locale of ["en", "ja", "zh"]) {
    assert.deepEqual(
      Object.keys(dictionaries[locale]).toSorted(),
      keys,
      `${locale} dictionary keys match en`
    );

    for (const value of Object.values(dictionaries[locale])) {
      assert.match(value, /./u);
    }
  }

  const injectCall = calls.find((call) => call[0] === "inject");
  assert.deepEqual(injectCall, ["inject", "conversation.composer.dock"]);

  const registerCall = calls.find((call) => call[0] === "register");
  assert.ok(registerCall);

  const [, options] = registerCall;
  assert.equal(options.name, "conversation.composer.dock");
  assert.equal(options.id, "project-branch");
  assert.ok(options.order < 0);
  assert.equal(options.locale, "dshProjectBranch");

  const injected = options.inject();
  assert.equal(injected.remote.read, remote.read);
});

test("component passes its resource address as the single useResource argument", () => {
  let component;
  plugin.apply({
    effect: (run) => run(),
    locale: { register: () => () => {} },
    slots: {
      inject: (_name, run) => run(),
      register: (_options, registered) => {
        component = registered;

        return () => {};
      },
    },
    remote: { workspaceFiles: { read: async () => ({ ok: false }) } },
  });

  const resourceCalls = [];

  const element = component({
    sessionId: "session-1",
    remote: { read: async () => ({ ok: false }) },
    t: (key) => key,
    useProjection: () => "/repo/packages/app",
    useSessions: (selector) =>
      selector({ byId: { "session-1": { cwd: "/repo/packages/app" } } }),
    useWorkspaces: (selector) =>
      selector({
        items: [
          { title: "My Project", path: "/repo", sessionIds: ["session-1"] },
        ],
      }),
    useResource: (...args) => {
      resourceCalls.push(args);

      return { status: "none" };
    },
  });

  assert.equal(resourceCalls.length, 1);
  assert.equal(
    resourceCalls[0].length,
    1,
    "useResource takes the address as its only runtime argument"
  );
  assert.equal(resourceCalls[0][0], "");

  const text = [];

  const collect = (node) => {
    if (Array.isArray(node)) {
      for (const child of node) {
        collect(child);
      }

      return;
    }

    if (node?.children !== undefined) {
      for (const child of node.children) {
        collect(child);
      }

      return;
    }

    if (node !== null && node !== undefined) {
      text.push(String(node));
    }
  };

  collect(element);
  assert.ok(text.includes("My Project"), "project label is rendered");
});
