import path from 'node:path';

// Host-provided npm packages available in both Android NekoriAPI and Electron dev host.
const NPM_IMPORTS = [
  'cheerio',
  'dayjs',
  'htmlparser2',
  'node-html-markdown',
  'urlencode',
];

// Official Nekori V3 SDK and runtime modules.
const NEKORI_IMPORTS = [
  '@nekori/api/plugin',
  '@nekori/cookie',
  '@nekori/utils',
  '@nekori/webview',
];

// Temporarily retained with warnings while existing V3 plugins migrate away.
const DEPRECATED_IMPORTS = {
  '@nekori/aes':
    '@nekori/aes is deprecated. Use NodeCrypto from @nekori/utils instead.',
  '@libs/utils':
    '@libs/utils is a legacy LNReader import. Use Buffer from @nekori/utils or TextEncoder/TextDecoder instead.',
  '@libs/isAbsoluteUrl':
    '@libs/isAbsoluteUrl is a legacy LNReader import. Check URLs locally instead.',
  '@libs/pluginError':
    '@libs/pluginError is a legacy LNReader import path pending migration to @nekori/*.',
};

const ALLOWED_IMPORTS = new Set([
  ...NPM_IMPORTS,
  ...NEKORI_IMPORTS,
  ...Object.keys(DEPRECATED_IMPORTS),
]);

function getSource(node) {
  const source = node.source?.value;
  return typeof source === 'string' ? source : null;
}

function getImportVisitors(check) {
  return {
    ImportDeclaration: check,
    ExportNamedDeclaration: check,
    ExportAllDeclaration: check,
  };
}

export default {
  rules: {
    'approved-imports': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          restricted:
            'Importing "{{source}}" is not allowed in Nekori plugins. Use @nekori/* modules or approved host npm packages only.',
          outsidePlugin:
            'Relative imports must stay within the current plugin directory.',
        },
      },

      create(context) {
        const filename = path.resolve(context.filename);
        const parts = filename.split(path.sep);
        const pluginsIndex = parts.lastIndexOf('plugins');

        // plugins/<category>/<plugin>/
        const pluginRoot =
          pluginsIndex >= 0 && parts.length > pluginsIndex + 2
            ? parts.slice(0, pluginsIndex + 3).join(path.sep)
            : null;

        function check(node) {
          const source = getSource(node);
          if (!source) return;

          if (source.startsWith('./') || source.startsWith('../')) {
            if (!pluginRoot) return;

            const target = path.resolve(path.dirname(filename), source);
            const relative = path.relative(pluginRoot, target);

            const outside =
              relative === '..' ||
              relative.startsWith(`..${path.sep}`) ||
              path.isAbsolute(relative);

            if (outside) {
              context.report({
                node: node.source,
                messageId: 'outsidePlugin',
              });
            }

            return;
          }

          if (ALLOWED_IMPORTS.has(source)) {
            return;
          }

          context.report({
            node: node.source,
            messageId: 'restricted',
            data: { source },
          });
        }

        return getImportVisitors(check);
      },
    },

    'deprecated-imports': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          deprecated: '{{reason}}',
        },
      },

      create(context) {
        function check(node) {
          const source = getSource(node);
          const reason = source ? DEPRECATED_IMPORTS[source] : undefined;

          if (reason) {
            context.report({
              node: node.source,
              messageId: 'deprecated',
              data: { reason },
            });
          }
        }

        return getImportVisitors(check);
      },
    },
  },
};
