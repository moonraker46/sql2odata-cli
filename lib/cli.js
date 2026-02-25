import { createRequire } from 'module';
import { createInterface } from 'readline';
import { program } from 'commander';
import chalk from 'chalk';
import { translateSQL, encodeODataUrl } from './translator.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json');

// ── Colors ──────────────────────────────────────────────────────────
const methodColor = {
  GET: chalk.bold.green,
  POST: chalk.bold.blue,
  PATCH: chalk.bold.yellow,
  PUT: chalk.bold.yellow,
  DELETE: chalk.bold.red,
};

// ── Output formatters ───────────────────────────────────────────────
function formatResult(result, opts = {}) {
  if (result.error) {
    console.error(chalk.red('✖ ') + chalk.red(result.error));
    return;
  }

  const url = opts.encode ? encodeODataUrl(result.url) : result.url;

  if (opts.json) {
    const out = { method: result.method, url };
    if (result.body) out.body = JSON.parse(result.body);
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const colorFn = methodColor[result.method] || chalk.white;
  console.log();
  console.log(colorFn(`  ${result.method}`) + chalk.dim(' │ ') + chalk.cyan(url));

  if (result.body) {
    console.log(chalk.dim('  BODY │'));
    const lines = result.body.split('\n');
    for (const line of lines) {
      console.log(chalk.yellow('       │ ') + chalk.white(line));
    }
  }

  // Parameter breakdown
  const qIdx = url.indexOf('?');
  if (qIdx !== -1) {
    console.log();
    console.log(chalk.dim('  Parameters:'));
    const params = url.substring(qIdx + 1).split('&');
    for (const p of params) {
      const eqIdx = p.indexOf('=');
      const key = eqIdx !== -1 ? p.substring(0, eqIdx) : p;
      const val = eqIdx !== -1 ? decodeURIComponent(p.substring(eqIdx + 1)) : '';
      console.log(chalk.blue(`    ${key}`) + chalk.dim(' = ') + chalk.white(val));
    }
  }
  console.log();
}

async function copyToClipboard(result, opts) {
  const url = opts.encode ? encodeODataUrl(result.url) : result.url;
  let text = `${result.method} ${url}`;
  if (result.body) text += '\n\n' + result.body;
  try {
    const { default: clipboardy } = await import('clipboardy');
    await clipboardy.write(text);
    console.log(chalk.green('✔ Copied to clipboard'));
  } catch {
    console.error(chalk.dim('⚠ Could not copy to clipboard'));
  }
}

// ── Interactive REPL ────────────────────────────────────────────────
function startRepl(opts) {
  console.log();
  console.log(chalk.bold('sql2odata') + chalk.dim(' — interactive mode'));
  console.log(chalk.dim('Type SQL queries and press Enter. Type .exit or Ctrl+C to quit.\n'));

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: chalk.blue('sql') + chalk.dim('>') + ' ',
  });

  rl.prompt();

  rl.on('line', async (line) => {
    const sql = line.trim();
    if (!sql) { rl.prompt(); return; }
    if (sql === '.exit' || sql === '.quit' || sql === 'exit' || sql === 'quit') {
      rl.close();
      return;
    }

    const result = translateSQL(sql);
    formatResult(result, opts);

    if (!result.error && opts.copy) {
      await copyToClipboard(result, opts);
    }

    rl.prompt();
  });

  rl.on('close', () => {
    console.log(chalk.dim('\nBye!'));
    process.exit(0);
  });
}

// ── Read from stdin pipe ────────────────────────────────────────────
function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => { resolve(data.trim()); });
  });
}

// ── Main ────────────────────────────────────────────────────────────
export async function main() {
  program
    .name('sql2odata')
    .description('Translate SQL statements into OData v4 query syntax')
    .version(version, '-V, --version')
    .argument('[sql...]', 'SQL statement to translate')
    .option('-e, --encode', 'URL-encode the output')
    .option('-j, --json', 'Output as JSON (for scripting)')
    .option('-c, --copy', 'Copy result to clipboard')
    .option('-i, --interactive', 'Interactive REPL mode')
    .addHelpText('after', `
${chalk.dim('Examples:')}
  ${chalk.dim('$')} sql2odata "SELECT Name, Age FROM Users WHERE Country = 'Germany'"
  ${chalk.dim('$')} sql2odata -e "SELECT * FROM Products WHERE Name LIKE '%bike%'"
  ${chalk.dim('$')} sql2odata -j "INSERT INTO Products (Name, Price) VALUES ('Widget', 29.99)"
  ${chalk.dim('$')} echo "DELETE FROM Users WHERE ID = 1" | sql2odata
  ${chalk.dim('$')} sql2odata -i`)
    .action(async (sqlParts, opts) => {
      // Interactive mode
      if (opts.interactive) {
        startRepl(opts);
        return;
      }

      // SQL from argument
      const sql = sqlParts.join(' ');
      if (sql) {
        const result = translateSQL(sql);
        formatResult(result, opts);
        if (!result.error && opts.copy) await copyToClipboard(result, opts);
        process.exit(result.error ? 1 : 0);
        return;
      }

      // Pipe mode (stdin is not a TTY)
      if (!process.stdin.isTTY) {
        const piped = await readStdin();
        if (piped) {
          const result = translateSQL(piped);
          formatResult(result, opts);
          if (!result.error && opts.copy) await copyToClipboard(result, opts);
          process.exit(result.error ? 1 : 0);
        }
        return;
      }

      // No input → show help
      program.help();
    });

  program.parse();
}
