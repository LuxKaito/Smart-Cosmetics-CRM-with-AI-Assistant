const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join, resolve } = require('path');

module.exports = {
  output: {
    // BFF_OUT_DIR: build ra thư mục khác (tools/dev/serve-bff-copy.mjs dùng khi nhiều người cùng chạy BFF).
    path: process.env.BFF_OUT_DIR ? resolve(process.env.BFF_OUT_DIR) : join(__dirname, '../../dist/apps/bff'),
    clean: true,
    ...(process.env.NODE_ENV !== 'production' && {
      devtoolModuleFilenameTemplate: '[absolute-resource-path]',
    }),
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      tsConfig: './tsconfig.app.json',
      assets: ['./src/assets'],
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: true,
      sourceMap: true,
    }),
  ],
};
