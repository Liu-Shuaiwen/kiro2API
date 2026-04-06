import { createRuntime } from "./server.js";

function readOption(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  return args[index + 1];
}

function usage(): never {
  console.log(`Usage:
  kiro2api auth social [--provider google|github]
  kiro2api auth builder-id [--start-url https://view.awsapps.com/start]
  kiro2api auth refresh
  kiro2api usage
  kiro2api doctor`);
  process.exit(1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const [command, subcommand] = args;
  if (!command) {
    usage();
  }

  const runtime = createRuntime();

  if (command === "auth" && subcommand === "social") {
    const providerArg = (readOption(args, "--provider") || "google").toLowerCase();
    const provider = providerArg === "github" ? "Github" : "Google";
    const task = await runtime.services.oauthService.startSocialAuth({ provider });
    console.log(JSON.stringify(task, null, 2));
    return;
  }

  if (command === "auth" && subcommand === "builder-id") {
    const startUrl = readOption(args, "--start-url");
    const task = await runtime.services.oauthService.startBuilderIdAuth({ startUrl });
    console.log(JSON.stringify(task, null, 2));
    return;
  }

  if (command === "auth" && subcommand === "refresh") {
    const credential = await runtime.services.oauthService.refreshCurrentCredential();
    console.log(JSON.stringify({
      credential: await runtime.services.credentialStore.summarizeCurrentCredential(),
      path: credential.path,
    }, null, 2));
    return;
  }

  if (command === "doctor") {
    const credential = await runtime.services.credentialStore.summarizeCurrentCredential();
    const models = await runtime.services.kiroClient.listModels();
    console.log(JSON.stringify({
      config: {
        host: runtime.config.host,
        port: runtime.config.port,
        dataDir: runtime.config.dataDir,
        explicitCredentialFile: runtime.config.explicitCredentialFile,
        region: runtime.config.region,
      },
      credential,
      models: models.map((model) => model.openAIId),
    }, null, 2));
    return;
  }

  usage();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
