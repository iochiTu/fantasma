import { test } from "node:test";
import assert from "node:assert/strict";
import { createI18n, currencyDigits, formatDate, formatDuration, formatMoney, intlLocale, matchLocale, negotiateLocale, parseAcceptLanguage, textDirection } from "../src/resources.ts";

test("matchLocale maps tags to supported locales", () => {
    assert.equal(matchLocale("en"), "en");
    assert.equal(matchLocale("en-GB"), "en");
    assert.equal(matchLocale("EN_us"), "en");
    assert.equal(matchLocale("zh-CN"), "zh-CN");
    assert.equal(matchLocale("zh"), "zh-CN");
    assert.equal(matchLocale("zh-Hans-SG"), "zh-CN");
    assert.equal(matchLocale("es"), "es");
    assert.equal(matchLocale("es-419"), "es");
    assert.equal(matchLocale("es_MX"), "es");
    assert.equal(matchLocale("pt-BR"), "pt-BR");
    assert.equal(matchLocale("pt"), "pt-BR");
    assert.equal(matchLocale("pt-PT"), "pt-BR");
    assert.equal(matchLocale("ja"), "ja");
    assert.equal(matchLocale("ja-JP"), "ja");
    assert.equal(matchLocale("fr-FR"), null);
    assert.equal(matchLocale("*"), null);
    assert.equal(matchLocale(""), null);
    assert.equal(matchLocale(undefined), null);
});

test("negotiateLocale returns the first supported candidate or the fallback", () => {
    assert.equal(negotiateLocale(["fr", "zh-TW", "en"]), "zh-CN");
    assert.equal(negotiateLocale([null, "de", "en-AU"]), "en");
    assert.equal(negotiateLocale(["de", "fr"]), "en");
    assert.equal(negotiateLocale(["fr-CA", "pt-PT", "en"]), "pt-BR");
    assert.equal(negotiateLocale([], "zh-CN"), "zh-CN");
});

test("parseAcceptLanguage orders by quality and drops q=0", () => {
    assert.deepEqual(parseAcceptLanguage("fr;q=0.5, zh-CN, en;q=0.8, de;q=0"), ["zh-CN", "en", "fr"]);
    assert.deepEqual(parseAcceptLanguage("en, fr"), ["en", "fr"]);
    assert.deepEqual(parseAcceptLanguage(""), []);
    assert.deepEqual(parseAcceptLanguage(undefined), []);
});

test("textDirection detects right-to-left languages", () => {
    assert.equal(textDirection("ar-EG"), "rtl");
    assert.equal(textDirection("he"), "rtl");
    assert.equal(textDirection("zh-CN"), "ltr");
});

test("createI18n translates, interpolates, pluralizes and falls back to English", () => {
    const en = createI18n({ locale: "en" });
    const zh = createI18n({ locale: "zh-CN" });
    assert.equal(en.t("workbench:nav.canvas"), "Canvas");
    assert.equal(zh.t("workbench:nav.canvas"), "画布");
    assert.equal(en.t("credits.amount", { count: 1 }), "1 credit");
    assert.equal(en.t("credits.amount", { count: 3 }), "3 credits");
    assert.equal(zh.t("credits.amount", { count: 3 }), "3 积分");
    assert.equal(zh.t("errors:INSUFFICIENT_CREDITS"), "积分不足，无法完成此操作。");
    assert.equal(en.t("workbench:sidebar.moreActions", { title: "Draft" }), "More actions: Draft");
    const es = createI18n({ locale: "es" });
    const pt = createI18n({ locale: "pt-BR" });
    assert.equal(es.t("workbench:nav.canvas"), "Lienzo");
    assert.equal(pt.t("workbench:nav.canvas"), "Tela");
    assert.equal(es.t("credits.amount", { count: 1 }), "1 crédito");
    assert.equal(es.t("credits.amount", { count: 1000000 }), "1000000 créditos", "Spanish 'many' falls back to 'other'");
    assert.equal(pt.t("credits.amount", { count: 3 }), "3 créditos");
    assert.equal(pt.t("errors:INSUFFICIENT_CREDITS"), "Você não tem créditos suficientes para isto.");
    // Instances are isolated: changing one doesn't affect the other.
    void en.changeLanguage("zh-CN");
    assert.equal(en.t("actions.save"), "保存");
    assert.equal(zh.language, "zh-CN");
});

test("createI18n loads only the requested namespaces", () => {
    const mobile = createI18n({ locale: "en", namespaces: ["common", "errors", "story", "mobile"] });
    assert.equal(mobile.t("mobile:tabs.library"), "Library");
    assert.equal(mobile.exists("workbench:nav.canvas"), false);
});

test("Chinese tags get their script only where the runtime doesn't know them (Hermes on Android)", (t) => {
    assert.equal(intlLocale("zh-CN"), "zh-CN");
    assert.equal(intlLocale("es"), "es");
    assert.match(formatDate("zh-CN", "2026-12-22T12:00:00Z"), /2026年12月22日/);
    t.mock.method(Intl.DateTimeFormat, "supportedLocalesOf", () => []);
    assert.equal(intlLocale("zh-TW"), "zh-Hant-TW");
    assert.equal(intlLocale("pt-BR"), "pt-BR");
});

test("formatDuration renders clip lengths", () => {
    assert.equal(formatDuration(5), "0:05");
    assert.equal(formatDuration(65), "1:05");
    assert.equal(formatDuration(3723), "1:02:03");
    assert.equal(formatDuration(-3), "0:00");
});

test("formatMoney takes the currency's smallest unit and drops decimals from whole amounts", () => {
    assert.equal(currencyDigits("usd"), 2);
    assert.equal(currencyDigits("JPY"), 0);
    assert.equal(formatMoney("en", 499, "usd"), "$4.99");
    assert.equal(formatMoney("en", 2000, "usd"), "$20");
    assert.equal(formatMoney("en", 500, "jpy"), "¥500");
    assert.match(formatMoney("pt-BR", 2050, "brl"), /^R\$\s20,50$/);
    assert.match(formatMoney("es", 500, "eur"), /^5\s€$/);
});
