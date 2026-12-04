const rnFlatConfig = require('@react-native/eslint-config/flat')

const compatibleRnConfig = rnFlatConfig.filter(
  (entry) => !entry.plugins || !entry.plugins['ft-flow'],
)

module.exports = [
  ...compatibleRnConfig,
  {
    ignores: ['dist/**', 'android/**', 'ios/**', 'node_modules/**'],
  },
  {
    rules: {
      'react-native/no-inline-styles': 'off',
      'react/no-unstable-nested-components': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-void': 'off',
    },
  },
]
