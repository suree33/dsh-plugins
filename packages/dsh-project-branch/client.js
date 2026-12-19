const READ_RANGE = { offset: 1, limit: 4 };

const normalizePath = (value) => String(value).replaceAll("\\", "/");

const isAbsolutePath = (path) =>
  path.startsWith("/") || /^[A-Za-z]:\//u.test(path);

const stripTrailingSlashes = (path) => {
  let end = path.length;

  while (end > 0 && path.at(end - 1) === "/") {
    end -= 1;
  }

  return path.slice(0, end);
};

const stripLeadingDotSlash = (path) => {
  let start = 0;

  while (path.startsWith("./", start)) {
    start += 2;
  }

  return path.slice(start);
};

const joinPath = (base, child) => {
  const left = base === null || base === undefined ? "" : normalizePath(base);
  const right = stripLeadingDotSlash(normalizePath(child));

  if (right === "") {
    return left;
  }

  if (isAbsolutePath(right)) {
    return right;
  }

  if (left === "") {
    return right;
  }

  return `${stripTrailingSlashes(left)}/${right}`;
};

const collapsePath = (path) => {
  const normalized = normalizePath(path);
  let prefix = "";

  if (/^[A-Za-z]:\//u.test(normalized)) {
    prefix = normalized.slice(0, 3);
  } else if (normalized.startsWith("//")) {
    prefix = "//";
  } else if (normalized.startsWith("/")) {
    prefix = "/";
  }

  const parts = [];

  for (const part of normalized.slice(prefix.length).split("/")) {
    if (part !== "" && part !== ".") {
      if (part === "..") {
        const previous = parts.at(-1);

        if (previous !== undefined && previous !== "..") {
          parts.pop();
        } else if (prefix === "") {
          parts.push("..");
        }
      } else {
        parts.push(part);
      }
    }
  }

  return prefix + parts.join("/");
};

const baseName = (path) => {
  if (path === null || path === undefined || path === "") {
    return "";
  }

  const normalized = normalizePath(path);
  const trimmed = stripTrailingSlashes(normalized);

  if (trimmed === "") {
    return normalized;
  }

  const slash = trimmed.lastIndexOf("/");

  return slash === -1 ? trimmed : trimmed.slice(slash + 1);
};

const parseGitHead = (text) => {
  if (text === null || text === undefined) {
    return null;
  }

  const [line = ""] = String(text).split(/\r?\n/u);
  const trimmed = line.trim();

  if (trimmed === "") {
    return null;
  }

  if (trimmed.startsWith("ref:")) {
    const ref = trimmed.slice(4).trim();

    if (ref === "") {
      return null;
    }

    if (ref.startsWith("refs/heads/")) {
      const name = ref.slice("refs/heads/".length);

      return name === "" ? null : { kind: "branch", name };
    }

    return { kind: "ref", name: ref };
  }

  if (/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/iu.test(trimmed)) {
    return { kind: "detached", name: trimmed.slice(0, 7).toLowerCase() };
  }

  return null;
};

const parseGitDir = (text) => {
  if (text === null || text === undefined) {
    return null;
  }

  const [line = ""] = String(text).split(/\r?\n/u);
  const trimmed = line.trim();

  if (!trimmed.startsWith("gitdir:")) {
    return null;
  }

  const value = trimmed.slice("gitdir:".length).trim();

  return value === "" ? null : value;
};

const joinGitHeadPath = (gitDir, baseDir) => {
  if (gitDir === null || gitDir === undefined || gitDir === "") {
    return null;
  }

  const normalized = normalizePath(gitDir);
  let resolved = normalized;

  if (!isAbsolutePath(normalized)) {
    if (baseDir === null || baseDir === undefined || baseDir === "") {
      return null;
    }

    const base = normalizePath(baseDir);

    if (!isAbsolutePath(base)) {
      return null;
    }

    resolved = joinPath(base, normalized);
  }

  const collapsed = stripTrailingSlashes(collapsePath(resolved));

  return collapsed === "" ? "/HEAD" : `${collapsed}/HEAD`;
};

const parentPath = (value) => {
  const current = stripTrailingSlashes(normalizePath(value));

  if (current === "" || current === "/" || !isAbsolutePath(current)) {
    return null;
  }

  if (/^[A-Za-z]:$/u.test(current)) {
    return null;
  }

  if (current.startsWith("//")) {
    const parts = current.slice(2).split("/").filter(Boolean);

    if (parts.length <= 2) {
      return null;
    }
  }

  const slash = current.lastIndexOf("/");

  if (slash === -1) {
    return null;
  }

  if (slash === 0) {
    return "/";
  }

  const parent = current.slice(0, slash);

  if (/^[A-Za-z]:$/u.test(parent)) {
    return `${parent}/`;
  }

  return parent;
};

const projectNameOf = (workspaceTitle, ...paths) => {
  if (
    workspaceTitle !== null &&
    workspaceTitle !== undefined &&
    workspaceTitle.trim() !== ""
  ) {
    return workspaceTitle.trim();
  }

  for (const candidate of paths) {
    const name = baseName(candidate);

    if (name !== "") {
      return name;
    }
  }

  return "";
};

const encodeAddressSegment = (segment) =>
  encodeURIComponent(segment).replaceAll("%3A", ":");

const sessionFileAddress = (sessionId, path) => {
  const normalized = stripLeadingDotSlash(normalizePath(path));
  const encodedPath = normalized.split("/").map(encodeAddressSegment).join("/");

  return `dsh-resource://file/session/${encodeAddressSegment(String(sessionId))}/${encodedPath}`;
};

const directHead = async (read, directory) => {
  const headPath = joinPath(directory, ".git/HEAD");
  const result = await read(headPath);

  return result.ok
    ? { headPath, branch: parseGitHead(result.value.text) }
    : null;
};

const readHeadAt = async (read, headPath) => {
  const result = await read(headPath);

  return result.ok ? parseGitHead(result.value.text) : null;
};

const linkedHead = async (read, directory) => {
  const pointer = await read(joinPath(directory, ".git"));

  if (!pointer.ok) {
    return null;
  }

  const headPath = joinGitHeadPath(parseGitDir(pointer.value.text), directory);

  if (headPath === null) {
    return null;
  }

  const branch = await readHeadAt(read, headPath);

  return { headPath, branch };
};

const findRepository = async function findRepository(directory, read) {
  const direct = await directHead(read, directory);

  if (direct !== null) {
    return direct;
  }

  const linked = await linkedHead(read, directory);

  if (linked !== null) {
    return linked;
  }

  const parent = parentPath(directory);

  if (parent === null) {
    return null;
  }

  return findRepository(parent, read);
};

const locateHeadPath = async (sessionDir, read) => {
  const normalized =
    sessionDir === null || sessionDir === undefined || sessionDir === ""
      ? ""
      : normalizePath(sessionDir);

  if (normalized === "" || !isAbsolutePath(normalized)) {
    const direct = await directHead(read, "");

    if (direct !== null) {
      return direct;
    }

    return linkedHead(read, "");
  }

  return findRepository(normalized, read);
};

const resolveRepository = async (sessionId, dir, remote, signal, onLocated) => {
  try {
    const read = (path) => remote.read(sessionId, path, READ_RANGE, signal);
    const located = await locateHeadPath(dir, read);

    if (!signal.aborted) {
      onLocated(located);
    }
  } catch {
    if (!signal.aborted) {
      onLocated(null);
    }
  }
};

const readBranch = async (sessionId, remote, headPath, signal, setBranch) => {
  try {
    const result = await remote.read(sessionId, headPath, READ_RANGE, signal);

    if (signal.aborted) {
      return;
    }

    setBranch(result.ok ? parseGitHead(result.value.text) : null);
  } catch {
    if (!signal.aborted) {
      setBranch(null);
    }
  }
};

const increment = (value) => value + 1;

window.__ModuleLoader__.load({
  id: "dsh-project-branch",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const { useEffect, useState } = React;
    const NS = "dshProjectBranch";

    const dictionaries = {
      en: {
        projectTitle: "Project",
        branchTitle: "Branch",
        detachedTitle: "Detached HEAD ({commit})",
        ariaBoth: "Project {project}, branch {branch}",
        ariaProject: "Project {project}",
        ariaBranch: "Branch {branch}",
        ariaBothDetached: "Project {project}, detached HEAD {commit}",
        ariaBranchDetached: "Detached HEAD {commit}",
      },
      ja: {
        projectTitle: "プロジェクト",
        branchTitle: "ブランチ",
        detachedTitle: "Detached HEAD（{commit}）",
        ariaBoth: "プロジェクト {project}、ブランチ {branch}",
        ariaProject: "プロジェクト {project}",
        ariaBranch: "ブランチ {branch}",
        ariaBothDetached: "プロジェクト {project}、Detached HEAD（{commit}）",
        ariaBranchDetached: "Detached HEAD（{commit}）",
      },
      zh: {
        projectTitle: "项目",
        branchTitle: "分支",
        detachedTitle: "分离的 HEAD（{commit}）",
        ariaBoth: "项目 {project}，分支 {branch}",
        ariaProject: "项目 {project}",
        ariaBranch: "分支 {branch}",
        ariaBothDetached: "项目 {project}，分离的 HEAD {commit}",
        ariaBranchDetached: "分离的 HEAD {commit}",
      },
    };

    const CSS = `
.dsh-project-branch { display: inline-flex; flex: 0 1 auto; align-items: center; gap: 6px; box-sizing: border-box; max-width: 100%; min-width: 0; padding: 1px 8px; border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-tertiary); font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px); line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); font-variant-numeric: tabular-nums; }
.dsh-project-branch-part { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.dsh-project-branch-part-project { flex-shrink: 2; }
.dsh-project-branch-icon { width: 14px; height: 14px; flex: none; }
.dsh-project-branch-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-project-branch-sep { flex: none; color: var(--dsw-alias-separator-primary); }
`;

    const folderIcon = () =>
      h(
        "svg",
        {
          className: "dsh-project-branch-icon",
          viewBox: "0 0 16 16",
          "aria-hidden": true,
          focusable: false,
        },
        h("path", {
          d: "M2.2 4.6c0-.7.6-1.3 1.3-1.3h2.9l1.4 1.5h4.7c.7 0 1.3.6 1.3 1.3v5.3c0 .7-.6 1.3-1.3 1.3H3.5c-.7 0-1.3-.6-1.3-1.3V4.6Z",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.3,
          strokeLinejoin: "round",
        })
      );

    const branchIcon = () =>
      h(
        "svg",
        {
          className: "dsh-project-branch-icon",
          viewBox: "0 0 16 16",
          "aria-hidden": true,
          focusable: false,
        },
        h("circle", {
          cx: 4.5,
          cy: 3.5,
          r: 1.6,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.3,
        }),
        h("circle", {
          cx: 11.5,
          cy: 6,
          r: 1.6,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.3,
        }),
        h("circle", {
          cx: 4.5,
          cy: 12.5,
          r: 1.6,
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.3,
        }),
        h("path", {
          d: "M4.5 5.1v5.8M11.5 7.6c0 1.6-1.2 2.3-2.8 2.3H6",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.3,
          strokeLinecap: "round",
        })
      );

    const projectBranchIndicator = (props) => {
      const {
        sessionId,
        remote,
        t,
        useProjection,
        useSessions,
        useWorkspaces,
        useResource,
      } = props;

      const projectedDir = useProjection("workingDirectory");
      const createdIn = useSessions((state) => state.byId[sessionId]?.cwd);

      const workspaceTitle = useWorkspaces(
        (state) =>
          state.items.find((item) => item.sessionIds.includes(sessionId))?.title
      );

      const workspacePath = useWorkspaces(
        (state) =>
          state.items.find((item) => item.sessionIds.includes(sessionId))?.path
      );

      const sessionDir = projectedDir ?? createdIn ?? workspacePath;
      const [headPath, setHeadPath] = useState(null);
      const [branch, setBranch] = useState(null);
      const [refreshTick, setRefreshTick] = useState(0);

      useEffect(() => {
        const refresh = () => setRefreshTick(increment);

        const onVisibility = () => {
          if (document.visibilityState === "visible") {
            refresh();
          }
        };

        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", onVisibility);

        return () => {
          window.removeEventListener("focus", refresh);
          document.removeEventListener("visibilitychange", onVisibility);
        };
      }, []);

      useEffect(() => {
        setBranch(null);
        setHeadPath(null);
      }, [sessionId, sessionDir]);

      useEffect(() => {
        const controller = new AbortController();

        const onLocated = (located) => {
          if (located === null) {
            setHeadPath(null);
            setBranch(null);

            return;
          }

          setHeadPath(located.headPath);
          setBranch(located.branch);
        };

        resolveRepository(
          sessionId,
          sessionDir,
          remote,
          controller.signal,
          onLocated
        );

        return () => {
          controller.abort();
        };
      }, [sessionId, sessionDir, refreshTick, remote]);

      const address =
        headPath === null ? "" : sessionFileAddress(sessionId, headPath);

      const headResource = useResource(address);

      const version =
        headResource.status === "live"
          ? headResource.value?.version
          : undefined;

      const missing = headResource.status === "failed";

      useEffect(() => {
        const controller = new AbortController();

        if (headPath === null || version === undefined) {
          if (missing) {
            setBranch(null);
          }
        } else {
          readBranch(sessionId, remote, headPath, controller.signal, setBranch);
        }

        return () => {
          controller.abort();
        };
      }, [
        sessionId,
        sessionDir,
        headPath,
        version,
        missing,
        refreshTick,
        remote,
      ]);

      const project = projectNameOf(
        workspaceTitle,
        workspacePath,
        createdIn,
        projectedDir
      );

      const hasProject = project !== "";
      const hasBranch = branch !== null;

      if (!hasProject && !hasBranch) {
        return null;
      }

      const projectFullPath =
        workspacePath ?? createdIn ?? projectedDir ?? project;

      let branchTitle = "";
      let ariaLabel = t("ariaProject", { project });

      if (branch !== null) {
        const detached = branch.kind === "detached";

        branchTitle = detached
          ? t("detachedTitle", { commit: branch.name })
          : `${t("branchTitle")}: ${branch.name}`;

        if (detached) {
          ariaLabel = hasProject
            ? t("ariaBothDetached", { project, commit: branch.name })
            : t("ariaBranchDetached", { commit: branch.name });
        } else {
          ariaLabel = hasProject
            ? t("ariaBoth", { project, branch: branch.name })
            : t("ariaBranch", { branch: branch.name });
        }
      }

      const projectPart = hasProject
        ? h(
            "span",
            {
              className:
                "dsh-project-branch-part dsh-project-branch-part-project",
              title: `${t("projectTitle")}: ${projectFullPath}`,
              "aria-hidden": true,
            },
            h(folderIcon),
            h("span", { className: "dsh-project-branch-name" }, project)
          )
        : null;

      const separator =
        hasProject && hasBranch
          ? h(
              "span",
              {
                className: "dsh-project-branch-sep",
                "aria-hidden": true,
              },
              "·"
            )
          : null;

      const branchPart =
        branch === null
          ? null
          : h(
              "span",
              {
                className: "dsh-project-branch-part",
                title: branchTitle,
                "aria-hidden": true,
              },
              h(branchIcon),
              h("span", { className: "dsh-project-branch-name" }, branch.name)
            );

      return h(
        React.Fragment,
        null,
        h("style", null, CSS),
        h(
          "span",
          {
            className: "dsh-project-branch",
            "data-dsh-project-branch": "",
            role: "group",
            "aria-label": ariaLabel,
          },
          projectPart,
          separator,
          branchPart
        )
      );
    };

    return {
      inject: ["slots", "locale", "remote", "remote.workspaceFiles"],
      apply(ctx) {
        const remote = ctx.remote.workspaceFiles;

        ctx.effect(
          () => ctx.locale.register(NS, dictionaries),
          "dsh-project-branch: dictionaries"
        );
        ctx.slots.inject("conversation.composer.dock", () =>
          ctx.slots.register(
            {
              name: "conversation.composer.dock",
              id: "project-branch",
              order: -1,
              locale: NS,
              inject: () => ({ remote }),
            },
            projectBranchIndicator
          )
        );
      },
      internals: {
        parseGitHead,
        parseGitDir,
        joinGitHeadPath,
        joinPath,
        parentPath,
        locateHeadPath,
        baseName,
        projectNameOf,
        sessionFileAddress,
      },
    };
  },
});
