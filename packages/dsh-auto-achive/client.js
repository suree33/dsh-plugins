const parseWholeNumber = (text, min, max) => {
  const trimmed = text.trim();
  const value = Number(trimmed);
  const isDigits = /^[0-9]+$/u.test(trimmed);

  const inRange = Number.isSafeInteger(value) && value >= min && value <= max;

  return isDigits && inRange ? value : undefined;
};

window.__ModuleLoader__.load({
  id: "dsh-auto-achive",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const { useId, useState } = React;
    const NS = "dshAutoArchive";

    const dictionaries = {
      en: {
        summary: "Archives ordinary sessions after a period without activity.",
        loading: "Loading settings…",
        unavailable: "These settings are unavailable in this deployment.",
        readOnly: "These settings are read-only in this deployment.",
        inactivityDays: "Inactivity period (days)",
        inactivityDaysHint:
          "Archive after this many full days without activity (last human input, creation, or manual unarchive). 1–365, default 3.",
        inactivityDaysInvalid: "Enter a whole number from 1 to 365.",
        mergedInactivityDays:
          "Inactivity period when all change requests are merged (days)",
        mergedInactivityDaysHint:
          "When every change request linked to the session is merged, archive after this many full days without activity. 1–365, default 1.",
        scanIntervalMinutes: "Scan interval (minutes)",
        scanIntervalMinutesHint:
          "How often to check sessions. 5–1440 minutes, default 60.",
        scanIntervalMinutesInvalid: "Enter a whole number from 5 to 1440.",
        save: "Save",
        saving: "Saving…",
        saved: "Settings saved. New values apply from the next scan.",
        saveFailed: "Could not save settings. Try again.",
        behaviorNote:
          "Auto-archive runs without asking. Pinned sessions, running work, and active schedules are skipped. A manual unarchive starts a fresh grace period. Sessions whose linked change requests are all merged use the merged inactivity period. A clean worktree created by the session may be removed when it is archived.",
      },
      ja: {
        summary: "一定期間活動がない通常セッションを自動でアーカイブします。",
        loading: "設定を読み込み中…",
        unavailable: "この環境では設定を利用できません。",
        readOnly: "この環境では設定は読み取り専用です。",
        inactivityDays: "非アクティブ期間（日）",
        inactivityDaysHint:
          "最終活動（最後の人間入力・作成時刻・手動アンアーカイブ）からこの日数（丸1日単位）が過ぎたセッションをアーカイブします。1〜365日、既定は3日です。",
        inactivityDaysInvalid: "1から365までの整数を入力してください。",
        mergedInactivityDays: "マージ済み時の非アクティブ期間（日）",
        mergedInactivityDaysHint:
          "紐づくChange requestsがすべてマージ済みのセッションを、最終活動からこの日数（丸1日単位）でアーカイブします。1〜365日、既定は1日です。",
        scanIntervalMinutes: "スキャン間隔（分）",
        scanIntervalMinutesHint:
          "セッションを確認する間隔です。5〜1440分、既定は60分です。",
        scanIntervalMinutesInvalid: "5から1440までの整数を入力してください。",
        save: "保存",
        saving: "保存中…",
        saved: "設定を保存しました。新しい値は次回のスキャンから反映されます。",
        saveFailed: "設定を保存できませんでした。もう一度お試しください。",
        behaviorNote:
          "自動アーカイブは承認なしで実行されます。ピン留めされたセッション、実行中の作業、有効なスケジュールは対象外です。手動でアンアーカイブすると、その時点から新たに猶予期間が始まります。紐づくChange requestsがすべてマージ済みのセッションは、マージ済み時の期間で判定します。アーカイブ時に、そのセッションが作成したクリーンなworktreeが削除される場合があります。",
      },
      zh: {
        summary: "自动归档一段时间内没有活动的普通会话。",
        loading: "正在加载设置…",
        unavailable: "此部署无法使用此设置。",
        readOnly: "此部署中的设置为只读。",
        inactivityDays: "非活动期限（天）",
        inactivityDaysHint:
          "距最近一次活动（最后一次人工输入、创建或手动取消归档）达到此天数（按整天计）后归档会话。1〜365天，默认3天。",
        inactivityDaysInvalid: "请输入1到365之间的整数。",
        mergedInactivityDays: "全部变更请求已合并时的非活动期限（天）",
        mergedInactivityDaysHint:
          "会话关联的全部变更请求均已合并时，距最近一次活动达到此天数（按整天计）后归档会话。1〜365天，默认1天。",
        scanIntervalMinutes: "扫描间隔（分钟）",
        scanIntervalMinutesHint: "检查会话的频率。5〜1440分钟，默认60分钟。",
        scanIntervalMinutesInvalid: "请输入5到1440之间的整数。",
        save: "保存",
        saving: "正在保存…",
        saved: "设置已保存。新值将在下次扫描时生效。",
        saveFailed: "无法保存设置。请重试。",
        behaviorNote:
          "自动归档不会请求确认。已置顶的会话、运行中的任务和生效中的计划任务不会被归档。手动取消归档后，会从该时刻重新开始宽限期。关联的变更请求全部已合并的会话按已合并期限判定。归档时可能会删除该会话创建的干净 worktree。",
      },
    };

    const CSS = `
.dsh-auto-achive-form { display: flex; flex-direction: column; }
.dsh-auto-achive-note { margin: 0 0 12px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.dsh-auto-achive-field { display: flex; flex-direction: column; gap: 6px; padding: 12px 0; }
.dsh-auto-achive-field + .dsh-auto-achive-field { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-auto-achive-label { font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.dsh-auto-achive-input { height: 34px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); font: inherit; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.dsh-auto-achive-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.dsh-auto-achive-input:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
.dsh-auto-achive-input[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }
.dsh-auto-achive-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.dsh-auto-achive-error { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }
.dsh-auto-achive-footer { display: flex; align-items: center; gap: 8px; padding-top: 16px; }
.dsh-auto-achive-status { flex: 1; min-width: 0; margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-auto-achive-status-error { color: var(--dsw-alias-state-error-primary); }
.dsh-auto-achive-save { appearance: none; border: 1px solid transparent; border-radius: var(--dsw-radius-md); padding: 5px 14px; font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
.dsh-auto-achive-save:disabled { opacity: 0.4; cursor: default; }
.dsh-auto-achive-save:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
`;

    const DEFAULT_DAYS = 3;
    const DEFAULT_MERGED_DAYS = 1;
    const DEFAULT_INTERVAL_MINUTES = 60;
    const MIN_DAYS = 1;
    const MAX_DAYS = 365;
    const MIN_INTERVAL = 5;
    const MAX_INTERVAL = 1440;
    const NOTE_CLASS = "dsh-auto-achive-note";

    // oxlint-disable-next-line complexity, sonarjs/cognitive-complexity, sonarjs/function-name -- The React settings component keeps every field and validation message together.
    const AutoArchiveSettings = (props) => {
      const { t, form, view } = props;

      const [drafts, setDrafts] = useState({
        inactivityDays: null,
        mergedInactivityDays: null,
        scanIntervalMinutes: null,
      });

      const [saving, setSaving] = useState(false);
      const [status, setStatus] = useState(null);
      const baseId = useId();
      const daysId = `${baseId}-days`;
      const mergedDaysId = `${baseId}-merged-days`;
      const intervalId = `${baseId}-interval`;
      const daysHintId = `${baseId}-days-hint`;
      const daysErrorId = `${baseId}-days-error`;
      const mergedDaysHintId = `${baseId}-merged-days-hint`;
      const mergedDaysErrorId = `${baseId}-merged-days-error`;
      const intervalHintId = `${baseId}-interval-hint`;
      const intervalErrorId = `${baseId}-interval-error`;

      if (view === "summary") {
        return t("summary");
      }

      const message = (key) =>
        h(
          React.Fragment,
          null,
          h("style", null, CSS),
          h("p", { className: NOTE_CLASS, role: "status" }, t(key))
        );

      const state = form?.state;

      if (state?.status === "loading") {
        return message("loading");
      }

      if (state === undefined || state.status === "unavailable") {
        return message("unavailable");
      }

      const value = state.value ?? {};

      const acceptedDays = Number.isFinite(value.inactivityDays)
        ? value.inactivityDays
        : DEFAULT_DAYS;

      const acceptedMergedDays = Number.isFinite(value.mergedInactivityDays)
        ? value.mergedInactivityDays
        : DEFAULT_MERGED_DAYS;

      const acceptedInterval = Number.isFinite(value.scanIntervalMinutes)
        ? value.scanIntervalMinutes
        : DEFAULT_INTERVAL_MINUTES;

      const daysText =
        drafts.inactivityDays === null
          ? String(acceptedDays)
          : drafts.inactivityDays;

      const mergedDaysText =
        drafts.mergedInactivityDays === null
          ? String(acceptedMergedDays)
          : drafts.mergedInactivityDays;

      const intervalText =
        drafts.scanIntervalMinutes === null
          ? String(acceptedInterval)
          : drafts.scanIntervalMinutes;

      const days = parseWholeNumber(daysText, MIN_DAYS, MAX_DAYS);
      const mergedDays = parseWholeNumber(mergedDaysText, MIN_DAYS, MAX_DAYS);

      const interval = parseWholeNumber(
        intervalText,
        MIN_INTERVAL,
        MAX_INTERVAL
      );

      const daysInvalid = drafts.inactivityDays !== null && days === undefined;

      const mergedDaysInvalid =
        drafts.mergedInactivityDays !== null && mergedDays === undefined;

      const intervalInvalid =
        drafts.scanIntervalMinutes !== null && interval === undefined;

      const daysChanged = days !== undefined && days !== acceptedDays;

      const mergedDaysChanged =
        mergedDays !== undefined && mergedDays !== acceptedMergedDays;

      const intervalChanged =
        interval !== undefined && interval !== acceptedInterval;

      const invalid = daysInvalid || mergedDaysInvalid || intervalInvalid;

      const dirty =
        daysChanged || mergedDaysChanged || intervalChanged || invalid;

      const readOnly = state.writable === false;
      const disabled = readOnly || saving;

      const edit = (field, text) => {
        setDrafts((current) => ({ ...current, [field]: text }));
        setStatus(null);
      };

      const onSave = async () => {
        if (readOnly || saving || invalid) {
          return;
        }

        const ops = [];

        if (daysChanged) {
          ops.push({ op: "set", path: ["inactivityDays"], value: days });
        }

        if (mergedDaysChanged) {
          ops.push({
            op: "set",
            path: ["mergedInactivityDays"],
            value: mergedDays,
          });
        }

        if (intervalChanged) {
          ops.push({
            op: "set",
            path: ["scanIntervalMinutes"],
            value: interval,
          });
        }

        if (ops.length === 0) {
          return;
        }

        setSaving(true);
        setStatus(null);

        try {
          const accepted = await Promise.resolve().then(() =>
            form.mutate(ops, state.revision)
          );

          if (accepted) {
            setDrafts({
              inactivityDays: null,
              mergedInactivityDays: null,
              scanIntervalMinutes: null,
            });
            setStatus("saved");
          } else {
            setStatus("failed");
          }
        } catch {
          setStatus("failed");
        } finally {
          setSaving(false);
        }
      };

      const field = (
        id,
        label,
        hint,
        error,
        inputValue,
        onEdit,
        invalidField,
        errorId,
        hintId
      ) =>
        h(
          "div",
          { className: "dsh-auto-achive-field" },
          h(
            "label",
            { className: "dsh-auto-achive-label", htmlFor: id },
            label
          ),
          h("input", {
            id,
            disabled,
            className: "dsh-auto-achive-input",
            type: "text",
            inputMode: "numeric",
            value: inputValue,
            "aria-invalid": invalidField || undefined,
            "aria-describedby": invalidField ? errorId : hintId,
            onChange: (event) => {
              onEdit(event.target.value);
            },
          }),
          h(
            "p",
            {
              id: invalidField ? errorId : hintId,
              className: invalidField
                ? "dsh-auto-achive-error"
                : "dsh-auto-achive-hint",
            },
            invalidField ? error : hint
          )
        );

      return h(
        React.Fragment,
        null,
        h("style", null, CSS),
        h(
          "div",
          { className: "dsh-auto-achive-form" },
          readOnly
            ? h("p", { className: NOTE_CLASS, role: "status" }, t("readOnly"))
            : null,
          h("p", { className: NOTE_CLASS }, t("behaviorNote")),
          field(
            daysId,
            t("inactivityDays"),
            t("inactivityDaysHint"),
            t("inactivityDaysInvalid"),
            daysText,
            (text) => {
              edit("inactivityDays", text);
            },
            daysInvalid,
            daysErrorId,
            daysHintId
          ),
          field(
            mergedDaysId,
            t("mergedInactivityDays"),
            t("mergedInactivityDaysHint"),
            t("inactivityDaysInvalid"),
            mergedDaysText,
            (text) => {
              edit("mergedInactivityDays", text);
            },
            mergedDaysInvalid,
            mergedDaysErrorId,
            mergedDaysHintId
          ),
          field(
            intervalId,
            t("scanIntervalMinutes"),
            t("scanIntervalMinutesHint"),
            t("scanIntervalMinutesInvalid"),
            intervalText,
            (text) => {
              edit("scanIntervalMinutes", text);
            },
            intervalInvalid,
            intervalErrorId,
            intervalHintId
          ),
          h(
            "div",
            { className: "dsh-auto-achive-footer" },
            status === null
              ? null
              : h(
                  "p",
                  {
                    className:
                      status === "failed"
                        ? "dsh-auto-achive-status dsh-auto-achive-status-error"
                        : "dsh-auto-achive-status",
                    role: "status",
                  },
                  t(status === "failed" ? "saveFailed" : "saved")
                ),
            h(
              "button",
              {
                type: "button",
                className: "dsh-auto-achive-save",
                disabled: readOnly || !dirty || invalid || saving,
                onClick: onSave,
              },
              saving ? t("saving") : t("save")
            )
          )
        )
      );
    };

    return {
      inject: ["slots", "locale"],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, dictionaries),
          "dsh-auto-achive: dictionaries"
        );
        ctx.slots.inject("plugins.row.config", () =>
          ctx.slots.register(
            {
              name: "plugins.row.config",
              key: "dsh-auto-achive#auto-archive",
              locale: NS,
            },
            AutoArchiveSettings
          )
        );
      },
    };
  },
});
