import { packBonusPercent, type CreditPack, type Purchase, type StoreProduct } from "@fantasmai/contracts";
import { currencyDigits, formatMoney } from "@fantasmai/i18n";
import { isRunningInExpoGo } from "expo";
import { Platform } from "react-native";
import Purchases, { PRODUCT_CATEGORY, PURCHASES_ERROR_CODE, type PurchasesStoreProduct } from "react-native-purchases";
import { api } from "./api";

/**
 * Buying credit packs in the app. Apple and Google require their own billing for digital goods, so the app sells
 * the packs as consumable in-app products through RevenueCat. The API adds the credits when RevenueCat's webhook
 * reports the purchase, so after the store says yes the app waits for the purchase to show up at the API.
 * Without a store (Expo Go, the web, no RevenueCat key) a development API sells through its mock instead.
 */

/** RevenueCat's public SDK key for this platform (apps/mobile/.env). */
const sdkKey = Platform.OS === "ios" ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
    : Platform.OS === "android" ? process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY
    : undefined;

/** Real store purchases need a development or store build: Expo Go only simulates them, and the web has no store. */
export const storeAvailable = Boolean(sdkKey) && Platform.OS !== "web" && !isRunningInExpoGo();

/** Where the app's purchases are paid, for the note under the packs. */
export const storeName = Platform.OS === "ios" ? "App Store" : "Google Play";

let configured = false;
function revenueCat(): typeof Purchases {
    if (!configured) {
        Purchases.configure({ apiKey: sdkKey! });
        configured = true;
    }
    return Purchases;
}

/** Eagerly binds RevenueCat to the signed-in user and logs out cleanly when the user signs out. */
export async function syncPurchaseIdentity(userId: string | null): Promise<void> {
    if (!storeAvailable) return;
    try {
        const purchases = revenueCat();
        if (userId) {
            if (await purchases.getAppUserID() !== userId) await purchases.logIn(userId);
        } else if (!(await purchases.isAnonymous())) {
            await purchases.logOut();
        }
    } catch {
        // Non-fatal: store billing re-checks identity before starting any purchase.
    }
}

/** Triggers App Store / Google Play purchase restoration via RevenueCat. */
export async function restorePurchases(account: string): Promise<void> {
    if (!storeAvailable) return;
    const purchases = revenueCat();
    if (await purchases.getAppUserID() !== account) await purchases.logIn(account);
    await purchases.restorePurchases();
}

export type CreditOffer = {
    productId: string;
    packId: string;
    credits: number;
    /** The price as the store shows it ("4,99 €"). */
    price: string;
    /** Extra credits compared with the smallest pack, in percent. */
    bonusPercent: number;
    storeProduct?: PurchasesStoreProduct;
};

/** store: real purchases; mock: a development API adds credits without paying; unavailable: nothing to sell here. */
export type CreditShop =
    | { mode: "store" | "mock"; offers: CreditOffer[] }
    | { mode: "unavailable"; reason: "off" | "needsStoreApp" };

function withBonuses(offers: (Omit<CreditOffer, "bonusPercent"> & { money: CreditPack["price"] })[]): CreditOffer[] {
    const packs = offers.map((offer): CreditPack => ({ id: offer.packId, credits: offer.credits, price: offer.money }));
    const base = packs[0];
    return offers.map(({ money: _money, ...offer }, index) => ({ ...offer, bonusPercent: base ? packBonusPercent(packs[index], base) : 0 }));
}

export async function loadCreditShop(locale: string): Promise<CreditShop> {
    const info = await api.storeBilling();
    if (!info.enabled || !info.products.length) return { mode: "unavailable", reason: "off" };
    if (info.mode === "mock") {
        return { mode: "mock", offers: withBonuses(info.products.map((product) => ({ ...offerOf(product), price: formatMoney(locale, product.price.amount, product.price.currency), money: product.price }))) };
    }
    if (!storeAvailable) return { mode: "unavailable", reason: "needsStoreApp" };
    const found = await revenueCat().getProducts(info.products.map((product) => product.productId), PRODUCT_CATEGORY.NON_SUBSCRIPTION);
    const byId = new Map(found.map((product) => [product.identifier, product]));
    const offers = info.products.flatMap((product) => {
        const storeProduct = byId.get(product.productId);
        if (!storeProduct) return [];
        const currency = storeProduct.currencyCode.toLowerCase();
        return [{ ...offerOf(product), price: storeProduct.priceString, storeProduct, money: { amount: Math.round(storeProduct.price * 10 ** currencyDigits(currency)), currency } }];
    });
    return offers.length ? { mode: "store", offers: withBonuses(offers) } : { mode: "unavailable", reason: "off" };
}

const offerOf = (product: StoreProduct) => ({ productId: product.productId, packId: product.packId, credits: product.credits });

/**
 * added: the credits are on the account. cancelled: the user closed the store's sheet. pending: the store is waiting
 * for approval (Ask to Buy, a slow payment method). processing: paid, but the credits haven't arrived yet.
 */
export type BuyResult = { status: "added"; credits: number } | { status: "cancelled" | "pending" | "processing" };

/** How long to wait for the store's report to reach the API, and how often to look. */
const ARRIVAL_WAIT_MS = 60_000;
const ARRIVAL_POLL_MS = 2_000;
/** Phone and server clocks differ: look back this far, and ignore purchases that were already there. */
const CLOCK_SLACK_MS = 10 * 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function buyCredits(shop: CreditShop, offer: CreditOffer, account: string): Promise<BuyResult> {
    if (shop.mode === "mock") {
        const { purchase } = await api.mockStorePurchase(offer.productId);
        return { status: "added", credits: purchase.credits };
    }
    if (shop.mode !== "store" || !offer.storeProduct) throw new Error("This pack can't be bought here.");
    const since = new Date(Date.now() - CLOCK_SLACK_MS).toISOString();
    const known = new Set((await api.purchasesSince(since)).purchases.map((purchase) => purchase.id));
    const purchases = revenueCat();
    // The API credits the RevenueCat customer whose id is ours.
    if (await purchases.getAppUserID() !== account) await purchases.logIn(account);
    try {
        await purchases.purchaseStoreProduct(offer.storeProduct);
    } catch (error) {
        const { code, userCancelled } = error as { code?: string; userCancelled?: boolean | null };
        if (userCancelled || code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return { status: "cancelled" };
        if (code === PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) return { status: "pending" };
        throw error;
    }
    const arrived = (purchase: Purchase) => !known.has(purchase.id) && purchase.packId === offer.packId && purchase.status === "paid";
    for (const deadline = Date.now() + ARRIVAL_WAIT_MS; Date.now() < deadline; await sleep(ARRIVAL_POLL_MS)) {
        const purchase = (await api.purchasesSince(since).catch(() => undefined))?.purchases.find(arrived);
        if (purchase) return { status: "added", credits: purchase.credits };
    }
    return { status: "processing" };
}
