import type { InputEnvelope } from '@nekori/api';
import type { InputValue, SettingNode } from '@nekori/api/plugin';
import { Check } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

import { InputFields } from '@/components/filters/input-fields';
import { PluginErrorAlert } from '@/components/plugin-error-alert';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAppStore } from '@/store';

export default function SettingsSection() {
  const [requestConfig, setRequestConfig] = useState<{
    userAgent: string;
    useUserAgent: boolean;
  }>();
  const [requestError, setRequestError] = useState<unknown>();
  const [loading, setLoading] = useState(false);
  const [alertVisible, setAlertVisible] = useState(false);

  const plugin = useAppStore(state => state.plugin);
  const [inputs, setInputs] = useState<InputEnvelope<SettingNode>>();
  const [settingsError, setSettingsError] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const revision = useRef(0);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    const id = ++revision.current;
    setInputs(undefined);
    setSaving(false);
    setSettingsError(undefined);
    if (!plugin) return;
    queue.current = plugin
      .settings()
      .then(data => {
        if (revision.current === id) setInputs(data);
      })
      .catch(error => {
        if (revision.current === id) setSettingsError(error);
      });
    return () => {
      ++revision.current;
    };
  }, [plugin]);

  const handlePluginSettingChange = (key: string, value: InputValue) => {
    if (!plugin) return;
    const id = ++revision.current;
    setInputs(
      current =>
        current && { ...current, values: { ...current.values, [key]: value } },
    );
    setSaving(true);
    setSettingsError(undefined);
    // Persist every edit in order. Only the last response may replace the live form.
    queue.current = queue.current.then(async () => {
      try {
        await plugin.settingSet({ storageKey: key, value });
        if (revision.current !== id) return;
        const refreshed = await plugin.settings();
        if (revision.current === id) {
          setInputs(refreshed);
          setAlertVisible(true);
        }
      } catch (error) {
        if (revision.current !== id) return;
        setSettingsError(error);
        const persisted = await plugin.settings().catch(() => undefined);
        if (revision.current === id && persisted) setInputs(persisted);
      } finally {
        if (revision.current === id) setSaving(false);
      }
    });
  };

  useEffect(() => {
    if (!window.electronAPI) return;
    let active = true;
    window.electronAPI
      .invoke('settings:get')
      .then(data => {
        if (active) setRequestConfig(data);
      })
      .catch(error => {
        if (active) setRequestError(error);
      });
    return () => {
      active = false;
    };
  }, []);

  const changeUserAgent = async (useUserAgent: boolean) => {
    if (!window.electronAPI) return;
    setLoading(true);
    setRequestError(undefined);
    try {
      setRequestConfig(
        await window.electronAPI.invoke('settings:set', { useUserAgent }),
      );
      setAlertVisible(true);
    } catch (error) {
      setRequestError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (alertVisible) {
      const id = setTimeout(() => setAlertVisible(false), 2000);
      return () => clearTimeout(id);
    }
  }, [alertVisible]);

  return (
    <div className="space-y-6">
      <Card className="p-6 relative">
        {alertVisible && (
          <div className="absolute top-4 right-4 z-10 bg-green-500/90 text-white px-4 py-2 rounded-md flex items-center gap-2 shadow-lg animate-in fade-in slide-in-from-top-2">
            <Check className="w-4 h-4" />
            Settings updated
          </div>
        )}

        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Settings</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Settings are automatically saved
            </p>
          </div>
          {(loading || saving) && (
            <div className="text-sm text-muted-foreground">Saving...</div>
          )}
        </div>

        <div className="space-y-6">
          <PluginErrorAlert error={settingsError} />
          {plugin && !inputs && !settingsError && (
            <p role="status">Loading plugin settings...</p>
          )}
          {plugin && !!inputs?.definitions.length && (
            <div className="space-y-6">
              <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                Plugin Settings
              </h3>
              <InputFields
                plugin={plugin}
                kind="setting"
                definitions={inputs.definitions}
                values={inputs.values}
                set={handlePluginSettingChange}
              />
            </div>
          )}
          <PluginErrorAlert error={requestError} />
          {requestConfig && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                Request Configuration
              </h3>
              <div className="flex items-center gap-3">
                <Checkbox
                  id="use-ua"
                  checked={requestConfig.useUserAgent}
                  disabled={loading}
                  onCheckedChange={v => void changeUserAgent(v === true)}
                />
                <Label htmlFor="use-ua">
                  Use the mobile user agent for requests
                </Label>
              </div>
              <Input
                aria-label="Mobile user agent"
                value={requestConfig.userAgent}
                disabled
                className="font-mono text-xs opacity-60"
                title={requestConfig.userAgent}
              />
              <p className="text-xs text-muted-foreground">
                Cookies are managed by the Electron session and the plugin
                cookie API.
              </p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
