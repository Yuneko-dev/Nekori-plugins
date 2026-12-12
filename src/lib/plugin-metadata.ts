import { ContentType, ContentWarning } from '@nekori/api/plugin';

export type PluginMetadata = {
  readonly name: string;
  readonly defaultContentType?: ContentType;
  readonly contentWarning?: ContentWarning;
};

const contentChips = {
  [ContentType.Novel]: {
    label: 'Novel',
    color: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  },
  [ContentType.Image]: {
    label: 'Image',
    color:
      'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  },
  [ContentType.Video]: {
    label: 'Video',
    color:
      'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200',
  },
  [ContentType.Mixed]: {
    label: 'Mixed media',
    color: 'bg-cyan-100 text-cyan-900 dark:bg-cyan-950 dark:text-cyan-200',
  },
};

// The media format and the content rating are independent: both can be Mixed.
export function getPluginChips(plugin: PluginMetadata) {
  const type = contentChips[plugin.defaultContentType ?? ContentType.Novel];
  switch (plugin.contentWarning) {
    case ContentWarning.Mixed:
      return [
        type,
        {
          label: 'Mixed',
          color:
            'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
          title: 'May include R18 content',
        },
      ];
    case ContentWarning.Nsfw:
      return [
        type,
        {
          label: 'R18',
          color:
            'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
          title: 'Adult content',
        },
      ];
    default:
      return [type];
  }
}
