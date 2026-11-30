import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  RuntimeRequestError,
  sessionSubject,
  type BrowserSession,
  type MemberProvider,
  type RuntimeConfig,
} from "@founder-village/frontend-platform";
import { AccountSettings } from "./AccountSettings";
import {
  createRequester,
  memberApi,
  type AuthorizedRequest,
  type Requester,
} from "./api";
import { communityArtwork } from "./art";
import { Directory } from "./Directory";
import {
  Empty,
  Notice,
  RequestFeedback,
  WorkspaceGate,
  type WorkspaceAccess,
} from "./feature-ui";
import type { Profile } from "./generated/contracts/members";
import { ProfileScreen } from "./Profile";
import { applyLocale, readLocale, writeLocale } from "./locale";
import { memberCopy, type Locale, type MemberCopy } from "./member-copy";
import { useResource } from "./requests";
import { screenNames, type Screen } from "./screens";
import {
  canSignIn,
  checkoutReturned,
  currentSession,
  getConfig,
  initialScreen,
  restoreSession,
  showDeletion,
  signIn,
  signOut,
  watchScreen,
  writeScreen,
} from "./session";
import { styles } from "./theme";
import { Brand, Button, ErrorMessage, Loading } from "./ui";
import { Viewport } from "./Viewport";
import { workspaceApi } from "./workspace-api";

const Billing = lazy(() => import("./Billing"));
const Deliveries = lazy(() => import("./Deliveries"));
const Engineering = lazy(() => import("./Engineering"));
const Chats = lazy(() => import("./Chats"));

const descriptions: Record<
  Exclude<Screen, "home" | "profile" | "settings">,
  string
> = {
  directory: "Find other members and connect on WhatsApp.",
  membership: "See your plan, upgrade, and track payments.",
  deliveries: "Log iFood and 99Food orders and see your delivery history.",
  engineering: "Organize your team’s work from backlog to done.",
  chats: "Start a private conversation with a team bot.",
};

const teamAccessMessage =
  "This area is for internal team members. Ask your workspace owner for access.";
const deliveryAccessMessage =
  "Your account doesn’t have a delivery workspace yet. Ask your workspace owner for access.";

type Navigate = (screen: Screen) => void;

function Header({
  screen,
  sections,
  navigate,
  sessionAction,
  language,
  setLanguage,
}: {
  screen: Screen;
  sections?: Screen[];
  navigate: Navigate;
  language: Locale;
  setLanguage: (locale: Locale) => void;
  sessionAction?: {
    label: string;
    run: () => void;
    busy?: boolean;
    disabled?: boolean;
  };
}) {
  const { width } = useWindowDimensions();
  const compact = width < 1200;
  const [open, setOpen] = useState(false);
  const copy = memberCopy[language];
  const menu = sections && (
    <View
      accessibilityRole="navigation"
      accessibilityLabel={copy.navigation}
      style={[styles.nav, compact && styles.navMobile]}
    >
      {sections.map((id) => (
        <Pressable
          key={id}
          {...(Platform.OS === "web" && screen === id
            ? { "aria-current": "page" }
            : {})}
          accessibilityRole="button"
          accessibilityState={{
            selected: Platform.OS === "web" ? undefined : screen === id,
          }}
          style={({ pressed }) => [
            styles.navButton,
            screen === id && styles.navActive,
            pressed && styles.pressed,
          ]}
          onPress={() => {
            navigate(id);
            setOpen(false);
          }}
        >
          <Text style={[styles.navText, screen === id && styles.navActiveText]}>
            {copy.nav[id]}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <View style={styles.headerBar}>
      <View style={[styles.wrap, styles.header, compact && styles.compactWrap]}>
        <Brand />
        {!compact && menu}
        {compact && sections ? (
          <Button
            variant="quiet"
            label={open ? copy.closeMenu : copy.menu}
            expanded={open}
            onPress={() => setOpen(!open)}
          />
        ) : (
          sessionAction && (
            <Button
              variant="quiet"
              label={sessionAction.label}
              busy={sessionAction.busy}
              disabled={sessionAction.disabled}
              onPress={sessionAction.run}
            />
          )
        )}
      </View>
      {compact && open && sections && (
        <View style={[styles.wrap, styles.compactWrap]}>
          {menu}
          {sessionAction && (
            <View style={styles.wrapRow}>
              <Button
                variant="quiet"
                label={sessionAction.label}
                busy={sessionAction.busy}
                disabled={sessionAction.disabled}
                onPress={sessionAction.run}
              />
            </View>
          )}
        </View>
      )}
      <View
        style={[styles.wrap, styles.languageRow, compact && styles.compactWrap]}
      >
        {(
          [
            ["pt-BR", "Português (Brasil)"],
            ["en", "English"],
          ] as const
        ).map(([locale, label]) => (
          <Pressable
            key={locale}
            accessibilityRole="button"
            {...(Platform.OS === "web"
              ? { "aria-pressed": language === locale, lang: locale }
              : {})}
            accessibilityLanguage={locale}
            accessibilityState={{
              selected: Platform.OS === "web" ? undefined : language === locale,
            }}
            onPress={() => setLanguage(locale)}
            style={[
              styles.languageButton,
              language === locale && styles.navActive,
            ]}
          >
            <Text
              style={[
                styles.navText,
                language === locale && styles.navActiveText,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function App() {
  return (
    <Viewport>
      <Village />
    </Viewport>
  );
}

function Village() {
  const { width } = useWindowDimensions();
  const compact = width < 650;
  const wide = width >= 900;
  const [config] = useState(() => {
    try {
      return getConfig();
    } catch {
      return undefined;
    }
  });
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const [deletionIntent, setDeletionIntent] = useState(showDeletion);
  const [returning, setReturning] = useState(checkoutReturned);
  const [session, setSession] = useState<BrowserSession>();
  const activeSession = useRef<BrowserSession | undefined>(undefined);
  const [restoring, setRestoring] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [language, setLanguage] = useState<Locale>("pt-BR");
  const copy = memberCopy[language];
  const [error, setError] = useState<
    "signInFailed" | "sessionExpired" | "signOutFailed"
  >();
  const [notice, setNotice] = useState("");
  const [linkFailed, setLinkFailed] = useState(false);
  const [linkRevision, setLinkRevision] = useState(0);

  const acceptSession = useCallback((value: BrowserSession | undefined) => {
    activeSession.current = value;
    setSession(value);
  }, []);

  useEffect(() => {
    let active = true;
    void readLocale()
      .catch((): Locale => "pt-BR")
      .then(async (preferred) => {
        if (!active) return;
        setLanguage(preferred);
        if (!config) return;
        const result = await restoreSession(config, preferred);
        if (active) {
          acceptSession(result.session);
          setLinkFailed(Boolean(result.linkFailed));
        }
      })
      .catch(() => {
        if (active) setError("signInFailed");
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    return () => {
      active = false;
    };
  }, [config, acceptSession]);

  useEffect(() => applyLocale(language), [language]);

  function changeLanguage(locale: Locale) {
    setLanguage(locale);
    void writeLocale(locale).catch(() => {});
  }

  useEffect(
    () =>
      watchScreen((next, deletion) => {
        setScreen(next);
        setDeletionIntent(deletion);
        setReturning(checkoutReturned());
      }),
    [],
  );

  const leave = useCallback(
    async (message = "", reason?: "sessionExpired") => {
      acceptSession(undefined);
      setNotice(message);
      setError(reason);
      setLinkFailed(false);
      setSigningIn(true);
      try {
        await signOut(reason ? undefined : config);
      } catch {
        setError("signOutFailed");
      } finally {
        setSigningIn(false);
      }
    },
    [acceptSession, config],
  );

  const authorize = useCallback<AuthorizedRequest>(
    async (work, signal) => {
      const owner = activeSession.current;
      const get = async (rejected?: string) => {
        if (
          !config ||
          !owner ||
          owner !== activeSession.current ||
          signal?.aborted
        )
          throw new RuntimeRequestError(401);
        const session = await currentSession(config, rejected);
        if (owner !== activeSession.current || signal?.aborted)
          throw new RuntimeRequestError(401);
        if (!session) {
          void leave("", "sessionExpired");
          throw new RuntimeRequestError(401);
        }
        return session;
      };
      const first = await get();
      try {
        return await work(first);
      } catch (error) {
        if (
          !(error instanceof RuntimeRequestError) ||
          error.status !== 401 ||
          signal?.aborted
        )
          throw error;
      }
      const renewed = await get(first.accessToken);
      try {
        return await work(renewed);
      } catch (error) {
        if (
          error instanceof RuntimeRequestError &&
          error.status === 401 &&
          !signal?.aborted &&
          owner === activeSession.current
        )
          void leave("", "sessionExpired");
        throw error;
      }
    },
    [config, leave],
  );

  const navigate = useCallback<Navigate>((next) => {
    setScreen(next);
    setDeletionIntent(false);
    setReturning(false);
    writeScreen(next);
  }, []);

  const configured = config && canSignIn(config);
  async function login(next = screen) {
    if (!config || !configured || signingIn) return;
    setSigningIn(true);
    setError(undefined);
    setNotice("");
    try {
      const value = await signIn(config, next, { locale: language });
      if (value) {
        acceptSession(value);
        if (!deletionIntent) navigate(next);
      }
    } catch {
      setError("signInFailed");
    } finally {
      setSigningIn(false);
    }
  }

  async function connect(provider: MemberProvider) {
    if (!config || !configured || !session || signingIn) return;
    setSigningIn(true);
    setLinkFailed(false);
    try {
      const subject = await authorize(async (current) =>
        sessionSubject(current),
      );
      if (!subject) throw new Error("Account could not be identified.");
      const updated = await signIn(config, "settings", {
        locale: language,
        link: { provider, subject },
      });
      if (updated) {
        acceptSession(updated);
        setLinkRevision((value) => value + 1);
      }
    } catch {
      setLinkFailed(true);
    } finally {
      setSigningIn(false);
    }
  }

  if (config && session && !restoring) {
    return (
      <SignedIn
        config={config}
        screen={screen}
        navigate={navigate}
        authorize={authorize}
        leave={leave}
        deletionIntent={deletionIntent}
        returning={returning}
        compact={compact}
        wide={wide}
        language={language}
        setLanguage={changeLanguage}
        connect={(provider) => void connect(provider)}
        linkFailed={linkFailed}
        linkRevision={linkRevision}
        signingIn={signingIn}
      />
    );
  }

  return (
    <>
      <Header
        screen={screen}
        navigate={navigate}
        language={language}
        setLanguage={changeLanguage}
        sessionAction={
          restoring
            ? undefined
            : {
                label: copy.signIn,
                run: () => void login(),
                busy: signingIn,
                disabled: !configured,
              }
        }
      />
      {restoring ? (
        <View style={styles.center}>
          <Loading>{copy.opening}</Loading>
        </View>
      ) : (
        <ScrollView
          role="main"
          style={styles.scroll}
          contentContainerStyle={[
            styles.wrap,
            styles.welcome,
            compact && [styles.compactWrap, styles.welcomeCompact],
          ]}
        >
          <Hero
            wide={wide}
            fontSize={
              wide
                ? Math.min(74, Math.round(width * 0.058))
                : Math.min(46, Math.round(width * 0.118))
            }
            title={
              deletionIntent ? (
                copy.deleteTitle
              ) : (
                <>
                  {copy.welcomeStart + "\n"}
                  <Text style={styles.heroAccent}>{copy.welcomeEnd}</Text>
                </>
              )
            }
          >
            <Text style={styles.intro}>
              {deletionIntent ? copy.deletePrompt : copy.welcome}
            </Text>
            {notice !== "" && <Notice>{notice}</Notice>}
            <ErrorMessage message={error && copy[error]} />
            {!configured && (
              <Text style={styles.small}>{copy.signInUnavailable}</Text>
            )}
            <View style={styles.wrapRow}>
              <Button
                label={
                  deletionIntent
                    ? copy.signInToContinue
                    : screen !== "home"
                      ? copy.signIn
                      : copy.createAccount
                }
                onPress={() =>
                  void login(screen === "home" ? "profile" : screen)
                }
                busy={signingIn}
                disabled={!configured}
              />
            </View>
          </Hero>
        </ScrollView>
      )}
    </>
  );
}

function allowsNavigation(access: WorkspaceAccess) {
  return (
    access.status === "error" ||
    (access.status === "ready" && access.data.length > 0)
  );
}

function SignedIn({
  config,
  screen,
  navigate,
  authorize,
  leave,
  deletionIntent,
  returning,
  compact,
  wide,
  language,
  setLanguage,
  connect,
  linkFailed,
  linkRevision,
  signingIn,
}: {
  config: RuntimeConfig;
  screen: Screen;
  navigate: Navigate;
  authorize: AuthorizedRequest;
  leave: (notice?: string) => Promise<void>;
  deletionIntent: boolean;
  returning: boolean;
  compact: boolean;
  wide: boolean;
  language: Locale;
  setLanguage: (locale: Locale) => void;
  connect: (provider: MemberProvider) => void;
  linkFailed: boolean;
  linkRevision: number;
  signingIn: boolean;
}) {
  const copy = memberCopy[language];
  const send = useMemo(
    () => createRequester(config, authorize),
    [config, authorize],
  );
  const client = useMemo(() => workspaceApi(send), [send]);
  const deliveries = useResource(
    client.deliveryWorkspaces,
    "Could not check access to food deliveries.",
  );
  const teams = useResource(
    client.teamWorkspaces,
    "Could not check access to your team.",
  );
  const sections: Screen[] = ["home", "directory", "membership"];
  if (allowsNavigation(deliveries)) sections.push("deliveries");
  if (allowsNavigation(teams)) sections.push("engineering", "chats");
  sections.push("profile", "settings");

  return (
    <>
      <Header
        sections={sections}
        screen={screen}
        navigate={navigate}
        language={language}
        setLanguage={setLanguage}
        sessionAction={{
          label: copy.signOut,
          disabled: signingIn,
          run: () => void leave(),
        }}
      />
      <View role="main" style={styles.scroll}>
        <Suspense
          fallback={
            <View style={styles.center}>
              <Loading>{copy.openingScreen(copy.nav[screen])}</Loading>
            </View>
          }
        >
          {screen === "home" ? (
            <Home
              sections={sections}
              wide={wide}
              compact={compact}
              navigate={navigate}
            />
          ) : screen === "settings" ? (
            <AccountSettings
              key={linkRevision}
              config={config}
              authorize={authorize}
              connect={connect}
              busy={signingIn}
              linkFailed={linkFailed}
              compact={compact}
              copy={copy}
            />
          ) : screen === "deliveries" ? (
            <WorkspaceGate
              key="deliveries"
              title="Food deliveries"
              noAccess={deliveryAccessMessage}
              access={deliveries}
              compact={compact}
            >
              {(workspace) => (
                <Deliveries client={client} tenantId={workspace.id} />
              )}
            </WorkspaceGate>
          ) : screen === "engineering" ? (
            <WorkspaceGate
              key="engineering"
              title="Team engineering"
              noAccess={teamAccessMessage}
              access={teams}
              compact={compact}
            >
              {(workspace) => (
                <Engineering client={client} tenantId={workspace.id} />
              )}
            </WorkspaceGate>
          ) : screen === "chats" ? (
            <WorkspaceGate
              key="chats"
              title="Bot chats"
              noAccess={teamAccessMessage}
              access={teams}
              compact={compact}
            >
              {(workspace) => <Chats client={client} tenantId={workspace.id} />}
            </WorkspaceGate>
          ) : (
            <MemberArea
              send={send}
              screen={screen}
              navigate={navigate}
              leave={leave}
              deletionIntent={deletionIntent}
              returning={returning}
              compact={compact}
              wide={wide}
            />
          )}
        </Suspense>
      </View>
    </>
  );
}

function MemberArea({
  send,
  screen,
  navigate,
  leave,
  deletionIntent,
  returning,
  compact,
  wide,
}: {
  send: Requester;
  screen: "directory" | "membership" | "profile";
  navigate: Navigate;
  leave: (notice?: string) => Promise<void>;
  deletionIntent: boolean;
  returning: boolean;
  compact: boolean;
  wide: boolean;
}) {
  const api = useMemo(() => memberApi(send), [send]);
  const initial = useResource(
    api.profile,
    "Could not load your profile. Try again.",
  );
  const [saved, setSaved] = useState<Profile>();
  const profile =
    saved ?? (initial.status === "ready" ? initial.data : undefined);
  if (profile === undefined)
    return (
      <View style={styles.center}>
        <RequestFeedback state={initial} loading="Opening your membership…" />
      </View>
    );

  if (!profile || screen === "profile")
    return (
      <ProfileScreen
        key={`${profile?.id ?? "new"}:${deletionIntent}`}
        api={api}
        profile={profile}
        compact={compact}
        deletionIntent={deletionIntent}
        onSave={(value) => {
          setSaved(value);
          if (!profile && screen === "profile") navigate("directory");
        }}
        onDelete={() => void leave("Your member profile was deleted.")}
        onCancelDeletion={() => navigate("profile")}
      />
    );
  if (screen === "membership")
    return <Billing api={api} compact={compact} returning={returning} />;
  return (
    <Directory
      api={api}
      compact={compact}
      wide={wide}
      onMembership={() => navigate("membership")}
    />
  );
}

function Hero({
  title,
  wide,
  fontSize,
  home = false,
  children,
}: {
  title: React.ReactNode;
  wide: boolean;
  fontSize: number;
  home?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <View
      style={[
        styles.hero,
        wide && (home ? styles.homeHeroWide : styles.heroWide),
      ]}
    >
      <View style={[styles.heroCopy, wide && styles.heroCopyWide]}>
        <Text
          accessibilityRole="header"
          style={[
            styles.heroTitle,
            {
              fontSize,
              lineHeight: fontSize + 2,
              letterSpacing: -fontSize * 0.05,
            },
          ]}
        >
          {title}
        </Text>
        {children}
      </View>
      <View
        style={[
          styles.heroImage,
          home
            ? [styles.homeImage, wide && styles.homeImageWide]
            : wide && styles.heroImageWide,
        ]}
      >
        <Image
          source={communityArtwork}
          style={styles.imageFill}
          resizeMode="cover"
          accessible={false}
        />
      </View>
    </View>
  );
}

function Home({
  sections,
  wide,
  compact,
  navigate,
}: {
  sections: Screen[];
  wide: boolean;
  compact: boolean;
  navigate: Navigate;
}) {
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.wrap,
        styles.home,
        compact && styles.compactWrap,
      ]}
    >
      <Hero
        home
        wide={wide}
        fontSize={wide ? 61 : 43}
        title={
          <>
            {"Welcome to\n"}
            <Text style={styles.heroAccent}>the Village.</Text>
          </>
        }
      />
      <View style={styles.featureCards}>
        {sections
          .filter(
            (id) => id !== "home" && id !== "profile" && id !== "settings",
          )
          .map((id) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={screenNames[id]}
              onPress={() => navigate(id)}
              style={({ pressed }) => [
                styles.card,
                styles.featureCard,
                wide && styles.featureCardWide,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.row}>
                <Text style={[styles.subheading, styles.featureCardTitle]}>
                  {screenNames[id]}
                </Text>
                <Text accessible={false} style={styles.optionLabel}>
                  ↗
                </Text>
              </View>
              <Text style={styles.text}>{descriptions[id]}</Text>
            </Pressable>
          ))}
      </View>
    </ScrollView>
  );
}
