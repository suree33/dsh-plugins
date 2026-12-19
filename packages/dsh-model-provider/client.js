(function registerModelProvider() {
  const NS = "dshModelProvider";
  const ACCOUNT_PROVIDER_ID = "deepseek-account";

  const dictionaries = {
    zh: { account: "DeepSeek 账号", provider: "提供商" },
    en: { account: "DeepSeek Account", provider: "Provider" },
    ja: { account: "DeepSeek アカウント", provider: "プロバイダー" },
    es: { account: "Cuenta DeepSeek", provider: "Proveedor" },
    fr: { account: "Compte DeepSeek", provider: "Fournisseur" },
    de: { account: "DeepSeek-Konto", provider: "Anbieter" },
    ru: { account: "DeepSeek Аккаунт", provider: "Провайдер" },
    pt: { account: "DeepSeek Conta", provider: "Provedor" },
  };

  const CSS = [
    ".dsh-model-provider-row{order:-1;box-sizing:border-box;display:flex;align-items:center;gap:6px;flex:0 0 auto;width:auto;min-width:100%;height:34px;padding:0 26px 0 8px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;}",
    ".dsh-model-provider-label{flex:0 0 auto;white-space:nowrap;}",
    ".dsh-model-provider-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-tertiary);}",
  ].join("");

  const resolveProviderName = (state, accountLabel) => {
    const current = state?.current;

    if (!current) {
      return null;
    }

    const groups = Array.isArray(state.groups) ? state.groups : [];
    const group = groups.find((candidate) => candidate.id === current.provider);

    if (!group) {
      return null;
    }

    const models = Array.isArray(group.models) ? group.models : [];

    if (!models.some((model) => model.id === current.model)) {
      return null;
    }

    if (group.id === ACCOUNT_PROVIDER_ID) {
      return accountLabel;
    }

    return group.name || null;
  };

  const registerModelOptionsSlot = (ctx, component) => {
    ctx.slots.inject("conversation.input.model.options", () =>
      ctx.slots.register(
        {
          name: "conversation.input.model.options",
          id: "dsh-model-provider",
          order: -1000,
          locale: NS,
          inject: (sessionId) => ({
            store: ctx.modelDirectories.directoryFor(sessionId).store,
          }),
        },
        component
      )
    );
  };

  window.__ModuleLoader__.load({
    id: "dsh-model-provider",
    factory(require) {
      const React = require("react");

      const modelProviderRow = ({ store, t }) => {
        const state = React.useSyncExternalStore(
          (listener) => store.subscribe(listener),
          () => store.getSnapshot()
        );

        const name = resolveProviderName(state, t("account"));

        if (name === null) {
          return null;
        }

        return React.createElement(
          React.Fragment,
          null,
          React.createElement("style", null, CSS),
          React.createElement(
            "div",
            {
              className: "dsh-model-provider-row",
              "data-dsh-model-provider": "",
            },
            React.createElement(
              "span",
              { className: "dsh-model-provider-label" },
              t("provider")
            ),
            React.createElement(
              "span",
              { className: "dsh-model-provider-name", title: name },
              name
            )
          )
        );
      };

      return {
        inject: ["slots", "locale", "modelDirectories"],
        apply(ctx) {
          ctx.effect(
            () => ctx.locale.register(NS, dictionaries),
            "dsh-model-provider: dictionaries"
          );
          registerModelOptionsSlot(ctx, modelProviderRow);
        },
      };
    },
  });
})();
