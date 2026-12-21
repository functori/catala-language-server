const fs = require('fs');
const path = require('path');
const { Compilation, sources } = require('webpack');

class EmitAsset {
  constructor(name, module) {
    this.name = name;
    this.module = module;
  }

  apply(compiler) {
    compiler.hooks.thisCompilation.tap('EmitAsset', (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: 'EmitAsset',
          stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
        },
        () => {
          const file = require.resolve(this.module);
          compilation.fileDependencies.add(file);
          compilation.emitAsset(
            this.name,
            new sources.RawSource(fs.readFileSync(file))
          );
        }
      );
    });
  }
}

const commonConfig = {
  devtool: 'inline-source-map',
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.css$/i,
        use: ['style-loader', 'css-loader'],
      },
      {
        test: /\.(woff|woff2|eot|ttf|otf)$/i,
        type: 'asset/resource',
        generator: {
          filename: '[name][ext]',
        },
      },
    ],
  },
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    devtoolModuleFilenameTemplate: '../[resource-path]',
  },
};

const extensionConfig = {
  ...commonConfig,
  // we use the node target as we invoke external commands (catala compiler);
  // we might want to look for an alternative solution
  target: 'node',
  entry: {
    extension: './src/extension.ts',
  },
  output: {
    ...commonConfig.output,
    filename: 'extension.js',
    libraryTarget: 'commonjs2', // TODO move to ESM?
  },
  externals: {
    vscode: 'commonjs vscode',
  },
  plugins: [
    new EmitAsset('codicon.css', '@vscode/codicons/dist/codicon.css'),
    new EmitAsset('onig.wasm', 'vscode-oniguruma/release/onig.wasm'),
  ],
};

const uiConfig = {
  ...commonConfig,
  target: 'web',
  entry: {
    ui: {
      import: './src/uiEntryPoint.ts',
      library: {
        name: 'Ui',
        type: 'window', // TODO find something better... this is icky
      },
    },
  },
  output: {
    ...commonConfig.output,
    filename: 'ui.js',
  },
};

module.exports = [extensionConfig, uiConfig];
