import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { ExtensionRegistry, PluginScope, defineExtensionPoint, type ScopeBinding } from "../src/runtime/index";
import { createTranslator, getLocale, setLocaleSource } from "../src/i18n";

function localeSource(initial: string) {
    let current = initial;
    const listeners = new Set<() => void>();
    return {
        source: { get: () => current, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
        set(next: string) { current = next; for (const listener of listeners) listener(); },
    };
}

const { t } = createTranslator({
    en: { greeting: "Hello, {{name}}", files_one: "{{count}} file", files_other: "{{count}} files", only: "English only" },
    es: { greeting: "Hola, {{name}}", files_one: "{{count}} archivo", files_other: "{{count}} archivos" },
    "pt-BR": { greeting: "Olá, {{name}}" },
});

test("t follows the host locale, falls back by language and then to English, and fills in values", () => {
    const locale = localeSource("es");
    setLocaleSource(locale.source);
    try {
        assert.equal(getLocale(), "es");
        assert.equal(t("greeting", { name: "Ana" }), "Hola, Ana");
        assert.equal(t("files", { count: 1 }), "1 archivo");
        assert.equal(t("files", { count: 12000 }), "12.000 archivos");
        assert.equal(t("only"), "English only");
        locale.set("pt-PT");
        assert.equal(t("greeting", { name: "Rui" }), "Olá, Rui");
        locale.set("fr");
        assert.equal(t("files", { count: 2 }), "2 files");
    } finally { setLocaleSource(undefined); }
});

test("refresh re-reads getter values so translated titles follow the language", async () => {
    const locale = localeSource("en");
    setLocaleSource(locale.source);
    try {
        const registry = new ExtensionRegistry();
        const point = defineExtensionPoint({ id: "host:items", schema: z.object({ title: z.string() }) });
        const host = registry.createInstance({ id: "host", scope: new PluginScope() });
        host.register({ extensionPoints: [point] });
        const plugin = registry.createInstance({ id: "plugin", scope: new PluginScope() });
        plugin.extensions.contribute(point, { id: "plugin:item", value: { get title() { return t("greeting", { name: "Bo" }); } } });
        const scope: ScopeBinding = { kind: "application", signal: new AbortController().signal };
        assert.equal(registry.query(point, scope)[0].value.title, "Hello, Bo");
        let notified = 0;
        registry.subscribe(point, scope, () => { notified++; });
        locale.set("es");
        registry.refresh();
        assert.equal(notified, 1);
        const [entry] = registry.query(point, scope);
        assert.equal(entry.value.title, "Hola, Bo");
        assert.ok(Object.isFrozen(entry.value));
        await plugin.scope.close();
        await host.scope.close();
    } finally { setLocaleSource(undefined); }
});
