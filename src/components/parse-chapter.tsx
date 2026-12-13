import type { ChapterResult } from '@nekori/api/plugin';
import { Copy, ExternalLink, FileText } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { PluginErrorAlert } from '@/components/plugin-error-alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { buildPreviewDocument } from '@/lib/preview-document';
import { useAppStore } from '@/store';

export default function ParseChapterSection() {
  const plugin = useAppStore(state => state.plugin);
  const parseChapterPath = useAppStore(state => state.parseChapterPath);
  const parseChapterWork = useAppStore(state => state.parseChapterWork);
  const parseChapterTitle = useAppStore(state => state.parseChapterTitle);
  const shouldAutoSubmitChapter = useAppStore(
    state => state.shouldAutoSubmitChapter,
  );
  const clearParseChapterPath = useAppStore(
    state => state.clearParseChapterPath,
  );
  const [workPath, setWorkPath] = useState('');
  const [chapterPath, setChapterPath] = useState('');
  /** "Novel name - Chapter name", only known when navigated from Parse Novel. */
  const [chapterTitle, setChapterTitle] = useState('');
  const [chapterContent, setChapterContent] = useState<ChapterResult | null>(
    null,
  );
  const chapterText = chapterContent?.html || '';
  const hasChapterContent =
    !!chapterText || !!chapterContent?.injectDocumentStartJavaScript;
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<unknown>(null);
  const requestGenRef = useRef(0);

  const fetchChapterByPath = async (path: string, work = workPath) => {
    if (plugin && path.trim()) {
      const gen = ++requestGenRef.current;
      setLoading(true);
      setFetchError(null);
      setChapterContent(null);
      try {
        const content = await plugin.chapter({ path, work });
        if (requestGenRef.current !== gen) return;
        setChapterContent(content);
        if (content.state === 'checkpoint')
          setFetchError(
            content.message ||
              'Chapter requires interaction. Open Preview to continue.',
          );
        return content;
      } catch (error) {
        if (requestGenRef.current !== gen) return;
        setFetchError(error);
        console.error('Error parsing chapter:', error);
      } finally {
        if (requestGenRef.current === gen) {
          setLoading(false);
        }
      }
    }
  };

  useEffect(() => {
    requestGenRef.current += 1;
    setChapterContent(null);
    setWorkPath('');
    setChapterPath('');
    setChapterTitle('');
    setFetchError(null);
    setLoading(false);
  }, [plugin]);

  const fetchChapter = async () => {
    await fetchChapterByPath(chapterPath);
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && chapterPath.trim()) {
      fetchChapter();
    }
  };

  const copyToClipboard = (text?: string, label?: string) => {
    if (text) {
      navigator.clipboard.writeText(text);
      toast.success(`${label || 'Text'} copied to clipboard!`);
    }
  };

  // Handle pre-filled path from navigation
  useEffect(() => {
    if (parseChapterPath) {
      setChapterPath(parseChapterPath);
      setWorkPath(parseChapterWork ?? '');
      setChapterTitle(parseChapterTitle || '');

      if (shouldAutoSubmitChapter && plugin) {
        void fetchChapterByPath(parseChapterPath, parseChapterWork ?? '');
      }

      clearParseChapterPath();
    }
  }, [
    parseChapterPath,
    parseChapterTitle,
    parseChapterWork,
    shouldAutoSubmitChapter,
    plugin,
    clearParseChapterPath,
  ]);

  const openPreview = async (content = chapterContent, path = chapterPath) => {
    if (!plugin || !content) return;
    if (!window.electronAPI) {
      toast.error('Preview requires the Electron playground');
      return;
    }
    // Only a jump from Parse Novel knows the novel and chapter names; a
    // hand-typed path falls back to the plugin name and the path itself.
    const title = chapterTitle || `${plugin.name} - ${path}`;
    try {
      await window.electronAPI.invoke('preview:open', {
        pluginId: plugin.id,
        chapterPath: path,
        title,
        html: buildPreviewDocument({
          chapter: content,
          chapterPath: path,
          pluginId: plugin.id,
          sourceBaseUrl: content.origin ?? plugin.baseUrl,
          title,
          customCSS: plugin.assets?.customCSS,
          customJS: plugin.assets?.customJS,
          dark: document.documentElement.classList.contains('dark'),
        }),
        // Same role as react-native-webview's `source.baseUrl` in the app.
        baseUrl: content.origin ?? plugin.baseUrl,
        injectDocumentStartJavaScript: content.injectDocumentStartJavaScript,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to open preview';
      toast.error(message);
    }
  };

  useEffect(
    () =>
      window.electronAPI?.on?.('preview:refetch', async (value: unknown) => {
        if (
          !value ||
          typeof value !== 'object' ||
          (value as { pluginId: string }).pluginId !== plugin?.id
        )
          return;
        const path = (value as { chapterPath?: unknown }).chapterPath;
        if (typeof path !== 'string') return;
        const content = await fetchChapterByPath(path);
        if (content) {
          setChapterPath(path);
          await openPreview(content, path);
        }
      }),
    [plugin, chapterPath, chapterTitle, workPath],
  );

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex-1">
            <h2 className="text-xl font-semibold text-foreground">
              Parse Chapter
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {plugin
                ? 'Enter a chapter path to fetch content'
                : 'Select a plugin to parse chapters'}
            </p>
            {plugin &&
              (plugin.assets?.customCSS || plugin.assets?.customJS) && (
                <div className="flex items-center gap-2 mt-2">
                  <span className="text-xs text-muted-foreground">
                    Available:
                  </span>
                  {plugin.assets?.customCSS && (
                    <span className="text-xs bg-blue-500/10 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded border border-blue-500/20">
                      Custom CSS
                    </span>
                  )}
                  {plugin.assets?.customJS && (
                    <span className="text-xs bg-purple-500/10 text-purple-600 dark:text-purple-400 px-2 py-0.5 rounded border border-purple-500/20">
                      Custom JS
                    </span>
                  )}
                </div>
              )}
          </div>
        </div>

        <div className="flex gap-3 mb-6">
          <Input
            aria-label="Work path"
            placeholder="Work path (raw)"
            value={workPath}
            disabled={!plugin}
            onChange={e => {
              ++requestGenRef.current;
              setWorkPath(e.target.value);
              setChapterContent(null);
              setLoading(false);
              setFetchError(null);
              setChapterTitle('');
            }}
          />
          <Input
            placeholder="Chapter path (raw)"
            aria-label="Chapter path"
            value={chapterPath}
            onChange={e => {
              ++requestGenRef.current;
              setChapterPath(e.target.value);
              setChapterContent(null);
              setFetchError(null);
              setLoading(false);
              // The stored title belongs to the chapter we navigated from.
              setChapterTitle('');
            }}
            onKeyPress={handleKeyPress}
            className="flex-1"
            disabled={!plugin}
          />
          <Button
            onClick={fetchChapter}
            disabled={!plugin || !chapterPath.trim() || loading}
          >
            {loading ? 'Fetching...' : 'Fetch'}
          </Button>
        </div>

        <PluginErrorAlert error={fetchError} className="mb-6" />

        {loading && !hasChapterContent ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-2/3" />
              </div>
              <div className="flex gap-2">
                <Skeleton className="h-9 w-28" />
                <Skeleton className="h-9 w-28" />
              </div>
            </div>
            <div className="border border-border rounded-lg">
              <Skeleton className="h-10 w-full rounded-t-lg" />
              <div className="p-6 space-y-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-10/12" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-11/12" />
              </div>
            </div>
          </div>
        ) : !hasChapterContent ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="rounded-full bg-muted p-4 mb-4">
              <FileText className="w-8 h-8 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold text-foreground mb-2">
              {plugin ? 'Ready to parse' : 'No plugin selected'}
            </h3>
            <p className="text-sm text-muted-foreground max-w-md">
              {plugin
                ? 'Enter a chapter path in the field above and click "Fetch" to load the chapter content.'
                : 'Please select a plugin from the sidebar to get started.'}
            </p>
          </div>
        ) : hasChapterContent ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div className="flex-1">
                <h3 className="text-lg font-semibold text-foreground">
                  Chapter Content
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {chapterPath}
                </p>
              </div>
              <div className="flex gap-2 items-center">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="sm"
                      className="gap-2"
                      onClick={() => void openPreview()}
                    >
                      <ExternalLink className="w-4 h-4" />
                      Mở Preview
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>
                      Open the chapter in a separate Electron tab, based at{' '}
                      {chapterContent?.origin ?? plugin?.baseUrl}
                    </p>
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 bg-transparent"
                      onClick={() =>
                        copyToClipboard(chapterPath, 'Chapter path')
                      }
                    >
                      <Copy className="w-4 h-4" />
                      Copy Path
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>Copy chapter path to clipboard</p>
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 bg-transparent"
                      onClick={() =>
                        copyToClipboard(chapterText, 'Chapter text')
                      }
                    >
                      <Copy className="w-4 h-4" />
                      Copy Text
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>Copy chapter text to clipboard</p>
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>

            <div className="border border-border rounded-lg">
              <div className="bg-muted/50 rounded-t-lg px-4 py-2 border-b border-border">
                <p className="text-xs text-muted-foreground font-medium">
                  RAW HTML ({chapterText.length} characters)
                </p>
              </div>
              <div className="bg-background rounded-b-lg p-6 max-h-[600px] overflow-y-auto">
                <pre className="text-xs text-foreground font-mono whitespace-pre-wrap break-words">
                  {chapterText}
                </pre>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm text-muted-foreground">
                  {chapterContent?.state === 'checkpoint'
                    ? 'Checkpoint'
                    : 'Ready'}{' '}
                  · {chapterContent?.contentType}
                  {chapterContent?.noCache && ' · No cache'}
                  {chapterContent?.noPrefetch && ' · No prefetch'}
                </p>
                {(plugin?.assets?.customCSS || plugin?.assets?.customJS) && (
                  <span className="text-xs px-2 py-1 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                    Custom {plugin?.assets?.customCSS ? 'CSS' : ''}
                    {plugin?.assets?.customCSS && plugin?.assets?.customJS
                      ? ' + '
                      : ''}
                    {plugin?.assets?.customJS ? 'JS' : ''} available in preview
                  </span>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setChapterContent(null);
                  setFetchError(null);
                  setChapterPath('');
                  setWorkPath('');
                  setChapterTitle('');
                }}
              >
                Clear
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
