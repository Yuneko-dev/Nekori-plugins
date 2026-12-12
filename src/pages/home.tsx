import { BookOpen, Search, Settings, Zap } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';

import NovelListing from '@/components/novel-listing';
import ParseChapterSection from '@/components/parse-chapter';
import ParseNovelSection from '@/components/parse-novel';
import PluginChips from '@/components/plugin-chips';
import { PluginErrorAlert } from '@/components/plugin-error-alert';
import SettingsSection from '@/components/settings';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import plugins from '@/provider/plugin-registry';
import { useAppStore } from '@/store';

import PluginHeader from '../components/plugin-header';

function Home() {
  const { plugin, pluginItem, selectPlugin, pluginError, pluginLoading } =
    useAppStore(state => state);
  const [searchQuery, setSearchQuery] = useState('');

  const [activeTab, setActiveTab] = useState('popular');

  useEffect(() => {
    const updatedPlugin = plugins.find(item => item.id === pluginItem?.id);
    if (updatedPlugin && updatedPlugin !== pluginItem) {
      selectPlugin(updatedPlugin, false);
    }
  }, [pluginItem, selectPlugin, plugins]);

  const filteredPlugins = useMemo(
    () =>
      plugins.filter(plugin =>
        plugin.name.toLowerCase().includes(searchQuery.toLowerCase()),
      ),
    [searchQuery, plugins],
  );

  return (
    <div className="flex h-screen flex-col bg-background">
      <PluginHeader selectedPlugin={plugin ?? pluginItem} />
      <div className="flex min-h-0 flex-1">
        <aside className="w-56 shrink-0 border-r border-border bg-background flex flex-col md:w-64 lg:w-72">
          <div className="px-5 py-5 flex-shrink-0 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Plugins
              </h2>
              <span className="text-xs text-muted-foreground">
                {filteredPlugins.length}
              </span>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label="Search plugins"
                placeholder="Search plugin..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-10 h-9"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-3 pt-1 pb-4">
            <div className="space-y-1">
              {filteredPlugins.map(filteredPlugin => (
                <button
                  key={filteredPlugin.id}
                  onClick={() => selectPlugin(filteredPlugin)}
                  type="button"
                  aria-pressed={filteredPlugin.id === pluginItem?.id}
                  className="flex w-full flex-col items-start gap-1.5 rounded-lg border border-transparent px-3 py-2.5 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-strong aria-pressed:border-accent-strong aria-pressed:bg-accent-soft"
                >
                  <span className="max-w-full font-medium [overflow-wrap:anywhere]">
                    {filteredPlugin.name}
                  </span>
                  <PluginChips plugin={filteredPlugin} />
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 overflow-auto">
          <div className="p-8">
            <div className="mb-8">
              <h1 className="text-3xl font-bold text-foreground mb-2">
                Plugin Playground
              </h1>
              <p className="text-muted-foreground">
                Explore and test {plugin?.name ?? 'plugin'} features
              </p>
            </div>

            {pluginLoading && <p role="status">Loading plugin…</p>}
            <PluginErrorAlert error={pluginError} className="mb-4" />
            <Tabs
              value={activeTab}
              onValueChange={setActiveTab}
              className="w-full"
            >
              <TabsList className="grid w-full grid-cols-5 mb-8">
                <TabsTrigger
                  value="popular"
                  className="flex items-center gap-2"
                >
                  <BookOpen className="w-4 h-4" />
                  <span className="hidden sm:inline">Homepage</span>
                </TabsTrigger>
                <TabsTrigger value="search" className="flex items-center gap-2">
                  <Search className="w-4 h-4" />
                  <span className="hidden sm:inline">Search</span>
                </TabsTrigger>
                <TabsTrigger
                  value="parse-novel"
                  className="flex items-center gap-2"
                >
                  <Zap className="w-4 h-4" />
                  <span className="hidden sm:inline">Parse Novel</span>
                </TabsTrigger>
                <TabsTrigger
                  value="parse-chapter"
                  className="flex items-center gap-2"
                >
                  <Zap className="w-4 h-4" />
                  <span className="hidden sm:inline">Parse Chapter</span>
                </TabsTrigger>
                <TabsTrigger
                  value="settings"
                  className="flex items-center gap-2"
                >
                  <Settings className="w-4 h-4" />
                  <span className="hidden sm:inline">Settings</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="popular" className="space-y-6">
                <NovelListing
                  mode="home"
                  onNavigateToParseNovel={() => setActiveTab('parse-novel')}
                />
              </TabsContent>

              <TabsContent value="search" className="space-y-6">
                <NovelListing
                  mode="search"
                  onNavigateToParseNovel={() => setActiveTab('parse-novel')}
                />
              </TabsContent>

              <TabsContent value="parse-novel" className="space-y-6">
                <ParseNovelSection
                  onNavigateToParseChapter={() => setActiveTab('parse-chapter')}
                />
              </TabsContent>

              <TabsContent value="parse-chapter" className="space-y-6">
                <ParseChapterSection />
              </TabsContent>

              <TabsContent value="settings" className="space-y-6">
                <SettingsSection />
              </TabsContent>
            </Tabs>
          </div>
        </main>
      </div>
    </div>
  );
}

export default Home;
