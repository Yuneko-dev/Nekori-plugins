import type { Chapter, Details } from '@nekori/api/plugin';
import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { TableVirtuoso } from 'react-virtuoso';
import { toast } from 'sonner';

import { PluginErrorAlert } from '@/components/plugin-error-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useEpubExport } from '@/hooks/useEpubExport';
import { useAppStore } from '@/store';

type ParseNovelSectionProps = {
  onNavigateToParseChapter?: () => void;
};

export default function ParseNovelSection({
  onNavigateToParseChapter,
}: ParseNovelSectionProps) {
  const plugin = useAppStore(state => state.plugin);
  const parseNovelPath = useAppStore(state => state.parseNovelPath);
  const shouldAutoSubmitNovel = useAppStore(
    state => state.shouldAutoSubmitNovel,
  );
  const clearParseNovelPath = useAppStore(state => state.clearParseNovelPath);
  const setParseChapterPath = useAppStore(state => state.setParseChapterPath);
  const [novelPath, setNovelPath] = useState('');
  const [sourceNovel, setSourceNovel] = useState<Details>();
  const [chapters, setChapters] = useState<readonly Chapter[]>([]);
  const hasChapterNumber = chapters.some(ch => ch.number !== undefined);
  const [loading, setLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [fetchError, setFetchError] = useState<unknown>(null);
  const requestGenRef = useRef(0);

  const { exportEpub, isExporting } = useEpubExport({
    plugin: plugin || null,
    sourceNovel,
  });

  const fetchNovelByPath = async (path: string) => {
    if (plugin && path.trim()) {
      const gen = ++requestGenRef.current;
      setLoading(true);
      setFetchError(null);
      try {
        const result = await plugin.details({ path });
        if (requestGenRef.current !== gen) return;
        setSourceNovel(result);
        setChapters(result.chapters);
        setCurrentPage(1);
      } catch (error) {
        if (requestGenRef.current !== gen) return;
        setFetchError(error);
        console.error('Error parsing novel:', error);
      } finally {
        if (requestGenRef.current === gen) {
          setLoading(false);
        }
      }
    }
  };

  const fetchNovel = async () => {
    await fetchNovelByPath(novelPath);
  };

  const fetchPage = async (page: number) => {
    if (
      plugin &&
      sourceNovel?.totalPages &&
      page >= 1 &&
      page <= sourceNovel.totalPages
    ) {
      const gen = ++requestGenRef.current;
      setLoading(true);
      setFetchError(null);
      try {
        const result = await plugin.getChapterPage({
          path: sourceNovel.path,
          page,
        });
        if (requestGenRef.current !== gen) return;
        setChapters(result.chapters);
        setCurrentPage(page);
      } catch (error) {
        if (requestGenRef.current !== gen) return;
        setFetchError(error);
        console.error('Error fetching page:', error);
      } finally {
        if (requestGenRef.current === gen) {
          setLoading(false);
        }
      }
    }
  };

  useEffect(() => {
    requestGenRef.current += 1;
    setSourceNovel(undefined);
    setNovelPath('');
    setChapters([]);
    setCurrentPage(1);
    setFetchError(null);
    setLoading(false);
  }, [plugin]);

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && novelPath.trim()) {
      fetchNovel();
    }
  };

  const copyToClipboard = (text?: string, label?: string) => {
    if (text) {
      navigator.clipboard.writeText(text);
      toast.success(`${label || 'Text'} copied to clipboard!`);
    }
  };

  const handleParseChapter = (path: string, chapterName?: string) => {
    const title = [sourceNovel?.title, chapterName].filter(Boolean).join(' - ');
    if (!sourceNovel) return;
    setParseChapterPath(path, sourceNovel.path, true, title || undefined);
    onNavigateToParseChapter?.();
  };

  useEffect(() => {
    if (parseNovelPath) {
      setNovelPath(parseNovelPath);

      if (shouldAutoSubmitNovel && plugin) {
        fetchNovelByPath(parseNovelPath);
      }

      clearParseNovelPath();
    }
  }, [parseNovelPath, shouldAutoSubmitNovel, plugin, clearParseNovelPath]);

  const formatDate = (dateString?: string | null) => {
    if (!dateString) return 'N/A';
    try {
      const date = new Date(dateString);
      return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return dateString;
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-semibold text-foreground">
              Parse Novel
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {plugin
                ? 'Enter a novel path to fetch details'
                : 'Select a plugin to parse novels'}
            </p>
          </div>
        </div>

        <div className="flex gap-3 mb-6">
          <Input
            placeholder="Enter novel path..."
            value={novelPath}
            onChange={e => {
              ++requestGenRef.current;
              setNovelPath(e.target.value);
              setSourceNovel(undefined);
              setChapters([]);
              setLoading(false);
              setFetchError(null);
            }}
            onKeyPress={handleKeyPress}
            className="flex-1"
            disabled={!plugin}
          />
          <Button
            onClick={fetchNovel}
            disabled={!plugin || !novelPath.trim() || loading}
          >
            {loading ? 'Fetching...' : 'Fetch'}
          </Button>
        </div>

        <PluginErrorAlert error={fetchError} className="mb-6" />

        {loading && !sourceNovel ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2 space-y-4">
                <div className="flex gap-4">
                  <Skeleton className="w-32 h-48 rounded-lg" />
                  <div className="flex-1 space-y-3">
                    <Skeleton className="h-8 w-3/4" />
                    <Skeleton className="h-4 w-1/4" />
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                </div>
                <Skeleton className="h-32 w-full" />
              </div>
              <Skeleton className="h-64" />
            </div>
          </div>
        ) : !sourceNovel ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="rounded-full bg-muted p-4 mb-4">
              <BookOpen className="w-8 h-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold text-foreground mb-2">
              {plugin ? 'Ready to parse' : 'No plugin selected'}
            </h3>
            <p className="text-sm text-muted-foreground max-w-md">
              {plugin
                ? 'Enter a novel path in the field above and click "Fetch" to load detailed information, including chapters, metadata, and more.'
                : 'Please select a plugin from the sidebar to get started.'}
            </p>
          </div>
        ) : sourceNovel ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Novel Info */}
              <div className="md:col-span-2 space-y-4">
                <div className="flex gap-4">
                  <div
                    className={sourceNovel.cover ? 'cursor-pointer' : undefined}
                    onClick={() =>
                      sourceNovel.cover &&
                      copyToClipboard(sourceNovel.cover, 'Cover URL')
                    }
                  >
                    <img
                      src={
                        sourceNovel.cover || '/static/coverNotAvailable.webp'
                      }
                      alt={sourceNovel.title}
                      onError={e => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = '/static/coverNotAvailable.webp';
                      }}
                      className={`w-32 h-48 rounded-lg object-cover ${sourceNovel.cover ? 'hover:opacity-80 transition-opacity' : ''}`}
                      title={
                        sourceNovel.cover
                          ? 'Click to copy cover URL'
                          : 'No cover URL'
                      }
                    />
                  </div>
                  <div className="flex-1">
                    <h3 className="text-2xl font-bold text-foreground mb-3 line-clamp-3">
                      {sourceNovel.title}
                    </h3>
                    {!!sourceNovel.alternativeNames?.length && (
                      <p className="text-sm text-muted-foreground mb-3">
                        {sourceNovel.alternativeNames.join(' · ')}
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-3 mb-4">
                      {sourceNovel.status && (
                        <div>
                          <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                            Status
                          </p>
                          <Badge className="text-xs">
                            {sourceNovel.status}
                          </Badge>
                        </div>
                      )}
                      {!!sourceNovel.authors?.length && (
                        <div>
                          <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                            Author
                          </p>
                          <p className="text-sm text-foreground line-clamp-1">
                            {sourceNovel.authors.join(', ')}
                          </p>
                        </div>
                      )}
                      {!!sourceNovel.artists?.length && (
                        <div>
                          <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                            Artist
                          </p>
                          <p className="text-sm text-foreground line-clamp-1">
                            {sourceNovel.artists.join(', ')}
                          </p>
                        </div>
                      )}
                      {sourceNovel.ratingOutOfFive !== undefined && (
                        <div>
                          <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                            Rating
                          </p>
                          <p className="text-sm text-foreground">
                            {sourceNovel.ratingOutOfFive.toFixed(1)} / 5.0
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-2 bg-transparent"
                            onClick={() =>
                              copyToClipboard(sourceNovel.path, 'Novel path')
                            }
                          >
                            <Copy className="w-4 h-4" />
                            Copy Path
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>Copy novel path to clipboard</p>
                        </TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-2 bg-transparent"
                            onClick={exportEpub}
                            disabled={
                              isExporting ||
                              (!sourceNovel.chapters.length &&
                                (sourceNovel.totalPages ?? 1) <= 1)
                            }
                          >
                            <Download className="w-4 h-4" />
                            {isExporting ? 'Exporting...' : 'Export EPUB'}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>
                            {isExporting
                              ? 'Exporting chapters to EPUB...'
                              : 'Export all chapters as EPUB file'}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </div>
                </div>

                {!!sourceNovel.genres?.length && (
                  <div>
                    <h4 className="font-semibold text-foreground mb-2">
                      Genres
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {sourceNovel.genres.map((genre, index) => (
                        <Badge key={`genre-${index}`} variant="secondary">
                          {genre}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {sourceNovel.summary && (
                  <div>
                    <h4 className="font-semibold text-foreground mb-2">
                      Summary
                    </h4>
                    <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">
                      {sourceNovel.summary}
                    </p>
                  </div>
                )}
              </div>

              {/* Sidebar Info */}
              <div className="bg-muted/50 rounded-lg p-4 h-fit">
                <h4 className="font-semibold text-foreground mb-4">Metadata</h4>
                <div className="space-y-3 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      Total Chapters
                    </p>
                    <p className="font-semibold text-foreground">
                      {chapters.length}
                    </p>
                  </div>
                  {sourceNovel.totalPages && (
                    <div>
                      <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                        Total Pages
                      </p>
                      <p className="font-semibold text-foreground">
                        {sourceNovel.totalPages}
                      </p>
                    </div>
                  )}
                  {chapters.length > 0 && chapters[0].releasedAt && (
                    <div>
                      <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                        First Chapter
                      </p>
                      <p className="font-semibold text-foreground">
                        {formatDate(chapters[0].releasedAt)}
                      </p>
                    </div>
                  )}
                  {chapters.length > 0 &&
                    chapters[chapters.length - 1].releasedAt && (
                      <div>
                        <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                          Last Updated
                        </p>
                        <p className="font-semibold text-foreground">
                          {formatDate(chapters[chapters.length - 1].releasedAt)}
                        </p>
                      </div>
                    )}
                </div>
              </div>
            </div>

            {/* Chapters Table */}
            {(chapters.length > 0 || sourceNovel.totalPages) && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h4 className="font-semibold text-foreground">
                    Chapters ({chapters.length})
                  </h4>
                  {sourceNovel.totalPages && (
                    <div className="flex items-center gap-2">
                      {sourceNovel.totalPages > 1 && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => fetchPage(currentPage - 1)}
                            disabled={currentPage === 1 || loading}
                          >
                            <ChevronLeft className="w-4 h-4" />
                            Previous
                          </Button>
                          <span className="text-sm text-muted-foreground">
                            Page {currentPage} of {sourceNovel.totalPages}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => fetchPage(currentPage + 1)}
                            disabled={
                              currentPage === sourceNovel.totalPages || loading
                            }
                          >
                            Next
                            <ChevronRight className="w-4 h-4" />
                          </Button>
                        </>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => fetchPage(currentPage || 1)}
                        disabled={loading}
                      >
                        {loading ? 'Fetching...' : 'Fetch Page'}
                      </Button>
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto border border-border rounded-lg h-[600px] w-full">
                  <TableVirtuoso
                    data={chapters}
                    useWindowScroll={false}
                    overscan={200}
                    components={{
                      Table: props => (
                        <table {...props} className="w-full text-sm" />
                      ),
                      TableHead: React.forwardRef((props, ref) => (
                        <thead {...props} ref={ref} className="bg-muted/50" />
                      )),
                      TableRow: props => {
                        const index = props['data-index'];
                        return (
                          <tr
                            {...props}
                            className={`border-b border-border hover:bg-muted/70 transition-colors ${
                              index % 2 === 0 ? 'bg-background' : 'bg-muted/20'
                            }`}
                          />
                        );
                      },
                      TableBody: React.forwardRef((props, ref) => (
                        <tbody {...props} ref={ref} />
                      )),
                    }}
                    fixedHeaderContent={() => {
                      return (
                        <tr className="border-b border-border bg-muted/50">
                          <th className="text-left py-3 px-4 font-semibold text-foreground w-16">
                            #
                          </th>
                          <th className="text-left py-3 px-4 font-semibold text-foreground">
                            Name
                          </th>
                          <th className="text-left py-3 px-4 font-semibold text-foreground w-28">
                            Actions
                          </th>
                          <th className="text-left py-3 px-4 font-semibold text-foreground w-32">
                            Release Time
                          </th>
                          {hasChapterNumber && (
                            <th className="text-left py-3 px-4 font-semibold text-foreground w-24">
                              Chapter #
                            </th>
                          )}
                        </tr>
                      );
                    }}
                    itemContent={(index, chapter) => {
                      return (
                        <>
                          <td className="py-2.5 px-4 text-muted-foreground text-xs">
                            {index}
                          </td>
                          <td className="py-2.5 px-4 text-foreground">
                            {chapter.page && (
                              <Badge variant="secondary" className="mr-2">
                                {chapter.page}
                              </Badge>
                            )}
                            {chapter.title}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex gap-1">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 w-7 p-0"
                                    onClick={() =>
                                      copyToClipboard(
                                        chapter.path,
                                        'Chapter path',
                                      )
                                    }
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <p>Copy chapter path</p>
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 w-7 p-0"
                                    onClick={() =>
                                      handleParseChapter(
                                        chapter.path,
                                        chapter.title,
                                      )
                                    }
                                  >
                                    <ArrowRight className="w-3.5 h-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <p>Open in Parse Chapter tab</p>
                                </TooltipContent>
                              </Tooltip>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-muted-foreground text-xs">
                            {formatDate(chapter.releasedAt)}
                          </td>
                          {hasChapterNumber && (
                            <td className="py-2.5 px-4 text-muted-foreground text-xs">
                              {chapter.number ?? '-'}
                            </td>
                          )}
                        </>
                      );
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
