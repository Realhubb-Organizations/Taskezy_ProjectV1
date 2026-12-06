// Extends app.json. Plain http:// is allowed only when the app is built to
// talk to a local test server (EXPO_PUBLIC_API_URL=http://...). Builds for the
// live API (https://api.taskezy.in, the default) stay https-only.
const localHttp = (process.env.EXPO_PUBLIC_API_URL || "").startsWith("http://");
// Firebase config for push. Only used once it's been downloaded for this
// app's package id; without it the app builds and runs, just without push.
const fs = require("fs");
// APP_VARIANT=production builds the store app that replaces the live
// Capacitor app (same package, name and Firebase project); anything else
// builds the side-by-side "TASKEZY Beta" test app.
const production = process.env.APP_VARIANT === "production";
const firebaseFile = production ? "../frontend/android/app/google-services.json" : "./google-services.json";
const hasFirebase = fs.existsSync(`${__dirname}/${firebaseFile}`);

module.exports = ({ config }) => ({
  ...config,
  name: production ? "TASKEZY" : config.name,
  android: {
    ...config.android,
    ...(production ? { package: "com.realcrm.taskezy.app", versionCode: Number(process.env.ANDROID_VERSION_CODE || 21) } : {}),
    ...(hasFirebase ? { googleServicesFile: firebaseFile } : {})
  },
  plugins: [
    ...(config.plugins || []).filter(p => p !== "expo-build-properties"),
    ["expo-build-properties", { android: { usesCleartextTraffic: localHttp } }],
    "./plugins/withReleaseSigning"
  ]
});
