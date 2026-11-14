import shared from '@repo/config/eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default [
  ...shared,
  { ...reactHooks.configs.flat.recommended, files: ['src/**/*.{ts,tsx}'] },
  { ...reactRefresh.configs.vite, files: ['src/**/*.{ts,tsx}'] },
];
