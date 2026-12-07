// Signs release builds with the live Play Store upload key when
// RELEASE_KEYSTORE_PROPERTIES points at a keystore.properties file
// (storeFile/storePassword/keyAlias/keyPassword). As in the Capacitor app,
// storeFile is relative to that file's android/app folder. The key and its passwords
// stay in that file outside this project; nothing secret is copied here.
const fs = require("fs");
const path = require("path");
const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = function withReleaseSigning(config) {
  const propsPath = process.env.RELEASE_KEYSTORE_PROPERTIES;
  if (!propsPath) return config;
  if (!fs.existsSync(propsPath)) throw new Error(`RELEASE_KEYSTORE_PROPERTIES not found: ${propsPath}`);
  const abs = path.resolve(propsPath).replace(/\\/g, "/");
  return withAppBuildGradle(config, cfg => {
    let g = cfg.modResults.contents;
    if (g.includes("taskezyRelease")) return cfg;
    g = g.replace(/signingConfigs\s*\{/, `signingConfigs {
        taskezyRelease {
            def p = new Properties()
            def f = new File("${abs}")
            f.withInputStream { p.load(it) }
            storeFile new File(new File(f.getParentFile(), "app"), p['storeFile']).getCanonicalFile()
            storePassword p['storePassword']
            keyAlias p['keyAlias']
            keyPassword p['keyPassword']
        }`);
    g = g.replace(/(release\s*\{[^}]*?)signingConfig signingConfigs\.debug/, "$1signingConfig signingConfigs.taskezyRelease");
    cfg.modResults.contents = g;
    return cfg;
  });
};
