//@ts-check

'use strict';

const path = require('path');

//@ts-check
/** @typedef {import('webpack').Configuration} WebpackConfig **/

/** @type WebpackConfig */
const extensionConfig = {
  target: 'node', // VS Code extensions run in a Node.js-context 📖 -> https://webpack.js.org/configuration/node/
	mode: 'none', // this leaves the source code as close as possible to the original (when packaging we set this to 'production')

  entry: './src/extension.ts', // the entry point of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
  output: {
    // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
    path: path.resolve(__dirname, 'dist'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
    // webview.js は下の webviewConfig が同じフォルダへ出す。本番ビルドでは clean: true だと消えてしまう
    clean: { keep: /^webview\.js$/ }
  },
  externals: {
    vscode: 'commonjs vscode' // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
    // modules added here also need to be added in the .vscodeignore file
  },
  resolve: {
    // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
    extensions: ['.ts', '.js']
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader'
          }
        ]
      }
    ]
  },
  devtool: 'nosources-source-map',
  infrastructureLogging: {
    level: "log", // enables logging required for problem matchers
  },
};

// プレビューの Webview で動かすスクリプト。拡張機能が読み込み、HTML の <script> へ埋め込む
/** @type WebpackConfig */
const webviewConfig = {
  name: 'webview', // テストの前にこの設定だけを組むために名前を付ける(package.json の test:unit)
  target: 'web',
  mode: 'none',

  entry: './src/webview/main.ts',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'webview.js'
  },
  resolve: {
    extensions: ['.ts', '.js']
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader'
          }
        ]
      }
    ]
  },
  // 埋め込んだ先にはソースマップを置けないので、指すコメントを付けない
  devtool: false,
  // テストしたものに近いものを配布するため、本番ビルドでも圧縮しない
  optimization: {
    minimize: false
  },
  // infrastructureLogging は付けないこと。F5 の前処理(.vscode/tasks.json の watch)は
  // 「Compiler ... finished」の行でビルドの完了を判断する。こちらにも付けると、
  // 軽いこちらが先に済んで、extension.js が出来る前に拡張機能のホストが起動する
};
module.exports = [ extensionConfig, webviewConfig ];