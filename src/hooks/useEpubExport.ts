import type { Chapter, Details } from '@nekori/api/plugin';
import { useState } from 'react';
import { toast } from 'sonner';

import { createEpub, downloadBlob } from '@/lib/epub';
import type { DevSource } from '@/lib/v3-host';

type UseEpubExportOptions = {
  plugin: DevSource | null;
  sourceNovel: Details | undefined;
};

export function useEpubExport({ plugin, sourceNovel }: UseEpubExportOptions) {
  const [isExporting, setIsExporting] = useState(false);

  const exportEpub = async () => {
    if (!plugin || !sourceNovel) {
      toast.error('No novel or chapters available to export');
      return;
    }

    setIsExporting(true);
    const toastId = toast.loading('Starting EPUB export...', {
      description: sourceNovel.title,
    });

    try {
      const allChapters: Chapter[] = [...sourceNovel.chapters];

      if (sourceNovel.totalPages && sourceNovel.totalPages > 1) {
        toast.loading('Fetching all chapters...', {
          id: toastId,
          description: `Found ${sourceNovel.totalPages} pages`,
        });

        for (let page = 2; page <= sourceNovel.totalPages; page++) {
          const pageResult = await plugin.getChapterPage({
            path: sourceNovel.path,
            page,
          });
          allChapters.push(...pageResult.chapters);
          toast.loading('Fetching chapters...', {
            id: toastId,
            description:
              'Page ' +
              page +
              '/' +
              sourceNovel.totalPages +
              ' - ' +
              allChapters.length +
              ' chapters collected',
          });
        }
      }

      if (allChapters.length === 0) {
        toast.error('No chapters found to export', { id: toastId });
        return;
      }

      toast.loading('Fetching chapter content...', {
        id: toastId,
        description: `0/${allChapters.length} chapters processed`,
      });

      const chapterContents: {
        title: string;
        content: string;
        path: string;
      }[] = [];

      for (let i = 0; i < allChapters.length; i++) {
        const chapter = allChapters[i];
        const content = await plugin.chapter({
          path: chapter.path,
          work: sourceNovel.path,
        });
        if (content.state === 'checkpoint') throw new Error(content.message);
        if (content.noCache || !content.html)
          throw new Error(
            'This chapter cannot be saved to EPUB: ' + chapter.title,
          );
        chapterContents.push({
          title: chapter.title,
          content: content.html,
          path: chapter.path,
        });
        toast.loading('Fetching chapter content...', {
          id: toastId,
          description: i + 1 + '/' + allChapters.length + ' chapters processed',
        });
      }

      toast.loading('Generating EPUB file...', {
        id: toastId,
        description: 'Creating EPUB structure',
      });

      let coverUrl: string | undefined;
      if (sourceNovel.cover) {
        try {
          coverUrl = new URL(sourceNovel.cover, plugin.baseUrl).href;
        } catch {
          /* optional cover */
        }
      }

      const epubBlob = await createEpub(chapterContents, {
        title: sourceNovel.title,
        author: sourceNovel.authors?.join(', '),
        description: sourceNovel.summary,
        cover: coverUrl,
        language: 'en',
      });

      const filename = `${sourceNovel.title.replace(/[^a-z0-9]/gi, '_')}.epub`;
      downloadBlob(epubBlob, filename);

      toast.success('EPUB exported successfully!', {
        id: toastId,
        description: `Downloaded ${allChapters.length} chapters as ${filename}`,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Failed to export EPUB';
      toast.error('Export failed', {
        id: toastId,
        description: errorMessage,
      });
      console.error('Error exporting EPUB:', error);
    } finally {
      setIsExporting(false);
    }
  };

  return {
    exportEpub,
    isExporting,
  };
}
