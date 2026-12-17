import { defineConfig } from '@vscode/test-cli';
import * as path from 'path';

// テスト結果の出力先ディレクトリ
const testResultsPath = path.resolve('test-results');

export default defineConfig({
	files: 'out/test/**/*.test.js',
    mocha: {
        // mocha に入っている reporter を使う。CI のテスト結果表示(test-report.yml)が、このXMLを JUnit 形式として読む。
        // mocha-junit-reporter は mocha 12 で動かない(reporter の土台がクラスになり、古い継承の書き方で呼べない)
        reporter: 'xunit',
        reporterOptions: {
            output: path.join(testResultsPath, 'test-results.xml')
        }
    }
});
