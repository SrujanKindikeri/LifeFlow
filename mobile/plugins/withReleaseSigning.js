const fs = require('node:fs')
const path = require('node:path')
const { withAppBuildGradle } = require('@expo/config-plugins')

const SIGNING_LOAD_SNIPPET = `
def keystorePropsFile = rootProject.file('keystore.properties')
def keystoreProps = new Properties()
if (keystorePropsFile.exists()) {
    keystoreProps.load(new FileInputStream(keystorePropsFile))
}
`

const RELEASE_SIGNING_BLOCK = `        release {
            if (keystorePropsFile.exists()) {
                storeFile file(keystoreProps['storeFile'])
                storePassword keystoreProps['storePassword']
                keyAlias keystoreProps['keyAlias']
                keyPassword keystoreProps['keyPassword']
            }
        }`

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents

    if (!contents.includes('keystorePropsFile')) {
      contents = contents.replace(
        'android {',
        `${SIGNING_LOAD_SNIPPET}\nandroid {`,
      )
    }

    if (!contents.includes('storePassword keystoreProps')) {
      contents = contents.replace(
        /signingConfigs\s*\{\s*debug\s*\{[\s\S]*?\}\s*\}/,
        (match) => match.slice(0, -1) + '\n' + RELEASE_SIGNING_BLOCK + '\n    }',
      )
    }

    contents = contents.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
      '$1signingConfig keystorePropsFile.exists() ? signingConfigs.release : signingConfigs.debug',
    )

    cfg.modResults.contents = contents
    return cfg
  })
}
