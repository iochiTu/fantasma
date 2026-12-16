import { useRouter } from "expo-router";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Text, TextInput, View } from "react-native";
import { Trans, useTranslation } from "react-i18next";
import { authProblem, REVIEW_EMAIL, sendCode, signInWithPassword, supabase, useAuth, verifyCode, type AuthProblem } from "../auth";
import { StudioBanner } from "../components/studio";
import { Card, EmptyState, PrimaryButton, Screen, TextButton } from "../components/ui";
import { radius, space, useTheme } from "../theme";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_AFTER_SEC = 60;

/**
 * Email sign-in with a one-time code: no password, no deep links. Opens as a modal from anywhere. The one
 * exception is the store reviewers' account (REVIEW_EMAIL), which signs in with a password.
 */
export default function SignInScreen() {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const [step, setStep] = useState<"email" | "code">("email");
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [password, setPassword] = useState("");
    const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<AuthProblem>();
    const [resendAt, setResendAt] = useState(0);
    const [now, setNow] = useState(Date.now());
    const lastAutoSubmitted = useRef("");

    // Signed in (here or elsewhere): close the sheet and go back to what the user was doing.
    useEffect(() => {
        if (auth.status !== "signedIn" || auth.dev) return;
        if (router.canGoBack()) router.back();
        else router.replace("/");
    }, [auth, router]);

    useEffect(() => {
        if (step !== "code") return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [step]);

    if (!supabase) return <Screen><EmptyState icon="lock-closed-outline" title={t("auth.title")} hint={t("auth.notConfigured")} /></Screen>;

    const trimmed = email.trim().toLowerCase();
    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setProblem(undefined);
        try {
            await action();
        } catch (error) {
            setProblem(authProblem(error));
        } finally {
            setBusy(false);
        }
    };
    const requestCode = () => run(async () => {
        if (!EMAIL.test(trimmed)) throw { code: "email_address_invalid" };
        await sendCode(trimmed, i18n.language);
        lastAutoSubmitted.current = "";
        setStep("code");
        setCode("");
        setResendAt(Date.now() + RESEND_AFTER_SEC * 1000);
        setNow(Date.now());
    });
    const submitCode = (token = code) => run(() => verifyCode(trimmed, token.trim()));
    const handleCodeChange = (raw: string) => {
        const digits = raw.replace(/\D/g, "");
        setCode(digits);
        if (digits.length === 6 && !busy && lastAutoSubmitted.current !== digits) {
            lastAutoSubmitted.current = digits;
            void submitCode(digits);
        }
    };
    // The store reviewers' account signs in with a password instead of an emailed code.
    const withPassword = !!REVIEW_EMAIL && trimmed === REVIEW_EMAIL;
    const submitPassword = () => run(() => signInWithPassword(trimmed, password));
    const waitSec = Math.max(0, Math.ceil((resendAt - now) / 1000));
    const inputStyle = { color: theme.text, fontSize: 17, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, padding: space.md } as const;

    return <Screen contentStyle={{ paddingTop: 0 }}>
        <View style={{ marginHorizontal: -space.lg, marginBottom: -48 }}><StudioBanner signIn /></View>
        <Card>
            <Text style={{ color: theme.text, fontSize: 18, lineHeight: 24, fontWeight: "600" }}>{t("common:app.tagline")}</Text>
            {step === "email" ? <>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{withPassword ? t("auth.passwordIntro") : t("auth.intro")}</Text>
                <TextInput
                    value={email}
                    onChangeText={setEmail}
                    placeholder={t("auth.emailPlaceholder")}
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={t("auth.emailLabel")}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    keyboardType="email-address"
                    returnKeyType={withPassword ? "next" : "send"}
                    onSubmitEditing={() => withPassword ? passwordInput.current?.focus() : void requestCode()}
                    style={inputStyle}
                />
                {withPassword ? <>
                    <TextInput
                        ref={passwordInput}
                        value={password}
                        onChangeText={setPassword}
                        placeholder={t("auth.passwordLabel")}
                        placeholderTextColor={theme.textMuted}
                        accessibilityLabel={t("auth.passwordLabel")}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="current-password"
                        textContentType="password"
                        returnKeyType="go"
                        onSubmitEditing={() => void submitPassword()}
                        style={inputStyle}
                    />
                    <PrimaryButton label={busy ? t("auth.verifying") : t("auth.verify")} disabled={busy || !password} onPress={() => void submitPassword()} />
                </> : <PrimaryButton label={busy ? t("auth.sending") : t("auth.sendCode")} disabled={busy || !trimmed} onPress={() => void requestCode()} />}
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 19, textAlign: "center" }}>
                    <Trans t={t} i18nKey="auth.agreement" components={{
                        terms: <Text accessibilityRole="link" style={{ color: theme.primary }} onPress={() => router.push("/legal/terms")} />,
                        privacy: <Text accessibilityRole="link" style={{ color: theme.primary }} onPress={() => router.push("/legal/privacy")} />,
                    }} />
                </Text>
            </> : <>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{t("auth.codeSent", { email: trimmed })}</Text>
                <TextInput
                    value={code}
                    onChangeText={handleCodeChange}
                    placeholder="000000"
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={t("auth.codeLabel")}
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    keyboardType="number-pad"
                    maxLength={10}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={() => void submitCode()}
                    style={[inputStyle, { fontSize: 24, letterSpacing: 6, textAlign: "center" }]}
                />
                <PrimaryButton label={busy ? t("auth.verifying") : t("auth.verify")} disabled={busy || code.length < 6} onPress={() => void submitCode()} />
                <TextButton label={waitSec ? t("auth.resendIn", { seconds: waitSec }) : t("auth.resend")} disabled={busy || waitSec > 0} onPress={() => void requestCode()} />
                <TextButton label={t("auth.changeEmail")} disabled={busy} onPress={() => { setStep("email"); setProblem(undefined); }} />
            </>}
            {problem ? <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>
                {problem === "network" ? t("errors:NETWORK") : t(`auth.problems.${problem === "codeInvalid" && withPassword && step === "email" ? "passwordInvalid" : problem}`)}
            </Text> : null}
        </Card>
    </Screen>;
}
