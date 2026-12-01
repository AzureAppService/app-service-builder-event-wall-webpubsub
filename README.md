# Northstar Live — Azure Web PubSub event wall

Build a live event wall for a fictional Northstar Community Summit with [Azure App Service Builder](https://builder.appservice.azure.com/docs/). One static frontend and one Node.js API share the Builder URL. The API publishes validated posts to Azure Web PubSub, which delivers them to all open browser WebSockets even when requests reach different API replicas.

**Web PubSub is configured through Builder app settings (Variables), not a Builder Connection.** The server uses the Web PubSub SDK and `DefaultAzureCredential` with the app's system-assigned managed identity. Each browser receives a five-minute connection token without publish or join roles. The token carries a random connection subject, not an authenticated visitor identity. No service access keys are used; disable local authentication on the dedicated service and keep anonymous connections denied. This sample delivers live events only: there is no durable message history or replay after a disconnect.

![Northstar Live wall before configuring its Azure Web PubSub settings](docs/thumbnail.png)

## Run locally

Install Git and Node.js 24, then run:

```bash
git clone https://github.com/AzureAppService/app-service-builder-event-wall-webpubsub.git
cd app-service-builder-event-wall-webpubsub
npm --prefix api ci
npm --prefix api test
npm --prefix api run dev
```

Open `http://127.0.0.1:3000`. Unconfigured, the wall shows a setup message and doesn't issue tokens. For a live local run, set `WEB_PUBSUB_ENDPOINT` and `WEB_PUBSUB_HUB` as shown below. Sign in with `az login` to the service tenant, grant your local development identity the same resource-scoped data role and run `AZURE_TOKEN_CREDENTIALS=AzureCliCredential npm --prefix api run dev`. Remove that temporary role assignment after testing.

## Deploy to App Service Builder

Use a development/test subscription and a new dedicated resource group in a [supported region](https://builder.appservice.azure.com/docs/resources/regions/). You need permission to create Builder and Web PubSub resources, create a custom role in that resource group, and assign it to the app identity. Web PubSub has separate [pricing](https://azure.microsoft.com/pricing/details/web-pubsub/). This walkthrough uses one Free-tier unit; check availability and any subscription limits first.

### Azure portal and Builder Portal

1. Fork the sample. In the [Builder Portal](https://builder.appservice.azure.com/), select **Create > Let Builder handle it**, authorize the GitHub App for the fork, and select the fork and branch. Use the repository root. Select the test subscription, resource group and region, then **Create and deploy**.
2. After the deployment succeeds, select **Identity**, turn **System assigned** on, then **Save and deploy**. Copy its principal (object) ID.
3. In the [Azure portal](https://portal.azure.com/), create **Azure Web PubSub** (not Socket.IO) in the same dedicated resource group. Keep its public endpoint reachable for this demo; browsers connect directly to it, and Builder preview doesn't reach private endpoints. In the Web PubSub resource's **Keys** settings, disable [local authentication](https://learn.microsoft.com/azure/azure-web-pubsub/howto-disable-local-auth). Never copy a key.
4. On the dedicated resource group's **Access control (IAM)** page, select **Add > Add custom role**. Give the role a unique name and use the resource group as its assignable scope. Add exactly these three **data** permissions: `Microsoft.SignalRService/WebPubSub/clientConnection/generateToken/action`, `Microsoft.SignalRService/WebPubSub/clientConnection/write`, and `Microsoft.SignalRService/WebPubSub/hub/send/action`. On the **Web PubSub resource's** IAM page, assign the custom role to the Builder app's principal ID, scoped to **this resource**. `generateToken/action` issues browser credentials, and `hub/send/action` broadcasts posts. Web PubSub requires `clientConnection/write` to accept a WebSocket connection using a managed-identity-issued token, even when token issuance succeeds ([Azure SDK investigation](https://github.com/Azure/azure-sdk-for-go/issues/27414)). Don't grant a management role or add a shared subscription-wide assignment.
5. In Builder, open **Variables** and add `WEB_PUBSUB_ENDPOINT` = `https://<service>.webpubsub.azure.com` and `WEB_PUBSUB_HUB` = `eventwall`. No hub resource needs to be created for this pattern. Save the settings and deploy a new version of current source. Wait for the new version to succeed. The **Connections** screen stays empty.

### Builder CLI and Azure CLI

Use Bash, an authenticated Azure CLI with Bicep, and [Builder CLI](https://builder.appservice.azure.com/docs/quickstarts/builder-cli/) signed in to the test tenant. Run from the repository root:

```bash
sub='<test subscription ID>'
rg='<new dedicated resource group>'
region=westus2
app='<unique Builder app name>'
pubsub='<globally unique Web PubSub name>'

az group create --subscription "$sub" --name "$rg" --location "$region"
az provider register --subscription "$sub" --namespace Microsoft.SignalRService --wait
builder manifest validate --json
builder app create --subscription "$sub" --resource-group "$rg" \
  --name "$app" --location "$region" --assign-identity --json
principal=$(builder app show --subscription "$sub" --resource-group "$rg" \
  --name "$app" --json | jq -er '.identity.principalId')
endpoint=$(az deployment group create --subscription "$sub" --resource-group "$rg" \
  --name event-wall-web-pubsub --template-file infra/web-pubsub.bicep \
  --parameters name="$pubsub" location="$region" principalId="$principal" \
  --query properties.outputs.endpoint.value -o tsv)
builder app version-config variables update --subscription "$sub" --resource-group "$rg" \
  --name "$app" --variable-name WEB_PUBSUB_ENDPOINT --variable-value "$endpoint"
builder app version-config variables update --subscription "$sub" --resource-group "$rg" \
  --name "$app" --variable-name WEB_PUBSUB_HUB --variable-value eventwall
builder app deploy --subscription "$sub" --resource-group "$rg" --name "$app" --source .
builder app show --subscription "$sub" --resource-group "$rg" --name "$app" --json
```

The CLI commands use `jq` to read the principal ID. The Bicep file provisions dedicated Web PubSub with local auth disabled, defines the three-action custom role, and assigns it at the service resource only. For ZIP source, create a committed archive with `git archive --format=zip --output=../event-wall-webpubsub.zip HEAD`, then replace `--source .` with `--source-archive ../event-wall-webpubsub.zip --manifest ./builder.yaml`. Use the byte-identical root manifest.

## Verify the deployed wall

1. Open the runtime URL (`properties.runtime.url` in CLI output) in two browser windows. If visitor authentication is required, sign in with a permitted account in both. Wait for **Live · Azure Web PubSub**. This indicates more than `/api/health`: the backend obtained a token and the browser opened a WebSocket.
2. Post a fictional note in one window and a reaction in the other. Verify each appears once in both windows. The browser's network tools should show `/api/negotiate` succeeding and a direct WebSocket to the service. Never share the full socket URL because it contains a short-lived access token.
3. If the wall stays unconfigured, verify the active version's app settings. If `/api/negotiate` fails, allow time for role propagation, check the Web PubSub resource scope and the Builder identity principal, and inspect backend logs for the SDK error code. If negotiation succeeds but the WebSocket upgrade is rejected, check that the Web PubSub public network allows client connections and [inspect its resource logs](https://learn.microsoft.com/azure/azure-web-pubsub/howto-troubleshoot-resource-logs). A successful negotiation or broadcast API call does not prove a browser is subscribed. Don't re-enable access keys to troubleshoot.

Posts and names are length-limited, and per-instance rate limits bound demo traffic; this is not a shared abuse-control system. Use synthetic content, restrict visitor access, and add real authorization and moderation for anything beyond a demo.

## Clean up resources

Delete the Builder app, then remove the dedicated Web PubSub role assignment, the sample custom role definition, and the Web PubSub resource. If the resource group contains only tutorial resources, you can delete that group after deleting the Builder app and custom role. Never delete or change a shared dependency.
