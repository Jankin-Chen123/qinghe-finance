# Repository Guidelines

## Project Structure

The runnable application lives in `金融服务平台/`. At the repository root, `data/RoleCS.json` contains training dialogues and `data/CSConv.json` contains evaluation dialogues. The Python scripts and reports in `RoleCS全量分析/` document how dialogue scenarios map to platform features.

Within `金融服务平台/`:

- `src/server.ts` starts Fastify. `src/platform.ts` coordinates business previews and confirmations, and `src/storage.ts` and `src/schema.sql` manage SQLite persistence.
- `src/chat/` contains the Pi agent runtime, DeepSeek integration, and customer tools. Route new chat actions through the platform’s preview flow so customers confirm changes before they take effect.
- `templates/` holds the HTML and `static/` holds browser JavaScript and CSS. Automated tests live in `test/`. Replay scripts, evaluation protocols, and recorded results live in `evaluation/`.

## Development Commands

Use Node.js 24.11 or newer. From the repository root, run:

```powershell
cd 金融服务平台
npm ci             # Install dependencies from package-lock.json
npm run typecheck  # Check source and test types without emitting files
npm test           # Run all automated tests
npm start          # Serve the application at http://127.0.0.1:8765
```

Node runs TypeScript directly. For a separate demo database, use `npm start -- --db instance/rehearsal.sqlite3`. Live chat reads `DEEPSEEK_API_KEY` or a credential file identified by `QINGHE_DEEPSEEK_KEY_FILE`. Keep credentials outside the repository.

## Coding Style

Follow the existing TypeScript style: two-space indentation, double quotes, semicolons, and explicit `.ts` extensions on relative imports. Use camelCase for functions and variables, PascalCase for types and classes, and lowercase module filenames such as `loan-evidence.ts`. Strict type checking is enabled. The package defines no lint or formatting command.

## Testing Guidelines

Name suites `test/*.test.ts` and use `node:test` with `node:assert/strict`. Run one suite with `node --test test/platform.test.ts`. Follow its temporary SQLite setup for business tests. Chat tests inject model events so they can run offline. No coverage threshold is configured.

## Commits and Pull Requests

Use short, imperative commit subjects describing the change. In pull requests, describe the affected workflow, report the checks run, link any related issue, and include a screenshot for visible UI changes.
