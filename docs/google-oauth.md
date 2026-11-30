# Founder Village Google OAuth

Use the shared `google:oauth` command for `founder-village-app`, `founder-village-team`, or another app with a Founder Village manifest. It prepares a Google Web application registration for a server-side identity broker. The broker exchanges the Google code and issues the OIDC tokens used by Founder Village. [Frontend architecture](architecture.md#browser-boundary) · [Google server-side OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)

Google requires an operator to configure the consent screen and create standard OAuth clients in Google Auth Platform. The Google Cloud CLI creates and verifies the project. Its IAM OAuth commands apply to Workforce Identity Federation, and Google deprecated its IAP OAuth Admin API. [Google OAuth client policy](https://developers.google.com/identity/protocols/oauth2/resources/best-practices#manual-creation-and-configuration-of-oauth-clients) · [Workforce OAuth](https://cloud.google.com/iam/docs/workforce-manage-oauth-app) · [IAP deprecation](https://cloud.google.com/iap/docs/deprecations/migrate-oauth-client)

## Plan the registration

Replace the example project ID and URL with the approved project ID and exact Google callback supplied by your broker. The command prints the Google Console fields and the app’s downstream OIDC redirect URLs using `founder-village-app.json`. Repeat `--redirect-uri` if the broker uses multiple callbacks.

```sh
npm run google:oauth -- plan --app founder-village-app \
  --project example-fv-oauth-prod --tier production \
  --redirect-uri https://auth.foundervillage.org/realms/founder-village/broker/google/endpoint
```

Use a separate project and broker callback for development. `--tier development` prints the manifest’s local frontend settings and accepts either a public HTTPS broker URL or a loopback callback. Register the printed browser origins and `/auth/callback` URLs with the broker's public OIDC client. Leave **Authorized JavaScript origins** blank on the Google client for this server-side flow. [Google production requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance) · [Google Web client fields](https://support.google.com/cloud/answer/15549257)

## Create or verify the project

Sign in to `gcloud` with the approved Founder Village operator account, then run the read-only check below. Pass `--parent organizations/ID` or `--parent folders/ID` if you know the expected parent.

```sh
gcloud auth login
npm run google:oauth -- project --project example-fv-oauth-prod \
  --tier production --account operator@example.com
```

For a new project, add `--create --parent organizations/123456789` using the approved parent. Use `--parent none` for an approved standalone project. The command reads the project first, attempts creation for the same ID if it cannot read it, and verifies the active project, parent, and Founder Village labels. Reruns reuse a matching project. For an existing unlabeled project, use the read-only command. [gcloud projects create](https://cloud.google.com/sdk/gcloud/reference/projects/create)

## Register the client and check the download

1. Open the **Clients** URL from the plan in the approved Google account. In Google Auth Platform, complete Branding, Audience and Data Access for the project. Choose the audience from the approved access policy. A production app that serves users outside the Workspace organization needs an external audience and any applicable domain and consent verification. [Google Auth Platform setup](https://support.google.com/cloud/answer/15544987)
2. Check for the planned client name before creating a client. For an existing registration, compare its settings in the Console and use the secret already in Vaultwarden. For a new registration, create the **Web application** client with the exact Google redirect URIs from the plan and download its JSON while the secret is available. [Google client secret handling](https://support.google.com/cloud/answer/15549257#client-secret-handling)
3. Save the download outside the Git checkouts and restrict it to the owner, for example with `chmod 600 "$credential_file"`. Run the offline check below with the same project, tier, app and redirect arguments as the plan.

```sh
npm run google:oauth -- verify-client --app founder-village-app \
  --project example-fv-oauth-prod --tier production \
  --redirect-uri https://auth.foundervillage.org/realms/founder-village/broker/google/endpoint \
  --credentials "$credential_file"
```

The check validates the downloaded Web application record and exact callback set. Store the Google client ID and secret in the approved Founder Village Vaultwarden binding as `FV_GOOGLE_CLIENT_ID` and `FV_GOOGLE_CLIENT_SECRET`. The runtime's `npm run identity:theme:deploy` command applies those fields to Keycloak. Supply the broker-issued public client ID and endpoints to the Pages release workflow. Verify sign-in through the broker on the intended frontend origins. [Pages OIDC configuration](pages-release.md#prerequisites)
