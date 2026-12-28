import { definePlugin, InputType, NekoriEvents } from '@nekori/api/plugin';

const work = '/work//opaque#fragment';
const chapter = work + '/chapter';
const listing = ctx => {
  if (ctx.settings.outcome === 'failure') throw new Error('fixture failure');
  return {
    items:
      ctx.settings.outcome === 'empty'
        ? []
        : [{ path: work, title: 'Fixture work' }],
    hasNextPage: false,
  };
};

export default definePlugin(
  {
    apiVersion: 3,
    id: 'checker.fixture',
    name: 'Checker fixture',
    version: '1.0.0',
    lang: 'English',
    baseUrl: 'https://checker.example.invalid',
    defaultContentType: 'video',
    assets: { icon: 'icon.svg' },
    getSettings: () => [
      {
        type: InputType.Text,
        key: 'outcome',
        label: 'Outcome',
        defaultValue: 'valid',
      },
    ],
    async renderHomepage() {
      // A synchronous fixture can finish before a queued Vite reload arrives,
      // hiding a cold-cache startup race that hangs real asynchronous plugins.
      await new Promise(resolve => setTimeout(resolve, 500));
      return [{ type: 'popular' }];
    },
    search: ({ ctx, query }) =>
      query === 'missing' ? { items: [], hasNextPage: false } : listing(ctx),
    details({ path }) {
      if (path !== work) throw new Error('fixture failure: ' + path);
      return {
        path,
        title: 'Fixture work',
        layout: 'paged',
        totalPages: 2,
        chapters: [],
      };
    },
    getChapterPage({ path, page }) {
      if (path !== work || page !== 2)
        throw new Error('Unexpected chapter page');
      return { chapters: [{ path: chapter, title: 'Fixture chapter' }] };
    },
    chapter({ path, work: owner }) {
      if (path !== chapter || owner !== work)
        throw new Error('Unexpected chapter identity');
      return {
        state: 'ready',
        contentType: 'video',
        noCache: true,
        noPrefetch: true,
        html: '<meta name="nekori-video-url" content="https://video.example.invalid/file.mp4">',
      };
    },
    resolveUrl: ({ ctx, path }) => ctx.baseUrl + path,
  },
  events => {
    events.handle(NekoriEvents.HomepageAction, ({ ctx }) => listing(ctx));
  },
);
