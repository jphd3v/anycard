import { spawnSync } from "node:child_process";

const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("VITE_"))
);
Object.assign(env, {
  MOBILE_INSECURE: "false",
  ORG_GRADLE_PROJECT_usesCleartextTraffic: "false",
});

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("npm", ["run", "build", "--", "--mode", "offline-android"], "frontend");
run("npx", ["cap", "sync", "android"], "frontend");
run("./gradlew", ["assembleDebug"], "frontend/android");
console.log(
  "APK: frontend/android/app/build/outputs/apk/debug/anycard-debug.apk"
);
