// Signs release builds with your Play Store upload key when it is configured
// in ~/.gradle/gradle.properties (outside the repo, so the key never gets committed):
//   BC_UPLOAD_STORE_FILE=C:/keys/business-cards-upload.jks
//   BC_UPLOAD_STORE_PASSWORD=...
//   BC_UPLOAD_KEY_ALIAS=upload
//   BC_UPLOAD_KEY_PASSWORD=...
// Without those properties, release builds fall back to the debug key (fine for testing on phones,
// not accepted by the Play Store).
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// bc-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;

    const signing = `
        release { ${MARK}
            if (project.hasProperty('BC_UPLOAD_STORE_FILE')) {
                storeFile file(BC_UPLOAD_STORE_FILE)
                storePassword BC_UPLOAD_STORE_PASSWORD
                keyAlias BC_UPLOAD_KEY_ALIAS
                keyPassword BC_UPLOAD_KEY_PASSWORD
            }
        }`;
    const before = src;
    src = src.replace(/signingConfigs\s*\{/, (m) => m + signing);
    src = src.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
      "$1signingConfig project.hasProperty('BC_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
    );
    if (src === before) throw new Error('withReleaseSigning: build.gradle layout not recognised');
    cfg.modResults.contents = src;
    return cfg;
  });
};
