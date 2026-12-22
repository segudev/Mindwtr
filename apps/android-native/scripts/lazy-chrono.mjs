import { dirname } from 'node:path';

export const lazyChrono = {
    name: 'lazy-chrono',
    setup(build) {
        build.onLoad({ filter: /packages[\\/]core[\\/]src[\\/]quick-add-chrono\.ts$/ }, (args) => ({
            contents: "export const chronoLocale = { en: () => require('chrono-node/en') };\n",
            loader: 'js',
            resolveDir: dirname(args.path),
        }));
    },
};
