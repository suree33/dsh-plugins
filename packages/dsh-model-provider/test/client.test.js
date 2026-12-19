import assert from "node:assert/strict";
import test from "node:test";

const createStore = (initialState) => {
  let state = initialState;
  const listeners = new Set();

  return {
    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return state;
    },
    set(nextState) {
      state = nextState;

      for (const listener of listeners) {
        listener();
      }
    },
  };
};

const loadDefinition = async () => {
  let loaded;

  globalThis.window = {
    __ModuleLoader__: {
      load(value) {
        loaded = value;
      },
    },
  };

  await import("../client.js");
  Reflect.deleteProperty(globalThis, "window");

  assert.equal(loaded.id, "dsh-model-provider");

  return loaded;
};

const definition = await loadDefinition();

const React = {
  Fragment: Symbol("Fragment"),
  createElement(type, props, ...children) {
    return { type, children, props: props ?? {} };
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot();
  },
};

const createPlugin = () =>
  definition.factory((name) => {
    assert.equal(name, "react");

    return React;
  });

const createHarness = (initialState, sessionId = "session-1") => {
  const store = createStore(initialState);
  const plugin = createPlugin();
  let dictionaries;
  let registration;
  let effectCount = 0;

  const ctx = {
    effect(fn) {
      effectCount += 1;
      const disposer = fn();

      assert.ok(disposer);

      return () => {
        disposer();
      };
    },
    locale: {
      register(namespace, value) {
        assert.equal(namespace, "dshModelProvider");
        dictionaries = value;

        return () => {};
      },
    },
    slots: {
      inject(name, registrationFactory) {
        assert.equal(name, "conversation.input.model.options");

        return registrationFactory();
      },
      register(options, component) {
        registration = { options, component };

        return () => {};
      },
    },
    modelDirectories: {
      directoryFor(id) {
        assert.equal(id, sessionId);

        return { store };
      },
    },
  };

  plugin.apply(ctx);

  assert.equal(effectCount, 1);
  assert.ok(registration);
  const injected = registration.options.inject(sessionId);
  assert.equal(injected.store, store);

  return {
    dictionaries,
    plugin,
    store,
    options: registration.options,
    component: registration.component,
    translations(locale) {
      const dictionary = dictionaries[locale];

      assert.ok(dictionary, `missing locale ${locale}`);

      return (key) => {
        assert.ok(key in dictionary, `${locale} is missing ${key}`);

        return dictionary[key];
      };
    },
  };
};

const renderRow = (harness, locale = "ja") =>
  harness.component({
    store: harness.store,
    t: harness.translations(locale),
  });

const acmeGroup = {
  id: "acme",
  name: "Acme Gateway",
  models: [{ id: "m1" }, { id: "m2" }],
};

test("client module registers the provider row on the model menu options slot", () => {
  const harness = createHarness({
    current: { provider: "acme", model: "m1" },
    groups: [acmeGroup],
  });

  assert.deepEqual(harness.plugin.inject, [
    "slots",
    "locale",
    "modelDirectories",
  ]);
  assert.equal(harness.options.name, "conversation.input.model.options");
  assert.equal(harness.options.id, "dsh-model-provider");
  assert.equal(harness.options.locale, "dshModelProvider");
  assert.equal(harness.options.order, -1000);
});

test("provider row renders the label and resolved provider above the built-in rows", () => {
  const harness = createHarness({
    current: { provider: "acme", model: "m1" },
    groups: [acmeGroup],
  });

  const tree = renderRow(harness);
  assert.equal(tree.type, React.Fragment);
  const [style, row] = tree.children;
  assert.equal(style.type, "style");
  assert.match(style.children[0], /\.dsh-model-provider-row\{order:-1;/u);
  assert.match(style.children[0], /--dsw-alias-label-tertiary/u);
  assert.equal(row.type, "div");
  assert.equal(row.props.className, "dsh-model-provider-row");
  assert.equal(row.props["data-dsh-model-provider"], "");
  assert.equal(row.props.role, undefined);
  assert.equal(row.props.tabIndex, undefined);
  assert.equal(row.props.onClick, undefined);
  const [label, name] = row.children;
  assert.equal(label.type, "span");
  assert.equal(label.children[0], "プロバイダー");
  assert.equal(name.type, "span");
  assert.equal(name.children[0], "Acme Gateway");
  assert.equal(name.props.title, "Acme Gateway");
});

test("provider row stays hidden while the current selection is unresolved", () => {
  const hiddenStates = [
    null,
    { current: null, groups: [acmeGroup] },
    { current: { provider: "gone", model: "m1" }, groups: [acmeGroup] },
    { current: { provider: "acme", model: "missing" }, groups: [acmeGroup] },
    { current: { provider: "acme", model: "m1" }, groups: [] },
    {
      current: { provider: "acme", model: "m1" },
      groups: [{ id: "acme", name: "", models: [{ id: "m1" }] }],
    },
  ];

  for (const state of hiddenStates) {
    const harness = createHarness(state);
    assert.equal(renderRow(harness), null);
  }
});

test("provider row stays visible with retained groups during loading or failure", () => {
  const harness = createHarness({
    status: "error",
    error: "catalog failed",
    current: { provider: "acme", model: "m1" },
    groups: [acmeGroup],
  });

  const tree = renderRow(harness);
  assert.notEqual(tree, null);
  assert.equal(tree.children[1].children[1].children[0], "Acme Gateway");
});

test("DeepSeek Account uses the localized provider name", () => {
  const harness = createHarness({
    current: { provider: "deepseek-account", model: "m1" },
    groups: [
      {
        id: "deepseek-account",
        name: "raw account name",
        models: [{ id: "m1" }],
      },
    ],
  });

  const nameIn = (locale) =>
    renderRow(harness, locale).children[1].children[1].children[0];

  assert.equal(nameIn("ja"), "DeepSeek アカウント");
  assert.equal(nameIn("en"), "DeepSeek Account");
  assert.equal(nameIn("zh"), "DeepSeek 账号");
});

test("locale dictionaries cover every supported UI language", () => {
  const harness = createHarness({ current: null, groups: [] });
  assert.deepEqual(Object.keys(harness.dictionaries).toSorted(), [
    "de",
    "en",
    "es",
    "fr",
    "ja",
    "pt",
    "ru",
    "zh",
  ]);

  for (const dictionary of Object.values(harness.dictionaries)) {
    assert.match(dictionary.account, /\S/u);
    assert.match(dictionary.provider, /\S/u);
  }

  assert.equal(harness.dictionaries.ja.provider, "プロバイダー");
  assert.equal(harness.dictionaries.en.provider, "Provider");
});
