import { useCallback } from "react";
import { Text, View } from "react-native";
import {
  keycloakEndpoint,
  type MemberProvider,
  type RuntimeConfig,
} from "@founder-village/frontend-platform";
import { z } from "zod";
import type { AuthorizedRequest } from "./api";
import { FeatureFrame } from "./feature-ui";
import type { MemberCopy } from "./member-copy";
import { useResource } from "./requests";
import { styles } from "./theme";
import { Button, ErrorMessage, Loading } from "./ui";

const providers = ["google", "solana"] as const;
const accountMethods = z
  .array(
    z.object({
      providerAlias: z.string(),
      connected: z.boolean(),
      linkedUsername: z.string().max(256).nullish(),
    }),
  )
  .max(50);

export function AccountSettings({
  config,
  authorize,
  connect,
  busy,
  linkFailed,
  compact,
  copy,
}: {
  config: RuntimeConfig;
  authorize: AuthorizedRequest;
  connect: (provider: MemberProvider) => void;
  busy: boolean;
  linkFailed: boolean;
  compact: boolean;
  copy: MemberCopy;
}) {
  const endpoint = keycloakEndpoint(config, "/account/linked-accounts");
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!endpoint) return [];
      return authorize(async (session) => {
        const response = await fetch(endpoint, {
          headers: {
            accept: "application/json",
            authorization: `Bearer ${session.accessToken}`,
          },
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal,
        });
        if (!response.ok) throw new Error("Could not read linked accounts.");
        const body = await response.text();
        if (body.length > 32_000)
          throw new Error("Invalid linked accounts response.");
        return accountMethods.parse(JSON.parse(body));
      }, signal);
    },
    [authorize, endpoint],
  );
  const methods = useResource(load, copy.methodsError);
  return (
    <FeatureFrame title={copy.settings} compact={compact}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.subheading}>
          {copy.methods}
        </Text>
        <Text style={styles.text}>{copy.methodsDescription}</Text>
        {linkFailed && <ErrorMessage message={copy.linkFailed} />}
        {methods.status === "loading" && (
          <Loading>{copy.loadingMethods}</Loading>
        )}
        {methods.status === "error" && (
          <View style={styles.column}>
            <ErrorMessage message={copy.methodsError} />
            <Button
              variant="secondary"
              label={copy.retry}
              onPress={methods.retry}
            />
          </View>
        )}
        {methods.status === "ready" &&
          providers.map((provider) => {
            const method = methods.data.find(
              ({ providerAlias }) => providerAlias === provider,
            );
            return (
              <View key={provider} style={styles.accountMethod}>
                <View style={styles.filler}>
                  <Text style={styles.label}>{copy[provider]}</Text>
                  {method?.connected && provider === "google" && (
                    <Text style={styles.small} selectable numberOfLines={2}>
                      {method.linkedUsername}
                    </Text>
                  )}
                </View>
                {method?.connected ? (
                  <Text style={styles.success}>{copy.connected}</Text>
                ) : method ? (
                  <Button
                    variant="secondary"
                    label={
                      provider === "google"
                        ? copy.connectGoogle
                        : copy.connectSolana
                    }
                    disabled={busy}
                    onPress={() => connect(provider)}
                  />
                ) : (
                  <Text style={styles.small}>{copy.unavailable}</Text>
                )}
              </View>
            );
          })}
      </View>
    </FeatureFrame>
  );
}
