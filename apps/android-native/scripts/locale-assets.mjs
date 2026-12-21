import { readFileSync, mkdirSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import ts from 'typescript';

// Keep the shared loader (including its fallback and cache) and replace only
// the non-English dictionaries it imports. Never execute locale code at build time.
export function localeAssets(directory) {
    const assets = new Map();
    return {
        name: 'android-locale-assets',
        setup(build) {
            build.onLoad({ filter: /[\\/]i18n[\\/]locales[\\/][a-zA-Z-]+\.ts$/ }, ({ path }) => {
                const name = basename(path, '.ts');
                if (name === 'en') return;
                const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
                const [statement] = file.statements;
                const declarations = statement?.declarationList?.declarations;
                const variable = declarations?.[0];
                if (file.parseDiagnostics.length || file.statements.length !== 1 || declarations?.length !== 1 ||
                    !ts.isIdentifier(variable.name) || !variable.initializer || !ts.isObjectLiteralExpression(variable.initializer)) {
                    throw new Error('Expected a single literal translation dictionary in ' + path);
                }
                const dictionary = Object.create(null);
                for (const prop of variable.initializer.properties) {
                    if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteralLike(prop.name) || !ts.isStringLiteralLike(prop.initializer)) {
                        throw new Error('Non-literal translation in ' + path);
                    }
                    dictionary[prop.name.text] = prop.initializer.text;
                }
                assets.set(name + '.json', JSON.stringify(dictionary));
                return { contents: `export const ${variable.name.text} = JSON.parse(globalThis.__mindwtrNative.localeAsset("${name}"));` };
            });
            build.onEnd(({ errors }) => {
                if (errors.length || !directory) return;
                mkdirSync(directory, { recursive: true });
                for (const [file, json] of assets) writeFileSync(join(directory, file), json);
                for (const file of readdirSync(directory)) {
                    if (/^[a-zA-Z-]+\.json$/.test(file) && !assets.has(file)) unlinkSync(join(directory, file));
                }
            });
        },
    };
}
