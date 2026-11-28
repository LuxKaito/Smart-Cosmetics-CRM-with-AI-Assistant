const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join } = require('path');

module.exports = {
  output: {
    path: join(__dirname, '../../dist/apps/user-access'),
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
      // File proto của gRPC được chép vào dist/apps/user-access/proto; grpc.config.ts tìm ở đó lúc chạy.
      assets: [
        './src/assets',
        { glob: '**/*.proto', input: 'libs/interfaces/src/lib/proto/authorizer', output: './proto' },
        { glob: '**/*.proto', input: 'libs/interfaces/src/lib/proto/user-access', output: './proto' },
      ],
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: true,
      sourceMap: true,
    }),
  ],
};
